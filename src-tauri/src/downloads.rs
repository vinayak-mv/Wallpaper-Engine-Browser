use crate::workshop::Item;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tokio::io::AsyncWriteExt;

const SERVICE: &str = "https://workshop.insane.software";
const POLL_INTERVAL: Duration = Duration::from_secs(5);

fn service_credential() -> Result<keyring::Entry, String> {
    keyring::Entry::new("PaperWorkshopBrowser", "workshop.insane.software")
        .map_err(|e| format!("Could not access saved service password: {e}"))
}

fn saved_password() -> Result<String, String> {
    match service_credential()?.get_password() {
        Ok(password) => Ok(password),
        Err(keyring::Error::NoEntry) => Ok(String::new()),
        Err(e) => Err(format!("Could not read saved service password: {e}")),
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct Library {
    folder: Option<PathBuf>,
    records: Vec<Record>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Record {
    pub item: Item,
    pub folder: PathBuf,
    pub completed_at: u64,
}

#[derive(Clone, Serialize)]
pub struct Progress {
    pub item: Item,
    pub stage: String,
    pub message: String,
    pub cloud_progress: f64,
    pub received: u64,
    pub total: Option<u64>,
    pub folder: Option<PathBuf>,
}

struct Task {
    progress: Progress,
    password: String,
    root: PathBuf,
}

struct Inner {
    library: Library,
    password: String,
    tasks: Vec<Task>,
    working: bool,
}

pub struct Downloads {
    inner: Mutex<Inner>,
    storage: PathBuf,
    client: reqwest::Client,
}

#[derive(Serialize)]
pub struct Snapshot {
    folder: Option<PathBuf>,
    has_password: bool,
    jobs: Vec<Progress>,
    records: Vec<Record>,
}

impl Downloads {
    pub fn new(app: &AppHandle) -> Result<Self, String> {
        let directory = app.path().app_data_dir().map_err(|e| e.to_string())?;
        fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        let storage = directory.join("library.json");
        let library = if storage.exists() {
            serde_json::from_slice(&fs::read(&storage).map_err(|e| e.to_string())?)
                .map_err(|e| format!("Could not read download history: {e}"))?
        } else {
            Library::default()
        };
        let client = reqwest::Client::builder()
            .user_agent("PaperWorkshopBrowser/0.1")
            .connect_timeout(Duration::from_secs(30))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| e.to_string())?;
        let manager = Self {
            inner: Mutex::new(Inner {
                library,
                password: saved_password()?,
                tasks: vec![],
                working: false,
            }),
            storage,
            client,
        };
        manager.reconcile()?;
        Ok(manager)
    }

    fn persist(&self, library: &Library) -> Result<(), String> {
        let mut temporary = tempfile::NamedTempFile::new_in(self.storage.parent().unwrap())
            .map_err(|e| e.to_string())?;
        temporary
            .write_all(&serde_json::to_vec_pretty(library).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        temporary.as_file().sync_all().map_err(|e| e.to_string())?;
        temporary
            .persist(&self.storage)
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // Each installed folder carries its own receipt. This recovers an install
    // if the app exits between the final rename and the history-file write.
    fn reconcile(&self) -> Result<(), String> {
        let mut inner = self.inner.lock().unwrap();
        let Some(root) = inner.library.folder.clone() else {
            return Ok(());
        };
        if !root.is_dir() {
            return Ok(());
        }
        for entry in fs::read_dir(&root).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            if !entry.file_type().map_err(|e| e.to_string())?.is_dir() {
                continue;
            }
            let receipt = entry.path().join(".paper-download.json");
            let Ok(data) = fs::read(receipt) else {
                continue;
            };
            if let Ok(mut record) = serde_json::from_slice::<Record>(&data) {
                record.folder = entry.path();
                inner
                    .library
                    .records
                    .retain(|old| old.item.publishedfileid != record.item.publishedfileid);
                inner.library.records.push(record);
            }
        }
        self.persist(&inner.library)
    }

    fn snapshot(&self) -> Snapshot {
        let inner = self.inner.lock().unwrap();
        manager_snapshot_locked(&inner)
    }

    fn update(&self, id: &str, update: impl FnOnce(&mut Progress)) {
        let mut inner = self.inner.lock().unwrap();
        if let Some(task) = inner
            .tasks
            .iter_mut()
            .find(|task| task.progress.item.publishedfileid == id)
        {
            update(&mut task.progress);
        }
    }

    async fn run(self: Arc<Self>) {
        loop {
            let next = {
                let mut inner = self.inner.lock().unwrap();
                if let Some(task) = inner
                    .tasks
                    .iter_mut()
                    .find(|task| task.progress.stage == "queued")
                {
                    task.progress.stage = "cloud".into();
                    task.progress.message = "Submitting to the cloud queue…".into();
                    Some((
                        task.progress.item.clone(),
                        task.root.clone(),
                        task.password.clone(),
                    ))
                } else {
                    inner.working = false;
                    None
                }
            };
            let Some((item, root, password)) = next else {
                return;
            };
            let id = item.publishedfileid.clone();
            if let Err(error) = self.process(item, root, password).await {
                self.update(&id, |progress| {
                    progress.stage = "failed".into();
                    progress.message = error;
                });
            }
        }
    }

    async fn process(
        self: &Arc<Self>,
        item: Item,
        root: PathBuf,
        password: String,
    ) -> Result<(), String> {
        let source = format!(
            "https://steamcommunity.com/sharedfiles/filedetails/?id={}",
            item.publishedfileid
        );
        let response = self
            .client
            .post(format!("{SERVICE}/api/jobs"))
            .bearer_auth(&password)
            .json(&serde_json::json!({"url": source, "app_id": 0}))
            .timeout(Duration::from_secs(45))
            .send()
            .await
            .map_err(|_| "Could not reach the download service.".to_string())?;
        let response = api_response(response).await?;
        let job_id = response
            .pointer("/job/id")
            .or_else(|| response.get("id"))
            .and_then(|v| v.as_str())
            .map(String::from);
        let cloud = self
            .wait_for_job(&item.publishedfileid, job_id.as_deref(), &password)
            .await?;
        let url = cloud
            .download_url
            .ok_or("The service completed the job without a download link.")?;
        validate_download_url(&url)?;

        // Stage inside the destination filesystem, allowing an atomic rename.
        let staging = tempfile::Builder::new()
            .prefix(".paper-download-")
            .tempdir_in(&root)
            .map_err(|e| format!("Could not create a download folder: {e}"))?;
        let zip_path = staging.path().join("download.zip");
        self.update(&item.publishedfileid, |p| {
            p.stage = "local".into();
            p.cloud_progress = 100.0;
            p.message = "Downloading ZIP to this computer…".into();
        });
        let response = self
            .client
            .get(&url)
            .timeout(Duration::from_secs(60 * 60))
            .send()
            .await
            .map_err(|_| {
                "The local download could not start. Retry to request a fresh link.".to_string()
            })?;
        if !response.status().is_success() {
            return Err(format!(
                "The ZIP download returned HTTP {}. Retry to request a fresh link.",
                response.status().as_u16()
            ));
        }
        let expected = response.content_length();
        self.update(&item.publishedfileid, |p| {
            p.total = expected.or(cloud.archive_bytes)
        });
        let mut response = response;
        let mut file = tokio::fs::File::create(&zip_path)
            .await
            .map_err(|e| e.to_string())?;
        let mut received = 0u64;
        let mut last_update = Instant::now();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "ZIP download was interrupted. Retry the download.".to_string())?
        {
            file.write_all(&chunk)
                .await
                .map_err(|e| format!("Could not write the ZIP: {e}"))?;
            received += chunk.len() as u64;
            if last_update.elapsed() >= Duration::from_millis(150) {
                self.update(&item.publishedfileid, |p| p.received = received);
                last_update = Instant::now();
            }
        }
        file.flush().await.map_err(|e| e.to_string())?;
        file.sync_all().await.map_err(|e| e.to_string())?;
        drop(file);
        if expected.is_some_and(|total| total != received) {
            return Err("The downloaded ZIP is incomplete. Retry the download.".into());
        }
        self.update(&item.publishedfileid, |p| {
            p.received = received;
            p.total = Some(received);
            p.stage = "extracting".into();
            p.message = "Extracting wallpaper…".into();
        });
        let manager = Arc::clone(self);
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            let folder = extract_zip(&zip_path, staging.path())?;
            let name = folder.file_name().ok_or("The archive has no wallpaper folder.")?;
            let destination = root.join(name);
            if destination.exists() {
                return Err("A folder with this name already exists. Choose another destination or move the existing folder before retrying.".into());
            }
            let record = Record {
                item: item.clone(),
                folder: destination.clone(),
                completed_at: SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs(),
            };
            let receipt = serde_json::to_vec_pretty(&record).map_err(|e| e.to_string())?;
            fs::write(folder.join(".paper-download.json"), receipt).map_err(|e| e.to_string())?;
            fs::rename(&folder, &destination)
                .map_err(|e| format!("Could not install the wallpaper folder: {e}"))?;
            // Keep the extracted receipt even if persisting the central index fails.
            let result = {
                let mut inner = manager.inner.lock().unwrap();
                inner.library.records.retain(|old| {
                    old.item.publishedfileid != item.publishedfileid
                });
                inner.library.records.push(record);
                manager.persist(&inner.library)
            };
            let cleanup = fs::remove_file(&zip_path);
            let message = if result.is_err() {
                "Installed. History will recover from the wallpaper receipt on restart."
            } else if cleanup.is_err() {
                "Installed. Temporary ZIP cleanup will be retried when this job finishes."
            } else {
                "Installed and ZIP removed."
            };
            manager.update(&item.publishedfileid, |progress| {
                progress.stage = "completed".into();
                progress.message = message.into();
                progress.folder = Some(destination);
            });
            drop(staging);
            Ok(())
        }).await.map_err(|e| format!("Extraction task stopped: {e}"))?
    }

    async fn wait_for_job(
        &self,
        id: &str,
        job_id: Option<&str>,
        password: &str,
    ) -> Result<CloudJob, String> {
        let mut failures = 0;
        loop {
            // Sleep after every response, including failed ones. No overlapping polls.
            tokio::time::sleep(POLL_INTERVAL).await;
            let response = self
                .client
                .get(format!("{SERVICE}/api/jobs"))
                .bearer_auth(password)
                .timeout(Duration::from_secs(45))
                .send()
                .await;
            let data = match response {
                Ok(response) => api_response(response).await,
                Err(_) => Err("Could not check cloud progress.".into()),
            };
            let data = match data {
                Ok(data) => {
                    failures = 0;
                    data
                }
                Err(error) => {
                    failures += 1;
                    if failures >= 3 {
                        return Err(error);
                    }
                    self.update(id, |p| {
                        p.message = "Cloud connection interrupted. Retrying in five seconds…".into()
                    });
                    continue;
                }
            };
            let jobs: Vec<CloudJob> = serde_json::from_value(
                data.get("jobs")
                    .cloned()
                    .ok_or("The service returned an unexpected job list.")?,
            )
            .map_err(|_| "The service returned an unexpected job format.".to_string())?;
            let job = jobs.into_iter().find(|job| {
                job.workshop_id == id && job_id.map(|expected| job.id == expected).unwrap_or(true)
            });
            let Some(job) = job else {
                return Err(
                    "The cloud job is no longer in the service queue. Retry to submit it again."
                        .into(),
                );
            };
            if job.app_id != 0 && job.app_id != 431960 {
                return Err("The service returned a job for a different application.".into());
            }
            self.update(id, |p| {
                p.cloud_progress = job.progress.clamp(0.0, 100.0);
                p.message = job.message.clone().unwrap_or_else(|| job.status.clone());
            });
            if let Some(error) = &job.error {
                return Err(error.clone());
            }
            match job.status.as_str() {
                "ready" => {
                    if job.app_id != 431960 {
                        return Err(
                            "The service has not identified this as a Wallpaper Engine item."
                                .into(),
                        );
                    }
                    return Ok(job);
                }
                "failed" | "error" | "expired" | "cancelled" => {
                    return Err(job
                        .message
                        .unwrap_or_else(|| format!("Cloud job {}.", job.status)))
                }
                _ => {}
            }
        }
    }
}

