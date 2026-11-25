import { showChoice } from './dialog';
import { matches } from './shortcuts';
import { shell, indicatorStyle } from './shell';
import { surfaces, type SurfaceInstance, type SurfaceTab } from './surfaces';

export function defaultAgent(): string {
  const settings = window.__monolithAgentSettings;
  const value = settings?.default || 'opencode';
  const custom = settings?.custom?.find((agent) => agent.name === value);
  return custom?.command || value;
}

const BUILTIN_AGENTS = [
  { label: 'Claude Code', command: 'claude', icon: 'i-agent-claude', mark: true },
  { label: 'Codex', command: 'codex', icon: 'i-agent-codex', mark: true },
  { label: 'OpenCode', command: 'opencode', icon: 'i-agent-opencode', mark: true },
  { label: 'Cursor', command: 'cursor-agent', icon: 'i-agent-cursor', mark: true }
];

function agentIcon(id: string, mark = false): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', mark ? 'i i--sm i--mark' : 'i i--sm');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${id}`);
  svg.appendChild(use);
  return svg;
}

function agentLabel(command: string): string {
  const builtin = BUILTIN_AGENTS.find((agent) => agent.command === command);
  if (builtin) return builtin.label;
  const custom = window.__monolithAgentSettings?.custom?.find((agent) => agent.command === command);
  return custom?.name ?? 'Agent';
}

async function setAgentDefault(value: string): Promise<void> {
  const agent = window.__monolithAgentSettings;
  const custom = agent?.custom ?? [];
  const pickOnNewTab = agent?.pickOnNewTab === true;
  window.__monolithAgentSettings = { default: value, custom, pickOnNewTab };
  const input = document.querySelector<HTMLInputElement>('#settings-agent');
  if (input) input.value = value;
  if (!window.monolithApi) return;
  await window.monolithApi.set_config('agent', { default: value, custom, pickOnNewTab });
}

export type SplitDir = 'row' | 'column';

export interface Tab extends SurfaceTab {
  id: string;
  type: string;
  pinned: boolean;
  surface?: SurfaceInstance | null;
}

export interface GroupNode {
  kind: 'group';
  id: string;
  activeTab: string | null;
  tabs: Tab[];
}

export interface SplitNode {
  kind: 'split';
  id: string;
  dir: SplitDir;
  sizes: number[];
  children: LayoutNode[];
}

export type LayoutNode = GroupNode | SplitNode;

export interface SerializedTab {
  id: string;
  type: string;
  pinned: true;
  agent?: string | null;
  cwd?: string;
  path?: string;
  root?: string;
}

export interface SerializedGroup {
  kind: 'group';
  id: string;
  activeTab: string | null;
  tabs: SerializedTab[];
}

export interface SerializedSplit {
  kind: 'split';
  id: string;
  dir: SplitDir;
  sizes: number[];
  children: SerializedNode[];
}

export type SerializedNode = SerializedGroup | SerializedSplit;

let idCounter = 1;

function nextId(prefix: string): string {
  const id = `${prefix}${idCounter}`;
  idCounter += 1;
  return id;
}

function reserveId(id: string, prefix: string): string {
  const match = new RegExp(`^${prefix}(\\d+)$`).exec(id);
  if (match) idCounter = Math.max(idCounter, Number(match[1]) + 1);
  return id;
}

export function emptyGroup(): GroupNode {
  return { kind: 'group', id: nextId('g'), activeTab: null, tabs: [] };
}

export function normalizeSizes(sizes: number[], count = sizes.length): number[] {
  if (count <= 0) return [];
  if (count === 1) return [1];

  const source = Array.from({ length: count }, (_, index) => {
    const value = Number(sizes[index]);
    return Number.isFinite(value) ? value : 1 / count;
  });
  const clamped = source.map((value) => Math.min(0.9, Math.max(0.1, value)));
  const total = clamped.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return Array.from({ length: count }, () => 1 / count);

  const normalized = clamped.map((value) => value / total);
  const head = normalized.slice(0, -1).reduce((sum, value) => sum + value, 0);
  normalized[count - 1] = 1 - head;
  return normalized;
}

export function findGroup(node: LayoutNode, id: string): GroupNode | null {
  if (node.kind === 'group') return node.id === id ? node : null;
  for (const child of node.children) {
    const found = findGroup(child, id);
    if (found) return found;
  }
  return null;
}

