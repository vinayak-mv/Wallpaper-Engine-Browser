import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import './style.css';
import { icon } from './icons';
import { animateSurface, revealResults, animateFeedback, revealChip, canAnimate } from './motion';
import { setupTitlebar } from './titlebar';
import { setupDownloads } from './downloads';
import { activeView, navigate, restorePosition, setupNavigation, navigationState, restoreNavigation } from './navigation';
import { loadPreferences, savePreferences, storageError } from './preferences';

interface Item {
  publishedfileid: string; title: string; preview_url: string; creator: string;
  subscriptions: number; total_votes: number; star_rating: number;
  file_size: string; time_updated: number; tags: { tag: string }[];
}
interface Listing { results: Item[]; total_count: number; total_pages: number }
const app = document.querySelector<HTMLDivElement>('#app')!;
const types = ['Scene', 'Video', 'Web', 'Application'];
const genres = ['Abstract', 'Animal', 'Anime', 'CGI', 'Cyberpunk', 'Fantasy', 'Game', 'Landscape', 'Nature', 'Pixel art', 'Relaxing', 'Sci-Fi', 'Technology'];
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const number = (n: number) => new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const safeImage = (url: string) => { try { return new URL(url).protocol === 'https:' ? url : ''; } catch { return ''; } };
let items: Item[] = [];
let request = 0;
let page = 1;
let totalPages = 0;
let search = '';
let sort = 'trend';
let savedView = false;
const tags = new Set<string>();
interface BrowseState { page: number; search: string; sort: string; tags: string[]; listing: Listing | null }
const browseStates = new Map<string, BrowseState>();
let listing: Listing | null = null;
let saved: Item[] = [];
app.inert = true;

