import { invoke, isTauri } from '@tauri-apps/api/core';
import './style.css';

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
let saved: Item[] = [];
try { const value: unknown = JSON.parse(localStorage.getItem('paper-saved') || '[]'); if (Array.isArray(value)) saved = value.filter((i): i is Item => typeof i?.publishedfileid === 'string' && typeof i?.title === 'string' && Array.isArray(i?.tags)); } catch { /* A damaged preference resets to empty. */ }

app.innerHTML = `
<aside class="sidebar">
  <a class="brand" href="#" aria-label="Paper home"><span class="brand-mark">▰</span> paper<span class="brand-dot">.</span></a>
  <span class="section-label">WORKSHOP</span>
  <nav aria-label="Browse"><button class="nav active" data-view="trend">◈ <span>Discover</span></button><button class="nav" data-view="mostrecent">◷ <span>Recently added</span></button><button class="nav" data-view="totaluniquesubscribers">↗ <span>Most subscribed</span></button><button class="nav" data-view="toprated">☆ <span>Top rated</span></button></nav>
  <span class="section-label">YOUR SPACE</span><button class="nav" data-view="saved">♡ <span>Saved wallpapers</span><small id="saved-count"></small></button>
  <div class="sidebar-bottom"><span class="status-dot"></span> Steam Workshop <button id="theme" aria-label="Toggle color theme">◐</button></div>
</aside>
<main>
  <header><form id="search-form" role="search"><span aria-hidden="true">⌕</span><input id="search" aria-label="Search Workshop" placeholder="Search wallpapers…" maxlength="200"><kbd>Ctrl K</kbd><button class="primary" type="submit">Search</button></form><button id="refresh" class="icon-button" title="Refresh listing" aria-label="Refresh listing">↻</button></header>
  <div class="page-heading"><div><p class="eyebrow">WALLPAPER ENGINE</p><h1 id="heading">Discover <em>wallpapers</em></h1><p id="subtitle">Find something that feels like your desktop.</p></div><button id="filters-toggle" class="button">Filters</button></div>
  <div class="catalog"><aside class="filters" aria-label="Workshop filters"><div class="filter-heading">Filters<button id="reset" class="text-button">Reset</button></div>
    <fieldset><legend>Wallpaper type</legend><div class="type-grid">${types.map(t => `<label class="type"><input type="checkbox" value="${t}" data-filter><span>${t}</span></label>`).join('')}</div></fieldset>
    <fieldset><legend>Genre</legend><select id="genre" aria-label="Genre"><option value="">All genres</option>${genres.map(g => `<option>${g}</option>`).join('')}</select></fieldset>
    <fieldset><legend>Resolution</legend><select id="resolution" aria-label="Resolution"><option value="">Any resolution</option><option>1920 x 1080</option><option>2560 x 1440</option><option>3840 x 2160</option><option>Dynamic resolution</option></select></fieldset>
    <fieldset><legend>Features</legend><label class="check"><input type="checkbox" value="Audio responsive" data-filter> Audio responsive</label><label class="check"><input type="checkbox" value="Customizable" data-filter> Customizable</label><label class="check"><input type="checkbox" value="Approved" data-filter> Approved</label></fieldset>
    <p class="filter-note">Thumbnails and item information supplied by Steam Workshop.</p>
  </aside><section class="results" aria-label="Workshop results"><div class="toolbar"><span id="count" role="status" aria-live="polite">Connecting to Steam…</span><select id="sort" aria-label="Sort wallpapers"><option value="trend">Trending this week</option><option value="mostrecent">Newest first</option><option value="totaluniquesubscribers">Most subscribed</option><option value="toprated">Top rated</option></select></div><div id="chips"></div><div id="feedback" role="status" aria-live="polite"></div><div id="grid" class="grid"></div><div class="pagination"><button id="previous" class="button">← Previous</button><span id="page"></span><button id="next" class="button">Next →</button></div></section></div>
</main>
<dialog id="detail"><div class="detail-top"><span>WORKSHOP ITEM</span><button id="close" class="icon-button" aria-label="Close details">×</button></div><div id="detail-content"></div></dialog>`;
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const dialog = $<HTMLDialogElement>('#detail');
const isSaved = (id: string) => saved.some(i => i.publishedfileid === id);

