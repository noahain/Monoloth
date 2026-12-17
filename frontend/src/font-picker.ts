import { createMenuFusion, type MenuFusion } from './context-menu';
import {
  currentFontSettings,
  filterFontOptions,
  fontOptionsFor,
  importCustomFont,
  removeCustomFont,
  selectFont,
  type FontContext,
  type FontOption
} from './fonts';
import { svgIcon } from './icons';
import { enhanceLiquidGlass } from './liquid-glass';
import { motionMode, reducedMotion } from './motion';
import { show as showToast } from './toast';

export interface FontPickerHandle {
  refresh(): void;
  close(): void;
}

const VIEWPORT_EDGE = 8;

export function createFontPicker(trigger: HTMLButtonElement, context: FontContext): FontPickerHandle {
  let menuEl: HTMLElement | null = null;
  let fusion: MenuFusion | null = null;
  let glassCleanup: (() => void) | null = null;
  let globalCleanup: (() => void) | null = null;
  let searchInput: HTMLInputElement | null = null;
  let menuDialogHost: HTMLDialogElement | null = null;
  let closing = false;
  let picking = false;
  let closeTimer = 0;
  const contextLabel = context === 'app' ? 'App' : context === 'agent' ? 'Agent' : 'Terminal';

  function refresh(): void {
    const settings = currentFontSettings();
    const options = fontOptionsFor(context, settings.custom);
    const current = options.find((option) => option.value === settings[context]) ?? options[0];
    const preview = trigger.querySelector<HTMLElement>('.font-picker__preview');
    if (preview) {
      preview.textContent = current?.label ?? 'Default';
      preview.style.fontFamily = current?.stack ?? '';
    }
    trigger.setAttribute('aria-label', `${contextLabel} font: ${current?.label ?? 'Default'}`);
  }

  function releaseGlobalListeners(): void {
    globalCleanup?.();
    globalCleanup = null;
  }

  function closePicker(restoreFocus: boolean): void {
    if (closing || !menuEl) return;
    closing = true;
    releaseGlobalListeners();
    if (restoreFocus) trigger.focus();
    trigger.setAttribute('aria-expanded', 'false');
    const menu = menuEl;
    const cleanup = (): void => {
      if (closeTimer) {
        window.clearTimeout(closeTimer);
        closeTimer = 0;
      }
      glassCleanup?.();
      glassCleanup = null;
      if (menuDialogHost) menuDialogHost.style.overflow = '';
      menu.remove();
      if (menuEl === menu) {
        menuEl = null;
        menuDialogHost = null;
        fusion = null;
        searchInput = null;
      }
      closing = false;
    };

    if (fusion) {
      const activeFusion = fusion;
      fusion = null;
      activeFusion.close(cleanup);
      return;
    }

    menu.classList.add('is-leaving');
    const exitMs = motionMode() === 'fluid' && !reducedMotion() ? 300 : 120;
    closeTimer = window.setTimeout(cleanup, exitMs);
  }

  function openPicker(): void {
    if (menuEl || closing) return;
    const menu = document.createElement('div');
    menu.className = 'ws-menu font-menu';
    menu.tabIndex = -1;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', `${contextLabel} font`);

    const content = document.createElement('div');
    content.className = 'ws-menu__content';

    const searchWrap = document.createElement('div');
    searchWrap.className = 'font-menu__search';
    searchWrap.appendChild(svgIcon('i-search', 'i i--sm'));
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Search fonts…';
    input.setAttribute('aria-label', 'Search fonts');
    input.autocomplete = 'off';
    input.spellcheck = false;
    searchWrap.appendChild(input);

    const list = document.createElement('div');
    list.className = 'font-menu__list';

    const addGroup = document.createElement('div');
    addGroup.className = 'ws-menu__group font-menu__add-group';
    const addButton = document.createElement('button');
    addButton.type = 'button';
    addButton.className = 'ws-menu__item font-menu__add';
    const addIcon = document.createElement('span');
    addIcon.className = 'ws-menu__icon';
    addIcon.setAttribute('aria-hidden', 'true');
    addIcon.appendChild(svgIcon('i-plus'));
    const addLabel = document.createElement('span');
    addLabel.className = 'ws-menu__label';
    addLabel.textContent = 'Add custom font…';
    addButton.append(addIcon, addLabel);
    addGroup.appendChild(addButton);

    content.append(searchWrap, list, addGroup);
    menu.appendChild(content);

    const renderList = (query: string): void => {
      list.textContent = '';
      const options = fontOptionsFor(context);
      const current = currentFontSettings()[context];
      const filtered = filterFontOptions(options, query);
      const builtins = filtered.filter((option) => !option.custom);
      const customs = filtered.filter((option) => option.custom);

      const appendGroup = (title: string, items: FontOption[]): void => {
        if (items.length === 0) return;
        const group = document.createElement('div');
        group.className = 'ws-menu__group';
        const groupTitle = document.createElement('div');
        groupTitle.className = 'font-menu__group-label';
        groupTitle.textContent = title;
        group.appendChild(groupTitle);

        for (const option of items) {
          const row = document.createElement('div');
          row.className = 'ws-menu__row font-menu__row';

          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'ws-menu__item ws-menu__item--main font-menu__item'
            + (option.value === current ? ' is-current' : '');
          button.setAttribute('role', 'menuitemradio');
          button.setAttribute('aria-checked', String(option.value === current));
          button.dataset.fontValue = option.value;

          const sample = document.createElement('span');
          sample.className = 'font-menu__sample';
          sample.style.fontFamily = option.stack;
          sample.setAttribute('aria-hidden', 'true');
          sample.textContent = 'Aa';
          const label = document.createElement('span');
          label.className = 'ws-menu__label';
          label.textContent = option.label;
          const check = svgIcon('i-check', 'i i--sm font-menu__check');
          button.append(sample, label, check);
          button.addEventListener('click', () => {
            closePicker(true);
            void selectFont(context, option.value).catch(() => {
              showToast('Could not save font setting');
            });
          });

          if (option.custom) {
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'ws-menu__item ws-menu__item--action font-menu__remove';
            remove.setAttribute('aria-label', `Remove ${option.label}`);
            remove.appendChild(svgIcon('i-x', 'i i--sm'));
            remove.addEventListener('click', (event) => {
              event.stopPropagation();
              if (!option.custom) return;
              void removeCustomFont(option.custom.id)
                .then(() => {
                  if (menuEl === menu) {
                    renderList(input.value);
                    input.focus();
                  }
                })
                .catch(() => showToast('Could not remove font'));
            });
            row.append(button, remove);
          } else {
            row.appendChild(button);
          }
          group.appendChild(row);
        }
        list.appendChild(group);
      };

      appendGroup('Built-in', builtins);
      appendGroup('Custom', customs);
      if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'font-menu__empty';
        empty.textContent = 'No fonts match.';
        list.appendChild(empty);
      }
    };

    const focusItem = (index: number): void => {
      const items = [...list.querySelectorAll<HTMLButtonElement>('.font-menu__item:not(:disabled)')];
      if (items.length === 0) return;
      const wrapped = ((index % items.length) + items.length) % items.length;
      items[wrapped]?.focus();
    };

    input.addEventListener('input', () => renderList(input.value));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        focusItem(0);
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        list.querySelector<HTMLButtonElement>('.font-menu__item:not(:disabled)')?.click();
      }
    });
    input.addEventListener('focus', () => {
      if (input.value) input.select();
    });

    list.addEventListener('keydown', (event) => {
      const items = [...list.querySelectorAll<HTMLButtonElement>('.font-menu__item:not(:disabled)')];
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        focusItem(index + 1);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (index <= 0) input.focus();
        else focusItem(index - 1);
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        focusItem(0);
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        focusItem(items.length - 1);
      }
    });

    addButton.addEventListener('click', () => {
      if (picking) return;
      picking = true;
      void importCustomFont(context)
        .then((font) => {
          picking = false;
          if (!font) return;
          closePicker(true);
        })
        .catch((error: unknown) => {
          picking = false;
          showToast(String(error instanceof Error ? error.message : error));
          if (menuEl === menu) renderList(input.value);
        });
    });

    menu.addEventListener('pointerdown', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest('input, button')) menu.focus();
    });

    menuEl = menu;
    searchInput = input;
    renderList('');
    trigger.setAttribute('aria-expanded', 'true');

    const rect = trigger.getBoundingClientRect();
    const dialogHost = trigger.closest<HTMLDialogElement>('dialog[open]');
    menuDialogHost = dialogHost;
    const host = dialogHost ?? document.body;
    menu.style.left = '0px';
    menu.style.top = '0px';
    host.appendChild(menu);
    if (dialogHost) dialogHost.style.overflow = 'visible';
    const origin = menu.getBoundingClientRect();
    const width = menu.offsetWidth;
    const naturalHeight = menu.offsetHeight;
    const belowTrigger = window.innerHeight - VIEWPORT_EDGE - rect.top;
    if (belowTrigger < naturalHeight && belowTrigger >= 140) {
      menu.style.maxHeight = `${belowTrigger}px`;
    }
    const height = menu.offsetHeight;
    const left = Math.min(
      Math.max(VIEWPORT_EDGE, rect.left),
      Math.max(VIEWPORT_EDGE, window.innerWidth - width - VIEWPORT_EDGE)
    );
    const top = Math.min(
      Math.max(VIEWPORT_EDGE, rect.top),
      Math.max(VIEWPORT_EDGE, window.innerHeight - height - VIEWPORT_EDGE)
    );
    menu.style.left = `${left - origin.left}px`;
    menu.style.top = `${top - origin.top}px`;

    const useFusion = motionMode() === 'fluid' && !reducedMotion();
    if (useFusion) {
      fusion = createMenuFusion({
        menu,
        content,
        trigger,
        anchor: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        menuLeft: left,
        menuTop: top,
        onSettle: () => {
          if (menuEl === menu && !closing) glassCleanup = enhanceLiquidGlass(menu);
        }
      });
    } else {
      menu.classList.add('is-entering');
      void menu.offsetWidth;
      menu.classList.remove('is-entering');
      glassCleanup = enhanceLiquidGlass(menu);
    }

    const onPointerDown = (event: PointerEvent): void => {
      if (!menuEl) return;
      const target = event.target;
      if (target instanceof Node && (menu.contains(target) || trigger.contains(target))) return;
      closePicker(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || !menuEl) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closePicker(true);
    };
    const onResize = (): void => {
      closePicker(false);
    };
    const onScroll = (event: Event): void => {
      const target = event.target;
      if (target instanceof Node && menu.contains(target)) return;
      closePicker(false);
    };
    const onBlur = (): void => {
      if (!picking) closePicker(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', onBlur);
    globalCleanup = () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
    };

    window.requestAnimationFrame(() => {
      if (menuEl === menu && searchInput) searchInput.focus();
    });
  }

  trigger.addEventListener('click', () => {
    if (menuEl && !closing) {
      closePicker(false);
      return;
    }
    openPicker();
  });
  window.addEventListener('monolith:fontchange', refresh);
  refresh();

  return {
    refresh,
    close: () => closePicker(false)
  };
}
