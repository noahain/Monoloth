import { svgIcon } from './icons';
import { enhanceLiquidGlass } from './liquid-glass';
import { motionMode, reducedMotion } from './motion';
import { acquireOverlay, overlayViewportRect } from './overlay-lock';
import { cleanupDialogFusion, closeDialogFusion, openDialogFusion } from './overlay-fusion';

export interface DialogOptions {
  defaultIndex?: number;
  cancelValue?: number | null;
  destructive?: boolean;
  alert?: boolean;
  prefKey?: string;
  prefLabel?: string;
  anchor?: HTMLElement | null;
}

let dialogCounter = 0;
let lastPointerTarget: HTMLElement | null = null;
let pointerClearTimer = 0;
let pointerTrackingInstalled = false;

function requireElement<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`dialog is missing ${selector}`);
  return element;
}

export function isDialogSuppressed(key: string): boolean {
  return window.__monolithGuardPrefs?.[key] === false;
}

function rememberDialogPreference(key: string): void {
  const prefs = window.__monolithGuardPrefs ?? {};
  prefs[key] = false;
  window.__monolithGuardPrefs = prefs;
  window.dispatchEvent(new CustomEvent('monolith:dialogprefschange'));
  if (!window.monolithApi) return;
  void window.monolithApi.get_config('confirm_dialog_prefs').then((raw) => {
    const current = raw && typeof raw === 'object' && !Array.isArray(raw)
      ? { ...(raw as Record<string, unknown>) }
      : {};
    current[key] = false;
    return window.monolithApi.set_config('confirm_dialog_prefs', current);
  }).catch(() => {});
}

function installPointerTracking(): void {
  if (pointerTrackingInstalled) return;
  pointerTrackingInstalled = true;
  document.addEventListener('pointerdown', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const candidate = target?.closest<HTMLElement>(
      'button, [role="button"], .tab, .row, .ws-chip, .ws-menu__item'
    ) ?? null;
    lastPointerTarget = candidate?.classList.contains('tab__action')
      ? candidate.closest<HTMLElement>('.tab') ?? candidate
      : candidate;
    if (pointerClearTimer) window.clearTimeout(pointerClearTimer);
    pointerClearTimer = window.setTimeout(() => {
      lastPointerTarget = null;
      pointerClearTimer = 0;
    }, 800);
  }, true);
}

function resolveAnchor(explicit?: HTMLElement | null): HTMLElement | null {
  installPointerTracking();
  if (explicit?.isConnected) return explicit;
  if (lastPointerTarget?.isConnected) {
    const box = lastPointerTarget.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) return lastPointerTarget;
  }
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body && active.isConnected) {
    const box = active.getBoundingClientRect();
    if (box.width > 0 && box.height > 0 && box.width <= 240 && box.height <= 80) return active;
  }
  return null;
}