function renderCards(list: Item[]) {
  $('#grid').innerHTML = list.map(item => {
    const type = item.tags.find(t => types.includes(t.tag))?.tag || 'Wallpaper';
    return `<article class="card"><button class="card-open" data-id="${escape(item.publishedfileid)}"><div class="thumbnail"><img loading="lazy" referrerpolicy="no-referrer" src="${escape(safeImage(item.preview_url))}" alt=""><span class="pill">${escape(type)}</span></div><div class="card-body"><h2>${escape(item.title)}</h2><div class="card-meta"><span>↗ ${number(item.subscriptions)} subscribers</span><span>${item.star_rating > 0 ? '★ ' + item.star_rating : 'Unrated'}</span></div></div></button><button class="save ${isSaved(item.publishedfileid) ? 'saved' : ''}" data-save="${escape(item.publishedfileid)}" aria-label="${isSaved(item.publishedfileid) ? 'Unsave' : 'Save'} ${escape(item.title)}" aria-pressed="${isSaved(item.publishedfileid)}">${isSaved(item.publishedfileid) ? '♥' : '♡'}</button></article>`;
  }).join('');
  $('#saved-count').textContent = String(saved.length);
}

function renderSaved() {
  const list = saved.filter(i => i.title.toLowerCase().includes(search.toLowerCase()) && [...tags].every(t => i.tags.some(x => x.tag === t)));
  items = list;
  renderCards(list);
  $('#count').textContent = `${list.length} saved wallpapers`;
  $('#feedback').textContent = list.length ? '' : 'Save a wallpaper with the heart button to find it here.';
  $('.pagination').hidden = true;
}

async function load() {
  const version = ++request;
  $('#feedback').textContent = '';
  $('#chips').textContent = [...tags].join(' · ');
  if (savedView) { $('.results').removeAttribute('aria-busy'); renderSaved(); return; }
  $('#grid').innerHTML = '';
  $('#count').textContent = 'Loading Workshop…';
  $('.results').setAttribute('aria-busy', 'true');
  $('.pagination').hidden = true;
  if (!isTauri()) {
    $('#count').textContent = 'Desktop app required';
    $('#feedback').textContent = 'Open the Paper desktop app to fetch listings from Steam. This browser view only displays the interface.';
    $('.results').removeAttribute('aria-busy');
    return;
  }
  try {
    const result = await invoke<Listing>('browse_workshop', { query: { search, sort, page, tags: [...tags] } });
    if (version !== request) return;
    items = result.results;
    totalPages = Math.min(1000, result.total_pages);
    renderCards(items);
    $('#count').textContent = `${result.total_count.toLocaleString()} results`;
    $('#feedback').textContent = items.length ? '' : 'No wallpapers found. Try another search or reset your filters.';
    $('#page').textContent = `Page ${page} of ${Math.max(1, totalPages)}`;
    $<HTMLButtonElement>('#previous').disabled = page <= 1;
    $<HTMLButtonElement>('#next').disabled = page >= totalPages;
    $('.pagination').hidden = !items.length;
  } catch (error) {
    if (version !== request) return;
    $('#count').textContent = 'Could not load Workshop';
    $('#feedback').textContent = String(error);
    const retry = document.createElement('button');
    retry.className = 'button'; retry.textContent = 'Try again'; retry.onclick = () => void load();
    $('#feedback').append(document.createElement('br'), retry);
  } finally {
    if (version === request) $('.results').removeAttribute('aria-busy');
  }
}