app.innerHTML = `
<a class="skip-link" href="#results">Skip to wallpapers</a>
<aside class="sidebar">
  <button class="brand" aria-label="Paper home"><span class="brand-mark" aria-hidden="true"></span>paper<span class="brand-dot">.</span></button>
  <span class="section-label">Browse</span>
  <nav aria-label="Browse"><button class="nav active" data-view="trend" aria-current="page">${icon('compass')}<span>Discover</span></button><button class="nav" data-view="mostrecent">${icon('clock')}<span>Recently added</span></button><button class="nav" data-view="totaluniquesubscribers">${icon('trend')}<span>Most subscribed</span></button><button class="nav" data-view="toprated">${icon('star')}<span>Top rated</span></button></nav>
  <span class="section-label">Library</span><button class="nav" data-view="saved">${icon('heart')}<span>Saved wallpapers</span><small id="saved-count">${saved.length}</small></button>
  <button class="nav" id="downloads-nav" aria-label="Downloads">${icon('download')}<span>Downloads</span><small id="download-count">0</small></button>
  <button class="nav" id="settings-nav" aria-label="Settings">${icon('settings')}<span>Settings</span></button>
  <div class="sidebar-bottom"><div class="source"><span class="status-dot"></span><div>Steam Workshop<small>Wallpaper Engine</small></div></div><button id="theme" class="theme-button" aria-label="Toggle color theme">${icon('sun')}<span>Switch appearance</span></button></div>
</aside>
<main>
  <header><div class="header-navigation"></div><form id="search-form" role="search">${icon('search')}<input id="search" aria-label="Search Workshop" placeholder="Search wallpapers…" maxlength="200"><kbd>Ctrl K</kbd><button class="search-submit" type="submit" aria-label="Search wallpapers">${icon('right')}</button></form><button id="refresh" class="icon-button" title="Refresh listing" aria-label="Refresh listing">${icon('refresh')}</button></header>
  <div id="browse-page">
  <div class="page-heading"><div class="heading-copy"><p class="eyebrow">Wallpaper Engine Workshop</p><h1 id="heading">Discover wallpapers<span class="brand-dot">.</span></h1><p id="subtitle">Browse wallpapers from the Steam community.</p></div><button id="featured" class="feature" hidden aria-label="View wallpaper details"></button></div>
  <div class="catalog"><aside id="filter-panel" class="filters" aria-label="Workshop filters" hidden><div class="filter-heading">Refine your search<button id="reset" class="text-button">Reset filters</button></div>
    <fieldset><legend>Wallpaper type</legend><div class="type-grid">${types.map(t => `<label class="type"><input type="checkbox" value="${t}" data-filter><span>${t}</span></label>`).join('')}</div></fieldset>
    <fieldset><legend>Genre</legend><select id="genre" aria-label="Genre"><option value="">All genres</option>${genres.map(g => `<option>${g}</option>`).join('')}</select></fieldset>
    <fieldset><legend>Resolution</legend><select id="resolution" aria-label="Resolution"><option value="">Any resolution</option><option>1920 x 1080</option><option>2560 x 1440</option><option>3840 x 2160</option><option>Dynamic resolution</option></select></fieldset>
    <fieldset><legend>Features</legend><label class="check"><input type="checkbox" value="Audio responsive" data-filter> Audio responsive</label><label class="check"><input type="checkbox" value="Customizable" data-filter> Customizable</label><label class="check"><input type="checkbox" value="Approved" data-filter> Approved</label></fieldset>
  </aside><section id="results" class="results" aria-label="Workshop results" tabindex="-1"><div class="toolbar"><span id="count" role="status" aria-live="polite">Connecting to Steam…</span><div class="toolbar-actions"><button id="filters-toggle" class="button" aria-expanded="false" aria-controls="filter-panel">${icon('filter')}<span>Filters</span><span id="filter-count" hidden></span></button><label class="sort-label">Sort by<select id="sort" aria-label="Sort wallpapers"><option value="trend">Trending this week</option><option value="mostrecent">Newest first</option><option value="totaluniquesubscribers">Most subscribed</option><option value="toprated">Top rated</option></select></label></div></div><div id="chips" aria-label="Active filters"></div><div id="feedback" role="status" aria-live="polite"></div><div id="grid" class="grid"></div><nav class="pagination" aria-label="Wallpaper pages"><button id="previous" class="button">${icon('left')} Previous</button><div id="page" class="page-links"></div><button id="next" class="button">Next ${icon('right')}</button><div class="pagination-details"><span id="page-summary" role="status"></span><form id="page-jump" class="page-jump"><label for="jump-page">Go to page</label><input id="jump-page" type="number" min="1" max="1000" required aria-label="Go to page"><button class="button" type="submit">Go</button></form></div></nav><footer class="catalog-footer">Thumbnails and item information from Steam Workshop.</footer></section></div>
  </div>
</main>
<dialog id="detail" aria-label="Wallpaper details"><div class="detail-top"><span>Wallpaper details</span><button id="close" class="icon-button" aria-label="Close details">${icon('close')}</button></div><div id="detail-content"></div></dialog>`;
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const dialog = $<HTMLDialogElement>('#detail');
setupTitlebar();
const downloadUI = setupDownloads(id => items.find(item => item.publishedfileid === id), () => {
  setFiltersOpen(false);
});
setupNavigation(() => { rememberBrowse(); scheduleBrowsingSave(); }, view => {
  if (view === 'downloads' || view === 'settings') downloadUI.openPage(view);
  else switchBrowse(view);
});
const isSaved = (id: string) => saved.some(i => i.publishedfileid === id);
document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(button => {
  button.setAttribute('aria-label', button.querySelector('span')!.textContent!);
});