#[derive(Deserialize)]
struct CloudJob {
    id: String,
    workshop_id: String,
    app_id: u64,
    status: String,
    #[serde(default)]
    progress: f64,
    message: Option<String>,
    error: Option<String>,
    download_url: Option<String>,
    archive_bytes: Option<u64>,
}

async fn api_response(response: reqwest::Response) -> Result<serde_json::Value, String> {
    let status = response.status();
    let value: serde_json::Value = response
        .json()
        .await
        .map_err(|_| "The service returned an unreadable response.".to_string())?;
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return Err("The download service rejected the password. Update it in Settings.".into());
    }
    if status.as_u16() == 429 {
        return Err("The download service is busy. Wait before retrying.".into());
    }
    if !status.is_success() {
        return Err(value
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("The download service returned an error.")
            .to_string());
    }
    Ok(value)
}

fn validate_download_url(value: &str) -> Result<(), String> {
    let url = reqwest::Url::parse(value).map_err(|_| "Invalid download URL.".to_string())?;
    if url.scheme() != "https"
        || url.host_str() != Some("workshop.insane.software")
        || !url.path().starts_with("/download/")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some_and(|port| port != 443)
    {
        return Err("The service returned an unexpected download location.".into());
    }
    Ok(())
}

pub fn resolve_folder(selected: &Path) -> Result<PathBuf, String> {
    let selected = selected
        .canonicalize()
        .map_err(|e| format!("Could not open that folder: {e}"))?;
    if !selected.is_dir() {
        return Err("Choose a folder.".into());
    }
    let name = selected
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    let destination = if name == "myprojects" {
        selected
    } else if name == "projects" {
        selected.join("myprojects")
    } else if selected.join("projects").is_dir() || name == "wallpaper_engine" {
        selected.join("projects").join("myprojects")
    } else {
        selected
    };
    fs::create_dir_all(&destination)
        .map_err(|e| format!("Could not create the download folder: {e}"))?;
    let probe = tempfile::NamedTempFile::new_in(&destination)
        .map_err(|e| format!("That folder is not writable: {e}"))?;
    drop(probe);
    Ok(destination)
}

