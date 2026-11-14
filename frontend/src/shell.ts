import { show as showToast } from './toast';

export interface ShellApi {
  init(): void;
  setCollapsed(next: boolean): void;
  isCollapsed(): boolean;
  setCloseGuard(guard: (() => Promise<boolean>) | null): void;
}

export interface IndicatorRect {
  width: string;
  left: string;
}

export function indicatorStyle(active: { offsetWidth: number; offsetLeft: number }): IndicatorRect {
  return { width: `${active.offsetWidth}px`, left: `${active.offsetLeft}px` };
}

export function createShell(): ShellApi {
  let collapsed = false;
  let lead: HTMLElement | null = null;
  let slot: HTMLElement | null = null;
  let work: HTMLElement | null = null;
  let app: HTMLElement | null = null;
  let groupBar: HTMLElement | null = null;
  let tabsEl: HTMLElement | null = null;
  let indicator: HTMLElement | null = null;
  let stageEmpty: HTMLElement | null = null;
  let closeGuard: (() => Promise<boolean>) | null = null;
  let closing = false;

  function cache(): void {
    lead = document.querySelector<HTMLElement>('.sidebar__lead');
    slot = document.getElementById('collapse-slot');
    work = document.getElementById('work');
    app = document.getElementById('app');
    groupBar = document.getElementById('group-bar-1');
    tabsEl = document.getElementById('tabs-1');
    indicator = document.getElementById('tab-indicator-1');
    stageEmpty = document.getElementById('stage-empty');
  }

  function moveIndicator(): void {
    const active = tabsEl?.querySelector<HTMLElement>('.tab.is-active');
    if (!active || !indicator) return;

    const rect = indicatorStyle(active);
    indicator.style.width = rect.width;
    indicator.style.left = rect.left;
  }

  function setCollapsed(next: boolean): void {
    collapsed = next;
    work?.classList.toggle('is-collapsed', next);
    app?.classList.toggle('is-collapsed', next);
    slot?.classList.toggle('is-detached', next);

    /* Keep the toggle in the DOM exactly once. The lead is the
       resting home; the first group's strip is the detached home. */
    const home = next ? groupBar : lead;
    if (slot && home && slot.parentNode !== home) {
      home.insertBefore(slot, home.firstChild);
    }
  }

  function toggleCollapsed(): void {
    setCollapsed(!collapsed);
  }

  /* PHASE 3: delete this fixture and let groups.ts render tabs. */
  function renderFixtureTabs(): void {
    const tabs = tabsEl;
    if (!tabs) return;
    const names = ['Terminal', 'Agent'];

    names.forEach((name, index) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = `tab${index === 0 ? ' is-active' : ''}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', index === 0 ? 'true' : 'false');

      const label = document.createElement('span');
      label.className = 'tab__label';
      label.textContent = name;
      tab.appendChild(label);

      tab.addEventListener('click', () => {
        tabs.querySelectorAll<HTMLElement>('.tab').forEach((element) => {
          element.classList.remove('is-active');
          element.setAttribute('aria-selected', 'false');
        });
        tab.classList.add('is-active');
        tab.setAttribute('aria-selected', 'true');
        moveIndicator();
      });

      tabs.appendChild(tab);
    });

    if (stageEmpty) stageEmpty.hidden = true;
    window.requestAnimationFrame(moveIndicator);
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

  function wireTrailStubs(): void {
    for (const id of ['btn-palette', 'btn-settings']) {
      const button = document.getElementById(id);
      button?.addEventListener('click', () => console.info(`[v3] ${id} arrives in Phase 5`));
    }
  }

  function wireToastTest(): void {
    document.getElementById('btn-toast')?.addEventListener('click', () => {
      showToast('Toast host is working');
    });
  }

  function init(): void {
    cache();
    if (!work || !slot || !groupBar) {
      console.error('[v3] shell markup incomplete');
      return;
    }

    document.getElementById('btn-sidebar')?.addEventListener('click', toggleCollapsed);
    wireWindowControls();
    wireTrailStubs();
    wireToastTest();
    renderFixtureTabs();

    window.addEventListener('resize', () => window.requestAnimationFrame(moveIndicator));
  }

  return {
    init,
    setCollapsed,
    isCollapsed: () => collapsed,
    setCloseGuard: (guard) => {
      closeGuard = guard;
    }
  };
}

export const shell = createShell();