function renderCards(list: Item[]) {
  $('#grid').innerHTML = list.map(item => {
    const type = item.tags.find(t => types.includes(t.tag))?.tag || 'Wallpaper';
    const resolution = item.tags.find(t => /\d+ x \d+/.test(t.tag))?.tag;
    return `<article class="card"><button class="card-open" data-id="${escape(item.publishedfileid)}" aria-label="View details for ${escape(item.title)}"><div class="thumbnail"><span class="image-fallback">${icon('image')}<span>Thumbnail unavailable</span></span><img loading="lazy" referrerpolicy="no-referrer" src="${escape(safeImage(item.preview_url))}" alt=""><span class="pill">${escape(type)}</span><span class="view-hint">View wallpaper ${icon('arrow')}</span></div><div class="card-body"><h2 title="${escape(item.title)}">${escape(item.title)}</h2><div class="card-meta"><span>${icon('people')}${number(item.subscriptions)}<span class="sr-only"> subscribers</span></span>${resolution ? `<span class="resolution">${escape(resolution)}</span>` : ''}<span class="rating" aria-label="${item.star_rating > 0 ? item.star_rating + ' stars' : 'Unrated'}">${icon('star')}${item.star_rating > 0 ? item.star_rating : '—'}</span></div></div></button><button class="save ${isSaved(item.publishedfileid) ? 'saved' : ''}" data-save="${escape(item.publishedfileid)}" aria-label="${isSaved(item.publishedfileid) ? 'Unsave' : 'Save'} ${escape(item.title)}" aria-pressed="${isSaved(item.publishedfileid)}">${icon('heart')}</button></article>`;
  }).join('');
  $('#saved-count').textContent = String(saved.length);
  $('#grid').querySelectorAll<HTMLImageElement>('img').forEach(image => {
    image.addEventListener('error', () => image.classList.add('failed'), { once: true });
    if (image.complete && image.naturalWidth === 0) image.classList.add('failed');
  });
  downloadUI.decorateCards();
}

function renderFeatured(item?: Item) {
  const feature = $('#featured');
  feature.hidden = !item || savedView || Boolean(search) || tags.size > 0;
  $('.page-heading').classList.toggle('has-feature', !feature.hidden);
  if (feature.hidden || !item) return;
  feature.dataset.id = item.publishedfileid;
  feature.setAttribute('aria-label', `View details for ${item.title}`);
  const type = item.tags.find(tag => types.includes(tag.tag))?.tag || 'Wallpaper';
  feature.innerHTML = `<img src="${escape(safeImage(item.preview_url))}" alt="" referrerpolicy="no-referrer"><span class="feature-type">${escape(type)}</span><span class="feature-info"><span class="feature-title">${escape(item.title)}</span><span class="feature-meta">${number(item.subscriptions)} subscribers<span>View wallpaper ${icon('arrow')}</span></span></span>`;
  feature.querySelector('img')?.addEventListener('error', () => {
    feature.hidden = true;
    $('.page-heading').classList.remove('has-feature');
  }, { once: true });
}
$('#featured').onclick = () => {
  const id = $('#featured').dataset.id;
  if (id) showDetail(id);
};

function showMessage(symbol: string, title: string, message: string) {
  $('#feedback').innerHTML = `<div class="feedback-icon">${icon(symbol)}</div><h2>${escape(title)}</h2><p>${escape(message)}</p>`;
}

function renderChips() {
  const previous = new Set([...$('#chips').querySelectorAll<HTMLElement>('[data-remove-tag]')].map(chip => chip.dataset.removeTag));
  $('#chips').innerHTML = [...tags].map(tag => `<button class="chip" data-remove-tag="${escape(tag)}" aria-label="Remove ${escape(tag)} filter">${escape(tag)}${icon('close')}</button>`).join('');
  $('#chips').querySelectorAll<HTMLElement>('[data-remove-tag]').forEach(chip => {
    if (!previous.has(chip.dataset.removeTag)) revealChip(chip);
  });
  $('#filter-count').textContent = String(tags.size);
  $('#filter-count').hidden = tags.size === 0;
}

function renderSaved() {
  const list = saved.filter(i => i.title.toLowerCase().includes(search.toLowerCase()) && [...tags].every(t => i.tags.some(x => x.tag === t)));
  items = list;
  renderCards(list);
  revealResults($('#grid'));
  $('#count').textContent = `${list.length} saved wallpapers`;
  $('#feedback').textContent = '';
  if (!list.length) showMessage('heart', saved.length ? 'No saved wallpapers match' : 'Your collection starts here', saved.length ? 'Try another search or remove a filter.' : 'Select the heart on a wallpaper to save it for later.');
  $('.pagination').hidden = true;
}

