#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod downloads;
mod preferences;
mod workshop;

use std::sync::Arc;
use std::time::Duration;
use tauri::Manager;

#[tauri::command]
async fn browse_workshop(
    client: tauri::State<'_, reqwest::Client>,
    query: workshop::BrowseQuery,
) -> Result<workshop::Listing, String> {
    let url = workshop::browse_url(&query)?;
    let response =
        client.get(url).send().await.map_err(|_| {
            "Could not reach Steam. Check your connection and try again.".to_string()
        })?;
    if response.status().as_u16() == 429 {
        return Err("Steam is limiting requests. Wait a moment before trying again.".into());
    }
    let response = response.error_for_status().map_err(|error| {
        format!(
            "Steam returned an error: {}",
            error.status().map(|s| s.as_u16()).unwrap_or(0)
        )
    })?;
    let html = response
        .text()
        .await
        .map_err(|_| "Steam's response could not be read.".to_string())?;
    workshop::parse_listing(&html)
}

#[tauri::command]
fn open_workshop(id: String) -> Result<(), String> {
    if id.is_empty() || id.len() > 20 || !id.bytes().all(|c| c.is_ascii_digit()) {
        return Err("Invalid Workshop ID.".into());
    }
    open::that(format!(
        "https://steamcommunity.com/sharedfiles/filedetails/?id={id}"
    ))
    .map_err(|_| "Could not open your web browser.".into())
}

fn main() {
    let client = reqwest::Client::builder()
        .user_agent("PaperWorkshopBrowser/0.1 (public Workshop listing)")
        .timeout(Duration::from_secs(30))
        .build()
        .expect("HTTP client initialization failed");
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(client)
        .setup(|app| {
            app.manage(
                preferences::PreferencesStore::new(app.handle()).map_err(std::io::Error::other)?,
            );
            app.manage(Arc::new(
                downloads::Downloads::new(app.handle()).map_err(std::io::Error::other)?,
            ));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            browse_workshop,
            open_workshop,
            preferences::load_preferences,
            preferences::save_preferences,
            downloads::download_snapshot,
            downloads::choose_download_folder,
            downloads::save_download_settings,
            downloads::queue_download,
            downloads::open_download_folder
        ])
        .run(tauri::generate_context!())
        .expect("Could not start Paper");
}
