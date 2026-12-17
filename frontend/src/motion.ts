import { cardItems, cardRect, CARD_LIST_SELECTOR, type CardItem, type CardRect } from './seg';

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

const revealAnims = new WeakMap<HTMLElement, Animation>();

export function cancelReveal(el: HTMLElement): void {
  const animation = revealAnims.get(el);
  if (!animation) return;
  animation.cancel();
  revealAnims.delete(el);
}

export interface RevealOptions {
  x?: number;
  y?: number;
  scale?: number;
  duration?: number;
  delay?: number;
  easing?: 'spring' | 'out';
}

export function revealElement(el: HTMLElement, options: RevealOptions = {}): Animation | null {
  if (reducedMotion() || typeof el.animate !== 'function') return null;
  const previous = revealAnims.get(el);
  if (previous) previous.cancel();
  const fluid = motionMode() === 'fluid';
  const x = options.x ?? 0;
  const y = options.y ?? 4;
  const scale = options.scale ?? 1;
  const from = `translate3d(${x}px, ${y}px, 0)${scale === 1 ? '' : ` scale(${scale})`}`;
  const duration = options.duration ?? (fluid ? 320 : 150);
  const easing = fluid
    ? readEasing(
        options.easing === 'out' ? '--ease-out-panel' : '--spring-soft',
        options.easing === 'out'
          ? 'cubic-bezier(0.215, 0.61, 0.355, 1)'
          : 'cubic-bezier(0.22, 1, 0.36, 1)'
      )
    : readEasing('--ease-out', 'cubic-bezier(0.23, 1, 0.32, 1)');
  const animation = runAnim(el, [
    { opacity: '0', transform: from },
    { opacity: '1', transform: 'none' }
  ], { duration, delay: options.delay ?? 0, easing, fill: 'backwards' });
  if (animation) {
    revealAnims.set(el, animation);
    animation.onfinish = () => {
      if (revealAnims.get(el) === animation) revealAnims.delete(el);
    };
    animation.oncancel = () => {
      if (revealAnims.get(el) === animation) revealAnims.delete(el);
    };
  }
  return animation;
}