function renderPagination() {
  const pages = new Set([1, 2, 3, 10, 20, totalPages, page - 1, page, page + 1, (Math.floor(page / 10) + 1) * 10]);
  const links = [...pages].filter(value => value >= 1 && value <= totalPages).sort((a, b) => a - b);
  let previous = 0;
  $('#page').innerHTML = links.map(value => {
    const gap = previous && value - previous > 1 ? '<span class="page-gap" aria-hidden="true">…</span>' : '';
    previous = value;
    return `${gap}<button class="page-number" data-page="${value}" aria-label="Page ${value}" ${value === page ? 'aria-current="page"' : ''}>${value}</button>`;
  }).join('');
  $('#page-summary').textContent = `Page ${page} of ${Math.max(1, totalPages)}`;
  $<HTMLInputElement>('#jump-page').max = String(Math.max(1, totalPages));
  $<HTMLInputElement>('#jump-page').value = '';
  $<HTMLButtonElement>('#previous').disabled = page <= 1;
  $<HTMLButtonElement>('#next').disabled = page >= totalPages;
  $('.pagination').hidden = !items.length;
}

function renderListing(result: Listing, animate = true) {
  items = result.results;
  totalPages = Math.min(1000, result.total_pages);
  $('#feedback').textContent = '';
  renderCards(items);
  renderFeatured(items[0]);
  if (animate) revealResults($('#grid'));
  $('#count').innerHTML = `<strong>${result.total_count.toLocaleString()}</strong> wallpapers${search ? ` matching “${escape(search)}”` : ''}`;
  if (!items.length) showMessage('search', 'No wallpapers found', 'Try another search or reset your filters.');
  renderPagination();
  $('.results').removeAttribute('aria-busy');
  $('#refresh').classList.remove('is-loading');
}

function rememberBrowse() {
  if ($('#browse-page').hidden) return;
  browseStates.set(savedView ? 'saved' : sort, { page, search, sort, tags: [...tags], listing });
}

function switchBrowse(view: string) {
  if (activeView() === view && !$('#browse-page').hidden) return;
  navigate(view, 'browse');
  const state = browseStates.get(view);
  savedView = view === 'saved';
  sort = state?.sort || (savedView ? 'trend' : view);
  page = state?.page || 1;
  search = state?.search || '';
  tags.clear();
  state?.tags.forEach(tag => tags.add(tag));
  $<HTMLInputElement>('#search').value = search;
  $<HTMLSelectElement>('#sort').value = sort;
  document.querySelectorAll<HTMLInputElement>('[data-filter]').forEach(input => { input.checked = tags.has(input.value); });
  for (const id of ['#genre', '#resolution']) {
    const select = $<HTMLSelectElement>(id);
    select.value = [...select.options].find(option => tags.has(option.value))?.value || '';
  }
  syncNav(view);
  renderChips();
  listing = state?.listing || null;
  request++;
  if (savedView) {
    $('.results').removeAttribute('aria-busy');
    $('#refresh').classList.remove('is-loading');
    renderFeatured();
    renderSaved();
    restorePosition();
  }
  else if (listing) { renderListing(listing, false); restorePosition(); }
  else void load().then(() => { if (activeView() === view) restorePosition(); });
}

async function load() {
  const version = ++request;
  listing = null;
  $('#feedback').textContent = '';
  renderChips();
  $('#featured').hidden = true;
  $('.page-heading').classList.toggle('has-feature', !savedView && !search && tags.size === 0);
  if (savedView) {
    $('.results').removeAttribute('aria-busy');
    $('#refresh').classList.remove('is-loading');
    renderSaved();
    return;
  }
  $('#grid').innerHTML = Array.from({ length: 9 }, () => '<div class="skeleton" aria-hidden="true"><div></div><span></span><small></small></div>').join('');
  $('#count').textContent = 'Loading Workshop…';
  $('.results').setAttribute('aria-busy', 'true');
  $('#refresh').classList.add('is-loading');
  $('.pagination').hidden = true;
  if (!isTauri()) {
    $('.page-heading').classList.remove('has-feature');
    $('#grid').innerHTML = '';
    $('#count').textContent = 'Desktop app required';
    showMessage('grid', 'Open Paper to browse wallpapers', 'Steam listings load in the desktop app. Launch Paper to search the Workshop and save your finds.');
    $('.results').removeAttribute('aria-busy');
    $('#refresh').classList.remove('is-loading');
    return;
  }
  try {
    const result = await invoke<Listing>('browse_workshop', { query: { search, sort, page, tags: [...tags] } });
    if (version !== request) return;
    listing = result;
    renderListing(result);
    browseStates.set(savedView ? 'saved' : sort, { page, search, sort, tags: [...tags], listing });
    scheduleBrowsingSave();
  } catch (error) {
    if (version !== request) return;
    $('.page-heading').classList.remove('has-feature');
    $('#count').textContent = 'Could not load Workshop';
    $('#grid').innerHTML = '';
    showMessage('refresh', 'Workshop couldn’t load', String(error));
    const retry = document.createElement('button');
    retry.className = 'button'; retry.textContent = 'Try again'; retry.onclick = () => void load();
    $('#feedback').append(document.createElement('br'), retry);
  } finally {
    if (version === request) {
      $('.results').removeAttribute('aria-busy');
      $('#refresh').classList.remove('is-loading');
    }
  }
}

