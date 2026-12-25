import { copyText, readClipboardText } from './clipboard';
import { svgIcon } from './icons';
import { acquireOverlay } from './overlay-lock';
import { enhanceLiquidGlass } from './liquid-glass';
import {
  lerp,
  motionMode,
  readEasing,
  remapWindow,
  runAnim,
  settleGhost,
  springStep
} from './motion';
import { show as showToast } from './toast';

export interface ContextMenuItem {
  label: string;
  key?: string;
  icon?: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  current?: boolean;
  action?: {
    icon: string;
    label: string;
    run(): void;
  };
  onContextMenu?(event: MouseEvent): void;
  draggable?: boolean;
  onReorder?(toIndex: number): void;
  run(): void | Promise<void>;
}

export interface MenuAnchorRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ContextMenuOptions {
  anchorRect?: MenuAnchorRect;
  footer?: string;
  footerElement?: HTMLElement;
  className?: string;
  trigger?: HTMLElement;
  stacked?: boolean;
  fuseAnchor?: boolean;
  instant?: boolean;
  onClose?: () => void;
}

interface MenuPlacement {
  left: number;
  top: number;
}

const MENU_EXIT_MS = 120;
const VIEWPORT_EDGE = 8;

interface MenuEntry {
  menu: HTMLElement;
  options: ContextMenuOptions;
  previousFocus: HTMLElement | null;
  exitTimer: number | null;
  closing: boolean;
  glassCleanup: (() => void) | null;
  morphAnims: Animation[];
  fuseClose: ((done: () => void) => void) | null;
  fuseCleanup: (() => void) | null;
  overlayRelease: (() => void) | null;
}

interface RowDrag {
  item: ContextMenuItem;
  section: HTMLElement;
  row: HTMLElement;
  main: HTMLButtonElement;
  pointerId: number;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
  fromIndex: number;
  index: number;
  active: boolean;
  ghost: HTMLElement | null;
  placeholder: HTMLElement | null;
  wasFocused: boolean;
}

const menuStack: MenuEntry[] = [];
let installed = false;

export function placeContextMenu(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number
): MenuPlacement {
  const maxLeft = Math.max(VIEWPORT_EDGE, viewportWidth - width - VIEWPORT_EDGE);
  const left = Math.min(Math.max(VIEWPORT_EDGE, x), maxLeft);
  const top = y + height + VIEWPORT_EDGE > viewportHeight
    ? Math.max(VIEWPORT_EDGE, y - height)
    : Math.max(VIEWPORT_EDGE, y);
  return { left, top };
}

function isLeaving(entry: MenuEntry): boolean {
  return entry.closing || entry.menu.classList.contains('is-leaving');
}

function openEntries(): MenuEntry[] {
  return menuStack.filter((entry) => !isLeaving(entry));
}

function topEntry(): MenuEntry | null {
  const entries = openEntries();
  return entries[entries.length - 1] ?? null;
}

function notifyClosed(entry: MenuEntry): void {
  const options = entry.options;
  entry.options = {};
  options.onClose?.();
}

function removeEntry(entry: MenuEntry): void {
  if (entry.exitTimer !== null) window.clearTimeout(entry.exitTimer);
  entry.exitTimer = null;
  for (const anim of entry.morphAnims) anim.cancel();
  entry.morphAnims = [];
  entry.fuseCleanup?.();
  entry.fuseCleanup = null;
  entry.glassCleanup?.();
  entry.glassCleanup = null;
  entry.overlayRelease?.();
  entry.overlayRelease = null;
  entry.menu.remove();
  const index = menuStack.indexOf(entry);
  if (index >= 0) menuStack.splice(index, 1);
}

function clearMenus(): void {
  for (const entry of [...menuStack]) {
    notifyClosed(entry);
    removeEntry(entry);
  }
}

function dismissEntry(entry: MenuEntry, restoreFocus: boolean): void {
  if (isLeaving(entry)) return;
  entry.closing = true;
  const target = entry.options.trigger ?? entry.previousFocus;
  notifyClosed(entry);
  if (entry.fuseClose) {
    entry.exitTimer = window.setTimeout(() => removeEntry(entry), 420);
    entry.fuseClose(() => removeEntry(entry));
  } else {
    entry.menu.classList.add('is-leaving');
    const exitMs = motionMode() === 'fluid' ? 300 : MENU_EXIT_MS;
    entry.exitTimer = window.setTimeout(() => removeEntry(entry), exitMs);
  }
  if (restoreFocus && target?.isConnected && !entry.menu.contains(target)) {
    window.requestAnimationFrame(() => target.focus());
  }
}