export function settleGhost(ghost: HTMLElement, target: { left: number; top: number } | null): void {
  if (!ghost.isConnected) return;
  if (reducedMotion() || motionMode() !== 'fluid' || typeof ghost.animate !== 'function') {
    ghost.remove();
    return;
  }
  ghost.classList.remove('is-picked');
  const from = ghost.getBoundingClientRect();
  ghost.style.transform = 'none';
  ghost.style.left = `${from.left}px`;
  ghost.style.top = `${from.top}px`;
  const dx = target ? target.left - from.left : 0;
  const dy = target ? target.top - from.top : 10;
  const easing = readEasing('--spring-soft', 'cubic-bezier(0.22, 1, 0.36, 1)');
  const animation = runAnim(ghost, [
    { transform: 'translate3d(0px, 0px, 0)', opacity: '1' },
    { transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.96)`, opacity: '0' }
  ], { duration: target ? 240 : 160, easing });
  if (!animation) {
    ghost.remove();
    return;
  }
  animation.onfinish = () => ghost.remove();
  animation.oncancel = () => ghost.remove();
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

export function dragRatio(startRatio: number, dx: number, travel: number): number {
  if (travel <= 0) return startRatio;
  return clamp01(startRatio + dx / travel);
}

interface SwitchGeometry {
  restW: number;
  restH: number;
  glassW: number;
  glassH: number;
  travel: number;
  trackH: number;
}

interface SwitchDrag {
  label: HTMLLabelElement;
  input: HTMLInputElement;
  thumb: HTMLElement;
  geom: SwitchGeometry;
  pointerId: number;
  startX: number;
  startRatio: number;
  ratio: number;
  moved: boolean;
}

let switchDragInstalled = false;

/** Fluid-only LiquidSwitch: pointer capture, drag ratio, glass lens + pulse. */
export function installSwitchDrag(): void {
  if (switchDragInstalled) return;
  switchDragInstalled = true;

  let drag: SwitchDrag | null = null;
  let suppressClickLabel: HTMLLabelElement | null = null;
  let suppressChange = false;
  const pulseTimers = new WeakMap<HTMLLabelElement, number>();

  const geometryOf = (label: HTMLElement): SwitchGeometry => {
    const styles = window.getComputedStyle(label);
    const num = (name: string, fallback: number): number => {
      const parsed = Number.parseFloat(styles.getPropertyValue(name));
      return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
    };
    return {
      restW: num('--w-knob', 38),
      restH: num('--h-knob', 24),
      glassW: num('--w-knob-glass', 50),
      glassH: num('--h-knob-glass', 34),
      travel: num('--w-knob-travel', 20),
      trackH: num('--h-switch', 28)
    };
  };

  const applyThumb = (
    thumb: HTMLElement,
    geom: SwitchGeometry,
    ratio: number,
    glass: boolean
  ): void => {
    const thumbW = glass ? geom.glassW : geom.restW;
    const thumbH = glass ? geom.glassH : geom.restH;
    const restLeft = 2 + ratio * geom.travel;
    const thumbLeft = restLeft - (thumbW - geom.restW) / 2;
    thumb.style.width = `${thumbW}px`;
    thumb.style.height = `${thumbH}px`;
    thumb.style.top = `${(geom.trackH - thumbH) / 2}px`;
    thumb.style.transform = `translate3d(${thumbLeft.toFixed(2)}px, 0, 0)`;
  };

  const clearThumb = (thumb: HTMLElement): void => {
    thumb.style.width = '';
    thumb.style.height = '';
    thumb.style.top = '';
    thumb.style.transform = '';
  };

  const clearPulse = (label: HTMLLabelElement, thumb: HTMLElement): void => {
    const timer = pulseTimers.get(label);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      pulseTimers.delete(label);
    }
    label.classList.remove('is-pulsing', 'is-visual-on');
    clearThumb(thumb);
  };

  const triggerPulse = (
    label: HTMLLabelElement,
    thumb: HTMLElement,
    geom: SwitchGeometry,
    on: boolean
  ): void => {
    clearPulse(label, thumb);
    label.classList.toggle('is-visual-on', on);
    label.classList.add('is-pulsing');
    applyThumb(thumb, geom, on ? 1 : 0, true);
    const timer = window.setTimeout(() => clearPulse(label, thumb), 300);
    pulseTimers.set(label, timer);
  };

  document.addEventListener('pointerdown', (event) => {
    if (motionMode() !== 'fluid' || reducedMotion() || event.button !== 0) return;
    const found = (event.target as HTMLElement).closest?.('.switch');
    if (!found || found.tagName !== 'LABEL') return;
    const label = found as HTMLLabelElement;
    const input = label.querySelector<HTMLInputElement>('input[type="checkbox"]');
    const thumb = label.querySelector<HTMLElement>('.switch__thumb');
    if (!input || !thumb || input.disabled) return;
    clearPulse(label, thumb);
    label.setPointerCapture(event.pointerId);
    const geom = geometryOf(label);
    const startRatio = input.checked ? 1 : 0;
    drag = {
      label,
      input,
      thumb,
      geom,
      pointerId: event.pointerId,
      startX: event.clientX,
      startRatio,
      ratio: startRatio,
      moved: false
    };
    label.classList.add('is-holding');
    label.classList.toggle('is-visual-on', input.checked);
    applyThumb(thumb, geom, startRatio, true);
  });

  document.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) < 3) return;
    drag.moved = true;
    drag.label.classList.add('is-dragging');
    event.preventDefault();
    drag.ratio = dragRatio(drag.startRatio, dx, drag.geom.travel);
    drag.label.classList.toggle('is-visual-on', drag.ratio >= 0.5);
    applyThumb(drag.thumb, drag.geom, drag.ratio, true);
  });

  document.addEventListener('pointerup', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const finished = drag;
    drag = null;
    if (finished.label.hasPointerCapture(event.pointerId)) {
      finished.label.releasePointerCapture(event.pointerId);
    }
    finished.label.classList.remove('is-holding', 'is-dragging');
    if (!finished.moved) {
      clearThumb(finished.thumb);
      finished.label.classList.remove('is-visual-on');
      return;
    }
    suppressClickLabel = finished.label;
    const next = finished.ratio >= 0.5;
    if (next !== finished.input.checked) {
      suppressChange = true;
      finished.input.checked = next;
      finished.input.dispatchEvent(new Event('change', { bubbles: true }));
      suppressChange = false;
    }
    triggerPulse(finished.label, finished.thumb, finished.geom, next);
  });

  document.addEventListener('pointercancel', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const cancelled = drag;
    drag = null;
    cancelled.label.classList.remove('is-holding', 'is-dragging', 'is-visual-on');
    clearThumb(cancelled.thumb);
  });

  document.addEventListener('click', (event) => {
    if (!suppressClickLabel) return;
    const label = suppressClickLabel;
    suppressClickLabel = null;
    if (label.contains(event.target as Node)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

  document.addEventListener('change', (event) => {
    if (suppressChange) {
      suppressChange = false;
      return;
    }
    if (motionMode() !== 'fluid' || reducedMotion()) return;
    const input = event.target as HTMLInputElement;
    if (input.type !== 'checkbox' || input.disabled) return;
    const label = input.closest?.('.switch') as HTMLLabelElement | null;
    const thumb = label?.querySelector<HTMLElement>('.switch__thumb');
    if (!label || !thumb) return;
    triggerPulse(label, thumb, geometryOf(label), input.checked);
  }, true);
}

export function sliderRatio(value: number, min: number, max: number): number {
  if (max <= min) return 0;
  return clamp01((value - min) / (max - min));
}

export function syncSlider(input: HTMLInputElement): void {
  const slider = input.closest<HTMLElement>('.slider');
  if (!slider) return;
  const min = input.min === '' ? 0 : Number(input.min);
  const max = input.max === '' ? 100 : Number(input.max);
  slider.style.setProperty('--slider-ratio', String(sliderRatio(Number(input.value), min, max)));
}

interface SliderDrag {
  slider: HTMLElement;
  pointerId: number;
  startX: number;
  moved: boolean;
}

let sliderDragInstalled = false;

/** Fluid-only LiquidSlider: glass lens on hold/drag over the native range input. */
export function installSliderDrag(): void {
  if (sliderDragInstalled) return;
  sliderDragInstalled = true;

  let drag: SliderDrag | null = null;

  const cancelDrag = (): void => {
    if (!drag) return;
    const cancelled = drag;
    drag = null;
    cancelled.slider.classList.remove('is-holding', 'is-dragging');
  };

  document.addEventListener('input', (event) => {
    const input = event.target as HTMLInputElement | null;
    if (!input || input.type !== 'range') return;
    syncSlider(input);
  });

  document.addEventListener('pointerdown', (event) => {
    if (motionMode() !== 'fluid' || reducedMotion() || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    const input = target?.closest<HTMLInputElement>('.slider input[type="range"]');
    if (!input || input.disabled) return;
    const slider = input.closest<HTMLElement>('.slider');
    if (!slider) return;
    syncSlider(input);
    drag = { slider, pointerId: event.pointerId, startX: event.clientX, moved: false };
    slider.classList.add('is-holding');
  });

  document.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) < 3) return;
    if (!drag.moved) {
      drag.moved = true;
      drag.slider.classList.add('is-dragging');
    }
  });

  document.addEventListener('pointerup', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const finished = drag;
    drag = null;
    finished.slider.classList.remove('is-holding', 'is-dragging');
  });

  document.addEventListener('pointercancel', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    cancelDrag();
  });

  document.addEventListener('lostpointercapture', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    cancelDrag();
  });

  window.addEventListener('blur', cancelDrag);
}

export interface SegRect {
  left: number;
  width: number;
}

export function nearestSegIndex(rects: readonly SegRect[], x: number): number {
  let best = 0;
  let bestDist = Infinity;
  rects.forEach((rect, index) => {
    const dist = Math.abs(rect.left + rect.width / 2 - x);
    if (dist < bestDist) {
      bestDist = dist;
      best = index;
    }
  });
  return best;
}

export function nearestCardIndex(rects: readonly CardRect[], x: number, y: number): number {
  let best = 0;
  let bestDist = Infinity;
  rects.forEach((rect, index) => {
    const dx = rect.left + rect.width / 2 - x;
    const dy = rect.top + rect.height / 2 - y;
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) {
      bestDist = dist;
      best = index;
    }
  });
  return best;
}

/** Interpolated pill rect for a pointer x across segment rects (centres as anchors). */
export function segPillRect(rects: readonly SegRect[], x: number): SegRect {
  const first = rects[0];
  const last = rects[rects.length - 1];
  if (!first || !last) return { left: 0, width: 0 };
  const centres = rects.map((rect) => rect.left + rect.width / 2);
  if (x <= (centres[0] ?? first.left)) return { ...first };
  if (x >= (centres[centres.length - 1] ?? last.left + last.width)) return { ...last };
  for (let i = 0; i < rects.length - 1; i += 1) {
    const from = rects[i];
    const to = rects[i + 1];
    const c0 = centres[i] ?? 0;
    const c1 = centres[i + 1] ?? c0;
    if (!from || !to || x < c0 || x > c1) continue;
    const t = c1 > c0 ? (x - c0) / (c1 - c0) : 0;
    return { left: lerp(from.left, to.left, t), width: lerp(from.width, to.width, t) };
  }
  return { ...last };
}

interface SegDrag {
  container: HTMLElement;
  indicator: HTMLElement;
  buttons: HTMLButtonElement[];
  rects: SegRect[];
  pointerId: number;
  startX: number;
  moved: boolean;
  downIndex: number;
}

let segDragInstalled = false;

/** Fluid-only draggable segmented pills: press/drag the lens, release to commit. */
export function installSegDrag(): void {
  if (segDragInstalled) return;
  segDragInstalled = true;

  let drag: SegDrag | null = null;
  let suppressClickContainer: HTMLElement | null = null;
  let suppressClickTimer = 0;
  const pulseTimers = new WeakMap<HTMLElement, number>();

  const applyLens = (indicator: HTMLElement, rect: SegRect): void => {
    indicator.style.transform = '';
    indicator.style.height = '';
    indicator.style.left = `${rect.left - 6}px`;
    indicator.style.width = `${rect.width + 12}px`;
    indicator.style.top = '-2px';
    indicator.style.bottom = '-2px';
  };

  const clearLens = (indicator: HTMLElement, rect: SegRect): void => {
    indicator.style.left = `${rect.left}px`;
    indicator.style.width = `${rect.width}px`;
    indicator.style.top = '';
    indicator.style.bottom = '';
  };

  const liveActiveRect = (container: HTMLElement, fallback: SegRect): SegRect => {
    const active = container.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    if (!active || active.offsetWidth <= 0) return fallback;
    return { left: active.offsetLeft, width: active.offsetWidth };
  };

  const pulse = (container: HTMLElement, indicator: HTMLElement, rect: SegRect): void => {
    const timer = pulseTimers.get(container);
    if (timer !== undefined) window.clearTimeout(timer);
    container.classList.remove('is-holding', 'is-dragging', 'is-pulsing');
    container.classList.add('is-pulsing');
    applyLens(indicator, rect);
    const next = window.setTimeout(() => {
      pulseTimers.delete(container);
      container.classList.remove('is-pulsing');
      clearLens(indicator, liveActiveRect(container, rect));
    }, 300);
    pulseTimers.set(container, next);
  };

  document.addEventListener('pointerdown', (event) => {
    if (motionMode() !== 'fluid' || reducedMotion() || event.button !== 0) return;
    const button = (event.target as HTMLElement).closest?.('.seg button') as HTMLElement | null;
    const container = button?.closest<HTMLElement>('.seg');
    if (!button || !container || (button as HTMLButtonElement).disabled) return;
    const indicator = container.querySelector<HTMLElement>('.seg__indicator');
    if (!indicator) return;
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('button')];
    const rects = buttons.map((item) => ({ left: item.offsetLeft, width: item.offsetWidth }));
    if (rects.some((rect) => rect.width <= 0)) return;
    const pendingPulse = pulseTimers.get(container);
    if (pendingPulse !== undefined) {
      window.clearTimeout(pendingPulse);
      pulseTimers.delete(container);
    }
    container.classList.remove('is-pulsing');
    const downIndex = buttons.findIndex((item) => item === button);
    drag = {
      container,
      indicator,
      buttons,
      rects,
      pointerId: event.pointerId,
      startX: event.clientX,
      moved: false,
      downIndex: downIndex < 0 ? 0 : downIndex
    };
    container.classList.add('is-holding');
    const activeIndex = buttons.findIndex((item) => item.getAttribute('aria-pressed') === 'true');
    const rect = rects[activeIndex] ?? rects[0];
    if (rect) applyLens(indicator, rect);
  });

  document.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) < 3) return;
    if (!drag.moved) {
      drag.moved = true;
      drag.container.setPointerCapture(drag.pointerId);
      drag.container.classList.add('is-dragging');
    }
    event.preventDefault();
    const x = event.clientX - drag.container.getBoundingClientRect().left;
    applyLens(drag.indicator, segPillRect(drag.rects, x));
  });

  document.addEventListener('pointerup', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const finished = drag;
    drag = null;
    if (finished.container.hasPointerCapture(event.pointerId)) {
      finished.container.releasePointerCapture(event.pointerId);
    }
    finished.container.classList.remove('is-holding', 'is-dragging');
    const containerRect = finished.container.getBoundingClientRect();
    const x = event.clientX - containerRect.left;
    const targetIndex = finished.moved
      ? nearestSegIndex(finished.rects, x)
      : finished.downIndex;
    const target = finished.buttons[targetIndex] ?? finished.buttons[0];
    const targetRect = finished.rects[targetIndex] ?? finished.rects[0];
    if (!target || !targetRect) return;

    if (!finished.moved) {
      if (target.getAttribute('aria-pressed') === 'true') {
        clearLens(finished.indicator, targetRect);
      } else {
        pulse(finished.container, finished.indicator, targetRect);
      }
      return;
    }

    const changed = target.getAttribute('aria-pressed') !== 'true';
    if (changed) {
      finished.buttons.forEach((item) => {
        item.setAttribute('aria-pressed', String(item === target));
      });
      pulse(finished.container, finished.indicator, targetRect);
    } else {
      clearLens(finished.indicator, liveActiveRect(finished.container, targetRect));
    }
    suppressClickContainer = finished.container;
    window.clearTimeout(suppressClickTimer);
    suppressClickTimer = window.setTimeout(() => {
      suppressClickContainer = null;
    }, 0);
    if (changed) target.click();
  });

  document.addEventListener('pointercancel', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const cancelled = drag;
    drag = null;
    cancelled.container.classList.remove('is-holding', 'is-dragging');
    const active = cancelled.buttons.findIndex(
      (item) => item.getAttribute('aria-pressed') === 'true'
    );
    const rect = cancelled.rects[active] ?? cancelled.rects[0];
    if (rect) clearLens(cancelled.indicator, rect);
  });

  document.addEventListener('click', (event) => {
    if (suppressClickContainer && event.isTrusted) {
      const container = suppressClickContainer;
      suppressClickContainer = null;
      window.clearTimeout(suppressClickTimer);
      if (container.contains(event.target as Node)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }
    if (!event.isTrusted) return;
    if (motionMode() !== 'fluid' || reducedMotion()) return;
    const button = (event.target as HTMLElement).closest?.('.seg button') as HTMLElement | null;
    const container = button?.closest<HTMLElement>('.seg');
    if (!button || !container || button.offsetWidth <= 0) return;
    if (container.classList.contains('is-pulsing')) return;
    if (button.getAttribute('aria-pressed') === 'true') return;
    const indicator = container.querySelector<HTMLElement>('.seg__indicator');
    if (!indicator) return;
    pulse(container, indicator, { left: button.offsetLeft, width: button.offsetWidth });
  }, true);
}

interface NavRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface NavDrag {
  container: HTMLElement;
  indicator: HTMLElement;
  buttons: HTMLButtonElement[];
  rects: NavRect[];
  pointerId: number;
  startY: number;
  moved: boolean;
  downIndex: number;
}

let navDragInstalled = false;

/** Fluid-only vertical liquid lens for the Settings navigation tabs. */
export function installNavDrag(): void {
  if (navDragInstalled) return;
  navDragInstalled = true;

  let drag: NavDrag | null = null;
  let suppressClickContainer: HTMLElement | null = null;
  let suppressClickTimer = 0;
  const pulseTimers = new WeakMap<HTMLElement, number>();

  const rectOf = (button: HTMLButtonElement): NavRect => ({
    left: button.offsetLeft,
    top: button.offsetTop,
    width: button.offsetWidth,
    height: button.offsetHeight
  });

  const applyLens = (indicator: HTMLElement, rect: NavRect): void => {
    indicator.style.left = `${rect.left - 6}px`;
    indicator.style.width = `${rect.width + 12}px`;
    indicator.style.top = `${rect.top - 2}px`;
    indicator.style.height = `${rect.height + 4}px`;
  };

  const clearLens = (indicator: HTMLElement, rect: NavRect): void => {
    indicator.style.left = `${rect.left}px`;
    indicator.style.width = `${rect.width}px`;
    indicator.style.top = `${rect.top}px`;
    indicator.style.height = `${rect.height}px`;
  };

  const liveActiveRect = (container: HTMLElement, fallback: NavRect): NavRect => {
    const active = container.querySelector<HTMLButtonElement>('button.is-active');
    if (!active || active.offsetHeight <= 0) return fallback;
    return rectOf(active);
  };

  const pulse = (container: HTMLElement, indicator: HTMLElement, rect: NavRect): void => {
    const timer = pulseTimers.get(container);
    if (timer !== undefined) window.clearTimeout(timer);
    container.classList.remove('is-holding', 'is-dragging', 'is-pulsing');
    container.classList.add('is-pulsing');
    applyLens(indicator, rect);
    const next = window.setTimeout(() => {
      pulseTimers.delete(container);
      container.classList.remove('is-pulsing');
      clearLens(indicator, liveActiveRect(container, rect));
    }, 300);
    pulseTimers.set(container, next);
  };

  const resetDrag = (): void => {
    if (!drag) return;
    const cancelled = drag;
    drag = null;
    cancelled.container.classList.remove('is-holding', 'is-dragging');
    const fallback = cancelled.rects[cancelled.downIndex] ?? cancelled.rects[0];
    if (fallback) clearLens(cancelled.indicator, liveActiveRect(cancelled.container, fallback));
  };

  document.addEventListener('pointerdown', (event) => {
    if (motionMode() !== 'fluid' || reducedMotion() || event.button !== 0) return;
    const button = (event.target as HTMLElement).closest?.('.settings__nav button') as HTMLButtonElement | null;
    const container = button?.closest<HTMLElement>('.settings__nav');
    if (!button || !container || button.disabled) return;
    const indicator = container.querySelector<HTMLElement>(':scope > .settings__nav-indicator');
    if (!indicator) return;
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('button')];
    const rects = buttons.map(rectOf);
    if (rects.some((rect) => rect.width <= 0 || rect.height <= 0)) return;
    const pendingPulse = pulseTimers.get(container);
    if (pendingPulse !== undefined) {
      window.clearTimeout(pendingPulse);
      pulseTimers.delete(container);
    }
    container.classList.remove('is-pulsing');
    const downIndex = buttons.findIndex((item) => item === button);
    drag = {
      container,
      indicator,
      buttons,
      rects,
      pointerId: event.pointerId,
      startY: event.clientY,
      moved: false,
      downIndex: downIndex < 0 ? 0 : downIndex
    };
    container.classList.add('is-holding');
    const activeIndex = buttons.findIndex((item) => item.classList.contains('is-active'));
    const rect = rects[activeIndex] ?? rects[0];
    if (rect) applyLens(indicator, rect);
  });

  document.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.abs(dy) < 3) return;
    if (!drag.moved) {
      drag.moved = true;
      drag.container.setPointerCapture(drag.pointerId);
      drag.container.classList.add('is-dragging');
    }
    event.preventDefault();
    const side = drag.rects[0];
    if (!side) return;
    const y = event.clientY - drag.container.getBoundingClientRect().top;
    const interpolated = segPillRect(
      drag.rects.map((rect) => ({ left: rect.top, width: rect.height })),
      y
    );
    applyLens(drag.indicator, {
      left: side.left,
      top: interpolated.left,
      width: side.width,
      height: interpolated.width
    });
  });

  document.addEventListener('pointerup', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const finished = drag;
    drag = null;
    if (finished.container.hasPointerCapture(event.pointerId)) {
      finished.container.releasePointerCapture(event.pointerId);
    }
    finished.container.classList.remove('is-holding', 'is-dragging');
    const y = event.clientY - finished.container.getBoundingClientRect().top;
    const targetIndex = finished.moved
      ? nearestSegIndex(finished.rects.map((rect) => ({ left: rect.top, width: rect.height })), y)
      : finished.downIndex;
    const target = finished.buttons[targetIndex] ?? finished.buttons[0];
    const targetRect = finished.rects[targetIndex] ?? finished.rects[0];
    if (!target || !targetRect) return;

    if (!finished.moved) {
      if (target.classList.contains('is-active')) {
        clearLens(finished.indicator, targetRect);
      } else {
        pulse(finished.container, finished.indicator, targetRect);
      }
      return;
    }

    const changed = !target.classList.contains('is-active');
    if (changed) {
      pulse(finished.container, finished.indicator, targetRect);
    } else {
      clearLens(finished.indicator, liveActiveRect(finished.container, targetRect));
    }
    suppressClickContainer = finished.container;
    window.clearTimeout(suppressClickTimer);
    suppressClickTimer = window.setTimeout(() => {
      suppressClickContainer = null;
    }, 0);
    if (changed) target.click();
  });

  document.addEventListener('pointercancel', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    resetDrag();
  });

  document.addEventListener('lostpointercapture', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    resetDrag();
  });

  window.addEventListener('blur', resetDrag);

  document.addEventListener('click', (event) => {
    if (suppressClickContainer && event.isTrusted) {
      const container = suppressClickContainer;
      suppressClickContainer = null;
      window.clearTimeout(suppressClickTimer);
      if (container.contains(event.target as Node)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }
    if (!event.isTrusted) return;
    if (motionMode() !== 'fluid' || reducedMotion()) return;
    const button = (event.target as HTMLElement).closest?.('.settings__nav button') as HTMLButtonElement | null;
    const container = button?.closest<HTMLElement>('.settings__nav');
    if (!button || !container || button.offsetHeight <= 0) return;
    if (container.classList.contains('is-pulsing')) return;
    if (button.classList.contains('is-active')) return;
    const indicator = container.querySelector<HTMLElement>(':scope > .settings__nav-indicator');
    if (!indicator) return;
    pulse(container, indicator, rectOf(button));
  }, true);
}

interface CardDrag {
  container: HTMLElement;
  indicator: HTMLElement;
  items: CardItem[];
  rects: CardRect[];
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
  downIndex: number;
  hoverIndex: number;
}

let cardDragInstalled = false;

/** Fluid-only liquid lens for choice cards: press, drag across cards, release to commit. */
export function installCardDrag(): void {
  if (cardDragInstalled) return;
  cardDragInstalled = true;

  let drag: CardDrag | null = null;
  let suppressClickContainer: HTMLElement | null = null;
  let suppressClickTimer = 0;
  const pulseTimers = new WeakMap<HTMLElement, number>();

  const applyLens = (indicator: HTMLElement, rect: CardRect): void => {
    indicator.style.left = `${rect.left - 6}px`;
    indicator.style.top = `${rect.top - 2}px`;
    indicator.style.width = `${rect.width + 12}px`;
    indicator.style.height = `${rect.height + 4}px`;
    indicator.style.opacity = '';
  };

  const clearLens = (indicator: HTMLElement, rect: CardRect): void => {
    indicator.style.left = `${rect.left}px`;
    indicator.style.top = `${rect.top}px`;
    indicator.style.width = `${rect.width}px`;
    indicator.style.height = `${rect.height}px`;
    indicator.style.opacity = '';
  };

  const activeRect = (container: HTMLElement, items: CardItem[], fallback: CardRect): CardRect => {
    const active = items.find((item) => item.button.getAttribute('aria-pressed') === 'true');
    if (!active) return fallback;
    const rect = cardRect(container, active.card);
    if (rect.width <= 0 || rect.height <= 0) return fallback;
    return rect;
  };

  const pulse = (container: HTMLElement, indicator: HTMLElement, items: CardItem[], rect: CardRect): void => {
    const timer = pulseTimers.get(container);
    if (timer !== undefined) window.clearTimeout(timer);
    container.classList.remove('is-holding', 'is-dragging', 'is-pulsing');
    container.classList.add('is-pulsing');
    applyLens(indicator, rect);
    const next = window.setTimeout(() => {
      pulseTimers.delete(container);
      container.classList.remove('is-pulsing');
      clearLens(indicator, activeRect(container, items, rect));
    }, 300);
    pulseTimers.set(container, next);
  };

  const resetDrag = (): void => {
    if (!drag) return;
    const cancelled = drag;
    drag = null;
    cancelled.container.classList.remove('is-holding', 'is-dragging');
    const fallback = cancelled.rects[cancelled.downIndex] ?? cancelled.rects[0];
    if (fallback) clearLens(cancelled.indicator, activeRect(cancelled.container, cancelled.items, fallback));
  };

  const buttonFromEvent = (target: HTMLElement | null): { button: HTMLElement; container: HTMLElement; items: CardItem[]; index: number } | null => {
    const button = target?.closest<HTMLElement>('.skin-option, .color-option__pick, .agent-choice__pick');
    const container = button?.closest<HTMLElement>(CARD_LIST_SELECTOR);
    if (!button || !container) return null;
    const items = cardItems(container);
    const index = items.findIndex((item) => item.button === button);
    if (index < 0) return null;
    return { button, container, items, index };
  };

  document.addEventListener('pointerdown', (event) => {
    if (motionMode() !== 'fluid' || reducedMotion() || event.button !== 0) return;
    const found = buttonFromEvent(event.target as HTMLElement | null);
    if (!found) return;
    const indicator = found.container.querySelector<HTMLElement>(':scope > .card-indicator');
    if (!indicator) return;
    const rects = found.items.map((item) => cardRect(found.container, item.card));
    if (rects.some((rect) => rect.width <= 0 || rect.height <= 0)) return;
    const pendingPulse = pulseTimers.get(found.container);
    if (pendingPulse !== undefined) {
      window.clearTimeout(pendingPulse);
      pulseTimers.delete(found.container);
    }
    found.container.classList.remove('is-pulsing');
    drag = {
      container: found.container,
      indicator,
      items: found.items,
      rects,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      downIndex: found.index,
      hoverIndex: -1
    };
    found.container.classList.add('is-holding');
    const activeIndex = found.items.findIndex((item) => item.button.getAttribute('aria-pressed') === 'true');
    const rect = rects[activeIndex] ?? rects[found.index];
    if (rect) applyLens(indicator, rect);
  });

  document.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.max(Math.abs(dx), Math.abs(dy)) < 3) return;
    if (!drag.moved) {
      drag.moved = true;
      drag.container.setPointerCapture(drag.pointerId);
      drag.container.classList.add('is-dragging');
    }
    event.preventDefault();
    const base = drag.container.getBoundingClientRect();
    const index = nearestCardIndex(drag.rects, event.clientX - base.left, event.clientY - base.top);
    if (index === drag.hoverIndex) return;
    drag.hoverIndex = index;
    const rect = drag.rects[index];
    if (rect) applyLens(drag.indicator, rect);
  });

  document.addEventListener('pointerup', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const finished = drag;
    drag = null;
    if (finished.container.hasPointerCapture(event.pointerId)) {
      finished.container.releasePointerCapture(event.pointerId);
    }
    finished.container.classList.remove('is-holding', 'is-dragging');
    const base = finished.container.getBoundingClientRect();
    const targetIndex = finished.moved
      ? nearestCardIndex(finished.rects, event.clientX - base.left, event.clientY - base.top)
      : finished.downIndex;
    const target = finished.items[targetIndex];
    const targetRect = finished.rects[targetIndex];
    if (!target || !targetRect) return;
    const isActive = target.button.getAttribute('aria-pressed') === 'true';

    if (!finished.moved) {
      if (isActive) clearLens(finished.indicator, targetRect);
      else pulse(finished.container, finished.indicator, finished.items, targetRect);
      return;
    }

    if (isActive) {
      clearLens(finished.indicator, activeRect(finished.container, finished.items, targetRect));
    } else {
      pulse(finished.container, finished.indicator, finished.items, targetRect);
    }
    suppressClickContainer = finished.container;
    window.clearTimeout(suppressClickTimer);
    suppressClickTimer = window.setTimeout(() => {
      suppressClickContainer = null;
    }, 0);
    if (!isActive) target.button.click();
  });

  document.addEventListener('pointercancel', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    resetDrag();
  });

  document.addEventListener('lostpointercapture', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    resetDrag();
  });

  window.addEventListener('blur', resetDrag);

  document.addEventListener('click', (event) => {
    if (suppressClickContainer && event.isTrusted) {
      const container = suppressClickContainer;
      suppressClickContainer = null;
      window.clearTimeout(suppressClickTimer);
      if (container.contains(event.target as Node)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }
    if (!event.isTrusted) return;
    if (motionMode() !== 'fluid' || reducedMotion()) return;
    const found = buttonFromEvent(event.target as HTMLElement | null);
    if (!found || found.button.offsetWidth <= 0) return;
    if (found.container.classList.contains('is-pulsing')) return;
    if (found.button.getAttribute('aria-pressed') === 'true') return;
    const indicator = found.container.querySelector<HTMLElement>(':scope > .card-indicator');
    if (!indicator) return;
    const rect = cardRect(found.container, found.items[found.index]?.card ?? found.button);
    pulse(found.container, indicator, found.items, rect);
  }, true);
}