let savingFavorite = false;
async function toggleSaved(id: string) {
  if (savingFavorite) return;
  const item = items.find(i => i.publishedfileid === id);
  if (!item) return;
  const next = isSaved(id) ? saved.filter(i => i.publishedfileid !== id) : [...saved, item];
  savingFavorite = true;
  try { await savePreferences({ favorites: next }); saved = next; }
  catch (error) { storageError(error); return; }
  finally { savingFavorite = false; }
  if (savedView) {
    // Removed bookmarks must also disappear from this filtered collection.
    const index = items.findIndex(item => item.publishedfileid === id);
    renderSaved();
    const remaining = $('#grid').querySelectorAll<HTMLButtonElement>('[data-save]');
    remaining[Math.min(index, remaining.length - 1)]?.focus({ preventScroll: true });
  } else {
    const button = $('#grid').querySelector<HTMLButtonElement>(`[data-save="${CSS.escape(id)}"]`);
    const active = isSaved(id);
    button?.classList.toggle('saved', active);
    button?.setAttribute('aria-pressed', String(active));
    button?.setAttribute('aria-label', `${active ? 'Unsave' : 'Save'} ${item.title}`);
    const heart = button?.querySelector('.icon');
    if (heart) animateFeedback(heart);
    $('#saved-count').textContent = String(saved.length);
  }
  animateFeedback($('#saved-count'));
}

function showDetail(id: string) {
  const item = items.find(i => i.publishedfileid === id);
  if (!item) return;
  const date = item.time_updated ? new Date(item.time_updated * 1000).toLocaleDateString() : 'Unknown';
  $('#detail-content').innerHTML = `<img class="detail-image" referrerpolicy="no-referrer" src="${escape(safeImage(item.preview_url))}" alt="${escape(item.title)}"><div class="detail-body"><h2>${escape(item.title)}</h2><p class="muted">Workshop ID ${escape(id)}</p><div class="stats"><div><small>Subscribers</small><b>${number(item.subscriptions)}</b></div><div><small>Votes</small><b>${number(item.total_votes)}</b></div><div><small>Size</small><b>${(Number(item.file_size || 0) / 1048576).toFixed(1)} MB</b></div></div><div class="tags">${item.tags.map(t => `<span>${escape(t.tag)}</span>`).join('')}</div><p class="muted">Updated ${escape(date)}</p><button id="open-steam" class="primary">Open in Steam Workshop ${icon('arrow')}</button><p id="open-error" role="status"></p></div>`;
  $('#open-steam').onclick = async () => { try { await invoke('open_workshop', { id }); } catch (error) { $('#open-error').textContent = String(error); } };
  downloadUI.decorateDetail(id);
  const wasVisible = dialog.open;
  dialog.inert = false;
  dialog.removeAttribute('data-closing');
  if (!dialog.open) dialog.showModal();
  animateSurface(dialog, true, wasVisible, '--duration-dialog', () => dialog.close());
}

function closeDetail() {
  if (!dialog.open || dialog.hasAttribute('data-closing')) return;
  dialog.inert = true;
  dialog.setAttribute('data-closing', '');
  animateSurface(dialog, false, true, '--duration-exit', () => {
    dialog.close();
    dialog.inert = false;
    dialog.removeAttribute('data-closing');
  });
}

