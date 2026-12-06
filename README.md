# Paper

A Windows Wallpaper Engine Workshop listing browser built with Rust, Tauri 2, TypeScript, and Vite. The interface follows the supplied Materialgram HTML reference's warm graphite palette and sidebar/catalog layout.

Search public Workshop listings, sort by trend, newest, subscribers, or rating, filter by type, genre, resolution, and features, inspect creator thumbnails and metadata, bookmark items locally, and open an item on Steam. Browsing uses Steam's public HTML and needs no Steam login or API key.

## Download a Windows build

Push this project to a GitHub repository on `main` or `master`. Under **Actions → Build Windows app**, select a run and download **Paper-Windows-x64** from its artifacts. The workflow also supports **Run workflow**, pull requests, and version tags. The artifact contains an NSIS installer and a standalone executable. These builds are unsigned. Windows needs WebView2, which the installer can install when missing.

## Development

Use Node.js 22, Rust stable, and Tauri's Windows prerequisites, including Microsoft C++ Build Tools and WebView2.

```sh
npm ci
npm run tauri dev
```

`npm run build` checks TypeScript and builds the frontend. `cargo test --manifest-path src-tauri/Cargo.toml` runs parser tests. Opening the Vite page in a regular browser displays the interface with a desktop-app status message because Steam requests run in Rust.

## Steam integration

Rust fetches `https://steamcommunity.com/workshop/browse/` for app 431960, sends search and filters as URL parameters, and reads listing data from Steam's `valve-ssr-data` script. A regression fixture contains two real listing records captured on December 6, 2026. Steam controls public visibility, moderation, and content filtering. Saved items are local bookmarks independent of Steam favorites.

The public page format can change. Unexpected markup, HTTP failures, and rate limits produce a retryable error. This version shows creator thumbnails. Access to wallpaper downloads and rendering is outside this version's listing functionality.