function toggleSaved(id: string) {
  const item = items.find(i => i.publishedfileid === id);
  if (!item) return;
  saved = isSaved(id) ? saved.filter(i => i.publishedfileid !== id) : [...saved, item];
  try { localStorage.setItem('paper-saved', JSON.stringify(saved)); } catch { $('#feedback').textContent = 'Your saved items could not be stored on this device.'; }
  if (savedView) renderSaved(); else renderCards(items);
}

function showDetail(id: string) {
  const item = items.find(i => i.publishedfileid === id);
  if (!item) return;
  const date = item.time_updated ? new Date(item.time_updated * 1000).toLocaleDateString() : 'Unknown';
  $('#detail-content').innerHTML = `<img class="detail-image" referrerpolicy="no-referrer" src="${escape(safeImage(item.preview_url))}" alt="${escape(item.title)}"><div class="detail-body"><h2>${escape(item.title)}</h2><p class="muted">Workshop ID ${escape(id)}</p><div class="stats"><div><small>Subscribers</small><b>${number(item.subscriptions)}</b></div><div><small>Votes</small><b>${number(item.total_votes)}</b></div><div><small>Size</small><b>${(Number(item.file_size || 0) / 1048576).toFixed(1)} MB</b></div></div><div class="tags">${item.tags.map(t => `<span>${escape(t.tag)}</span>`).join('')}</div><p class="muted">Updated ${escape(date)}</p><button id="open-steam" class="primary">Open in Steam Workshop ↗</button><p id="open-error" role="status"></p></div>`;
  $('#open-steam').onclick = async () => { try { await invoke('open_workshop', { id }); } catch (error) { $('#open-error').textContent = String(error); } };
  dialog.showModal();
}

$('#grid').addEventListener('click', event => {
  const target = event.target as HTMLElement;
  const save = target.closest<HTMLElement>('[data-save]');
  if (save) { toggleSaved(save.dataset.save!); return; }
  const card = target.closest<HTMLElement>('[data-id]');
  if (card) showDetail(card.dataset.id!);
});
$('#close').onclick = () => dialog.close();
dialog.addEventListener('click', e => { if (e.target === dialog) { const r = dialog.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close(); } });
$('#search-form').onsubmit = e => { e.preventDefault(); search = $<HTMLInputElement>('#search').value.trim(); page = 1; void load(); };
$('#sort').onchange = () => { sort = $<HTMLSelectElement>('#sort').value; savedView = false; syncNav(sort); page = 1; void load(); };
function syncNav(view: string) {
  document.querySelectorAll<HTMLElement>('[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $('#heading').textContent = view === 'saved' ? 'Saved wallpapers' : ({ trend: 'Discover wallpapers', mostrecent: 'Recently added', totaluniquesubscribers: 'Most subscribed', toprated: 'Top rated' }[view] || 'Workshop');
  $('#subtitle').textContent = view === 'saved' ? 'Your bookmarks, stored on this device.' : 'Find something that feels like your desktop.';
  $<HTMLSelectElement>('#sort').disabled = view === 'saved';
}
document.querySelectorAll<HTMLElement>('[data-view]').forEach(b => b.onclick = () => {
  savedView = b.dataset.view === 'saved';
  if (!savedView) sort = b.dataset.view!;
  $<HTMLSelectElement>('#sort').value = sort;
  syncNav(b.dataset.view!); page = 1; void load();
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
$('#filters-toggle').onclick = () => $('.filters').classList.toggle('visible');
$('#refresh').onclick = () => void load();
$('#previous').onclick = () => { if (page > 1) { page--; void load(); } };
$('#next').onclick = () => { if (page < totalPages) { page++; void load(); } };
try { document.documentElement.dataset.theme = localStorage.getItem('paper-theme') || 'dark'; } catch { /* Default theme. */ }
$('#theme').onclick = () => { const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = theme; try { localStorage.setItem('paper-theme', theme); } catch { /* Theme still applies for this session. */ } };
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !dialog.open) { e.preventDefault(); $('#search').focus(); } });
void load();