function closeTopMenu(restoreFocus = false): void {
  const entry = topEntry();
  if (entry) dismissEntry(entry, restoreFocus);
}

export function isContextMenuOpen(): boolean {
  return topEntry() !== null;
}

export function closeContextMenu(restoreFocus = false): void {
  const entry = topEntry();
  if (!entry) return;
  dismissEntry(entry, restoreFocus);
  for (const current of openEntries()) dismissEntry(current, false);
}

export function showContextMenu(
  event: MouseEvent,
  groups: ContextMenuItem[][],
  options: ContextMenuOptions = {}
): void {
  event.preventDefault();

  const target = event.target instanceof HTMLElement ? event.target : null;
  const rect = target?.getBoundingClientRect();
  const hasPoint = event.clientX !== 0 || event.clientY !== 0;
  const x = hasPoint ? event.clientX : (rect ? rect.left + rect.width / 2 : 0);
  const y = hasPoint ? event.clientY : (rect ? rect.top + rect.height / 2 : 0);
  const host = target?.closest<HTMLDialogElement>('dialog[open]') ?? document.body;
  const anchorEl = target?.closest<HTMLElement>(
    '.ws-menu__row, .ws-menu__item, .row, .tab, button'
  ) ?? null;
  const anchorRect = options.anchorRect ?? anchorEl?.getBoundingClientRect();
  presentMenu(x, y, host, groups, { ...options, anchorRect });
}

export function showMenuAt(
  x: number,
  y: number,
  groups: ContextMenuItem[][],
  options: ContextMenuOptions = {}
): void {
  presentMenu(x, y, document.body, groups, options);
}

export function startMenuMorph(
  menu: HTMLElement,
  menuLeft: number,
  menuTop: number,
  anchor: MenuAnchorRect
): Animation[] | null {
  if (typeof menu.animate !== 'function') return null;
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  if (width < 2 || height < 2) return null;

  const clampInset = (value: number, max: number): number => Math.min(Math.max(value, 0), max);
  const fromTop = clampInset(anchor.top - menuTop, height);
  const fromLeft = clampInset(anchor.left - menuLeft, width);
  const fromBottom = clampInset(height - (anchor.top + anchor.height - menuTop), height);
  const fromRight = clampInset(width - (anchor.left + anchor.width - menuLeft), width);
  const parsedRadius = Number.parseFloat(
    window.getComputedStyle(menu).borderTopLeftRadius
  );
  const radius = Number.isFinite(parsedRadius) && parsedRadius >= 0 ? parsedRadius : 6;
  const anchorRadius = Math.min(radius, Math.min(anchor.width, anchor.height) / 2);

  const steps = 48;
  const keyframes: Keyframe[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const p = springStep(i / steps);
    keyframes.push({
      clipPath: `inset(${lerp(fromTop, 0, p).toFixed(1)}px ${lerp(fromRight, 0, p).toFixed(1)}px ${lerp(fromBottom, 0, p).toFixed(1)}px ${lerp(fromLeft, 0, p).toFixed(1)}px round ${lerp(anchorRadius, radius, p).toFixed(1)}px)`,
      opacity: String(remapWindow(p, 0, 0.25))
    });
  }

  const main = runAnim(menu, keyframes, { duration: 500, easing: 'linear' });
  if (!main) return null;
  const anims: Animation[] = [main];

  const easing = readEasing('--spring-soft', 'cubic-bezier(0.22, 1, 0.36, 1)');
  const sections = [...menu.querySelectorAll<HTMLElement>('.ws-menu__group')];
  sections.forEach((section, index) => {
    const anim = runAnim(section, [
      { opacity: '0', transform: 'translateY(4px)' },
      { opacity: '1', transform: 'none' }
    ], { duration: 220, delay: index * 30, easing, fill: 'backwards' });
    if (anim) anims.push(anim);
  });

  main.onfinish = () => {
    for (const anim of anims) anim.cancel();
  };
  return anims;
}

export interface MenuFusionOptions {
  menu: HTMLElement;
  content: HTMLElement;
  trigger: HTMLElement;
  anchor: MenuAnchorRect;
  menuLeft: number;
  menuTop: number;
  onSettle?: () => void;
}

export interface MenuFusion {
  close(done: () => void): void;
  cleanup(): void;
}

interface TriggerHold {
  count: number;
  opacity: string;
  transition: string;
}

const triggerHolds = new WeakMap<HTMLElement, TriggerHold>();

