const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const running = new Map<Element, Animation>();
const root = document.documentElement;
root.dataset.input = 'initial';

function finishAnimations() {
  for (const animation of [...running.values()]) animation.finish();
}

document.addEventListener('pointerdown', () => { root.dataset.input = 'pointer'; }, true);
document.addEventListener('pointermove', () => {
  if (root.dataset.input !== 'pointer') root.dataset.input = 'pointer';
}, { passive: true });
document.addEventListener('keydown', () => {
  root.dataset.input = 'keyboard';
  finishAnimations();
}, true);
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) finishAnimations();
});

export function canAnimate(): boolean {
  return !reducedMotion.matches && root.dataset.input !== 'keyboard';
}

function durationMs(token: string): number {
  const value = getComputedStyle(root).getPropertyValue(token).trim();
  // CSS minifiers may normalize milliseconds to seconds. WAAPI accepts ms.
  return parseFloat(value) * (value.endsWith('ms') ? 1 : 1000);
}

// Keep surfaces mounted through their exit. A reversed transition starts at
// the current rendered frame, so rapid open/close actions never jump.
export function animateSurface(
  element: HTMLElement,
  opening: boolean,
  wasVisible: boolean,
  durationToken: '--duration-panel' | '--duration-dialog' | '--duration-exit',
  onHidden: () => void,
) {
  const previous = running.get(element);
  const current = previous ? getComputedStyle(element) : null;
  const opacity = current?.opacity;
  const transform = current?.transform;
  previous?.cancel();
  running.delete(element);

  if (!canAnimate() || (!opening && !wasVisible)) {
    if (!opening) onHidden();
    return;
  }

  const closed = getComputedStyle(element).getPropertyValue('--closed-transform').trim();
  const animation = element.animate([
    { opacity: opacity ?? (wasVisible ? 1 : 0), transform: transform ?? (wasVisible ? 'none' : closed) },
    { opacity: opening ? 1 : 0, transform: opening ? 'none' : closed },
  ], {
    duration: durationMs(durationToken),
    easing: getComputedStyle(element).getPropertyValue('--surface-easing').trim()
      || getComputedStyle(root).getPropertyValue('--ease-out').trim(),
    fill: 'both',
  });
  running.set(element, animation);
  animation.onfinish = () => {
    if (running.get(element) !== animation) return;
    if (!opening) onHidden();
    animation.cancel();
    running.delete(element);
  };
}

export function revealResults(element: HTMLElement) {
  if (!canAnimate()) return;
  const cards = [...element.querySelectorAll<HTMLElement>('.card')].filter(card => {
    const bounds = card.getBoundingClientRect();
    return bounds.top < innerHeight + 40 && bounds.bottom > 0;
  });
  cards.forEach((card, index) => {
    running.get(card)?.cancel();
    const animation = card.animate([
      { opacity: 0, transform: 'translateY(20px) scale(.98)' },
      { opacity: 1, transform: 'none' },
    ], {
      duration: durationMs('--duration-results'),
      delay: Math.min(index, 6) * 28,
      fill: 'both',
      easing: getComputedStyle(root).getPropertyValue('--ease-out').trim(),
    });
    running.set(card, animation);
    animation.onfinish = () => {
      if (running.get(card) !== animation) return;
      animation.cancel();
      running.delete(card);
    };
  });
}

export function animateFeedback(element: Element) {
  const previous = running.get(element);
  const current = previous ? getComputedStyle(element).transform : 'none';
  previous?.cancel();
  running.delete(element);
  if (!canAnimate()) return;
  const animation = element.animate([
    { transform: current },
    { transform: 'scale(1.25)', offset: .35 },
    { transform: 'none' },
  ], { duration: 280, easing: getComputedStyle(root).getPropertyValue('--ease-out').trim() });
  running.set(element, animation);
  animation.onfinish = () => {
    if (running.get(element) === animation) running.delete(element);
  };
}

export function revealChip(element: HTMLElement) {
  if (!canAnimate()) return;
  const animation = element.animate([
    { opacity: 0, transform: 'translateY(6px) scale(.92)' },
    { opacity: 1, transform: 'none' },
  ], { duration: 220, easing: getComputedStyle(root).getPropertyValue('--ease-out').trim() });
  running.set(element, animation);
  animation.onfinish = () => {
    if (running.get(element) === animation) running.delete(element);
  };
}
