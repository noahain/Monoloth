import { showContextMenu } from './context-menu';
import { placePillFluid } from './motion';

export interface ShellApi {
  init(savedWidth?: unknown): void;
  setCollapsed(next: boolean): void;
  isCollapsed(): boolean;
  setCloseGuard(guard: (() => Promise<boolean>) | null): void;
  setGroupBar(element: HTMLElement | null): void;
}

export interface IndicatorRect {
  width: string;
  left: string;
}

export function indicatorStyle(active: { offsetWidth: number; offsetLeft: number }): IndicatorRect {
  return { width: `${active.offsetWidth}px`, left: `${active.offsetLeft}px` };
}

let layoutHoldTimer = 0;

/* Hold PTY resizes while a layout transition (sidebar or split) runs. */
export function holdTerminalResizes(duration = 220): void {
  document.body.classList.add('is-layout-animating');
  window.clearTimeout(layoutHoldTimer);
  layoutHoldTimer = window.setTimeout(() => {
    document.body.classList.remove('is-layout-animating');
  }, duration);
}

export function createShell(): ShellApi {
  let collapsed = false;
  let lead: HTMLElement | null = null;
  let slot: HTMLElement | null = null;
  let slotRule: HTMLElement | null = null;
  let wsWrap: HTMLElement | null = null;
  let work: HTMLElement | null = null;
  let app: HTMLElement | null = null;
  let groupBar: HTMLElement | null = null;
  let tabsEl: HTMLElement | null = null;
  let indicator: HTMLElement | null = null;
  let resizer: HTMLElement | null = null;
  let closeGuard: (() => Promise<boolean>) | null = null;
  let closing = false;

  const DEFAULT_SIDEBAR = 264;
  const MIN_SIDEBAR = 180;
  const MAX_SIDEBAR = 480;
  const MIN_STAGE = 360;
  const SIDEBAR_STEP = 8;

  let sidebarWidth = DEFAULT_SIDEBAR;

  function clampWidth(value: number): number {
    const ceiling = Math.min(MAX_SIDEBAR, window.innerWidth - MIN_STAGE);
    return Math.round(Math.min(Math.max(MIN_SIDEBAR, ceiling), Math.max(MIN_SIDEBAR, value)));
  }

  function setSidebarWidth(value: number): number {
    sidebarWidth = clampWidth(value);
    document.documentElement.style.setProperty('--w-sidebar', `${sidebarWidth}px`);
    resizer?.setAttribute('aria-valuenow', String(sidebarWidth));
    return sidebarWidth;
  }

  function persistSidebarWidth(): void {
    void window.monolithApi?.set_config('sidebar_width', sidebarWidth).catch(() => {});
  }

  function cache(): void {
    lead = document.querySelector<HTMLElement>('.sidebar__lead');
    slot = document.getElementById('collapse-slot');
    slotRule = document.querySelector<HTMLElement>('.collapse-slot__rule');
    wsWrap = document.querySelector<HTMLElement>('.sidebar__lead > .ws');
    work = document.getElementById('work');
    app = document.getElementById('app');
    groupBar = document.getElementById('group-bar-1');
    tabsEl = document.getElementById('tabs-1');
    indicator = document.getElementById('tab-indicator-1');
    resizer = document.getElementById('sidebar-resizer');
  }

  function moveIndicator(): void {
    const active = tabsEl?.querySelector<HTMLElement>('.tab.is-active');
    if (!active || !indicator) return;

    if (
      indicator.style.width
      && placePillFluid(indicator, active.offsetLeft, active.offsetWidth, false)
    ) return;

    const rect = indicatorStyle(active);
    indicator.style.width = rect.width;
    indicator.style.left = rect.left;
  }

  function setCollapsed(next: boolean): void {
    const changed = next !== collapsed;
    collapsed = next;
    work?.classList.toggle('is-collapsed', next);
    app?.classList.toggle('is-collapsed', next);

    /* Terminal surfaces hold their redraws while the sidebar travels. */
    if (changed) {
      holdTerminalResizes();
    }

    /* Keep the toggle and workspace switcher in the DOM exactly once. The
       lead is their resting home; the first group's strip is the detached home. */
    const home = next ? (groupBar ?? document.querySelector<HTMLElement>('.group__bar')) : lead;
    const bar = groupBar ?? document.querySelector<HTMLElement>('.group__bar');
    bar?.classList.toggle('has-collapse-slot', next);
    if (slot && home) {
      home.insertBefore(slot, home.firstChild);
      if (wsWrap) home.insertBefore(wsWrap, slot.nextSibling);
      if (slotRule) home.insertBefore(slotRule, wsWrap ? wsWrap.nextSibling : slot.nextSibling);
    }
  }

  function toggleCollapsed(): void {
    setCollapsed(!collapsed);
  }

  async function requestClose(): Promise<void> {
    if (closing) return;
    closing = true;

    try {
      if (closeGuard && !(await closeGuard())) return;
      await window.monolithApi.close_window().catch(() => {});
    } finally {
      closing = false;
    }
  }

  function wireWindowControls(): void {
    const min = document.getElementById('btn-min');
    const max = document.getElementById('btn-max');
    const close = document.getElementById('btn-close');

    min?.addEventListener('click', () => {
      void window.monolithApi.minimize_window().catch(() => {});
    });
    max?.addEventListener('click', () => {
      void window.monolithApi.toggle_maximize_window().catch(() => {});
    });
    close?.addEventListener('click', () => {
      void requestClose();
    });
  }

  function wireResizer(): void {
    const handle = resizer;
    if (!handle) return;

    let dragging = false;

    const apply = (clientX: number): void => {
      const left = work?.getBoundingClientRect().left ?? 0;
      setSidebarWidth(clientX - left);
    };

    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      dragging = true;
      handle.setPointerCapture(event.pointerId);
      work?.classList.add('is-resizing');
      document.body.style.cursor = 'col-resize';
      event.preventDefault();
    });

    handle.addEventListener('pointermove', (event) => {
      if (dragging) apply(event.clientX);
    });

    const stop = (): void => {
      if (!dragging) return;
      dragging = false;
      work?.classList.remove('is-resizing');
      document.body.style.cursor = '';
      persistSidebarWidth();
    };

    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);

    handle.addEventListener('dblclick', () => {
      holdTerminalResizes();
      setSidebarWidth(DEFAULT_SIDEBAR);
      persistSidebarWidth();
    });

    handle.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? SIDEBAR_STEP * 4 : SIDEBAR_STEP;
      let next: number | null = null;
      if (event.key === 'ArrowLeft') next = sidebarWidth - step;
      if (event.key === 'ArrowRight') next = sidebarWidth + step;
      if (event.key === 'Home') next = MIN_SIDEBAR;
      if (event.key === 'End') next = MAX_SIDEBAR;
      if (next == null) return;
      event.preventDefault();
      holdTerminalResizes();
      setSidebarWidth(next);
      persistSidebarWidth();
    });
  }

  function wireTitlebarMenu(): void {
    const open = (event: MouseEvent): void => {
      if (event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('#ws-chip')) return;
      event.preventDefault();
      showContextMenu(event, [
        [
          {
            label: 'Minimize',
            icon: 'i-min',
            run: () => { void window.monolithApi.minimize_window().catch(() => {}); }
          },
          {
            label: 'Maximize / Restore',
            icon: 'i-max',
            run: () => { void window.monolithApi.toggle_maximize_window().catch(() => {}); }
          }
        ],
        [
          {
            label: 'Close',
            icon: 'i-x',
            danger: true,
            run: () => { void requestClose(); }
          }
        ]
      ]);
    };

    document.getElementById('app-trail')?.addEventListener('contextmenu', open);
    document.querySelector<HTMLElement>('.sidebar__lead')?.addEventListener('contextmenu', open);
  }

  function init(savedWidth?: unknown): void {
    cache();
    if (!work || !slot) {
      console.error('[v3] shell markup incomplete');
      return;
    }

    work.classList.add('is-resizing');
    if (typeof savedWidth === 'number' && Number.isFinite(savedWidth)) {
      setSidebarWidth(savedWidth);
    } else {
      setSidebarWidth(sidebarWidth);
    }
    window.requestAnimationFrame(() => work?.classList.remove('is-resizing'));

    wireResizer();
    document.getElementById('btn-sidebar')?.addEventListener('click', toggleCollapsed);
    wireWindowControls();
    wireTitlebarMenu();

    window.addEventListener('resize', () => window.requestAnimationFrame(moveIndicator));
  }

  return {
    init,
    setCollapsed,
    isCollapsed: () => collapsed,
    setCloseGuard: (guard) => {
      closeGuard = guard;
    },
    setGroupBar(element: HTMLElement | null): void {
      groupBar = element;
      setCollapsed(collapsed);
    }
  };
}

export const shell = createShell();
