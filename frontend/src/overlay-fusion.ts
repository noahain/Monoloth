import { motionMode, readEasing, runAnim } from './motion';

interface OverlayRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface OverlayState {
  anchor: OverlayRect;
  target: OverlayRect;
  startRadius: number;
  endRadius: number;
  animations: Animation[];
  timer: number;
  closing: boolean;
}

const states = new WeakMap<HTMLDialogElement, OverlayState>();
const watched = new WeakSet<HTMLDialogElement>();

function canFuse(): boolean {
  return motionMode() === 'fluid';
}

function frameOf(dialog: HTMLDialogElement): HTMLElement | null {
  return dialog.querySelector<HTMLElement>('.modal__frame, .palette__frame');
}

function clearDialog(dialog: HTMLDialogElement, keepOpacity = false): void {
  const style = dialog.style;
  style.transition = '';
  style.margin = '';
  style.left = '';
  style.top = '';
  style.right = '';
  style.bottom = '';
  style.width = '';
  style.height = '';
  style.transform = '';
  style.borderRadius = '';
  if (!keepOpacity) style.opacity = '';
}

function clearFrame(frame: HTMLElement | null): void {
  if (!frame) return;
  frame.style.width = '';
  frame.style.height = '';
  frame.style.transformOrigin = '';
  frame.style.transform = '';
  frame.style.opacity = '';
}

export function cleanupDialogFusion(dialog: HTMLDialogElement): void {
  const state = states.get(dialog);
  const active = Boolean(state) || dialog.classList.contains('is-fusing');
  if (state) {
    if (state.timer) window.clearTimeout(state.timer);
    for (const anim of state.animations) anim.cancel();
    state.animations = [];
    states.delete(dialog);
  }
  if (!active) return;
  dialog.classList.remove('is-fusing', 'is-fusing-closing');
  clearFrame(frameOf(dialog));
  clearDialog(dialog);
}

function watchClose(dialog: HTMLDialogElement): void {
  if (watched.has(dialog)) return;
  watched.add(dialog);
  dialog.addEventListener('close', () => cleanupDialogFusion(dialog));
}

export function openDialogFusion(
  dialog: HTMLDialogElement,
  anchorEl: HTMLElement | null,
  onSettle?: () => void
): boolean {
  watchClose(dialog);
  if (!canFuse() || !anchorEl || !anchorEl.isConnected) return false;
  const anchorBox = anchorEl.getBoundingClientRect();
  if (anchorBox.width < 2 || anchorBox.height < 2) return false;

  cleanupDialogFusion(dialog);
  dialog.classList.add('is-fusing');
  dialog.style.transition = 'none';
  dialog.style.transform = 'none';
  dialog.style.opacity = '1';
  const targetBox = dialog.getBoundingClientRect();
  if (targetBox.width < 2 || targetBox.height < 2) {
    cleanupDialogFusion(dialog);
    return false;
  }

  const anchor: OverlayRect = {
    left: anchorBox.left,
    top: anchorBox.top,
    width: anchorBox.width,
    height: anchorBox.height
  };
  const target: OverlayRect = {
    left: targetBox.left,
    top: targetBox.top,
    width: targetBox.width,
    height: targetBox.height
  };
  const endRadius = Number.parseFloat(window.getComputedStyle(dialog).borderTopLeftRadius) || 26;
  const triggerRadius = Number.parseFloat(window.getComputedStyle(anchorEl).borderTopLeftRadius) || 0;
  const startRadius = Math.min(
    Math.min(anchor.width, anchor.height) / 2,
    triggerRadius > 0 ? triggerRadius : 13
  );
  const frame = frameOf(dialog);
  let originX = 0;
  let originY = 0;
  if (frame) {
    const frameBox = frame.getBoundingClientRect();
    frame.style.width = `${frameBox.width}px`;
    frame.style.height = `${frameBox.height}px`;
    originX = anchor.left + anchor.width / 2 - frameBox.left;
    originY = anchor.top + anchor.height / 2 - frameBox.top;
  }

  dialog.style.margin = '0';
  dialog.style.left = `${target.left}px`;
  dialog.style.top = `${target.top}px`;
  dialog.style.right = 'auto';
  dialog.style.bottom = 'auto';
  dialog.style.width = `${target.width}px`;
  dialog.style.height = `${target.height}px`;
  dialog.style.transform = 'none';
  dialog.style.borderRadius = '';
  dialog.style.opacity = '';

  const animations: Animation[] = [];
  const offsetX = anchor.left - target.left;
  const offsetY = anchor.top - target.top;
  const push = (anim: Animation | null): void => {
    if (anim) animations.push(anim);
  };
  push(runAnim(dialog, [
    {
      width: `${anchor.width}px`,
      height: `${anchor.height}px`,
      transform: `translate3d(${offsetX}px, ${offsetY}px, 0)`
    },
    {
      width: `${target.width}px`,
      height: `${target.height}px`,
      transform: 'translate3d(0px, 0px, 0px)'
    }
  ], {
    duration: 500,
    easing: readEasing('--spring-hero', 'cubic-bezier(0.34, 1.56, 0.64, 1)'),
    fill: 'both'
  }, 'cubic-bezier(0.34, 1.56, 0.64, 1)'));
  push(runAnim(dialog, [
    { borderRadius: `${startRadius}px` },
    { borderRadius: `${endRadius}px` }
  ], { duration: 340, easing: 'ease-out', fill: 'both' }));
  push(runAnim(dialog, [
    { opacity: '0' },
    { opacity: '1' }
  ], { duration: 200, easing: 'ease-out', fill: 'both' }));
  if (frame) {
    frame.style.transformOrigin = `${originX}px ${originY}px`;
    push(runAnim(frame, [
      { opacity: '0', transform: 'scale(0.94)' },
      { opacity: '1', transform: 'scale(1)' }
    ], {
      duration: 460,
      delay: 30,
      easing: readEasing('--spring-soft', 'cubic-bezier(0.22, 1, 0.36, 1)'),
      fill: 'both'
    }, 'cubic-bezier(0.22, 1, 0.36, 1)'));
  }
  if (animations.length === 0) {
    cleanupDialogFusion(dialog);
    return false;
  }

  const state: OverlayState = {
    anchor,
    target,
    startRadius,
    endRadius,
    animations,
    timer: 0,
    closing: false
  };
  states.set(dialog, state);
  state.timer = window.setTimeout(() => {
    if (states.get(dialog) !== state || state.closing) return;
    state.timer = 0;
    for (const anim of state.animations) anim.cancel();
    state.animations = [];
    clearFrame(frame);
    clearDialog(dialog);
    dialog.classList.remove('is-fusing');
    onSettle?.();
  }, 520);
  return true;
}