fn extract_zip(zip_path: &Path, staging: &Path) -> Result<PathBuf, String> {
    let file = fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Invalid ZIP archive: {e}"))?;
    let output = staging.join("extracted");
    fs::create_dir(&output).map_err(|e| e.to_string())?;
    let mut top = HashSet::new();
    let mut names = HashSet::new();
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|e| e.to_string())?;
        let path = entry
            .enclosed_name()
            .ok_or("ZIP contains an unsafe path.")?
            .to_path_buf();
        if path.as_os_str().is_empty() {
            continue;
        }
        if entry
            .unix_mode()
            .is_some_and(|mode| mode & 0o170000 == 0o120000)
        {
            return Err("ZIP contains a symbolic link.".into());
        }
        for component in path.components() {
            let Component::Normal(name) = component else {
                return Err("ZIP contains an unsafe path.".into());
            };
            let name = name.to_string_lossy();
            let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
            if name.contains([':', '\\'])
                || name.ends_with(['.', ' '])
                || name.chars().any(|c| c.is_control())
                || [
                    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6",
                    "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7",
                    "LPT8", "LPT9",
                ]
                .contains(&stem.as_str())
            {
                return Err("ZIP contains a filename Windows cannot safely extract.".into());
            }
        }
        top.insert(path.components().next().unwrap().as_os_str().to_os_string());
        let target = output.join(&path);
        if entry.is_dir() {
            fs::create_dir_all(&target).map_err(|e| e.to_string())?;
            continue;
        }
        if !names.insert(path.to_string_lossy().to_lowercase()) {
            return Err("ZIP contains duplicate filenames.".into());
        }
        fs::create_dir_all(target.parent().unwrap()).map_err(|e| e.to_string())?;
        let mut file = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&target)
            .map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut file).map_err(|e| format!("ZIP extraction failed: {e}"))?;
    }
    if top.len() != 1 {
        return Err("Expected a ZIP containing one wallpaper folder.".into());
    }
    let folder = output.join(top.into_iter().next().unwrap());
    if !folder.is_dir() {
        return Err("Expected a wallpaper folder inside the ZIP.".into());
    }
    Ok(folder)
}

