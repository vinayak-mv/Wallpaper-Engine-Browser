const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const running = new Map<HTMLElement, Animation>();
const root = document.documentElement;
root.dataset.input = 'keyboard';

function finishAnimations() {
  for (const animation of [...running.values()]) animation.finish();
}

document.addEventListener('pointerdown', () => { root.dataset.input = 'pointer'; }, true);
document.addEventListener('keydown', () => {
  root.dataset.input = 'keyboard';
  finishAnimations();
}, true);
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) finishAnimations();
});

export function canAnimate(): boolean {
  return !reducedMotion.matches && root.dataset.input === 'pointer';
}

// Keep surfaces mounted through their exit. A reversed transition starts at
// the current rendered frame, so rapid open/close actions never jump.
export function animateSurface(
  element: HTMLElement,
  opening: boolean,
  wasVisible: boolean,
  durationToken: '--duration-panel' | '--duration-dialog',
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
    duration: parseFloat(getComputedStyle(root).getPropertyValue(durationToken)),
    easing: getComputedStyle(root).getPropertyValue('--ease-out').trim(),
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
  running.get(element)?.cancel();
  running.delete(element);
  if (!canAnimate()) return;
  const animation = element.animate([{ opacity: .65 }, { opacity: 1 }], {
    duration: parseFloat(getComputedStyle(root).getPropertyValue('--duration-fast')),
    easing: getComputedStyle(root).getPropertyValue('--ease-out').trim(),
  });
  running.set(element, animation);
  animation.onfinish = () => {
    if (running.get(element) === animation) running.delete(element);
  };
}
