import { invoke, isTauri } from '@tauri-apps/api/core';

interface Preferences {
  version: number;
  favorites: unknown[];
  theme: 'dark' | 'light';
  browsing: unknown;
}
let preferences: Preferences;
let ready = false;
let writes: Promise<void> = Promise.resolve();

export function storageError(error: unknown) {
  let notice = document.querySelector<HTMLElement>('#storage-error');
  if (!notice) {
    notice = document.createElement('div');
    notice.id = 'storage-error';
    notice.className = 'download-notice';
    notice.setAttribute('role', 'alert');
    document.body.append(notice);
  }
  notice.textContent = `Paper couldn’t save your data. ${String(error)}`;
  notice.hidden = false;
}

async function write(value: Preferences) {
  if (isTauri()) await invoke('save_preferences', { preferences: value });
  else localStorage.setItem('paper-preview-preferences', JSON.stringify(value));
}

export async function loadPreferences(): Promise<Preferences> {
  const stored = isTauri()
    ? await invoke<Preferences | null>('load_preferences')
    : JSON.parse(localStorage.getItem('paper-preview-preferences') || 'null') as Preferences | null;
  if (stored) preferences = stored;
  else {
    // Only remove legacy data after its native replacement is durably saved.
    const legacy: unknown = JSON.parse(localStorage.getItem('paper-saved') || '[]');
    preferences = {
      version: 1,
      favorites: Array.isArray(legacy) ? legacy : [],
      theme: localStorage.getItem('paper-theme') === 'light' ? 'light' : 'dark',
      browsing: null,
    };
    await write(preferences);
    localStorage.removeItem('paper-saved');
    localStorage.removeItem('paper-theme');
  }
  ready = true;
  return preferences;
}

export function savePreferences(patch: Partial<Omit<Preferences, 'version'>>) {
  const captured = structuredClone(patch);
  const next = writes.then(async () => {
    if (!ready) throw new Error('Preferences could not be loaded. Existing files have been preserved.');
    const updated = { ...preferences, ...captured };
    await write(updated);
    preferences = updated;
    const notice = document.querySelector<HTMLElement>('#storage-error');
    if (notice) notice.hidden = true;
  });
  writes = next.catch(() => {});
  return next;
}