function findNode(node: LayoutNode, id: string): LayoutNode | null {
  if (node.id === id) return node;
  if (node.kind === 'group') return null;
  for (const child of node.children) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

export function groups(node: LayoutNode): GroupNode[] {
  if (node.kind === 'group') return [node];
  return node.children.flatMap((child) => groups(child));
}

export function removeTab(node: LayoutNode, tabId: string): LayoutNode {
  if (node.kind === 'split') {
    node.children = node.children.map((child) => removeTab(child, tabId));
    return node;
  }

  const index = node.tabs.findIndex((tab) => tab.id === tabId);
  if (index < 0) return node;

  node.tabs.splice(index, 1);
  if (node.activeTab === tabId) {
    const next = node.tabs[index - 1] ?? node.tabs[index] ?? null;
    node.activeTab = next?.id ?? null;
  }
  return node;
}

export function insertTab(node: LayoutNode, groupId: string, tab: Tab, index?: number): LayoutNode {
  const group = findGroup(node, groupId);
  if (!group) return node;

  const at = index == null ? group.tabs.length : Math.max(0, Math.min(index, group.tabs.length));
  group.tabs.splice(at, 0, tab);
  group.activeTab = tab.id;
  return node;
}

function replaceNode(node: LayoutNode, id: string, replacement: LayoutNode): LayoutNode {
  if (node.kind === 'group') return node.id === id ? replacement : node;
  node.children = node.children.map((child) => replaceNode(child, id, replacement));
  return node;
}

export function splitGroup(
  node: LayoutNode,
  groupId: string,
  dir: SplitDir,
  moveActive: boolean
): LayoutNode {
  const group = findGroup(node, groupId);
  if (!group) return node;

  const movedIndex = moveActive && group.activeTab
    ? group.tabs.findIndex((tab) => tab.id === group.activeTab)
    : -1;
  const moved = movedIndex >= 0 ? group.tabs[movedIndex] ?? null : null;

  if (moved) {
    group.tabs.splice(movedIndex, 1);
    group.activeTab = group.tabs[Math.max(0, movedIndex - 1)]?.id ?? group.tabs[0]?.id ?? null;
  }

  let createdId = nextId('g');
  while (findNode(node, createdId)) createdId = nextId('g');

  const created: GroupNode = {
    kind: 'group',
    id: createdId,
    activeTab: moved?.id ?? null,
    tabs: moved ? [moved] : []
  };

  let splitId = nextId('s');
  while (findNode(node, splitId)) splitId = nextId('s');

  const split: SplitNode = {
    kind: 'split',
    id: splitId,
    dir,
    sizes: [0.5, 0.5],
    children: [group, created]
  };

  return replaceNode(node, groupId, split);
}

export function closeGroupNode(node: LayoutNode, groupId: string): LayoutNode {
  if (node.kind === 'group') return node;

  const index = node.children.findIndex((child) => child.kind === 'group' && child.id === groupId);
  if (index >= 0) {
    const closing = node.children[index];
    if (!closing || closing.kind !== 'group') return node;

    const neighbourIndex = index > 0 ? index - 1 : index + 1;
    const neighbour = node.children[neighbourIndex];
    const target = neighbour?.kind === 'group'
      ? neighbour
      : neighbour ? groups(neighbour)[0] : null;

    if (target) {
      target.tabs.push(...closing.tabs);
      if (!target.activeTab) target.activeTab = closing.tabs[0]?.id ?? null;
    }

    node.children.splice(index, 1);
    node.sizes.splice(index, 1);

    if (node.children.length === 1) return node.children[0] ?? node;
    if (node.children.length === 0) return emptyGroup();
    node.sizes = normalizeSizes(node.sizes, node.children.length);
    return node;
  }

  node.children = node.children.map((child) => closeGroupNode(child, groupId));
  return node;
}

export function serialize(node: LayoutNode): SerializedNode {
  if (node.kind === 'group') {
    const tabs: SerializedTab[] = [];
    for (const tab of node.tabs) {
      if (!tab.pinned) continue;
      const definition = surfaces.get(tab.type);
      const extra = definition?.serialize?.(tab);
      if (extra === null) continue;

      const base: SerializedTab = { id: tab.id, type: tab.type, pinned: true };
      tabs.push({ ...base, ...(extra ?? {}) });
    }

    return { kind: 'group', id: node.id, activeTab: node.activeTab, tabs };
  }

  return {
    kind: 'split',
    id: node.id,
    dir: node.dir,
    sizes: [...node.sizes],
    children: node.children.map((child) => serialize(child))
  };
}

export function restore(
  payload: unknown,
  factory: (tab: SerializedTab) => Tab | null
): LayoutNode {
  if (!payload || typeof payload !== 'object') return emptyGroup();
  const record = payload as Record<string, unknown>;

  if (record.kind === 'group') {
    const entries = Array.isArray(record.tabs) ? record.tabs : [];
    const tabs = entries
      .map((entry) => factory(entry as SerializedTab))
      .filter((tab): tab is Tab => tab !== null);

    const id = reserveId(typeof record.id === 'string' ? record.id : nextId('g'), 'g');
    const activeTab = typeof record.activeTab === 'string' && tabs.some((tab) => tab.id === record.activeTab)
      ? record.activeTab
      : tabs[0]?.id ?? null;

    return { kind: 'group', id, activeTab, tabs };
  }

  if (record.kind === 'split' && Array.isArray(record.children)) {
    const children = record.children.map((child) => restore(child, factory));
    if (children.length === 0) return emptyGroup();
    if (children.length === 1) return children[0] ?? emptyGroup();

    const dir: SplitDir = record.dir === 'column' ? 'column' : 'row';
    const sizes = normalizeSizes(
      Array.isArray(record.sizes) ? (record.sizes as number[]) : [],
      children.length
    );

    return {
      kind: 'split',
      id: reserveId(typeof record.id === 'string' ? record.id : nextId('s'), 's'),
      dir,
      sizes,
      children
    };
  }

  return emptyGroup();
}

export type NewTab = Omit<Tab, 'id' | 'pinned' | 'surface'> &
  Partial<Pick<Tab, 'id' | 'pinned'>>;

export interface GroupsOptions {
  container: HTMLElement;
  layout: LayoutNode;
  activeGroup: string;
  deferSurfaces?: boolean;
  defaultCwd?: string;
  confirmSplitClose?: boolean;
  onActiveGroupChange?: (id: string) => void;
  onChange?: () => void;
}

export interface GroupsApi {
  openTab(groupId: string | null, tab: NewTab): Tab | null;
  activateTab(groupId: string, tabId: string): void;
  closeTab(groupId: string, tabId: string): Promise<boolean>;
  moveTab(fromGroupId: string, toGroupId: string, tabId: string): void;
  split(groupId: string, dir: SplitDir, moveActive: boolean): void;
  closeGroup(groupId: string): Promise<boolean>;
  focusGroup(index: number): void;
  activeGroupId(): string;
  canCloseAll(): Promise<boolean>;
  serialize(): SerializedNode;
  restore(payload: unknown): void;
  handleKeydown(event: KeyboardEvent): boolean;
  materialize(): void;
  tabs(): Tab[];
  activeTabId(): string | null;
  focusActive(): void;
  focusTab(tabId: string): void;
  pin(tabId: string): void;
  reload(tabId: string): void;
  setConfirmSplitClose(value: boolean): void;
  dispose(): void;
}

export function createGroups(options: GroupsOptions): GroupsApi {
  let layout = options.layout;
  let activeGroupId = options.activeGroup;
  let tabCounter = 1;
  let deferred = options.deferSurfaces ?? false;
  let confirmSplitClose = options.confirmSplitClose ?? true;

  for (const group of groups(layout)) {
    const groupMatch = /^g(\d+)$/.exec(group.id);
    if (groupMatch) reserveId(group.id, 'g');
    for (const tab of group.tabs) {
      const match = /^t(\d+)$/.exec(tab.id);
      if (match) tabCounter = Math.max(tabCounter, Number(match[1]) + 1);
    }
  }

  function activeGroup(): GroupNode | null {
    return findGroup(layout, activeGroupId);
  }

  function groupElement(id: string): HTMLElement | null {
    return options.container.querySelector<HTMLElement>(`.group[data-group="${id}"]`);
  }

  function notify(): void {
    options.onChange?.();
  }

  function setActive(id: string): void {
    activeGroupId = id;
    options.onActiveGroupChange?.(id);
    options.container.querySelectorAll<HTMLElement>('.group').forEach((group) => {
      group.classList.toggle('is-active', group.dataset.group === id);
    });
    notify();
  }

  function updateIndicator(section: HTMLElement): void {
    const tabsEl = section.querySelector<HTMLElement>('.tabs');
    const indicator = tabsEl?.querySelector<HTMLElement>('.tab-indicator');
    const active = tabsEl?.querySelector<HTMLElement>('.tab.is-active');
    if (!tabsEl || !indicator || !active) return;

    const rect = indicatorStyle(active);
    indicator.style.width = rect.width;
    indicator.style.left = rect.left;
  }

  let fitFrame = 0;

  function fitAll(): void {
    if (fitFrame) return;
    fitFrame = window.requestAnimationFrame(() => {
      fitFrame = 0;
      for (const group of groups(layout)) {
        for (const tab of group.tabs) tab.surface?.fit();
      }
    });
  }

  function renderSash(split: SplitNode, index: number): HTMLElement {
    const sash = document.createElement('button');
    sash.type = 'button';
    sash.className = 'sash';
    sash.setAttribute('role', 'separator');
    sash.setAttribute('aria-orientation', split.dir === 'row' ? 'vertical' : 'horizontal');
    sash.setAttribute('aria-valuenow', String(Math.round((split.sizes[index] ?? 0.5) * 100)));
    sash.tabIndex = 0;

    const apply = (ratio: number): void => {
      const clamped = Math.min(0.9, Math.max(0.1, ratio));
      split.sizes[index] = clamped;
      split.sizes[index + 1] = 1 - clamped;

      const panes = sash.parentElement?.querySelectorAll<HTMLElement>(':scope > .split__pane');
      const first = panes?.[index];
      const second = panes?.[index + 1];
      if (first && second) {
        first.style.flexGrow = String(clamped);
        second.style.flexGrow = String(1 - clamped);
      }
      sash.setAttribute('aria-valuenow', String(Math.round(clamped * 100)));
      fitAll();
    };

    sash.addEventListener('pointerdown', (event) => {
      sash.setPointerCapture(event.pointerId);
      const rect = sash.parentElement?.getBoundingClientRect();
      if (!rect) return;

      const move = (moveEvent: PointerEvent): void => {
        const ratio = split.dir === 'row'
          ? (moveEvent.clientX - rect.left) / rect.width
          : (moveEvent.clientY - rect.top) / rect.height;
        apply(ratio);
      };
      const up = (): void => {
        sash.removeEventListener('pointermove', move);
        sash.removeEventListener('pointerup', up);
      };

      sash.addEventListener('pointermove', move);
      sash.addEventListener('pointerup', up);
    });

    sash.addEventListener('keydown', (event) => {
      const step = 0.02;
      const current = split.sizes[index] ?? 0.5;
      const horizontal = split.dir === 'row';

      if ((horizontal && event.key === 'ArrowLeft') || (!horizontal && event.key === 'ArrowUp')) {
        event.preventDefault();
        apply(current - step);
      }
      if ((horizontal && event.key === 'ArrowRight') || (!horizontal && event.key === 'ArrowDown')) {
        event.preventDefault();
        apply(current + step);
      }
      if (event.key === 'Home') {
        event.preventDefault();
        apply(0.1);
      }
      if (event.key === 'End') {
        event.preventDefault();
        apply(0.9);
      }
    });

    sash.addEventListener('dblclick', () => apply(0.5));
    return sash;
  }

  function renderEmptyStage(groupId: string): HTMLElement {
    const empty = document.createElement('div');
    empty.className = 'stage-empty';
    empty.innerHTML =
      '<svg class="i i--lg"><use href="#i-terminal"></use></svg>' +
      '<span>No open tabs in this pane</span>' +
      '<div class="stage-empty__actions">' +
      '<button class="btn btn--primary" data-new="agent">New agent tab</button>' +
      '<button class="btn" data-new="terminal">Terminal</button>' +
      '</div>' +
      '<span class="stage-empty__hint">or open a file from the sidebar</span>';

    empty.querySelector('[data-new="agent"]')?.addEventListener('click', () => {
      chooseAgent(groupId);
    });
    empty.querySelector('[data-new="terminal"]')?.addEventListener('click', () => {
      api.openTab(groupId, { type: 'terminal', cwd: '' });
    });
    return empty;
  }

  function renderTab(group: GroupNode, tab: Tab): HTMLElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tab' +
      (group.activeTab === tab.id ? ' is-active' : '') +
      (tab.pinned ? '' : ' is-preview');
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', group.activeTab === tab.id ? 'true' : 'false');
    button.draggable = true;
    button.dataset.tab = tab.id;

    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('class', 'i i--sm');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#${surfaces.get(tab.type)?.icon ?? 'i-file'}`);
    icon.appendChild(use);
    button.appendChild(icon);

    const label = document.createElement('span');
    label.className = 'tab__label';
    label.textContent = tab.title ?? surfaces.get(tab.type)?.title(tab) ?? tab.type;
    button.appendChild(label);

    if (tab.surface?.isDirty?.()) {
      const dot = document.createElement('span');
      dot.className = 'tab__dot';
      button.appendChild(dot);
    }

    const close = document.createElement('span');
    close.className = 'tab__action';
    close.setAttribute('role', 'button');
    close.setAttribute('aria-label', 'Close tab');
    close.textContent = '×';
    close.addEventListener('click', (event) => {
      event.stopPropagation();
      void api.closeTab(group.id, tab.id);
    });
    button.appendChild(close);

    button.addEventListener('click', () => api.activateTab(group.id, tab.id));
    button.addEventListener('auxclick', (event) => {
      if (event.button === 1) void api.closeTab(group.id, tab.id);
    });
    button.addEventListener('dblclick', () => {
      tab.pinned = true;
      render();
    });
    button.addEventListener('dragstart', (event) => {
      event.dataTransfer?.setData('text/plain', `${group.id}:${tab.id}`);
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    });

    return button;
  }

  function renderGroup(group: GroupNode, isRoot: boolean): HTMLElement {
    const section = document.createElement('section');
    section.className = 'group';
    section.dataset.group = group.id;
    if (group.id === activeGroupId) section.classList.add('is-active');
    if (group.id === groups(layout).at(-1)?.id) section.classList.add('is-trail');

    const bar = document.createElement('div');
    bar.className = 'group__bar';
    bar.dataset.tauriDragRegion = '';
    bar.addEventListener('mousedown', () => setActive(group.id));

    const tabsEl = document.createElement('div');
    tabsEl.className = 'tabs has-indicator';
    tabsEl.setAttribute('role', 'tablist');
    tabsEl.setAttribute('aria-label', 'Tabs');
    tabsEl.addEventListener('wheel', (event) => {
      if (event.deltaY !== 0) tabsEl.scrollLeft += event.deltaY;
    }, { passive: true });
    bar.appendChild(tabsEl);

    const indicator = document.createElement('span');
    indicator.className = 'tab-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    tabsEl.appendChild(indicator);

    for (const tab of group.tabs) tabsEl.appendChild(renderTab(group, tab));

    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'icon-btn';
    add.setAttribute('aria-label', 'New tab');
    add.dataset.tip = 'New tab';
    add.textContent = '+';
    add.addEventListener('click', () => openNewTabMenu(group.id, add));
    bar.appendChild(add);

    const spacer = document.createElement('div');
    spacer.className = 'group__spacer';
    bar.appendChild(spacer);

    if (groups(layout).length > 1) {
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'icon-btn';
      close.setAttribute('aria-label', 'Close split');
      close.dataset.tip = 'Close split';
      close.textContent = '×';
      close.addEventListener('click', () => {
        void api.closeGroup(group.id);
      });
      bar.appendChild(close);
    }

    section.appendChild(bar);

    const host = document.createElement('div');
    host.className = 'group__host';
    host.dataset.groupHost = group.id;
    host.addEventListener('mousedown', () => setActive(group.id));
    host.addEventListener('dragover', (event) => {
      event.preventDefault();
      host.classList.add('is-drop');
    });
    host.addEventListener('dragleave', () => host.classList.remove('is-drop'));
    host.addEventListener('drop', (event) => {
      event.preventDefault();
      host.classList.remove('is-drop');
      const payload = event.dataTransfer?.getData('text/plain');
      if (!payload) return;
      const [fromGroup, tabId] = payload.split(':');
      if (fromGroup && tabId) api.moveTab(fromGroup, group.id, tabId);
    });
    section.appendChild(host);

    if (group.tabs.length === 0) {
      host.appendChild(renderEmptyStage(group.id));
    } else {
      for (const tab of group.tabs) {
        if (!tab.surface) continue;
        tab.surface.node.hidden = tab.id !== group.activeTab;
        host.appendChild(tab.surface.node);
      }
    }

    return section;
  }

  function renderNode(node: LayoutNode, isRoot: boolean): HTMLElement {
    if (node.kind === 'group') return renderGroup(node, isRoot);

    const split = document.createElement('div');
    split.className = 'split';
    split.dataset.dir = node.dir;

    node.children.forEach((child, index) => {
      const pane = document.createElement('div');
      pane.className = 'split__pane';
      pane.style.flexGrow = String(node.sizes[index] ?? 1 / node.children.length);
      pane.style.flexBasis = '0';
      pane.style.minWidth = '0';
      pane.style.minHeight = '0';
      pane.appendChild(renderNode(child, false));
      split.appendChild(pane);

      if (index < node.children.length - 1) split.appendChild(renderSash(node, index));
    });

    return split;
  }

  function updateOverflow(group: GroupNode, section: HTMLElement): void {
    const bar = section.querySelector<HTMLElement>('.group__bar');
    const tabsEl = section.querySelector<HTMLElement>('.tabs');
    if (!bar || !tabsEl) return;

    bar.querySelector('.tabs__overflow')?.remove();
    if (tabsEl.scrollWidth <= tabsEl.clientWidth) return;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'icon-btn tabs__overflow';
    button.setAttribute('aria-label', 'Hidden tabs');
    button.setAttribute('aria-expanded', 'false');
    button.textContent = '»';
    button.addEventListener('click', () => openOverflowMenu(group, tabsEl, button));

    const spacer = bar.querySelector('.group__spacer');
    bar.insertBefore(button, spacer);
  }

  function wireMenuKeyboard(menu: HTMLElement, trigger: HTMLElement, close: () => void): void {
    const items = (): HTMLElement[] =>
      [...menu.querySelectorAll<HTMLElement>('.ws-menu__item')];

    items()[0]?.focus();

    menu.addEventListener('keydown', (event) => {
      const list = items();
      const index = list.indexOf(document.activeElement as HTMLElement);

      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        list[(index + delta + list.length) % list.length]?.focus();
        return;
      }
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        list[event.key === 'Home' ? 0 : list.length - 1]?.focus();
        return;
      }
      if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
        const match = list.find((item) =>
          item.textContent?.trim().toLowerCase().startsWith(event.key.toLowerCase()));
        if (match) {
          event.preventDefault();
          match.focus();
        }
      }
    });
  }

  function openOverflowMenu(group: GroupNode, tabsEl: HTMLElement, trigger: HTMLElement): void {
    const menu = document.createElement('div');
    menu.className = 'ws-menu new-menu';
    const rect = trigger.getBoundingClientRect();
    menu.style.position = 'fixed';
    menu.style.top = `${rect.bottom + 4}px`;
    menu.style.left = `${Math.max(4, rect.right - 200)}px`;
    menu.style.width = 'var(--w-menu-sm)';

    const dismiss = (event: MouseEvent): void => {
      if (menu.contains(event.target as Node)) return;
      close();
    };
    const close = (): void => {
      menu.remove();
      trigger.setAttribute('aria-expanded', 'false');
      document.removeEventListener('mousedown', dismiss);
      trigger.focus();
    };

    const visible = new Set(
      [...tabsEl.querySelectorAll<HTMLElement>('.tab')]
        .filter((element) => element.offsetWidth > 0)
        .map((element) => element.dataset.tab)
    );

    for (const tab of group.tabs) {
      if (visible.has(tab.id)) continue;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'ws-menu__item';
      item.textContent = tab.title ?? surfaces.get(tab.type)?.title(tab) ?? tab.type;
      item.addEventListener('click', () => {
        close();
        api.activateTab(group.id, tab.id);
        tabsEl.querySelector<HTMLElement>(`[data-tab="${tab.id}"]`)
          ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
      menu.appendChild(item);
    }

    document.body.appendChild(menu);
    trigger.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', dismiss);
    wireMenuKeyboard(menu, trigger, close);
  }

  function chooseAgent(groupId: string): void {
    const settings = window.__monolithAgentSettings;
    const custom = settings?.custom ?? [];

    if (!settings?.pickOnNewTab || custom.length === 0) {
      void api.openTab(groupId, { type: 'agent', agent: defaultAgent(), cwd: '' });
      return;
    }

    const options = [
      { name: 'Default', command: defaultAgent() },
      ...custom
    ];
    const labels = [...options.map((agent) => agent.name), 'Cancel'];
    void showChoice('New agent', labels).then((choice) => {
      const picked = options[choice];
      if (!picked) return;
      void api.openTab(groupId, {
        type: 'agent',
        agent: picked.command,
        title: picked.name,
        cwd: ''
      });
    });
  }

  function openNewTabMenu(groupId: string, trigger: HTMLElement): void {
    const menu = document.createElement('div');
    menu.className = 'ws-menu new-menu';
    const rect = trigger.getBoundingClientRect();
    menu.style.position = 'fixed';
    menu.style.top = `${rect.bottom + 4}px`;
    menu.style.left = `${Math.max(4, rect.left - 80)}px`;
    menu.style.width = 'var(--w-menu-sm)';

    let submenu: HTMLElement | null = null;
    let openTimer = 0;
    let closeTimer = 0;

    const agentRow = document.createElement('button');
    agentRow.type = 'button';
    agentRow.className = 'ws-menu__item';
    agentRow.setAttribute('aria-haspopup', 'menu');
    agentRow.setAttribute('aria-expanded', 'false');
    const agentText = document.createElement('span');
    agentText.textContent = 'Agent';
    const agentTrail = document.createElement('span');
    agentTrail.className = 'ws-menu__trail';
    agentTrail.appendChild(agentIcon('i-chev'));
    agentRow.append(agentIcon('i-agents'), agentText, agentTrail);

    const menuItem = (label: string, run: () => void, iconId?: string): HTMLButtonElement => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ws-menu__item';
      if (iconId) button.appendChild(agentIcon(iconId));
      const text = document.createElement('span');
      text.textContent = label;
      button.appendChild(text);
      button.addEventListener('click', () => {
        close();
        run();
      });
      return button;
    };

    menu.append(
      agentRow,
      menuItem('Terminal', () => api.openTab(groupId, { type: 'terminal', cwd: '' }), 'i-terminal')
    );

    const closeSubmenu = (refocus: boolean): void => {
      window.clearTimeout(openTimer);
      window.clearTimeout(closeTimer);
      if (!submenu) return;
      submenu.remove();
      submenu = null;
      agentRow.setAttribute('aria-expanded', 'false');
      if (refocus) agentRow.focus();
    };

    const close = (): void => {
      closeSubmenu(false);
      menu.remove();
      document.removeEventListener('mousedown', dismiss);
      trigger.focus();
    };

    const syncStars = (): void => {
      if (!submenu) return;
      const current = defaultAgent();
      submenu.querySelectorAll<HTMLElement>('[data-star]').forEach((star) => {
        const active = star.dataset.star === current;
        star.classList.toggle('is-default', active);
        star.setAttribute('aria-pressed', String(active));
      });
    };

    const openSubmenu = (focus: boolean): void => {
      window.clearTimeout(openTimer);
      window.clearTimeout(closeTimer);

      if (submenu) {
        if (focus) submenu.querySelector<HTMLElement>('.ws-menu__item')?.focus();
        return;
      }

      const options = [
        ...BUILTIN_AGENTS,
        ...(window.__monolithAgentSettings?.custom ?? []).map((agent) => ({
          label: agent.name,
          command: agent.command,
          icon: 'i-agents',
          mark: false
        }))
      ];
      const keys = [
        ...BUILTIN_AGENTS.map((agent) => agent.command),
        ...(window.__monolithAgentSettings?.custom ?? []).map((agent) => agent.name)
      ];

      const sub = document.createElement('div');
      sub.className = 'ws-menu new-menu agent-menu';
      sub.style.position = 'fixed';
      sub.style.width = 'var(--w-menu-sm)';

      options.forEach((option, index) => {
        const row = document.createElement('div');
        row.className = 'agent-menu__row';

        const pick = document.createElement('button');
        pick.type = 'button';
        pick.className = 'ws-menu__item agent-menu__pick';
        const label = document.createElement('span');
        label.textContent = option.label;
        pick.append(agentIcon(option.icon, option.mark), label);
        pick.addEventListener('click', () => {
          close();
          api.openTab(groupId, {
            type: 'agent',
            agent: option.command,
            title: option.label,
            cwd: ''
          });
        });

        const star = document.createElement('button');
        star.type = 'button';
        star.className = 'agent-menu__star';
        star.dataset.star = keys[index] ?? option.command;
        star.setAttribute('aria-label', `Set ${option.label} as default`);
        star.setAttribute('aria-pressed', 'false');
        star.appendChild(agentIcon('i-star'));
        star.addEventListener('click', (event) => {
          event.stopPropagation();
          const key = star.dataset.star;
          if (key) void setAgentDefault(key).then(syncStars);
        });

        row.append(pick, star);
        sub.appendChild(row);
      });

      submenu = sub;
      document.body.appendChild(sub);

      const rowRect = agentRow.getBoundingClientRect();
      const width = sub.offsetWidth;
      let left = rowRect.right + 6;
      if (left + width > window.innerWidth - 8) left = rowRect.left - width - 6;
      let top = rowRect.top - 4;
      const height = sub.offsetHeight;
      if (top + height > window.innerHeight - 8) top = window.innerHeight - height - 8;
      sub.style.left = `${Math.max(8, left)}px`;
      sub.style.top = `${Math.max(8, top)}px`;
      agentRow.setAttribute('aria-expanded', 'true');

      syncStars();

      sub.addEventListener('pointerenter', () => {
        window.clearTimeout(closeTimer);
      });
      sub.addEventListener('pointerleave', () => {
        closeTimer = window.setTimeout(() => closeSubmenu(false), 140);
      });
      sub.addEventListener('keydown', (event) => {
        const list = [...sub.querySelectorAll<HTMLElement>('.ws-menu__item')];
        const index = list.indexOf(document.activeElement as HTMLElement);

        if (event.key === 'Escape') {
          event.preventDefault();
          closeSubmenu(true);
          return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const delta = event.key === 'ArrowDown' ? 1 : -1;
          list[(index + delta + list.length) % list.length]?.focus();
          return;
        }
        if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          list[event.key === 'Home' ? 0 : list.length - 1]?.focus();
          return;
        }
        if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
          const match = list.find((entry) =>
            entry.textContent?.trim().toLowerCase().startsWith(event.key.toLowerCase()));
          if (match) {
            event.preventDefault();
            match.focus();
          }
        }
      });

      if (focus) sub.querySelector<HTMLElement>('.ws-menu__item')?.focus();
    };

    agentRow.addEventListener('pointerenter', () => {
      window.clearTimeout(openTimer);
      openTimer = window.setTimeout(() => openSubmenu(false), 120);
    });
    agentRow.addEventListener('pointerleave', () => {
      window.clearTimeout(openTimer);
      if (submenu) closeTimer = window.setTimeout(() => closeSubmenu(false), 140);
    });
    agentRow.addEventListener('click', () => {
      const command = defaultAgent();
      close();
      api.openTab(groupId, {
        type: 'agent',
        agent: command,
        title: agentLabel(command),
        cwd: ''
      });
    });
    agentRow.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        openSubmenu(true);
      }
    });

    document.body.appendChild(menu);

    const dismiss = (event: MouseEvent): void => {
      const target = event.target as Node;
      if (menu.contains(target) || submenu?.contains(target)) return;
      close();
    };
    document.addEventListener('mousedown', dismiss);
    wireMenuKeyboard(menu, trigger, close);
  }

  function render(): void {
    options.container.textContent = '';
    options.container.appendChild(renderNode(layout, true));

    const firstBar = options.container.querySelector<HTMLElement>('.group__bar');
    shell.setGroupBar(firstBar);
    window.MonolothTooltip?.scan(options.container);

    if (!findGroup(layout, activeGroupId)) {
      const first = groups(layout)[0];
      if (first) setActive(first.id);
    }

    window.requestAnimationFrame(() => {
      for (const group of groups(layout)) {
        const section = groupElement(group.id);
        if (!section) continue;
        updateIndicator(section);
        updateOverflow(group, section);
      }
      notify();
    });
  }

  function openTab(groupId: string | null, input: NewTab): Tab | null {
    const target = groupId ? findGroup(layout, groupId) : activeGroup();
    if (!target) return null;

    const tab: Tab = {
      ...input,
      id: input.id ?? `t${tabCounter++}`,
      pinned: input.pinned ?? true,
      surface: null
    };

    if ((tab.type === 'terminal' || tab.type === 'agent') && !tab.cwd) {
      tab.cwd = options.defaultCwd ?? '';
    }

    if (!tab.pinned) {
      const previewIndex = target.tabs.findIndex((entry) => !entry.pinned);
      if (previewIndex >= 0) {
        target.tabs[previewIndex]?.surface?.dispose();
        target.tabs.splice(previewIndex, 1);
      }
    }

    target.tabs.push(tab);
    target.activeTab = tab.id;
    setActive(target.id);

    const host = groupElement(target.id)?.querySelector<HTMLElement>('.group__host');
    if (host && !deferred) {
      host.querySelector('.stage-empty')?.remove();
      const surface = surfaces.create(tab, host);
      if (surface) {
        tab.surface = surface;
        surface.node.hidden = true;
      }
    }

    render();
    activateTab(target.id, tab.id);
    return tab;
  }

  function activateTab(groupId: string, tabId: string): void {
    const group = findGroup(layout, groupId);
    const tab = group?.tabs.find((entry) => entry.id === tabId);
    if (!group || !tab) return;

    group.activeTab = tabId;
    setActive(groupId);

    const section = groupElement(groupId);
    if (!section) return;

    section.querySelectorAll<HTMLElement>('.tab').forEach((element) => {
      const active = element.dataset.tab === tabId;
      element.classList.toggle('is-active', active);
      element.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    const host = section.querySelector<HTMLElement>('.group__host');
    if (host) {
      for (const entry of group.tabs) {
        if (entry.surface) entry.surface.node.hidden = entry.id !== tabId;
      }
      const empty = host.querySelector<HTMLElement>('.stage-empty');
      if (empty) empty.hidden = group.tabs.length > 0;
    }

    tab.surface?.focus();
    updateIndicator(section);
    tab.surface?.fit();
    notify();
  }

  async function closeTab(groupId: string, tabId: string): Promise<boolean> {
    const group = findGroup(layout, groupId);
    const tab = group?.tabs.find((entry) => entry.id === tabId);
    if (!group || !tab) return false;

    const definition = surfaces.get(tab.type);
    if (definition?.canClose) {
      const allowed = await definition.canClose(tab);
      if (!allowed) return false;
    }

    tab.surface?.dispose();
    removeTab(layout, tabId);
    render();

    const next = findGroup(layout, groupId);
    if (next?.activeTab) activateTab(groupId, next.activeTab);
    return true;
  }

  function moveTab(fromGroupId: string, toGroupId: string, tabId: string): void {
    if (fromGroupId === toGroupId) return;

    const from = findGroup(layout, fromGroupId);
    const to = findGroup(layout, toGroupId);
    if (!from || !to) return;

    const index = from.tabs.findIndex((entry) => entry.id === tabId);
    if (index < 0) return;

    const [tab] = from.tabs.splice(index, 1);
    if (!tab) return;

    from.activeTab = from.tabs[index]?.id ?? from.tabs[index - 1]?.id ?? null;
    to.tabs.push(tab);
    to.activeTab = tab.id;

    setActive(to.id);
    render();
    activateTab(to.id, tab.id);
  }

  function split(groupId: string, dir: SplitDir, moveActive: boolean): void {
    const before = new Set(groups(layout).map((group) => group.id));
    layout = splitGroup(layout, groupId, dir, moveActive);

    const created = groups(layout).find((group) => !before.has(group.id));
    if (created) setActive(created.id);

    render();
    if (created?.activeTab) activateTab(created.id, created.activeTab);
  }

  async function closeGroup(groupId: string): Promise<boolean> {
    const group = findGroup(layout, groupId);
    if (!group || groups(layout).length <= 1) return false;

    if (confirmSplitClose && group.tabs.length > 1) {
      const choice = await showChoice('Close split?', ['Close split', 'Cancel']);
      if (choice !== 0) return false;
    }

    layout = closeGroupNode(layout, groupId);

    if (!findGroup(layout, activeGroupId)) {
      const first = groups(layout)[0];
      if (first) setActive(first.id);
    }
    render();
    return true;
  }

  function focusGroup(index: number): void {
    const group = groups(layout)[index];
    if (!group) return;

    setActive(group.id);
    if (group.activeTab) activateTab(group.id, group.activeTab);
    groupElement(group.id)?.querySelector<HTMLElement>('.group__host')?.focus();
  }

  function cycleTab(direction: 1 | -1): void {
    const group = activeGroup();
    if (!group || group.tabs.length === 0) return;

    const index = Math.max(0, group.tabs.findIndex((tab) => tab.id === group.activeTab));
    const next = group.tabs[(index + direction + group.tabs.length) % group.tabs.length];
    if (next) activateTab(group.id, next.id);
  }

  function moveTabWithin(direction: 1 | -1): void {
    const group = activeGroup();
    if (!group?.activeTab) return;

    const index = group.tabs.findIndex((tab) => tab.id === group.activeTab);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= group.tabs.length) return;

    const [tab] = group.tabs.splice(index, 1);
    if (!tab) return;

    group.tabs.splice(target, 0, tab);
    render();
    activateTab(group.id, tab.id);
  }

  function moveTabToGroup(direction: 1 | -1): void {
    const all = groups(layout);
    const current = all.findIndex((group) => group.id === activeGroupId);
    const target = all[current + direction];
    const tabId = activeGroup()?.activeTab;
    if (!target || !tabId) return;
    moveTab(activeGroupId, target.id, tabId);
  }

  function handleKeydown(event: KeyboardEvent): boolean {
    const group = activeGroup();
    if (!group) return false;

    const run = (action: string, handler: () => void): boolean => {
      if (!matches(event, action)) return false;
      event.preventDefault();
      handler();
      return true;
    };

    if (run('split_right', () => split(group.id, 'row', true))) return true;
    if (run('split_down', () => split(group.id, 'column', true))) return true;
    if (run('quick_shell', () => {
      split(group.id, 'row', false);
      const created = activeGroup();
      if (created) openTab(created.id, { type: 'terminal', cwd: '' });
    })) return true;
    if (run('new_terminal_tab', () => openTab(group.id, { type: 'terminal', cwd: '' }))) return true;
    if (run('new_agent_tab', () => chooseAgent(group.id))) return true;
    if (run('close_tab', () => {
      if (group.activeTab) void closeTab(group.id, group.activeTab);
    })) return true;
    if (run('close_group', () => { void closeGroup(group.id); })) return true;
    if (run('pin_tab', () => {
      const tab = group.tabs.find((entry) => entry.id === group.activeTab);
      if (!tab) return;
      tab.pinned = !tab.pinned;
      render();
    })) return true;
    if (run('reload_surface', () => {
      group.tabs.find((entry) => entry.id === group.activeTab)?.surface?.reload?.();
    })) return true;
    if (run('next_tab', () => cycleTab(1))) return true;
    if (run('prev_tab', () => cycleTab(-1))) return true;
    if (run('move_tab_left', () => moveTabWithin(-1))) return true;
    if (run('move_tab_right', () => moveTabWithin(1))) return true;
    if (run('move_tab_prev_group', () => moveTabToGroup(-1))) return true;
    if (run('move_tab_next_group', () => moveTabToGroup(1))) return true;
    if (run('tab_overflow', () => {
      const section = groupElement(group.id);
      const trigger = section?.querySelector<HTMLElement>('.tabs__overflow');
      const tabsEl = section?.querySelector<HTMLElement>('.tabs');
      if (trigger && tabsEl) openOverflowMenu(group, tabsEl, trigger);
    })) return true;

    const mod = event.ctrlKey || event.metaKey;
    if (mod && !event.shiftKey && !event.altKey && /^[1-9]$/.test(event.key)) {
      event.preventDefault();
      focusGroup(Number(event.key) - 1);
      return true;
    }
    if (event.altKey && !mod && !event.shiftKey && /^[1-9]$/.test(event.key)) {
      event.preventDefault();
      const target = group.tabs[Number(event.key) - 1];
      if (target) activateTab(group.id, target.id);
      return true;
    }
    return false;
  }
  function allTabs(): Tab[] {
    return groups(layout).flatMap((group) => group.tabs);
  }

  function groupOfTab(tabId: string): GroupNode | null {
    for (const group of groups(layout)) {
      if (group.tabs.some((tab) => tab.id === tabId)) return group;
    }
    return null;
  }

  function materialize(): void {
    if (deferred) deferred = false;

    for (const group of groups(layout)) {
      if (group.tabs.length === 0) continue;
      const host = groupElement(group.id)?.querySelector<HTMLElement>('.group__host');
      if (!host) continue;
      host.querySelector('.stage-empty')?.remove();

      for (const tab of group.tabs) {
        if (tab.surface) continue;
        const surface = surfaces.create(tab, host);
        if (!surface) continue;
        tab.surface = surface;
        surface.node.hidden = tab.id !== group.activeTab;
      }
    }

    const group = activeGroup();
    if (group?.activeTab) activateTab(group.id, group.activeTab);
  }

  function focusActive(): void {
    const group = activeGroup();
    if (group?.activeTab) activateTab(group.id, group.activeTab);
  }

  function focusTab(tabId: string): void {
    const group = groupOfTab(tabId);
    if (group) activateTab(group.id, tabId);
  }

  function pin(tabId: string): void {
    const tab = allTabs().find((entry) => entry.id === tabId);
    if (!tab || tab.pinned) return;
    tab.pinned = true;
    options.container
      .querySelector<HTMLElement>(`.tab[data-tab="${tabId}"]`)
      ?.classList.remove('is-preview');
    notify();
  }

  function reload(tabId: string): void {
    allTabs().find((entry) => entry.id === tabId)?.surface?.reload?.();
  }

  async function canCloseAll(): Promise<boolean> {
    for (const group of groups(layout)) {
      for (const tab of group.tabs) {
        const definition = surfaces.get(tab.type);
        if (!definition?.canClose) continue;
        const allowed = await definition.canClose(tab);
        if (!allowed) return false;
      }
    }
    return true;
  }

  function restoreLayout(payload: unknown): void {
    layout = restore(payload, (entry) => ({
      ...entry,
      pinned: true,
      surface: null
    }));

    const first = groups(layout)[0];
    if (first) setActive(first.id);
    render();
  }

  function dispose(): void {
    window.removeEventListener('monolith:tabstate', onTabState);
    for (const group of groups(layout)) {
      for (const tab of group.tabs) tab.surface?.dispose();
    }
    options.container.textContent = '';
  }

  function onTabState(event: Event): void {
    const detail = (event as CustomEvent<{ tab?: { id?: string }; dirty?: boolean }>).detail;
    const tabId = detail?.tab?.id;
    if (!detail?.dirty || !tabId) return;

    const tab = allTabs().find((entry) => entry.id === tabId);
    if (!tab || tab.pinned) return;
    tab.pinned = true;
    options.container
      .querySelector<HTMLElement>(`.tab[data-tab="${tabId}"]`)
      ?.classList.remove('is-preview');
    notify();
  }

  window.addEventListener('monolith:tabstate', onTabState);

  const api: GroupsApi = {
    openTab,
    activateTab,
    closeTab,
    moveTab,
    split,
    closeGroup,
    focusGroup,
    activeGroupId: () => activeGroupId,
    canCloseAll,
    serialize: () => serialize(layout),
    restore: restoreLayout,
    handleKeydown,
    materialize,
    tabs: allTabs,
    activeTabId: () => activeGroup()?.activeTab ?? null,
    focusActive,
    focusTab,
    pin,
    reload,
    setConfirmSplitClose: (value: boolean) => {
      confirmSplitClose = value;
    },
    dispose
  };

  render();
  return api;
}