export function closeDialogFusion(dialog: HTMLDialogElement, done: () => void): boolean {
  const state = states.get(dialog);
  if (!state || state.closing || !canFuse()) return false;
  state.closing = true;
  dialog.classList.add('is-fusing-closing');
  if (state.timer) {
    window.clearTimeout(state.timer);
    state.timer = 0;
  }
  const current = dialog.getBoundingClientRect();
  const currentRadius = Number.parseFloat(window.getComputedStyle(dialog).borderTopLeftRadius)
    || state.endRadius;
  for (const anim of state.animations) anim.cancel();
  state.animations = [];

  const frame = frameOf(dialog);
  if (frame) {
    const frameBox = frame.getBoundingClientRect();
    frame.style.width = `${frameBox.width}px`;
    frame.style.height = `${frameBox.height}px`;
  }
  dialog.classList.add('is-fusing-closing');
  dialog.style.transition = 'none';
  dialog.style.margin = '0';
  dialog.style.left = `${state.target.left}px`;
  dialog.style.top = `${state.target.top}px`;
  dialog.style.right = 'auto';
  dialog.style.bottom = 'auto';
  dialog.style.width = `${current.width}px`;
  dialog.style.height = `${current.height}px`;
  dialog.style.transform =
    `translate3d(${current.left - state.target.left}px, ${current.top - state.target.top}px, 0)`;
  dialog.style.borderRadius = `${currentRadius}px`;
  dialog.style.opacity = '1';

  const computed = window.getComputedStyle(dialog);
  const borderLeft = Number.parseFloat(computed.borderLeftWidth) || 1;
  const borderTop = Number.parseFloat(computed.borderTopWidth) || 1;
  const originX = state.anchor.left + state.anchor.width / 2 - (state.target.left + borderLeft);
  const originY = state.anchor.top + state.anchor.height / 2 - (state.target.top + borderTop);
  void dialog.offsetHeight;

  const animations: Animation[] = [];
  const push = (anim: Animation | null): void => {
    if (anim) animations.push(anim);
  };
  push(runAnim(dialog, [
    {
      width: `${current.width}px`,
      height: `${current.height}px`,
      transform:
        `translate3d(${current.left - state.target.left}px, ${current.top - state.target.top}px, 0)`
    },
    {
      width: `${state.anchor.width}px`,
      height: `${state.anchor.height}px`,
      transform:
        `translate3d(${state.anchor.left - state.target.left}px, ${state.anchor.top - state.target.top}px, 0)`
    }
  ], {
    duration: 300,
    easing: readEasing('--spring-close', 'cubic-bezier(0.32, 0.72, 0, 1)'),
    fill: 'both'
  }, 'cubic-bezier(0.32, 0.72, 0, 1)'));
  push(runAnim(dialog, [
    { borderRadius: `${currentRadius}px` },
    { borderRadius: `${state.startRadius}px` }
  ], { duration: 260, easing: 'ease-out', fill: 'both' }));
  push(runAnim(dialog, [
    { opacity: '1', offset: 0 },
    { opacity: '1', offset: 0.6 },
    { opacity: '0', offset: 1 }
  ], { duration: 300, easing: 'ease-in', fill: 'both' }));
  if (frame) {
    frame.style.transformOrigin = `${originX}px ${originY}px`;
    push(runAnim(frame, [
      { opacity: '1', transform: 'scale(1)' },
      { opacity: '0', transform: 'scale(0.94)' }
    ], { duration: 240, easing: 'ease-in', fill: 'both' }));
  }
  state.animations = animations;
  state.timer = window.setTimeout(() => {
    if (states.get(dialog) !== state) return;
    state.timer = 0;
    for (const anim of state.animations) anim.cancel();
    state.animations = [];
    clearFrame(frame);
    clearDialog(dialog, true);
    dialog.style.opacity = '0';
    dialog.classList.remove('is-fusing', 'is-fusing-closing');
    done();
  }, 310);
  return true;
}