$('#grid').addEventListener('click', event => {
  const target = event.target as HTMLElement;
  const save = target.closest<HTMLElement>('[data-save]');
  if (save) { toggleSaved(save.dataset.save!); return; }
  const card = target.closest<HTMLElement>('[data-id]');
  if (card) showDetail(card.dataset.id!);
});
$('#close').onclick = closeDetail;
dialog.addEventListener('cancel', event => {
  event.preventDefault();
  closeDetail();
});
dialog.addEventListener('click', e => { if (e.target === dialog) { const r = dialog.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeDetail(); } });
$('#search-form').onsubmit = e => { e.preventDefault(); search = $<HTMLInputElement>('#search').value.trim(); page = 1; void load(); };
$('#sort').onchange = () => switchBrowse($<HTMLSelectElement>('#sort').value);
function syncNav(view: string) {
  document.querySelectorAll<HTMLElement>('[data-view]').forEach(b => {
    b.classList.toggle('active', b.dataset.view === view);
    if (b.dataset.view === view) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $('#heading').textContent = view === 'saved' ? 'Saved wallpapers' : ({ trend: 'Discover wallpapers', mostrecent: 'Recently added', totaluniquesubscribers: 'Most subscribed', toprated: 'Top rated' }[view] || 'Workshop');
  $('#subtitle').textContent = view === 'saved' ? 'Your bookmarks, stored on this device.' : 'Browse wallpapers from the Steam community.';
  $<HTMLSelectElement>('#sort').disabled = view === 'saved';
}
document.querySelectorAll<HTMLElement>('[data-view]').forEach(b => b.onclick = () => {
  switchBrowse(b.dataset.view!);
});
$('.brand').onclick = e => { e.preventDefault(); document.querySelector<HTMLButtonElement>('[data-view="trend"]')!.click(); };
function applyFilters() {
  tags.clear();
  document.querySelectorAll<HTMLInputElement>('[data-filter]:checked').forEach(i => tags.add(i.value));
  for (const id of ['#genre', '#resolution']) { const value = $<HTMLSelectElement>(id).value; if (value) tags.add(value); }
  page = 1; void load();
}
$('.filters').onchange = applyFilters;
$('#reset').onclick = () => { document.querySelectorAll<HTMLInputElement>('[data-filter]').forEach(i => i.checked = false); for (const id of ['#genre', '#resolution']) $<HTMLSelectElement>(id).value = ''; applyFilters(); };
let filtersOpen = false;
function setFiltersOpen(open: boolean) {
  if (open === filtersOpen) return;
  filtersOpen = open;
  const panel = $('.filters');
  const wasVisible = !panel.hidden;
  panel.hidden = false;
  panel.inert = !open;
  $('#filters-toggle').setAttribute('aria-expanded', String(open));
  // Anchor the scale to the button even when the filter panel changes width.
  const trigger = $('#filters-toggle').getBoundingClientRect();
  const bounds = panel.getBoundingClientRect();
  panel.style.transformOrigin = `${trigger.left + trigger.width / 2 - bounds.left}px 0px`;
  animateSurface(panel, open, wasVisible, '--duration-panel', () => { panel.hidden = true; });
  if (open) $('#reset').focus();
}
$('#filters-toggle').onclick = () => setFiltersOpen(!filtersOpen);
document.addEventListener('click', event => {
  if (!(event.target as HTMLElement).closest('.filters, #filters-toggle')) setFiltersOpen(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && filtersOpen) {
    setFiltersOpen(false);
    $('#filters-toggle').focus();
  }
});
$('#chips').onclick = event => {
  const chip = (event.target as HTMLElement).closest<HTMLElement>('[data-remove-tag]');
  if (!chip) return;
  const tag = chip.dataset.removeTag!;
  document.querySelectorAll<HTMLInputElement>('[data-filter]').forEach(input => { if (input.value === tag) input.checked = false; });
  for (const id of ['#genre', '#resolution']) { const select = $<HTMLSelectElement>(id); if (select.value === tag) select.value = ''; }
  applyFilters();
};
$('#refresh').onclick = () => void load();
function goToPage(value: number) {
  if (!Number.isInteger(value) || value < 1 || value > totalPages || value === page) return;
  page = value;
  void load();
  $('#results').scrollIntoView({ block: 'start', behavior: 'instant' });
  $('#results').focus({ preventScroll: true });
}
$('#previous').onclick = () => goToPage(page - 1);
$('#next').onclick = () => goToPage(page + 1);
$('#page').onclick = event => {
  const button = (event.target as HTMLElement).closest<HTMLElement>('[data-page]');
  if (button) goToPage(Number(button.dataset.page));
};
$('#page-jump').onsubmit = event => {
  event.preventDefault();
  goToPage(Number($<HTMLInputElement>('#jump-page').value));
};
let themeTransition: ViewTransition | undefined;
document.addEventListener('keydown', () => themeTransition?.skipTransition(), true);
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', event => {
  if (event.matches) themeTransition?.skipTransition();
});
$('#theme').onclick = () => {
  const applyTheme = () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    void savePreferences({ theme }).catch(storageError);
  };
  themeTransition?.skipTransition();
  if (canAnimate() && document.startViewTransition) {
    themeTransition = document.startViewTransition(applyTheme);
  } else applyTheme();
};
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !dialog.open) {
    e.preventDefault();
    if ($('#browse-page').hidden) {
      switchBrowse(savedView ? 'saved' : sort);
    }
    $('#search').focus();
  }
});
interface BrowsingMemory {
  current?: string;
  positions?: Record<string, number>;
  tabs?: Record<string, Omit<BrowseState, 'listing'>>;
}
let browsingTimer: ReturnType<typeof setTimeout> | undefined;
let preferencesReady = false;
function scheduleBrowsingSave() {
  if (!preferencesReady) return;
  clearTimeout(browsingTimer);
  browsingTimer = setTimeout(() => { void persistBrowsing().catch(storageError); }, 500);
}
function persistBrowsing() {
  clearTimeout(browsingTimer);
  rememberBrowse();
  const tabs = Object.fromEntries([...browseStates].map(([view, state]) => {
    const { listing: _, ...preferences } = state;
    return [view, preferences];
  }));
  return savePreferences({ browsing: { ...navigationState(), tabs } });
}
$('main').addEventListener('scroll', scheduleBrowsingSave, { passive: true });
document.addEventListener('visibilitychange', () => {
  if (document.hidden && preferencesReady) void persistBrowsing().catch(storageError);
});

