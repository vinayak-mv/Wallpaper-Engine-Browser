<p align="center">
  <img src="src-tauri/icons/icon.png" width="72" height="72" alt="Paper logo">
</p>

<h1 align="center">paper.</h1>

<p align="center">
  Browse the Wallpaper Engine Workshop. Find your next desktop.
</p>

<p align="center">
  <strong>Windows</strong> &nbsp;·&nbsp; Rust + Tauri &nbsp;·&nbsp; Dark & light themes
</p>

<p align="center">
  <a href="https://github.com/vinayak-mv/Wallpaper-Engine-Browser/releases/latest"><strong>Download Paper ↗</strong></a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://github.com/vinayak-mv/Wallpaper-Engine-Browser/issues">Report an issue</a>
</p>

![Paper in light mode, showing Workshop search results for Spider-Verse wallpapers](screenshots/home-light.png)

<details>
<summary><strong>More screenshots</strong></summary>

**Your favorites, in dark mode**

![Saved wallpapers in Paper's dark theme](screenshots/saved-dark.png)

**Wallpaper details at a glance**

![Wallpaper details drawer with thumbnail, tags, file size, and download button](screenshots/wallpaper-info-light.png)

</details>

---

## Find something worth keeping

- **Explore the Workshop.** Discover trending wallpapers, new uploads, and community favorites.
- **Narrow it down.** Search and filter by type, genre, resolution, and features.
- **Save your favorites.** Keep a collection that stays with you across restarts.
- **Pick up where you left off.** Return to the same page, filters, and scroll position.
- **Download in the background.** Follow progress while you browse. Paper extracts the files for you.
- **Make it yours.** Switch between dark and light themes.

## Get started

1. Download the **Windows x64 installer** or **standalone executable** from [Releases](https://github.com/vinayak-mv/Wallpaper-Engine-Browser/releases/latest).
2. Open Paper and start browsing. No Steam login is needed to browse.
3. To download wallpapers, open **Settings**, choose your destination, and enter the download service password.

Select your Wallpaper Engine folder and Paper finds `projects\myprojects` automatically. Your password is remembered securely in Windows Credential Manager.

Paper displays creator-uploaded thumbnails. Downloading uses [workshop.insane.software](https://workshop.insane.software/) and requires its password.

<details>
<summary><strong>Build it yourself</strong></summary>

Use Node.js 22, Rust, and the Windows C++ Build Tools. WebView2 is required to run the app.

```sh
git clone https://github.com/vinayak-mv/Wallpaper-Engine-Browser.git
cd Wallpaper-Engine-Browser
npm ci
npm run tauri dev
```

</details>

## Contributing

Found a bug or have an idea? [Open an issue](https://github.com/vinayak-mv/Wallpaper-Engine-Browser/issues). Fixes and improvements are welcome through pull requests.

---

<p align="center">
  An independent project. Not affiliated with Steam or Wallpaper Engine.
</p>
