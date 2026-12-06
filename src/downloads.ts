import { invoke, isTauri } from '@tauri-apps/api/core';
import { icon } from './icons';

interface DownloadItem {
  publishedfileid: string;
  title: string;
  preview_url: string;
}
interface DownloadJob {
  item: DownloadItem;
  stage: string;
  message: string;
  cloud_progress: number;
  received: number;
  total: number | null;
  folder: string | null;
}
interface DownloadRecord { item: DownloadItem; folder: string; completed_at: number }
interface Snapshot {
  folder: string | null;
  has_password: boolean;
  jobs: DownloadJob[];
  records: DownloadRecord[];
}

const escape = (text: string) => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const bytes = (value: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value / 1048576) + ' MB';
const active = (job: DownloadJob) => !['completed', 'failed'].includes(job.stage);

export function setupDownloads(getItem: (id: string) => DownloadItem | undefined, onOpen: () => void) {
  let snapshot: Snapshot = { folder: null, has_password: false, jobs: [], records: [] };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let refreshing = false;
  const submitting = new Set<string>();
  let revision = 0;
  const main = document.querySelector('main')!;
  main.insertAdjacentHTML('beforeend', `
    <section id="downloads-page" class="utility-page" hidden aria-labelledby="downloads-heading">
      <div class="utility-heading"><div><p class="eyebrow">Your library</p><h1 id="downloads-heading">Downloads<span class="brand-dot">.</span></h1><p class="muted">From the cloud queue to your wallpaper folder.</p></div><button class="button" data-open-settings>${icon('settings')} Settings</button></div>
      <p id="downloads-error" class="inline-error" role="status"></p>
      <div class="section-heading"><h2>Download queue</h2><span class="muted">Cloud checks every 5 seconds</span></div>
      <div id="download-queue"></div>
      <div class="section-heading"><h2>Downloaded wallpapers</h2><span id="installed-count" class="muted"></span></div>
      <div id="download-library"></div>
    </section>
    <section id="settings-page" class="utility-page" hidden aria-labelledby="settings-heading">
      <div class="utility-heading"><div><p class="eyebrow">Preferences</p><h1 id="settings-heading">Settings<span class="brand-dot">.</span></h1><p class="muted">Choose where Paper installs your wallpapers.</p></div></div>
      <form id="download-settings" class="settings-form">
        <fieldset><legend>Download folder</legend><p class="setting-description">Select your Wallpaper Engine folder and Paper will find <code>projects\\myprojects</code>. You can also select a custom folder.</p>
          <label class="sr-only" for="download-folder">Download folder</label><div class="folder-picker"><input id="download-folder" type="text" placeholder="Choose a download folder" readonly><button id="choose-folder" type="button" class="button">${icon('folder')} Browse</button></div>
          <p id="resolved-folder" class="setting-description"></p>
        </fieldset>
        <fieldset><legend>Download service</legend><p class="setting-description">Downloads are prepared by workshop.insane.software. Enter its password to use the service.</p><label for="service-password">Service password</label><input id="service-password" type="password" autocomplete="off" placeholder="Enter service password"><p class="setting-description">The password stays in memory for this app session. It is sent only to the download service.</p></fieldset>
        <p id="settings-message" class="inline-error" role="status"></p><div><button id="save-settings" class="primary" type="submit">Save settings</button></div>
      </form>
    </section>`);
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

  function openPage(page: 'downloads' | 'settings') {
    onOpen();
    $('#browse-page').hidden = true;
    $('#downloads-page').hidden = page !== 'downloads';
    $('#settings-page').hidden = page !== 'settings';
    document.querySelectorAll<HTMLElement>('.nav').forEach(button => {
      const selected = button.id === `${page}-nav`;
      button.classList.toggle('active', selected);
      if (selected) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    if (page === 'settings') {
      $<HTMLInputElement>('#download-folder').value = snapshot.folder || '';
      $('#resolved-folder').textContent = snapshot.folder ? `Current destination · ${snapshot.folder}` : 'No download folder selected.';
      $<HTMLInputElement>('#service-password').placeholder = snapshot.has_password ? 'Password is set for this session' : 'Enter service password';
    }
    window.scrollTo({ top: 0 });
  }

  function paintButtons() {
    document.querySelectorAll<HTMLButtonElement>('[data-download-id]').forEach(button => {
      const id = button.dataset.downloadId!;
      const job = snapshot.jobs.find(job => job.item.publishedfileid === id);
      const installed = snapshot.records.some(record => record.item.publishedfileid === id);
      const busy = submitting.has(id) || Boolean(job && active(job));
      button.disabled = installed || busy;
      button.innerHTML = `${icon(installed ? 'check' : 'download')}<span>${installed ? 'Downloaded' : busy ? (job?.stage === 'queued' ? 'Queued' : 'Downloading…') : job?.stage === 'failed' ? 'Retry download' : 'Download'}</span>`;
    });
    const count = snapshot.jobs.filter(active).length;
    $('#download-count').textContent = String(count || snapshot.records.length);
  }

  function render() {
    const focused = document.activeElement as HTMLElement | null;
    const retryFocus = focused?.dataset.retryDownload;
    const folderFocus = focused?.dataset.openFolder;
    $('#download-queue').innerHTML = snapshot.jobs.length ? [...snapshot.jobs].reverse().map(job => {
      const local = job.total ? Math.min(100, job.received / job.total * 100) : 0;
      const cloud = Math.max(0, Math.min(100, job.cloud_progress));
      const localFinished = ['extracting', 'completed'].includes(job.stage);
      return `<article class="download-row"><div class="download-row-title"><h3>${escape(job.item.title)}</h3><span class="download-stage ${job.stage === 'failed' ? 'failed' : ''}">${escape(job.stage)}</span></div><p class="download-message">${escape(job.message)}</p><div class="download-progress"><div><label>Cloud preparation <span>${Math.round(cloud)}%</span></label><progress max="100" value="${cloud}" aria-label="Cloud preparation"></progress></div><div><label>Local download <span>${localFinished ? '100%' : job.total ? Math.round(local) + '%' : bytes(job.received)}</span></label><progress max="100" ${job.stage === 'local' && !job.total ? '' : `value="${localFinished ? 100 : local}"`} aria-label="Local download"></progress><small>${bytes(job.received)}${job.total ? ` / ${bytes(job.total)}` : ''}</small></div></div>${job.stage === 'failed' ? `<button class="button" data-retry-download="${escape(job.item.publishedfileid)}">Retry download</button>` : ''}</article>`;
    }).join('') : '<div class="utility-empty">Downloads you start will appear here.</div>';
    $('#installed-count').textContent = `${snapshot.records.length} installed`;
    $('#download-library').innerHTML = snapshot.records.length ? [...snapshot.records].reverse().map(record => `<article class="installed-row"><div><h3>${escape(record.item.title)}</h3><p>${escape(record.folder)}</p><small>Downloaded ${new Date(record.completed_at * 1000).toLocaleDateString()}</small></div><button class="button" data-open-folder="${escape(record.item.publishedfileid)}">${icon('folder')} Open folder</button></article>`).join('') : '<div class="utility-empty">Completed downloads will appear here after extraction.</div>';
    paintButtons();
    if (retryFocus) document.querySelector<HTMLButtonElement>(`[data-retry-download="${CSS.escape(retryFocus)}"]`)?.focus({ preventScroll: true });
    if (folderFocus) document.querySelector<HTMLButtonElement>(`[data-open-folder="${CSS.escape(folderFocus)}"]`)?.focus({ preventScroll: true });
  }

  function schedule() {
    clearTimeout(timer);
    // This reads local Rust state. Only the Rust worker polls the cloud service.
    if (snapshot.jobs.some(active)) timer = setTimeout(() => void refresh(), 600);
  }
  async function refresh() {
    if (refreshing || !isTauri()) return;
    refreshing = true;
    const version = revision;
    try {
      const result = await invoke<Snapshot>('download_snapshot');
      if (version !== revision) return;
      snapshot = result;
      render();
    } catch (error) { $('#downloads-error').textContent = String(error); }
    finally { refreshing = false; schedule(); }
  }

  async function start(id: string) {
    if (submitting.has(id)) return;
    const item = getItem(id) || snapshot.jobs.find(job => job.item.publishedfileid === id)?.item;
    if (!item) return;
    if (!snapshot.folder || !snapshot.has_password) {
      openPage('settings');
      $('#settings-message').textContent = 'Choose your download folder and enter the service password to download wallpapers.';
      return;
    }
    submitting.add(id);
    revision++;
    paintButtons();
    try {
      snapshot = await invoke<Snapshot>('queue_download', { item });
      openPage('downloads');
      render();
      schedule();
    } catch (error) { $('#downloads-error').textContent = String(error); openPage('downloads'); }
    finally { submitting.delete(id); paintButtons(); }
  }

  function decorateCards() {
    document.querySelectorAll<HTMLElement>('.card').forEach(card => {
      if (card.querySelector('[data-download-id]')) return;
      const id = card.querySelector<HTMLElement>('[data-id]')!.dataset.id!;
      card.insertAdjacentHTML('beforeend', `<button class="card-download" data-download-id="${escape(id)}"></button>`);
    });
    paintButtons();
  }
  function decorateDetail(id: string) {
    $('#open-steam').insertAdjacentHTML('beforebegin', `<button class="primary detail-download" data-download-id="${escape(id)}"></button>`);
    paintButtons();
  }
  document.addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-download-id], [data-retry-download]');
    if (button && !button.disabled) {
      // Release the modal's focus/inert state before navigating to settings/queue.
      $<HTMLDialogElement>('#detail').close();
      void start(button.dataset.downloadId || button.dataset.retryDownload!);
    }
    if ((event.target as HTMLElement).closest('[data-open-settings]')) openPage('settings');
    const open = (event.target as HTMLElement).closest<HTMLElement>('[data-open-folder]');
    if (open) void invoke('open_download_folder', { id: open.dataset.openFolder }).catch(error => { $('#downloads-error').textContent = String(error); });
  });
  $('#downloads-nav').onclick = () => { openPage('downloads'); void refresh(); };
  $('#settings-nav').onclick = () => openPage('settings');
  $('#choose-folder').onclick = async () => {
    try {
      const folder = await invoke<string | null>('choose_download_folder');
      if (folder) $<HTMLInputElement>('#download-folder').value = folder;
    } catch (error) { $('#settings-message').textContent = String(error); }
  };
  $('#download-settings').onsubmit = async event => {
    event.preventDefault();
    const button = $<HTMLButtonElement>('#save-settings');
    button.disabled = true;
    revision++;
    $('#settings-message').textContent = 'Saving…';
    try {
      const password = $<HTMLInputElement>('#service-password').value.trim();
      snapshot = await invoke<Snapshot>('save_download_settings', { folder: $<HTMLInputElement>('#download-folder').value, password: password || null });
      $<HTMLInputElement>('#service-password').value = '';
      $<HTMLInputElement>('#service-password').placeholder = snapshot.has_password ? 'Password is set for this session' : 'Enter service password';
      $<HTMLInputElement>('#download-folder').value = snapshot.folder || '';
      $('#resolved-folder').textContent = `Resolved destination · ${snapshot.folder}`;
      $('#settings-message').textContent = 'Settings saved.';
      render();
    } catch (error) { $('#settings-message').textContent = String(error); }
    finally { button.disabled = false; }
  };
  void refresh();
  return { decorateCards, decorateDetail };
}