function holdTrigger(trigger: HTMLElement): () => void {
  const active = triggerHolds.get(trigger);
  if (active) active.count += 1;
  else {
    triggerHolds.set(trigger, {
      count: 1,
      opacity: trigger.style.opacity,
      transition: trigger.style.transition
    });
    trigger.style.transition = 'none';
    trigger.style.opacity = '0';
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const current = triggerHolds.get(trigger);
    if (!current) return;
    current.count -= 1;
    if (current.count > 0) return;
    triggerHolds.delete(trigger);
    trigger.style.opacity = current.opacity;
    trigger.style.transition = current.transition;
  };
}

export function createMenuFusion(options: MenuFusionOptions): MenuFusion {
  const { menu, content, trigger, anchor, menuLeft, menuTop, onSettle } = options;
  const menuRect = menu.getBoundingClientRect();
  const contentRect = content.getBoundingClientRect();
  const fullWidth = menuRect.width;
  const fullHeight = menuRect.height;
  const contentWidth = contentRect.width;
  const endRadius = Number.parseFloat(window.getComputedStyle(menu).borderTopLeftRadius) || 12;
  const triggerRadius = Number.parseFloat(window.getComputedStyle(trigger).borderTopLeftRadius) || 0;
  const startRadius = Math.min(
    Math.min(anchor.width, anchor.height) / 2,
    triggerRadius > 0 ? triggerRadius : 10
  );
  const releaseTrigger = holdTrigger(trigger);
  const offsetX = anchor.left - menuLeft;
  const offsetY = anchor.top - menuTop;
  const originX = anchor.left + anchor.width / 2 - contentRect.left;
  const originY = anchor.top + anchor.height / 2 - contentRect.top;
  let frame = 0;
  let settleTimer = 0;
  let revealTimer = 0;
  let closeTimer = 0;
  let closing = false;

  menu.style.transition = 'none';
  menu.style.width = `${anchor.width}px`;
  menu.style.height = `${anchor.height}px`;
  menu.style.minWidth = '0';
  menu.style.borderRadius = `${startRadius}px`;
  menu.style.transform = `translate3d(${offsetX}px, ${offsetY}px, 0)`;
  menu.style.transformOrigin = 'top left';
  menu.style.overflow = 'hidden';
  menu.style.willChange = 'width, height, border-radius, transform';
  content.style.width = `${contentWidth}px`;
  content.style.transformOrigin = `${originX}px ${originY}px`;
  content.style.transition = 'none';
  content.style.opacity = '0';
  content.style.transform = 'scale(0.86)';
  void menu.offsetHeight;

  const settle = (): void => {
    settleTimer = 0;
    if (closing) return;
    menu.style.transition = 'none';
    menu.style.width = '';
    menu.style.height = '';
    menu.style.minWidth = '';
    menu.style.borderRadius = '';
    menu.style.transform = '';
    menu.style.overflow = '';
    menu.style.willChange = '';
    void menu.offsetHeight;
    menu.style.transition = '';
    content.style.width = '';
    content.style.transition = '';
    content.style.opacity = '';
    content.style.transform = '';
    content.style.transformOrigin = '';
    onSettle?.();
  };

  frame = window.requestAnimationFrame(() => {
    frame = 0;
    if (closing) return;
    menu.style.transition =
      'width 0.5s var(--spring-hero), height 0.5s var(--spring-hero), border-radius 0.34s ease-out, transform 0.5s var(--spring-hero)';
    menu.style.width = `${fullWidth}px`;
    menu.style.height = `${fullHeight}px`;
    menu.style.borderRadius = `${endRadius}px`;
    menu.style.transform = 'translate3d(0px, 0px, 0px)';
    content.style.transition =
      'opacity 0.22s ease-out 0.06s, transform 0.46s var(--spring-soft) 0.03s';
    content.style.opacity = '1';
    content.style.transform = 'scale(1)';
    settleTimer = window.setTimeout(settle, 520);
  });

  const cleanup = (): void => {
    closing = true;
    if (frame) window.cancelAnimationFrame(frame);
    if (settleTimer) window.clearTimeout(settleTimer);
    if (revealTimer) window.clearTimeout(revealTimer);
    if (closeTimer) window.clearTimeout(closeTimer);
    frame = settleTimer = revealTimer = closeTimer = 0;
    releaseTrigger();
  };

  const close = (done: () => void): void => {
    if (closing) return;
    closing = true;
    if (frame) window.cancelAnimationFrame(frame);
    if (settleTimer) window.clearTimeout(settleTimer);
    frame = settleTimer = 0;
    const current = menu.getBoundingClientRect();
    const radius = Number.parseFloat(window.getComputedStyle(menu).borderTopLeftRadius) || endRadius;
    menu.style.transition = 'none';
    menu.style.width = `${current.width}px`;
    menu.style.height = `${current.height}px`;
    menu.style.minWidth = '0';
    menu.style.borderRadius = `${radius}px`;
    menu.style.transform =
      `translate3d(${current.left - menuLeft}px, ${current.top - menuTop}px, 0)`;
    menu.style.overflow = 'hidden';
    menu.style.willChange = 'width, height, border-radius, transform, opacity';
    content.style.width = `${contentWidth}px`;
    content.style.transformOrigin = `${originX}px ${originY}px`;
    content.style.transition = 'opacity 0.1s ease-in, transform 0.22s ease-in';
    content.style.opacity = '0';
    content.style.transform = 'scale(0.86)';
    void menu.offsetHeight;
    menu.style.transition =
      'width 0.3s var(--spring-close), height 0.3s var(--spring-close), border-radius 0.26s ease-out, transform 0.3s var(--spring-close), opacity 0.1s ease-out 0.2s';
    menu.style.width = `${anchor.width}px`;
    menu.style.height = `${anchor.height}px`;
    menu.style.borderRadius = `${startRadius}px`;
    menu.style.transform = `translate3d(${offsetX}px, ${offsetY}px, 0)`;
    menu.style.opacity = '0';
    revealTimer = window.setTimeout(releaseTrigger, 190);
    closeTimer = window.setTimeout(done, 310);
  };

  return { close, cleanup };
}