async function initialize() {
  let memory: BrowsingMemory = {};
  try {
    const preferences = await loadPreferences();
    saved = preferences.favorites.filter((item): item is Item => {
      const value = item as Partial<Item> | null;
      return typeof value?.publishedfileid === 'string' && typeof value.title === 'string' && Array.isArray(value.tags);
    });
    $('#saved-count').textContent = String(saved.length);
    document.documentElement.dataset.theme = preferences.theme;
    memory = (preferences.browsing || {}) as BrowsingMemory;
    const views = ['trend', 'mostrecent', 'totaluniquesubscribers', 'toprated', 'saved'];
    for (const [view, state] of Object.entries(memory.tabs || {})) {
      if (state && views.includes(view) && views.includes(state.sort) && Number.isInteger(state.page) && state.page >= 1 && state.page <= 1000 && typeof state.search === 'string' && Array.isArray(state.tags) && state.tags.every(tag => typeof tag === 'string')) {
        browseStates.set(view, { ...state, listing: null });
      }
    }
    restoreNavigation(memory);
    preferencesReady = true;
    if (isTauri() && document.documentElement.dataset.preview !== 'true') {
      const appWindow = getCurrentWindow();
      await appWindow.onCloseRequested(async event => {
        try { await persistBrowsing(); }
        catch (error) { event.preventDefault(); storageError(error); }
      });
    }
  } catch (error) { storageError(error); }
  app.inert = false;
  const target = memory.current || 'trend';
  if (target === 'downloads' || target === 'settings') downloadUI.openPage(target);
  else if (browseStates.has(target)) {
    // Allow the initial view to restore through the normal tab path.
    $('#browse-page').hidden = true;
    switchBrowse(target);
  } else await load();
  if (activeView() === target) restorePosition();
}
void initialize();
