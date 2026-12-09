# Paper

A Windows Wallpaper Engine Workshop listing browser built with Rust, Tauri 2, TypeScript, and Vite. The interface follows the supplied Materialgram HTML reference's warm graphite palette and sidebar/catalog layout.

Search public Workshop listings, sort by trend, newest, subscribers, or rating, filter by type, genre, resolution, and features, inspect creator thumbnails and metadata, bookmark items locally, and open an item on Steam. Browsing uses Steam's public HTML and needs no Steam login or API key.

## Download a Windows build

Push this project to a GitHub repository on `main` or `master`. Under **Actions → Build Windows app**, select a run and download **Paper-Windows-x64** from its artifacts. The workflow also supports **Run workflow**, pull requests, and version tags. The artifact contains an NSIS installer and a standalone executable. These builds are unsigned. Windows needs WebView2, which the installer can install when missing.

Published installers and standalone executables are available on the repository's Releases page. To publish a version, align the versions in `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`, add `.github/release-notes/vVERSION.md`, and push the matching `vVERSION` tag. After validation, tests, and the Windows build pass, the workflow uploads both executables and `SHA256SUMS.txt`, then publishes the release. It keeps the release as a draft until all files have uploaded.

## Development

Use Node.js 22, Rust stable, and Tauri's Windows prerequisites, including Microsoft C++ Build Tools and WebView2.

```sh
npm ci
npm run tauri dev
```

`npm run build` checks TypeScript and builds the frontend. `cargo test --manifest-path src-tauri/Cargo.toml` runs the Workshop parser, folder-resolution, ZIP-extraction, and preference recovery tests. Opening the Vite page in a regular browser displays the interface with a desktop-app status message because Steam requests run in Rust.

## Local data

Paper stores favorites, appearance, the last selected tab, per-tab page/search/filter settings, and scroll positions in `%APPDATA%\io.paper.workshopbrowser\preferences.json`. It uses a versioned format, serializes updates, writes a temporary file and syncs it before replacement, and keeps the previous valid generation as `preferences.json.bak`. If the main file is damaged, Paper restores the backup. If neither file can be read, both are preserved and the app reports the problem instead of overwriting them with empty preferences.

Favorites are confirmed only after saving succeeds. Browsing preferences autosave after activity settles and flush before the desktop window closes. Existing `paper-saved` and `paper-theme` WebView preferences migrate automatically on first launch; legacy keys are removed only after the replacement file is saved. Browser previews use separate browser storage and do not share desktop data.

Download folder preferences and installed-item records remain in `library.json` in the same app data directory. The service password remains in Windows Credential Manager. Copy the JSON files together to back up favorites, preferences, and download history; the password must be entered separately on another Windows account or computer.

## Steam integration

Rust fetches `https://steamcommunity.com/workshop/browse/` for app 431960, sends search and filters as URL parameters, and reads listing data from Steam's `valve-ssr-data` script. A regression fixture contains two real listing records captured on December 6, 2026. Steam controls public visibility, moderation, and content filtering. Saved items are local bookmarks independent of Steam favorites.

The public page format can change. Unexpected markup, HTTP failures, and rate limits produce a retryable error. This version shows creator thumbnails.

## Downloads

Open Settings, choose a destination, and enter the password for `workshop.insane.software`. Selecting a Wallpaper Engine root resolves to `projects\myprojects`. Selecting `projects` resolves to its `myprojects` subfolder, and selecting `myprojects` uses that folder directly. Other folders are used as custom destinations. The resolved destination appears after saving.

The service password is saved in Windows Credential Manager and restored when Paper starts. Leaving the password field empty keeps the saved password. Folder preferences and completed-download metadata persist in the app data directory. The password is entered by the user and is never bundled with the app.

Downloads run sequentially in the background without changing the current page or closing wallpaper details. The Rust worker submits a cloud job, polls the service with at least five seconds between requests, streams the completed ZIP to a temporary directory inside the destination, and extracts its single wallpaper folder. Wallpaper details and the Downloads page show one progress bar, with service preparation covering 0–50% and the local transfer covering 50–99%. Completion reaches 100% after extraction. The UI reads progress from Rust without polling the service itself.

Extraction stages files before installing the folder, rejects unsafe ZIP paths and symbolic links, and leaves existing destination folders untouched. Successful downloads remove their ZIP. Each installed folder receives a `.paper-download.json` receipt, which allows completed downloads to be recovered into the local library after a restart. In-progress jobs are session-only and can be started again if the app closes. The app does not launch downloaded wallpaper code.