function presentMenu(
  x: number,
  y: number,
  host: HTMLElement,
  groups: ContextMenuItem[][],
  options: ContextMenuOptions
): void {
  const visible = groups
    .map((group) => group.filter((item) => item.label.length > 0))
    .filter((group) => group.length > 0);
  if (visible.length === 0 && !options.footer && !options.footerElement) {
    closeContextMenu(false);
    return;
  }

  if (!options.stacked) clearMenus();
  else for (const entry of menuStack.filter(isLeaving)) removeEntry(entry);
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const menu = document.createElement('div');
  menu.className = `ws-menu ${options.className ?? 'context-menu'}`;
  menu.tabIndex = -1;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Context menu');
  menu.dataset.contextMenu = '';

  let rowDrag: RowDrag | null = null;
  let suppressDragClickUntil = 0;
  let rowMotionToken = 0;

  function dragClickSuppressed(): boolean {
    return Date.now() < suppressDragClickUntil;
  }

  function rowElements(section: HTMLElement, placeholder: HTMLElement | null): HTMLElement[] {
    return [...section.children].filter(
      (child): child is HTMLElement => child instanceof HTMLElement && child !== placeholder
    );
  }

  function sectionRows(state: RowDrag): HTMLElement[] {
    return rowElements(state.section, state.placeholder);
  }

  function captureRowTops(state: RowDrag): Map<HTMLElement, number> {
    const tops = new Map<HTMLElement, number>();
    for (const row of sectionRows(state)) tops.set(row, row.offsetTop);
    return tops;
  }

  function shiftRows(tops: Map<HTMLElement, number>): void {
    const moving: HTMLElement[] = [];
    for (const [row, top] of tops) {
      if (!row.isConnected) continue;
      const delta = top - row.offsetTop;
      if (Math.abs(delta) < 1) continue;
      row.style.transition = 'none';
      row.style.transform = `translateY(${delta}px)`;
      moving.push(row);
    }
    if (moving.length === 0) return;

    void menu.offsetWidth;
    const fluid = motionMode() === 'fluid';

    for (const row of moving) {
      row.style.transition = fluid
        ? 'transform .3s var(--spring-soft)'
        : 'transform var(--dur) var(--ease-in-out)';
      row.style.transform = 'none';
    }

    const token = ++rowMotionToken;
    window.setTimeout(() => {
      if (token !== rowMotionToken) return;
      for (const row of moving) {
        row.style.transition = '';
        row.style.transform = '';
      }
    }, fluid ? 340 : 220);
  }

  function placePlaceholder(state: RowDrag, index: number): void {
    const placeholder = state.placeholder;
    if (!placeholder) return;
    const tops = captureRowTops(state);
    const rows = sectionRows(state);
    state.section.insertBefore(placeholder, rows[index] ?? null);
    shiftRows(tops);
  }

  function insertIndexAt(state: RowDrag, clientY: number): number {
    const menuRect = menu.getBoundingClientRect();
    const rows = sectionRows(state);
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      if (!row) continue;
      if (clientY < menuRect.top + row.offsetTop - menu.scrollTop + row.offsetHeight / 2) {
        return index;
      }
    }
    return rows.length;
  }

  function startRowDrag(event: PointerEvent): void {
    const state = rowDrag;
    if (!state || !state.row.isConnected) {
      rowDrag = null;
      return;
    }

    const rect = state.row.getBoundingClientRect();
    state.active = true;
    state.offsetX = event.clientX - rect.left;
    state.offsetY = event.clientY - rect.top;
    state.wasFocused = state.row.contains(document.activeElement);

    const ghost = state.row.cloneNode(true) as HTMLElement;
    ghost.removeAttribute('style');
    ghost.classList.add('ws-menu__ghost', 'is-picked');
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    ghost.style.transform = `translate3d(${rect.left}px, ${rect.top}px, 0)`;
    document.body.appendChild(ghost);
    state.ghost = ghost;

    const placeholder = document.createElement('div');
    placeholder.className = 'ws-menu__placeholder';
    state.section.insertBefore(placeholder, state.row);
    state.placeholder = placeholder;
    state.row.remove();
    document.documentElement.setPointerCapture(state.pointerId);
    document.body.classList.add('is-ws-dragging');
  }

  function finishRowDrag(commit: boolean): void {
    const state = rowDrag;
    if (!state) return;
    rowDrag = null;

    document.removeEventListener('pointermove', onRowDragMove);
    document.removeEventListener('pointerup', onRowDragUp);
    document.removeEventListener('pointercancel', onRowDragCancel);
    document.removeEventListener('lostpointercapture', onRowDragLost);
    document.removeEventListener('keydown', onRowDragKey, true);
    window.removeEventListener('blur', onRowDragBlur);
    document.body.classList.remove('is-ws-dragging');

    if (document.documentElement.hasPointerCapture(state.pointerId)) {
      document.documentElement.releasePointerCapture(state.pointerId);
    }
    if (!state.active) {
      state.ghost?.remove();
      return;
    }

    suppressDragClickUntil = Date.now() + 300;
    if (!commit && state.placeholder) placePlaceholder(state, state.fromIndex);

    const targetRect = state.placeholder?.getBoundingClientRect() ?? null;
    const placeholder = state.placeholder;
    if (placeholder?.isConnected) placeholder.before(state.row);
    placeholder?.remove();
    if (state.ghost) settleGhost(state.ghost, targetRect);
    if (state.wasFocused && state.main.isConnected) state.main.focus({ preventScroll: true });

    if (commit && state.index !== state.fromIndex) {
      Promise.resolve()
        .then(() => state.item.onReorder?.(state.index))
        .catch((error: unknown) => showToast(String(error)));
    }
  }

  function onRowDragMove(event: PointerEvent): void {
    const state = rowDrag;
    if (!state || event.pointerId !== state.pointerId) return;

    if (!state.active) {
      if (Math.hypot(event.clientX - state.startX, event.clientY - state.startY) < 4) return;
      startRowDrag(event);
      if (!state.active) return;
    }

    event.preventDefault();
    if (state.ghost) {
      state.ghost.style.transform =
        `translate3d(${event.clientX - state.offsetX}px, ${event.clientY - state.offsetY}px, 0)`;
    }
    const index = insertIndexAt(state, event.clientY);
    if (index !== state.index) {
      state.index = index;
      placePlaceholder(state, index);
    }
  }

  function onRowDragUp(event: PointerEvent): void {
    if (!rowDrag || event.pointerId !== rowDrag.pointerId) return;
    finishRowDrag(true);
  }

  function onRowDragCancel(event: PointerEvent): void {
    if (!rowDrag || event.pointerId !== rowDrag.pointerId) return;
    finishRowDrag(false);
  }

  function onRowDragKey(event: KeyboardEvent): void {
    if (!rowDrag?.active) return;
    if (event.key !== 'Escape' && event.key !== 'Tab') return;
    event.preventDefault();
    event.stopPropagation();
    finishRowDrag(false);
  }

  function onRowDragBlur(): void {
    if (rowDrag) finishRowDrag(false);
  }

  function onRowDragLost(event: PointerEvent): void {
    if (!rowDrag || event.pointerId !== rowDrag.pointerId) return;
    finishRowDrag(false);
  }

  for (const group of visible) {
    const section = document.createElement('div');
    section.className = 'ws-menu__group';

    for (const item of group) {
      const bindContextMenu = (element: HTMLElement): void => {
        if (!item.onContextMenu) return;
        element.addEventListener('contextmenu', (event) => {
          event.preventDefault();
          event.stopPropagation();
          item.onContextMenu?.(event);
        });
      };

      const createButton = (extraClass = ''): HTMLButtonElement => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ws-menu__item'
          + extraClass
          + (item.danger ? ' is-danger' : '')
          + (item.current ? ' is-current' : '');
        button.setAttribute('role', 'menuitem');
        button.disabled = item.disabled === true;
        const menuKey = item.key ?? item.label;
        if (menuKey) button.dataset.menuKey = menuKey;

        const iconSlot = document.createElement('span');
        iconSlot.className = 'ws-menu__icon';
        iconSlot.setAttribute('aria-hidden', 'true');
        if (item.icon) iconSlot.appendChild(svgIcon(item.icon));
        button.appendChild(iconSlot);

        const label = document.createElement('span');
        label.className = 'ws-menu__label';
        label.textContent = item.label;
        button.appendChild(label);

        if (item.shortcut) {
          const shortcut = document.createElement('span');
          shortcut.className = 'ws-menu__shortcut';
          shortcut.textContent = item.shortcut;
          button.appendChild(shortcut);
        }

        button.addEventListener('click', () => {
          if (dragClickSuppressed()) return;
          closeContextMenu(false);
          Promise.resolve()
            .then(() => item.run())
            .catch((error: unknown) => showToast(String(error)));
        });
        bindContextMenu(button);
        if (item.draggable) {
          button.addEventListener('pointerdown', (event) => {
            if (rowDrag || event.button !== 0) return;
            const row = button.closest<HTMLElement>('.ws-menu__row') ?? button;
            const section = row.parentElement;
            if (!section) return;
            const rows = rowElements(section, null);
            const fromIndex = rows.indexOf(row);
            if (fromIndex < 0) return;
            rowDrag = {
              item,
              section,
              row,
              main: button,
              pointerId: event.pointerId,
              startX: event.clientX,
              startY: event.clientY,
              offsetX: 0,
              offsetY: 0,
              fromIndex,
              index: fromIndex,
              active: false,
              ghost: null,
              placeholder: null,
              wasFocused: false
            };
            document.addEventListener('pointermove', onRowDragMove);
            document.addEventListener('pointerup', onRowDragUp);
            document.addEventListener('pointercancel', onRowDragCancel);
            document.addEventListener('lostpointercapture', onRowDragLost);
            document.addEventListener('keydown', onRowDragKey, true);
            window.addEventListener('blur', onRowDragBlur);
          });
        }
        return button;
      };

      if (!item.action) {
        section.appendChild(createButton());
        continue;
      }

      const row = document.createElement('div');
      row.className = 'ws-menu__row';
      const main = createButton(' ws-menu__item--main');
      delete main.dataset.menuKey;
      row.dataset.menuKey = item.key ?? item.label;
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'ws-menu__item ws-menu__item--action';
      action.setAttribute('role', 'menuitem');
      action.setAttribute('aria-label', item.action.label);
      action.setAttribute('data-tip', item.action.label);
      action.title = item.action.label;
      const actionIcon = document.createElement('span');
      actionIcon.className = 'ws-menu__icon';
      actionIcon.setAttribute('aria-hidden', 'true');
      actionIcon.appendChild(svgIcon(item.action.icon));
      action.appendChild(actionIcon);
      action.addEventListener('click', (event) => {
        if (dragClickSuppressed()) return;
        event.stopPropagation();
        closeContextMenu(false);
        Promise.resolve()
          .then(() => item.action?.run())
          .catch((error: unknown) => showToast(String(error)));
      });
      bindContextMenu(action);
      row.append(main, action);
      section.appendChild(row);
    }

    menu.appendChild(section);
  }

  if (options.footerElement || options.footer) {
    const section = document.createElement('div');
    section.className = 'ws-menu__group';
    if (options.footerElement) {
      section.appendChild(options.footerElement);
    } else {
      const footer = document.createElement('div');
      footer.className = 'ws-menu__path trunc';
      footer.textContent = options.footer ?? '';
      section.appendChild(footer);
    }
    menu.appendChild(section);
  }

  const useFusion = options.fuseAnchor === true
    && motionMode() === 'fluid'
    && Boolean(options.trigger)
    && Boolean(options.anchorRect);
  let fusionContent: HTMLElement | null = null;
  if (useFusion) {
    fusionContent = document.createElement('div');
    fusionContent.className = 'ws-menu__content';
    while (menu.firstChild) fusionContent.appendChild(menu.firstChild);
    menu.appendChild(fusionContent);
  }

  host.appendChild(menu);
  if (host.tagName === 'DIALOG') {
    host.addEventListener('close', () => closeContextMenu(false), { once: true });
  }

  let placement: MenuPlacement;
  if (useFusion && options.anchorRect) {
    const anchor = options.anchorRect;
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    placement = {
      left: Math.min(
        Math.max(VIEWPORT_EDGE, anchor.left),
        Math.max(VIEWPORT_EDGE, window.innerWidth - width - VIEWPORT_EDGE)
      ),
      top: Math.min(
        Math.max(VIEWPORT_EDGE, anchor.top),
        Math.max(VIEWPORT_EDGE, window.innerHeight - height - VIEWPORT_EDGE)
      )
    };
  } else {
    placement = placeContextMenu(
      x,
      y,
      menu.offsetWidth,
      menu.offsetHeight,
      window.innerWidth,
      window.innerHeight
    );
  }
  menu.style.left = `${placement.left}px`;
  menu.style.top = `${placement.top}px`;
  menu.style.transformOrigin = `${x - placement.left}px ${y - placement.top}px`;

  if (options.instant && options.trigger) {
    const releaseTrigger = holdTrigger(options.trigger);
    const previousOnClose = options.onClose;
    options.onClose = () => {
      releaseTrigger();
      previousOnClose?.();
    };
  }

  const placed = menu.getBoundingClientRect();
  const settledRect = {
    left: placed.left,
    top: placed.top,
    right: placed.right,
    bottom: placed.bottom,
    width: placed.width,
    height: placed.height
  } as DOMRect;
  const entry: MenuEntry = {
    menu,
    options: { ...options },
    previousFocus,
    exitTimer: null,
    closing: false,
    glassCleanup: null,
    morphAnims: [],
    fuseClose: null,
    fuseCleanup: null,
    overlayRelease: null
  };
  entry.overlayRelease = acquireOverlay(() => {
    if (!menu.isConnected) return null;
    const current = menu.getBoundingClientRect();
    if (current.width <= 0 || current.height <= 0) return settledRect;
    const left = Math.min(settledRect.left, current.left);
    const top = Math.min(settledRect.top, current.top);
    const right = Math.max(settledRect.right, current.right);
    const bottom = Math.max(settledRect.bottom, current.bottom);
    return {
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top
    } as DOMRect;
  });
  menuStack.push(entry);

  if (useFusion && fusionContent && options.trigger && options.anchorRect) {
    if (options.instant) {
      entry.glassCleanup = enhanceLiquidGlass(menu);
    } else {
      const fusion = createMenuFusion({
        menu,
        content: fusionContent,
        trigger: options.trigger,
        anchor: options.anchorRect,
        menuLeft: placement.left,
        menuTop: placement.top,
        onSettle: () => {
          if (!entry.closing) entry.glassCleanup = enhanceLiquidGlass(menu);
        }
      });
      entry.fuseClose = fusion.close;
      entry.fuseCleanup = fusion.cleanup;
    }
  } else {
    const anchor = options.anchorRect ?? { left: x - 12, top: y - 12, width: 24, height: 24 };
    const morph = !options.instant && motionMode() === 'fluid'
      ? startMenuMorph(menu, placement.left, placement.top, anchor)
      : null;
    if (!morph && !options.instant) {
      menu.classList.add('is-entering');
      void menu.offsetWidth;
      menu.classList.remove('is-entering');
    }
    entry.morphAnims = morph ?? [];
    entry.glassCleanup = enhanceLiquidGlass(menu);
  }

  wireMenuKeys(menu, {
    close: () => closeTopMenu(true),
    focusFirst: true,
    closeOnTab: true,
    stopPropagation: true
  });

  menu.addEventListener('pointerdown', (pointer) => {
    if (!(pointer.target as HTMLElement).closest('button')) menu.focus();
  });

  if (!menu.querySelector('.ws-menu__item:not(:disabled)')) menu.focus();
}

