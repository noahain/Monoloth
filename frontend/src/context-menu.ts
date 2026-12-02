import { show as showToast } from './toast';

export interface ContextMenuItem {
  label: string;
  icon?: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  run(): void | Promise<void>;
}

export interface ContextMenuOptions {
  footer?: string;
}

interface MenuPlacement {
  left: number;
  top: number;
}

const MENU_EXIT_MS = 120;
const VIEWPORT_EDGE = 8;

let activeMenu: HTMLElement | null = null;
let exitTimer: number | null = null;
let previousFocus: HTMLElement | null = null;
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

function removeMenu(): void {
  if (exitTimer !== null) {
    window.clearTimeout(exitTimer);
    exitTimer = null;
  }
  activeMenu?.remove();
  activeMenu = null;
}

export function closeContextMenu(restoreFocus = false): void {
  const menu = activeMenu;
  if (!menu || menu.classList.contains('is-leaving')) return;

  menu.classList.add('is-leaving');
  if (exitTimer !== null) window.clearTimeout(exitTimer);
  exitTimer = window.setTimeout(() => {
    menu.remove();
    if (activeMenu === menu) activeMenu = null;
    exitTimer = null;
  }, MENU_EXIT_MS);

  const target = previousFocus;
  previousFocus = null;
  if (restoreFocus && target?.isConnected && !menu.contains(target)) {
    window.requestAnimationFrame(() => target.focus());
  }
}

export function showContextMenu(
  event: MouseEvent,
  groups: ContextMenuItem[][],
  options: ContextMenuOptions = {}
): void {
  event.preventDefault();

  const visible = groups
    .map((group) => group.filter((item) => item.label.length > 0))
    .filter((group) => group.length > 0);
  if (visible.length === 0 && !options.footer) {
    closeContextMenu(false);
    return;
  }

  removeMenu();
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const menu = document.createElement('div');
  menu.className = 'ws-menu context-menu';
  menu.tabIndex = -1;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Context menu');
  menu.dataset.contextMenu = '';

  for (const group of visible) {
    const section = document.createElement('div');
    section.className = 'ws-menu__group';

    for (const item of group) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ws-menu__item' + (item.danger ? ' is-danger' : '');
      button.setAttribute('role', 'menuitem');
      button.disabled = item.disabled === true;

      const iconSlot = document.createElement('span');
      iconSlot.className = 'ws-menu__icon';
      iconSlot.setAttribute('aria-hidden', 'true');
      if (item.icon) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'i i--sm');
        const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        use.setAttribute('href', `#${item.icon}`);
        svg.appendChild(use);
        iconSlot.appendChild(svg);
      }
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
        closeContextMenu(false);
        Promise.resolve()
          .then(() => item.run())
          .catch((error: unknown) => showToast(String(error)));
      });

      section.appendChild(button);
    }

    menu.appendChild(section);
  }

  if (options.footer) {
    const section = document.createElement('div');
    section.className = 'ws-menu__group';
    const footer = document.createElement('div');
    footer.className = 'ws-menu__path trunc';
    footer.textContent = options.footer;
    section.appendChild(footer);
    menu.appendChild(section);
  }

  const target = event.target instanceof HTMLElement ? event.target : null;
  const host = target?.closest<HTMLDialogElement>('dialog[open]') ?? document.body;
  host.appendChild(menu);
  if (host.tagName === 'DIALOG') {
    host.addEventListener('close', () => closeContextMenu(false), { once: true });
  }

  const rect = target?.getBoundingClientRect();
  const hasPoint = event.clientX !== 0 || event.clientY !== 0;
  const x = hasPoint ? event.clientX : (rect ? rect.left + rect.width / 2 : 0);
  const y = hasPoint ? event.clientY : (rect ? rect.top + rect.height / 2 : 0);
  const placement = placeContextMenu(
    x,
    y,
    menu.offsetWidth,
    menu.offsetHeight,
    window.innerWidth,
    window.innerHeight
  );
  menu.style.left = `${placement.left}px`;
  menu.style.top = `${placement.top}px`;
  menu.style.transformOrigin = `${x - placement.left}px ${y - placement.top}px`;

  menu.classList.add('is-entering');
  void menu.offsetWidth;
  menu.classList.remove('is-entering');
  activeMenu = menu;

  menu.addEventListener('keydown', (keyboard) => {
    const items = [...menu.querySelectorAll<HTMLButtonElement>('.ws-menu__item:not(:disabled)')];

    if (keyboard.key === 'Escape') {
      keyboard.preventDefault();
      keyboard.stopPropagation();
      closeContextMenu(true);
      return;
    }
    if (keyboard.key === 'Tab') {
      keyboard.preventDefault();
      keyboard.stopPropagation();
      closeContextMenu(true);
      return;
    }
    if (
      keyboard.key === 'ArrowDown'
      || keyboard.key === 'ArrowUp'
      || keyboard.key === 'Home'
      || keyboard.key === 'End'
    ) {
      keyboard.preventDefault();
      keyboard.stopPropagation();
      if (items.length === 0) return;
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      let next = 0;
      if (keyboard.key === 'End') next = items.length - 1;
      else if (keyboard.key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % items.length;
      else if (keyboard.key === 'ArrowUp') next = index <= 0 ? items.length - 1 : index - 1;
      items[next]?.focus();
      return;
    }

    keyboard.stopPropagation();
  });

  menu.addEventListener('pointerdown', (pointer) => {
    if (!(pointer.target as HTMLElement).closest('button')) menu.focus();
  });

  const first = menu.querySelector<HTMLButtonElement>('.ws-menu__item:not(:disabled)');
  if (first) first.focus();
  else menu.focus();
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
      shortcut: 'Ctrl+X',
      disabled: !selection || locked,
      run: () => {
        void navigator.clipboard.writeText(selection).then(() => {
          replaceFieldSelection(field, start, end, '');
        }).catch(() => showToast('Could not cut'));
      }
    },
    {
      label: 'Copy',
      shortcut: 'Ctrl+C',
      disabled: !selection,
      run: () => {
        selectField(field, start, end);
        void navigator.clipboard.writeText(selection).catch(() => showToast('Could not copy'));
      }
    },
    {
      label: 'Paste',
      shortcut: 'Ctrl+V',
      disabled: locked,
      run: () => {
        void navigator.clipboard.readText().then((text) => {
          replaceFieldSelection(field, start, end, text);
        }).catch(() => showToast('Could not read the clipboard'));
      }
    },
    {
      label: 'Select all',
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
    if (!activeMenu) return;
    if (activeMenu.contains(event.target as Node)) return;
    closeContextMenu(false);
  }, true);

  document.addEventListener('keydown', (event) => {
    if (!activeMenu) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeContextMenu(true);
      return;
    }
    if (!activeMenu.contains(event.target as Node)) event.stopImmediatePropagation();
  });

  window.addEventListener('blur', () => closeContextMenu(false));
  window.addEventListener('resize', () => closeContextMenu(false));
  document.addEventListener('scroll', (event) => {
    if (!activeMenu) return;
    if (activeMenu.contains(event.target as Node)) return;
    closeContextMenu(false);
  }, true);
}
