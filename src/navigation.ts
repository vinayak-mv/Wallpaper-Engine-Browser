type Page = 'browse' | 'downloads' | 'settings';
let current = 'trend';
const positions = new Map<string, number>();
const history: string[] = [];
let returnTo: (view: string) => void;
let leave: () => void;

export function setupNavigation(onLeave: () => void, onBack: (view: string) => void) {
  leave = onLeave;
  returnTo = onBack;
  document.querySelector('.header-navigation')!.innerHTML = '<button id="go-back" class="button" hidden aria-label="Back to previous page">← Back</button>';
  document.querySelector<HTMLButtonElement>('#go-back')!.onclick = () => {
    const view = history.pop();
    if (view) { returning = true; returnTo(view); returning = false; }
  };
}
let returning = false;
export function activeView() { return current; }
export function navigationState() {
  positions.set(current, document.querySelector('main')!.scrollTop);
  return { current, positions: Object.fromEntries(positions) };
}
export function restoreNavigation(value: { current?: string; positions?: Record<string, number> }) {
  if (value.current && ['trend', 'mostrecent', 'totaluniquesubscribers', 'toprated', 'saved', 'downloads', 'settings'].includes(value.current)) current = value.current;
  for (const [view, position] of Object.entries(value.positions || {})) {
    if (Number.isFinite(position) && position >= 0) positions.set(view, position);
  }
}
export function restorePosition() {
  document.querySelector('main')!.scrollTo({ top: positions.get(current) || 0, behavior: 'instant' });
}
export function navigate(view: string, page: Page) {
  if (view !== current) {
    leave();
    positions.set(current, document.querySelector('main')!.scrollTop);
    if (!returning) history.push(current);
    current = view;
  }
  for (const name of ['browse', 'downloads', 'settings']) {
    document.querySelector<HTMLElement>(`#${name}-page`)!.hidden = name !== page;
  }
  document.querySelectorAll<HTMLElement>('.nav').forEach(button => {
    const selected = button.dataset.view === view || button.id === `${view}-nav`;
    button.classList.toggle('active', selected);
    if (selected) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  document.querySelector<HTMLButtonElement>('#go-back')!.hidden = history.length === 0;
  document.querySelector<HTMLFormElement>('#search-form')!.hidden = page !== 'browse';
  document.querySelector<HTMLButtonElement>('#refresh')!.hidden = page !== 'browse';
  restorePosition();
}