export interface MenuKeyOptions {
  close: () => void;
  focusFirst?: boolean;
  closeOnTab?: boolean;
  stopPropagation?: boolean;
}

export function wireMenuKeys(menu: HTMLElement, options: MenuKeyOptions): void {
  const items = (): HTMLElement[] =>
    [...menu.querySelectorAll<HTMLElement>('.ws-menu__item:not(:disabled)')];

  if (options.focusFirst) items()[0]?.focus();

  menu.addEventListener('keydown', (event) => {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);

    if (event.key === 'Escape') {
      event.preventDefault();
      if (options.stopPropagation) event.stopPropagation();
      options.close();
      return;
    }
    if (event.key === 'Tab' && options.closeOnTab) {
      event.preventDefault();
      if (options.stopPropagation) event.stopPropagation();
      options.close();
      return;
    }
    if (
      event.key === 'ArrowDown'
      || event.key === 'ArrowUp'
      || event.key === 'Home'
      || event.key === 'End'
    ) {
      event.preventDefault();
      if (options.stopPropagation) event.stopPropagation();
      if (list.length === 0) return;
      let next = 0;
      if (event.key === 'End') next = list.length - 1;
      else if (event.key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % list.length;
      else if (event.key === 'ArrowUp') next = index <= 0 ? list.length - 1 : index - 1;
      list[next]?.focus();
      return;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const match = list.find((item) =>
        item.textContent?.trim().toLowerCase().startsWith(event.key.toLowerCase()));
      if (match) {
        event.preventDefault();
        if (options.stopPropagation) event.stopPropagation();
        match.focus();
        return;
      }
    }
    if (options.stopPropagation) event.stopPropagation();
  });
}

