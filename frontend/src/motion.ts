export type MotionMode = 'legacy' | 'fluid';

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

export function remapWindow(progress: number, start: number, duration: number): number {
  if (duration <= 0) return progress >= start ? 1 : 0;
  return clamp01((progress - start) / duration);
}

const CRITICAL_OMEGA = 7.5;
const CRITICAL_NORM = 1 - (1 + CRITICAL_OMEGA) * Math.exp(-CRITICAL_OMEGA);

/** Critically-damped spring step response (zero overshoot, ~0.45s settle at u=1). */
export function springStep(u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  return (1 - (1 + CRITICAL_OMEGA * u) * Math.exp(-CRITICAL_OMEGA * u)) / CRITICAL_NORM;
}

export function motionMode(): MotionMode {
  if (typeof document === 'undefined') return 'fluid';
  return document.documentElement.dataset.motion === 'legacy' ? 'legacy' : 'fluid';
}

export function reducedMotion(): boolean {
  return typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

const easingCache = new Map<string, string>();

export function readEasing(varName: string, fallback: string): string {
  let value = easingCache.get(varName);
  if (value !== undefined) return value;
  value = window.getComputedStyle(document.documentElement).getPropertyValue(varName).trim()
    || fallback;
  easingCache.set(varName, value);
  return value;
}

/** WAAPI with a cubic-bezier fallback for engines without linear() easings. */
export function runAnim(
  el: HTMLElement,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
  fallbackEasing = 'cubic-bezier(0.22, 1, 0.36, 1)'
): Animation | null {
  if (typeof el.animate !== 'function') return null;
  try {
    return el.animate(keyframes, options);
  } catch {
    return el.animate(keyframes, { ...options, easing: fallbackEasing });
  }
}

const pillTimers = new WeakMap<HTMLElement, number>();

function cancelPillFlight(pill: HTMLElement): void {
  const timer = pillTimers.get(pill);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    pillTimers.delete(pill);
  }
  pill.style.transition = '';
  pill.style.transform = '';
  pill.style.willChange = '';
  pill.style.transformOrigin = '';
}

/**
 * Fluid indicator placement: snap the pill's layout rect to the target, then
 * fly it from its previous visual rect with a spring transform. Returns false
 * when the caller should use the legacy left/width placement instead.
 */
export function placePillFluid(
  pill: HTMLElement,
  left: number,
  width: number,
  instant: boolean
): boolean {
  if (instant) {
    cancelPillFlight(pill);
    return false;
  }
  if (width <= 0 || motionMode() !== 'fluid' || reducedMotion()) return false;
  if (!pill.style.width || pill.style.width === '0px') return false;

  const parent = pill.offsetParent as HTMLElement | null;
  if (!parent) return false;
  const parentRect = parent.getBoundingClientRect();
  const prevRect = pill.getBoundingClientRect();
  const prevLeft = prevRect.left - parentRect.left;
  const prevWidth = prevRect.width;
  if (prevWidth <= 0) return false;

  const timer = pillTimers.get(pill);
  if (timer !== undefined) window.clearTimeout(timer);

  pill.style.transition = 'none';
  pill.style.left = `${left}px`;
  pill.style.width = `${width}px`;

  if (Math.abs(prevLeft - left) < 1 && Math.abs(prevWidth - width) < 1) {
    cancelPillFlight(pill);
    return true;
  }

  pill.style.transformOrigin = 'left center';
  pill.style.transform =
    `translate3d(${prevLeft - left}px, 0, 0) scaleX(${prevWidth / width})`;
  pill.style.willChange = 'transform';
  void pill.offsetHeight;
  pill.style.transition = 'transform .42s var(--spring-hero)';
  pill.style.transform = 'translate3d(0px, 0px, 0px) scaleX(1)';

  const cleanup = window.setTimeout(() => cancelPillFlight(pill), 460);
  pillTimers.set(pill, cleanup);
  return true;
}
