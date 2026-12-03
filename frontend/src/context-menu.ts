import { readClipboardText } from './clipboard';
import { svgIcon } from './icons';
import { show as showToast } from './toast';

export interface ContextMenuItem {
  label: string;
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
  run(): void | Promise<void>;
}

export interface ContextMenuOptions {
  footer?: string;
  footerElement?: HTMLElement;
  className?: string;
  trigger?: HTMLElement;
  onClose?: () => void;
}

interface MenuPlacement {
  left: number;
  top: number;
}

const MENU_EXIT_MS = 120;
const VIEWPORT_EDGE = 8;

let activeMenu: HTMLElement | null = null;
let activeOptions: ContextMenuOptions | null = null;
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

function notifyClosed(): void {
  const options = activeOptions;
  activeOptions = null;
  options?.onClose?.();
}

function removeMenu(): void {
  if (exitTimer !== null) {
    window.clearTimeout(exitTimer);
    exitTimer = null;
  }
  activeMenu?.remove();
  activeMenu = null;
  notifyClosed();
}

export function isContextMenuOpen(): boolean {
  return activeMenu !== null && !activeMenu.classList.contains('is-leaving');
}

export function closeContextMenu(restoreFocus = false): void {
  const menu = activeMenu;
  if (!menu || menu.classList.contains('is-leaving')) return;

  const target = activeOptions?.trigger ?? previousFocus;
  menu.classList.add('is-leaving');
  notifyClosed();
  if (exitTimer !== null) window.clearTimeout(exitTimer);
  exitTimer = window.setTimeout(() => {
    menu.remove();
    if (activeMenu === menu) activeMenu = null;
    exitTimer = null;
  }, MENU_EXIT_MS);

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

  const target = event.target instanceof HTMLElement ? event.target : null;
  const rect = target?.getBoundingClientRect();
  const hasPoint = event.clientX !== 0 || event.clientY !== 0;
  const x = hasPoint ? event.clientX : (rect ? rect.left + rect.width / 2 : 0);
  const y = hasPoint ? event.clientY : (rect ? rect.top + rect.height / 2 : 0);
  const host = target?.closest<HTMLDialogElement>('dialog[open]') ?? document.body;
  presentMenu(x, y, host, groups, options);
}

export function showMenuAt(
  x: number,
  y: number,
  groups: ContextMenuItem[][],
  options: ContextMenuOptions = {}
): void {
  presentMenu(x, y, document.body, groups, options);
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

  removeMenu();
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const menu = document.createElement('div');
  menu.className = `ws-menu ${options.className ?? 'context-menu'}`;
  menu.tabIndex = -1;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Context menu');
  menu.dataset.contextMenu = '';

  for (const group of visible) {
    const section = document.createElement('div');
    section.className = 'ws-menu__group';

    for (const item of group) {
      const createButton = (extraClass = ''): HTMLButtonElement => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ws-menu__item'
          + extraClass
          + (item.danger ? ' is-danger' : '')
          + (item.current ? ' is-current' : '');
        button.setAttribute('role', 'menuitem');
        button.disabled = item.disabled === true;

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
          closeContextMenu(false);
          Promise.resolve()
            .then(() => item.run())
            .catch((error: unknown) => showToast(String(error)));
        });
        return button;
      };

      if (!item.action) {
        section.appendChild(createButton());
        continue;
      }

      const row = document.createElement('div');
      row.className = 'ws-menu__row';
      const main = createButton(' ws-menu__item--main');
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
        event.stopPropagation();
        closeContextMenu(false);
        Promise.resolve()
          .then(() => item.action?.run())
          .catch((error: unknown) => showToast(String(error)));
      });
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

  host.appendChild(menu);
  if (host.tagName === 'DIALOG') {
    host.addEventListener('close', () => closeContextMenu(false), { once: true });
  }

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
  activeOptions = { ...options };

  wireMenuKeys(menu, {
    close: () => closeContextMenu(true),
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
        void readClipboardText().then((text) => {
          replaceFieldSelection(field, start, end, text);
        }).catch((error: unknown) => showToast(`Could not read the clipboard: ${String(error)}`));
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
    if (activeOptions?.trigger?.contains(event.target as Node)) return;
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