function isTextField(field: HTMLInputElement | HTMLTextAreaElement): boolean {
  if (field instanceof HTMLTextAreaElement) return true;
  return field instanceof HTMLInputElement
    && ['text', 'search', 'url', 'email', 'password', 'tel'].includes(field.type);
}

function selectField(
  field: HTMLInputElement | HTMLTextAreaElement,
  start: number,
  end: number
): void {
  const max = field.value.length;
  field.focus();
  field.setSelectionRange(Math.min(start, max), Math.min(end, max));
}

function replaceFieldSelection(
  field: HTMLInputElement | HTMLTextAreaElement,
  start: number,
  end: number,
  text: string
): void {
  selectField(field, start, end);
  if (document.execCommand('insertText', false, text)) return;

  const max = field.value.length;
  const from = Math.min(start, max);
  const to = Math.min(end, max);
  field.value = field.value.slice(0, from) + text + field.value.slice(to);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  const caret = from + text.length;
  field.setSelectionRange(caret, caret);
}

function showFieldMenu(
  event: MouseEvent,
  field: HTMLInputElement | HTMLTextAreaElement
): void {
  const start = Math.min(field.selectionStart ?? 0, field.selectionEnd ?? 0);
  const end = Math.max(field.selectionStart ?? 0, field.selectionEnd ?? 0);
  const selection = field.value.slice(start, end);
  const locked = field.readOnly || field.disabled;

  showContextMenu(event, [[
    {
      label: 'Cut',
      icon: 'i-cut',
      shortcut: 'Ctrl+X',
      disabled: !selection || locked,
      run: () => {
        void copyText(selection, undefined, 'Could not cut').then((copied) => {
          if (!copied) return;
          replaceFieldSelection(field, start, end, '');
        });
      }
    },
    {
      label: 'Copy',
      icon: 'i-copy',
      shortcut: 'Ctrl+C',
      disabled: !selection,
      run: () => {
        selectField(field, start, end);
        void copyText(selection);
      }
    },
    {
      label: 'Paste',
      icon: 'i-clipboard',
      shortcut: 'Ctrl+V',
      disabled: locked,
      run: () => {
        void readClipboardText().then((text) => {
          replaceFieldSelection(field, start, end, text);
        }).catch((error: unknown) => showToast(`Could not read the clipboard: ${String(error)}`));
      }
    },
    {
      label: 'Select all',
      icon: 'i-text-select',
      shortcut: 'Ctrl+A',
      disabled: field.value.length === 0,
      run: () => {
        field.focus();
        field.select();
      }
    }
  ]]);
}

