import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { icon } from './icons';

export function setupTitlebar() {
  const titlebar = document.createElement('div');
  titlebar.className = 'titlebar';
  titlebar.innerHTML = `
    <div class="titlebar-drag" data-tauri-drag-region>
      <span class="titlebar-mark" aria-hidden="true"></span>
      <span class="titlebar-name">Paper</span>
      <span class="titlebar-divider" aria-hidden="true">/</span>
      <span class="titlebar-caption">Wallpaper Engine Workshop</span>
    </div>
    <div class="window-controls" role="group" aria-label="Window controls">
      <button class="window-control" id="window-minimize" aria-label="Minimize window" title="Minimize" disabled>${icon('minimize')}</button>
      <button class="window-control" id="window-maximize" aria-label="Maximize window" title="Maximize" disabled>${icon('maximize')}</button>
      <button class="window-control window-close" id="window-close" aria-label="Close window" title="Close" disabled>${icon('close')}</button>
    </div>
    <span class="sr-only" role="status" id="window-error"></span>`;
  document.body.prepend(titlebar);

  // The browser preview renders the chrome without invoking native APIs.
  if (!isTauri() || document.documentElement.dataset.preview === 'true') {
    titlebar.dataset.preview = 'true';
    titlebar.querySelectorAll<HTMLButtonElement>('button').forEach(button => {
      button.title = 'Window controls are available in the desktop app';
    });
    return;
  }

  const appWindow = getCurrentWindow();
  const maximize = titlebar.querySelector<HTMLButtonElement>('#window-maximize')!;
  const error = titlebar.querySelector<HTMLElement>('#window-error')!;
  const reportError = (reason: unknown) => {
    error.textContent = `Window action failed. ${String(reason)}`;
    console.error('Window action failed', reason);
  };
  async function syncMaximized() {
    const maximized = await appWindow.isMaximized();
    maximize.innerHTML = icon(maximized ? 'restore' : 'maximize');
    maximize.setAttribute('aria-label', maximized ? 'Restore window' : 'Maximize window');
    maximize.title = maximized ? 'Restore' : 'Maximize';
  }
  titlebar.querySelectorAll<HTMLButtonElement>('button').forEach(button => { button.disabled = false; });
  titlebar.querySelector<HTMLButtonElement>('#window-minimize')!.onclick = () => {
    void appWindow.minimize().catch(reportError);
  };
  maximize.onclick = () => {
    void appWindow.toggleMaximize().then(syncMaximized).catch(reportError);
  };
  titlebar.querySelector<HTMLButtonElement>('#window-close')!.onclick = () => {
    void appWindow.close().catch(reportError);
  };
  void syncMaximized().catch(reportError);
  void appWindow.onResized(() => { void syncMaximized().catch(reportError); }).catch(reportError);
  void appWindow.isFocused().then(focused => {
    titlebar.classList.toggle('is-unfocused', !focused);
  }).catch(reportError);
  void appWindow.onFocusChanged(({ payload: focused }) => {
    titlebar.classList.toggle('is-unfocused', !focused);
  }).catch(reportError);
}
