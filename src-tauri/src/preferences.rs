use crate::workshop::Item;
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::PathBuf, sync::Mutex};
use tauri::{Manager, State};

#[derive(Clone, Serialize, Deserialize)]
pub struct Preferences {
    version: u32,
    favorites: Vec<Item>,
    theme: String,
    #[serde(default)]
    browsing: serde_json::Value,
}

pub struct PreferencesStore {
    path: PathBuf,
    lock: Mutex<()>,
}

impl PreferencesStore {
    pub fn new(app: &tauri::AppHandle) -> Result<Self, String> {
        let directory = app.path().app_data_dir().map_err(|e| e.to_string())?;
        fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        Ok(Self {
            path: directory.join("preferences.json"),
            lock: Mutex::new(()),
        })
    }

    fn read(&self) -> Result<Option<Preferences>, String> {
        let backup = self.path.with_extension("json.bak");
        if !self.path.exists() && !backup.exists() {
            return Ok(None);
        }
        let parse = |path: &PathBuf| -> Result<Preferences, String> {
            let value: Preferences =
                serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
                    .map_err(|e| e.to_string())?;
            validate(&value)?;
            Ok(value)
        };
        match parse(&self.path) {
            Ok(value) => Ok(Some(value)),
            Err(primary) if primary.starts_with("Unsupported preferences version") => Err(primary),
            Err(primary) => {
                let recovered = parse(&backup).map_err(|backup| format!("Could not read preferences or backup. Your files were preserved. Preferences: {primary}. Backup: {backup}"))?;
                self.write_atomic(&self.path, &recovered)?;
                Ok(Some(recovered))
            }
        }
    }

    fn write_atomic(&self, path: &PathBuf, value: &Preferences) -> Result<(), String> {
        let mut temporary =
            tempfile::NamedTempFile::new_in(path.parent().unwrap()).map_err(|e| e.to_string())?;
        let data = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
        temporary.write_all(&data).map_err(|e| e.to_string())?;
        temporary.as_file().sync_all().map_err(|e| e.to_string())?;
        temporary.persist(path).map_err(|e| e.to_string())?;
        Ok(())
    }

    fn save(&self, value: &Preferences) -> Result<(), String> {
        validate(value)?;
        let previous = self.read()?;
        // Keep the last valid generation. A failed write never truncates either file.
        self.write_atomic(
            &self.path.with_extension("json.bak"),
            previous.as_ref().unwrap_or(value),
        )?;
        self.write_atomic(&self.path, value)
    }
}

fn validate(value: &Preferences) -> Result<(), String> {
    if value.version != 1 {
        return Err(
            "Unsupported preferences version. Update Paper before opening these preferences."
                .into(),
        );
    }
    if !["dark", "light"].contains(&value.theme.as_str()) {
        return Err("Invalid appearance setting.".into());
    }
    if value.favorites.iter().any(|item| {
        item.publishedfileid.is_empty()
            || item.publishedfileid.len() > 20
            || !item.publishedfileid.bytes().all(|b| b.is_ascii_digit())
    }) {
        return Err("Invalid favorite Workshop ID.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn load_preferences(
    store: State<'_, PreferencesStore>,
) -> Result<Option<Preferences>, String> {
    let _guard = store.lock.lock().map_err(|e| e.to_string())?;
    store.read()
}

#[tauri::command]
pub async fn save_preferences(
    store: State<'_, PreferencesStore>,
    preferences: Preferences,
) -> Result<(), String> {
    let _guard = store.lock.lock().map_err(|e| e.to_string())?;
    store.save(&preferences)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn preferences(theme: &str) -> Preferences {
        Preferences {
            version: 1,
            favorites: vec![serde_json::from_value(
                serde_json::json!({"publishedfileid":"3837239839", "title":"Test wallpaper"}),
            )
            .unwrap()],
            theme: theme.into(),
            browsing: serde_json::json!({"page": 20}),
        }
    }
    #[test]
    fn saves_restarts_and_recovers_previous_generation() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("preferences.json");
        let store = PreferencesStore {
            path: path.clone(),
            lock: Mutex::new(()),
        };
        assert!(store.read().unwrap().is_none());
        store.save(&preferences("light")).unwrap();
        store.save(&preferences("dark")).unwrap();
        let reopened = PreferencesStore {
            path: path.clone(),
            lock: Mutex::new(()),
        };
        assert_eq!(reopened.read().unwrap().unwrap().theme, "dark");
        assert_eq!(
            reopened.read().unwrap().unwrap().favorites[0].publishedfileid,
            "3837239839"
        );
        fs::write(&path, b"incomplete write").unwrap();
        assert_eq!(reopened.read().unwrap().unwrap().theme, "light");
        assert_eq!(reopened.read().unwrap().unwrap().browsing["page"], 20);
    }
    #[test]
    fn preserves_unrecoverable_files_and_rejects_invalid_updates() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("preferences.json");
        let store = PreferencesStore {
            path: path.clone(),
            lock: Mutex::new(()),
        };
        store.save(&preferences("dark")).unwrap();
        assert!(store.save(&preferences("invalid")).is_err());
        assert_eq!(store.read().unwrap().unwrap().theme, "dark");
        fs::write(&path, b"broken").unwrap();
        fs::write(path.with_extension("json.bak"), b"broken backup").unwrap();
        assert!(store.save(&preferences("light")).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"broken");
    }
}