export function installContextMenu(): void {
  if (installed) return;
  installed = true;

  document.addEventListener('contextmenu', (event) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    closeContextMenu(false);

    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!target) return;
    if (target.closest('.CodeMirror')) return;

    const field = target.closest<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
    if (field && isTextField(field)) showFieldMenu(event, field);
  });

  document.addEventListener('pointerdown', (event) => {
    const entries = openEntries();
    if (entries.length === 0) return;
    const target = event.target as Node;
    let containing = -1;
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      if (entries[index]?.menu.contains(target)) {
        containing = index;
        break;
      }
    }
    if (containing >= 0) {
      for (const entry of entries.slice(containing + 1)) dismissEntry(entry, false);
      return;
    }
    if (entries.some((entry) => entry.options.trigger?.contains(target))) return;
    closeContextMenu(false);
  }, true);

  document.addEventListener('keydown', (event) => {
    const entries = openEntries();
    if (entries.length === 0) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeTopMenu(true);
      return;
    }
    if (!entries.some((entry) => entry.menu.contains(event.target as Node))) {
      event.stopImmediatePropagation();
    }
  });

  window.addEventListener('blur', () => closeContextMenu(false));
  window.addEventListener('resize', () => closeContextMenu(false));
  document.addEventListener('scroll', (event) => {
    const entries = openEntries();
    if (entries.length === 0) return;
    if (entries.some((entry) => entry.menu.contains(event.target as Node))) return;
    closeContextMenu(false);
  }, true);
}
