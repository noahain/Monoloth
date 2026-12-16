import { enhanceLiquidGlass } from './liquid-glass';

export interface DialogOptions {
  defaultIndex?: number;
  cancelValue?: number | null;
  destructive?: boolean;
  alert?: boolean;
}

let dialogCounter = 0;

function requireElement<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`dialog is missing ${selector}`);
  return element;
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
    buttons.forEach((label, index) => {
      const button = document.createElement('button');
      button.className = `btn${index === defaultIndex
        ? (options.destructive ? ' btn--danger-fill' : ' btn--primary')
        : ''}`;
      button.textContent = label;
      button.addEventListener('click', () => {
        dialog.close();
        resolve(index);
      });
      foot.appendChild(button);
    });

    let glassCleanup: (() => void) | null = null;
    dialog.addEventListener('close', () => {
      glassCleanup?.();
      dialog.remove();
      resolve(cancelIndex);
    });

    document.body.appendChild(dialog);
    dialog.showModal();
    glassCleanup = enhanceLiquidGlass(dialog);

    let downOnBackdrop = false;
    dialog.addEventListener('pointerdown', (event) => {
      downOnBackdrop = event.target === dialog;
    });
    dialog.addEventListener('click', (event) => {
      if (downOnBackdrop && event.target === dialog) dialog.close();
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
  options?: { destructive?: boolean }
): Promise<boolean> {
  return open(title, paragraph(message), ['OK', 'Cancel'], {
    defaultIndex: 0,
    cancelValue: 1,
    alert: true,
    destructive: options?.destructive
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

export function showChoice(title: string, buttons: string[]): Promise<number> {
  return open(title, null, buttons).then((index) => index ?? buttons.length - 1);
}