export function open(
  title: string,
  body: HTMLElement | null,
  buttons: string[],
  options: DialogOptions = {}
): Promise<number | null> {
  const defaultIndex = options.defaultIndex ?? buttons.length - 1;
  const cancelIndex = options.cancelValue === undefined ? defaultIndex : options.cancelValue;

  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'modal modal--dialog';
    dialog.innerHTML =
      '<div class="modal__frame">' +
      '<div class="modal__head"><div class="modal__title"></div></div>' +
      (body ? '<div class="modal__body"><div class="modal__content"></div></div>' : '') +
      '<div class="modal__foot"></div>' +
      '</div>';

    const dialogId = ++dialogCounter;
    const titleEl = requireElement<HTMLElement>(dialog, '.modal__title');
    titleEl.textContent = title;
    titleEl.id = `monolith-dialog-title-${dialogId}`;
    dialog.setAttribute('aria-labelledby', titleEl.id);
    if (options.alert) dialog.setAttribute('role', 'alertdialog');
    if (body) {
      if (body.tagName !== 'INPUT' && !body.id) {
        body.id = `monolith-dialog-body-${dialogId}`;
        dialog.setAttribute('aria-describedby', body.id);
      }
      requireElement<HTMLElement>(dialog, '.modal__content').appendChild(body);
    }

    const foot = requireElement<HTMLElement>(dialog, '.modal__foot');
    let prefInput: HTMLInputElement | null = null;
    if (options.prefKey) {
      const row = document.createElement('div');
      row.className = 'modal__pref';
      const label = document.createElement('label');
      label.className = 'check check--label';
      prefInput = document.createElement('input');
      prefInput.type = 'checkbox';
      const box = document.createElement('span');
      box.className = 'check__box';
      box.appendChild(svgIcon('i-check', 'i i--xs'));
      const text = document.createElement('span');
      text.className = 'check__label';
      text.textContent = options.prefLabel ?? "Don't ask again";
      label.append(prefInput, box, text);
      row.appendChild(label);
      foot.parentElement?.insertBefore(row, foot);
    }

    let closing = false;
    let glassCleanup: (() => void) | null = null;
    let removed = false;
    let releaseOverlay: (() => void) | null = null;
    const removeDialog = (): void => {
      if (removed) return;
      removed = true;
      cleanupDialogFusion(dialog);
      glassCleanup?.();
      glassCleanup = null;
      dialog.remove();
      releaseOverlay?.();
      releaseOverlay = null;
      resolve(cancelIndex);
    };

    const requestClose = (index: number | null): void => {
      if (closing) return;
      closing = true;
      if (index !== null && options.prefKey && prefInput?.checked && index !== cancelIndex) {
        rememberDialogPreference(options.prefKey);
      }
      const result = index ?? cancelIndex;
      if (closeDialogFusion(dialog, () => { dialog.close(); })) {
        resolve(result);
        return;
      }
      dialog.close();
      resolve(result);
    };

    buttons.forEach((label, index) => {
      const button = document.createElement('button');
      button.className = `btn${index === defaultIndex
        ? (options.destructive ? ' btn--danger-fill' : ' btn--primary')
        : ''}`;
      button.textContent = label;
      button.addEventListener('click', () => requestClose(index));
      foot.appendChild(button);
    });

    dialog.addEventListener('close', () => {
      resolve(cancelIndex);
      if (reducedMotion()) {
        removeDialog();
        return;
      }
      window.setTimeout(removeDialog, motionMode() === 'fluid' ? 190 : 110);
    });

    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      requestClose(null);
    });

    document.body.appendChild(dialog);
    dialog.showModal();
    releaseOverlay = acquireOverlay(() => dialog.isConnected ? overlayViewportRect() : null);
    const anchor = resolveAnchor(options.anchor);
    const fused = openDialogFusion(dialog, anchor, () => {
      if (removed || closing) return;
      glassCleanup = enhanceLiquidGlass(dialog);
    });
    if (!fused) glassCleanup = enhanceLiquidGlass(dialog);

    let downOnBackdrop = false;
    dialog.addEventListener('pointerdown', (event) => {
      downOnBackdrop = event.target === dialog;
    });
    dialog.addEventListener('click', (event) => {
      if (downOnBackdrop && event.target === dialog) requestClose(null);
    });

    const target = foot.querySelectorAll<HTMLButtonElement>('.btn')[defaultIndex];
    target?.focus();
  });
}

function paragraph(text: string): HTMLParagraphElement {
  const element = document.createElement('p');
  element.textContent = text;
  return element;
}

export function showConfirm(
  title: string,
  message: string,
  options?: { destructive?: boolean; prefKey?: string; prefLabel?: string }
): Promise<boolean> {
  return open(title, paragraph(message), ['OK', 'Cancel'], {
    defaultIndex: 0,
    cancelValue: 1,
    alert: true,
    destructive: options?.destructive,
    prefKey: options?.prefKey,
    prefLabel: options?.prefLabel
  }).then(
    (index) => index === 0
  );
}

export function showPrompt(title: string, placeholder = '', value = ''): Promise<string | null> {
  return new Promise((resolve) => {
    const field = document.createElement('input');
    field.className = 'field';
    field.placeholder = placeholder;
    field.value = value;

    void open(title, field, ['OK', 'Cancel'], { defaultIndex: 0, cancelValue: null }).then((index) => {
      resolve(index === 0 ? field.value : null);
    });
    requestAnimationFrame(() => {
      field.focus();
      if (value) field.select();
    });
  });
}

export function showChoice(
  title: string,
  buttons: string[],
  options?: DialogOptions
): Promise<number> {
  return open(title, null, buttons, options).then((index) => index ?? buttons.length - 1);
}