#[tauri::command]
pub fn download_snapshot(manager: State<'_, Arc<Downloads>>) -> Snapshot {
    manager.snapshot()
}

#[tauri::command]
pub async fn choose_download_folder(app: AppHandle) -> Result<Option<String>, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |path| {
        let _ = send.send(path);
    });
    let path = receive
        .await
        .map_err(|_| "Folder picker closed unexpectedly.".to_string())?;
    path.map(|path| {
        path.into_path()
            .map(|path| path.to_string_lossy().to_string())
            .map_err(|e| e.to_string())
    })
    .transpose()
}

#[tauri::command]
pub async fn save_download_settings(
    manager: State<'_, Arc<Downloads>>,
    folder: String,
    password: Option<String>,
) -> Result<Snapshot, String> {
    let manager = Arc::clone(&manager);
    tauri::async_runtime::spawn_blocking(move || {
        let folder = resolve_folder(Path::new(&folder))?;
        {
            let mut inner = manager.inner.lock().unwrap();
            let mut library = inner.library.clone();
            library.folder = Some(folder);
            manager.persist(&library)?;
            inner.library = library;
            if let Some(password) = password {
                let password = password.trim();
                if !password.is_empty() {
                    service_credential()?
                        .set_password(password)
                        .map_err(|e| format!("Could not save service password: {e}"))?;
                    inner.password = password.to_string();
                }
            }
        }
        manager.reconcile()?;
        Ok(manager.snapshot())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn queue_download(manager: State<'_, Arc<Downloads>>, item: Item) -> Result<Snapshot, String> {
    if item.publishedfileid.is_empty()
        || item.publishedfileid.len() > 20
        || !item.publishedfileid.bytes().all(|b| b.is_ascii_digit())
    {
        return Err("Invalid Workshop ID.".into());
    }
    let start = {
        let mut inner = manager.inner.lock().unwrap();
        let root = inner
            .library
            .folder
            .clone()
            .ok_or("Choose a download folder in Settings first.")?;
        if inner.password.is_empty() {
            return Err("Enter the download service password in Settings first.".into());
        }
        if !root.is_dir() {
            return Err("The configured download folder is missing. Update it in Settings.".into());
        }
        if inner.library.records.iter().any(|record| {
            record.item.publishedfileid == item.publishedfileid && record.folder.is_dir()
        }) {
            return Ok(manager_snapshot_locked(&inner));
        }
        if inner.tasks.iter().any(|task| {
            task.progress.item.publishedfileid == item.publishedfileid
                && !["failed", "completed"].contains(&task.progress.stage.as_str())
        }) {
            return Ok(manager_snapshot_locked(&inner));
        }
        inner
            .tasks
            .retain(|task| task.progress.item.publishedfileid != item.publishedfileid);
        let password = inner.password.clone();
        inner.tasks.push(Task {
            progress: Progress {
                item,
                stage: "queued".into(),
                message: "Waiting for the previous download…".into(),
                cloud_progress: 0.0,
                received: 0,
                total: None,
                folder: None,
            },
            password,
            root,
        });
        let start = !inner.working;
        inner.working = true;
        start
    };
    if start {
        tauri::async_runtime::spawn(Arc::clone(&manager).run());
    }
    Ok(manager.snapshot())
}

fn manager_snapshot_locked(inner: &Inner) -> Snapshot {
    Snapshot {
        folder: inner.library.folder.clone(),
        has_password: !inner.password.is_empty(),
        jobs: inner
            .tasks
            .iter()
            .map(|task| task.progress.clone())
            .collect(),
        records: inner
            .library
            .records
            .iter()
            .filter(|record| record.folder.is_dir())
            .cloned()
            .collect(),
    }
}

#[tauri::command]
pub fn open_download_folder(manager: State<'_, Arc<Downloads>>, id: String) -> Result<(), String> {
    let inner = manager.inner.lock().unwrap();
    let record = inner
        .library
        .records
        .iter()
        .find(|record| record.item.publishedfileid == id)
        .ok_or("Download record not found.")?;
    if !record.folder.is_dir() {
        return Err("The downloaded folder no longer exists.".into());
    }
    open::that(&record.folder).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn resolves_wallpaper_engine_root_and_projects() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("wallpaper_engine");
        fs::create_dir_all(root.join("projects")).unwrap();
        let expected = root.canonicalize().unwrap().join("projects/myprojects");
        assert_eq!(resolve_folder(&root).unwrap(), expected);
        assert_eq!(resolve_folder(&root.join("projects")).unwrap(), expected);
        assert_eq!(
            resolve_folder(&expected).unwrap(),
            expected.canonicalize().unwrap()
        );
    }
    #[test]
    fn extracts_one_folder_and_rejects_traversal() {
        for (name, valid) in [
            ("wallpaper/project.json", true),
            ("../escape.txt", false),
            ("wallpaper/CON.txt", false),
            ("wallpaper/C:bad.txt", false),
        ] {
            let temp = tempfile::tempdir().unwrap();
            let path = temp.path().join("test.zip");
            let mut zip = zip::ZipWriter::new(fs::File::create(&path).unwrap());
            zip.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(b"{}").unwrap();
            zip.finish().unwrap();
            assert_eq!(extract_zip(&path, temp.path()).is_ok(), valid, "{name}");
        }
    }
    #[test]
    fn download_links_stay_on_service() {
        assert!(
            validate_download_url("https://workshop.insane.software/download/abc?token=test")
                .is_ok()
        );
        assert!(validate_download_url("http://workshop.insane.software/download/abc").is_err());
        assert!(validate_download_url("https://example.com/download/abc").is_err());
        assert!(validate_download_url("https://workshop.insane.software/api/jobs").is_err());
    }
}
