import {
  agentChoices,
  agentLabel,
  agentMeta,
  agentPickerChoices,
  defaultAgentCommand,
  defaultAgentKey,
  setDefaultAgent
} from './agents';
import { copyText } from './clipboard';
import {
  createMenuFusion,
  showContextMenu,
  startMenuMorph,
  wireMenuKeys,
  type ContextMenuItem,
  type MenuFusion
} from './context-menu';
import { isDialogSuppressed, showChoice } from './dialog';
import { enabledSurfaceExtensions, surfaceExtensionState, surfaceIconUrl } from './extensions';
import { activeFileIconStyle, fileIconForPath, type FileIconStyle } from './file-icons';
import { svgIcon } from './icons';
import { createSurfaceTabIcon, isSvgIconPath } from './surface-icon';
import {
  motionMode,
  readEasing,
  revealElement,
  runAnim,
  settleGhost
} from './motion';
import { isPathUnder, replacePathPrefix } from './paths';
import { matches } from './shortcuts';
import { shell, indicatorStyle, holdTerminalResizes } from './shell';
import { acquireOverlay } from './overlay-lock';
import { surfaces, type BrowserWidthPreset, type SurfaceInstance, type SurfaceTab } from './surfaces';
import { middleEllipsis } from './truncate';

function agentIcon(id: string, mark = false): SVGSVGElement {
  return svgIcon(id, mark ? 'i i--sm i--mark' : 'i i--sm');
}

const MENU_EXIT_MS = 120;

function menuExitMs(): number {
  return motionMode() === 'fluid' ? 300 : MENU_EXIT_MS;
}

function enterMenu(menu: HTMLElement): void {
  menu.classList.add('is-entering');
  void menu.offsetWidth;
  menu.classList.remove('is-entering');
}

function leaveMenu(menu: HTMLElement): void {
  if (menu.classList.contains('is-leaving')) return;
  menu.classList.add('is-leaving');
  window.setTimeout(() => menu.remove(), menuExitMs());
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
  extensionId?: string;
  title?: string;
  url?: string;
  widthPreset?: BrowserWidthPreset;
  boardId?: string;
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

function parentSplitOf(node: LayoutNode, id: string): { split: SplitNode; index: number } | null {
  if (node.kind === 'group') return null;

  const index = node.children.findIndex((child) => child.id === id);
  if (index >= 0) return { split: node, index };

  for (const child of node.children) {
    const found = parentSplitOf(child, id);
    if (found) return found;
  }
  return null;
}

/* a row inside a row is just a row; collapse same-axis nesting so every sash
   separates two panes the user can actually see */
export function flattenSplits(node: LayoutNode): LayoutNode {
  if (node.kind === 'group') return node;

  const children: LayoutNode[] = [];
  const sizes: number[] = [];
  const share = 1 / node.children.length;

  for (let index = 0; index < node.children.length; index += 1) {
    const child = node.children[index];
    if (!child) continue;
    const size = node.sizes[index] ?? share;
    const flat = flattenSplits(child);

    if (flat.kind === 'split' && flat.dir === node.dir) {
      const inner = 1 / flat.children.length;
      flat.children.forEach((grandchild, innerIndex) => {
        children.push(grandchild);
        sizes.push(size * (flat.sizes[innerIndex] ?? inner));
      });
    } else {
      children.push(flat);
      sizes.push(size);
    }
  }

  node.children = children;
  node.sizes = sizes;
  return node;
}

export function groups(node: LayoutNode): GroupNode[] {
  if (node.kind === 'group') return [node];
  return node.children.flatMap((child) => groups(child));
}

function trailGroupId(node: LayoutNode): string {
  if (node.kind === 'group') return node.id;
  const child = node.children[node.dir === 'row' ? node.children.length - 1 : 0];
  return child ? trailGroupId(child) : '';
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

/* reorder inside a strip or move between strips; `index` is the slot the tab
   lands in after it leaves its old group */
export function moveTabTo(
  node: LayoutNode,
  fromGroupId: string,
  toGroupId: string,
  tabId: string,
  index?: number
): boolean {
  const from = findGroup(node, fromGroupId);
  const to = findGroup(node, toGroupId);
  if (!from || !to) return false;

  const at = from.tabs.findIndex((tab) => tab.id === tabId);
  const [tab] = at >= 0 ? from.tabs.splice(at, 1) : [];
  if (!tab) return false;

  const place = index == null ? to.tabs.length : Math.max(0, Math.min(index, to.tabs.length));
  to.tabs.splice(place, 0, tab);

  if (fromGroupId !== toGroupId) {
    from.activeTab = from.tabs[at]?.id ?? from.tabs[at - 1]?.id ?? null;
    to.activeTab = tab.id;
  }
  return true;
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

  const parent = parentSplitOf(node, groupId);
  if (parent && parent.split.dir === dir) {
    const share = (parent.split.sizes[parent.index] ?? 0) / 2;
    parent.split.sizes[parent.index] = share;
    parent.split.children.splice(parent.index + 1, 0, created);
    parent.split.sizes.splice(parent.index + 1, 0, share);
    return node;
  }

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

/* drag-to-edge: pull one tab out into a pane on the chosen side of the target */
export function splitGroupWithTab(
  node: LayoutNode,
  groupId: string,
  dir: SplitDir,
  before: boolean,
  tabId: string
): LayoutNode {
  const source = groups(node).find((group) => group.tabs.some((tab) => tab.id === tabId));
  const tab = source?.tabs.find((entry) => entry.id === tabId);
  if (!source || !tab) return node;

  /* pulling a pane's only tab out of that same pane would collapse straight
     back to a single pane, so keep the layout as it is */
  if (source.id === groupId && source.tabs.length === 1) return node;

  const target = findGroup(node, groupId);
  if (!target) return node;

  removeTab(node, tabId);

  let createdId = nextId('g');
  while (findNode(node, createdId)) createdId = nextId('g');

  const created: GroupNode = { kind: 'group', id: createdId, activeTab: tab.id, tabs: [tab] };

  const parent = parentSplitOf(node, groupId);
  if (parent && parent.split.dir === dir) {
    const at = parent.index + (before ? 0 : 1);
    const share = (parent.split.sizes[parent.index] ?? 0) / 2;
    parent.split.sizes[parent.index] = share;
    parent.split.children.splice(at, 0, created);
    parent.split.sizes.splice(at, 0, share);
    return node;
  }

  let splitId = nextId('s');
  while (findNode(node, splitId)) splitId = nextId('s');

  const split: SplitNode = {
    kind: 'split',
    id: splitId,
    dir,
    sizes: [0.5, 0.5],
    children: before ? [created, target] : [target, created]
  };

  return replaceNode(node, groupId, split);
}

/* drag onto a sash: insert the tab between the two panes it separates, then
   equalise the row/column so every pane gets the same share */
export function insertTabIntoSplit(
  node: LayoutNode,
  splitId: string,
  index: number,
  tabId: string
): LayoutNode {
  const split = findNode(node, splitId);
  if (!split || split.kind !== 'split') return node;

  const source = groups(node).find((group) => group.tabs.some((tab) => tab.id === tabId));
  const tab = source?.tabs.find((entry) => entry.id === tabId);
  if (!source || !tab) return node;

  removeTab(node, tabId);

  let createdId = nextId('g');
  while (findNode(node, createdId)) createdId = nextId('g');

  const created: GroupNode = { kind: 'group', id: createdId, activeTab: tab.id, tabs: [tab] };
  const count = split.children.length;
  const sash = Math.max(0, Math.min(index, count - 2));
  const share = 1 / count;
  const pair = (split.sizes[sash] ?? share) + (split.sizes[sash + 1] ?? share);
  const third = pair / 3;

  split.children.splice(sash + 1, 0, created);
  split.sizes.splice(sash + 1, 0, third);
  split.sizes[sash] = third;
  split.sizes[sash + 2] = third;
  return node;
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

/* a split with no tabs has nothing left to show; collapse it into its neighbours */
export function dropEmptyGroup(node: LayoutNode, groupId: string): LayoutNode | null {
  const group = findGroup(node, groupId);
  if (!group || group.tabs.length > 0 || groups(node).length <= 1) return null;
  return closeGroupNode(node, groupId);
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

function hasTabs(node: LayoutNode): boolean {
  return node.kind === 'group' ? node.tabs.length > 0 : node.children.some(hasTabs);
}

function restoreNode(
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
    const children = record.children
      .map((child) => restoreNode(child, factory))
      .filter(hasTabs);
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

export function restore(
  payload: unknown,
  factory: (tab: SerializedTab) => Tab | null
): LayoutNode {
  return flattenSplits(restoreNode(payload, factory));
}

export type NewTab = Omit<Tab, 'id' | 'pinned' | 'surface'> &
  Partial<Pick<Tab, 'id' | 'pinned'>>;

export interface GroupsOptions {
  container: HTMLElement;
  layout: LayoutNode;
  activeGroup: string;
  deferSurfaces?: boolean;
  defaultCwd?: string;
  onActiveGroupChange?: (id: string) => void;
  onChange?: () => void;
}

export interface GroupsApi {
  openTab(groupId: string | null, tab: NewTab): Tab | null;
  chooseAgent(groupId: string): void;
  activateTab(groupId: string, tabId: string): void;
  closeTab(groupId: string, tabId: string): Promise<boolean>;
  closeTabById(tabId: string): Promise<boolean>;
  closeOthers(groupId: string, tabId: string): Promise<boolean>;
  closeRight(groupId: string, tabId: string): Promise<boolean>;
  closeTabsUnder(path: string, types?: string[]): Promise<boolean>;
  retargetPaths(from: string, to: string): Promise<void>;
  moveTab(fromGroupId: string, toGroupId: string, tabId: string, index?: number): boolean;
  split(groupId: string, dir: SplitDir, moveActive: boolean): void;
  splitWithTab(groupId: string, tabId: string, dir: SplitDir): boolean;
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
  dispose(): void;
}

export function createGroups(options: GroupsOptions): GroupsApi {
  let layout = options.layout;
  let activeGroupId = options.activeGroup;
  let tabCounter = 1;
  let deferred = options.deferSurfaces ?? false;
  let tabIconStyle: FileIconStyle = activeFileIconStyle();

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

  function revealGroupHost(id: string): void {
    const host = groupElement(id)?.querySelector<HTMLElement>('.group__host');
    if (host) revealElement(host, { y: 6, scale: 0.995 });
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

  const tabPulseTimers = new WeakMap<HTMLElement, number>();

  function updateIndicator(section: HTMLElement): void {
    const tabsEl = section.querySelector<HTMLElement>('.tabs');
    if (!tabsEl || tabsEl.classList.contains('is-pulsing')) return;
    const indicator = tabsEl.querySelector<HTMLElement>('.tab-indicator');
    const active = tabsEl.querySelector<HTMLElement>('.tab.is-active');
    if (!indicator || !active) return;

    /* a freshly rendered strip has no position yet; place the pill without
       sliding it in from the left, then re-enable the transition */
    const fresh = !indicator.style.width;
    if (fresh) indicator.classList.add('is-instant');

    const rect = indicatorStyle(active);
    indicator.style.width = rect.width;
    indicator.style.left = rect.left;

    if (fresh) {
      void indicator.offsetWidth;
      indicator.classList.remove('is-instant');
    }
  }

  function pulseIndicator(section: HTMLElement): void {
    if (motionMode() !== 'fluid') return;
    const tabsEl = section.querySelector<HTMLElement>('.tabs');
    const indicator = tabsEl?.querySelector<HTMLElement>('.tab-indicator');
    const active = tabsEl?.querySelector<HTMLElement>('.tab.is-active');
    if (!tabsEl || !indicator || !active) return;

    const pending = tabPulseTimers.get(tabsEl);
    if (pending !== undefined) window.clearTimeout(pending);
    tabsEl.classList.add('is-pulsing');
    indicator.classList.add('is-pulsing');
    indicator.style.top = '0px';
    indicator.style.bottom = '0px';
    indicator.style.left = `${active.offsetLeft - 6}px`;
    indicator.style.width = `${active.offsetWidth + 12}px`;

    const timer = window.setTimeout(() => {
      tabPulseTimers.delete(tabsEl);
      tabsEl.classList.remove('is-pulsing');
      indicator.classList.remove('is-pulsing');
      indicator.style.top = '';
      indicator.style.bottom = '';
      if (!tabsEl.isConnected) return;
      const group = tabsEl.closest<HTMLElement>('.group');
      if (group) updateIndicator(group);
    }, 300);
    tabPulseTimers.set(tabsEl, timer);
  }

  /* the strip narrows while the sidebar, a split, or the window moves;
     keep the pill on the active tab instead of leaving it behind */
  const tabsObserver = typeof ResizeObserver === 'undefined'
    ? null
    : new ResizeObserver((entries) => {
        for (const entry of entries) {
          const section = (entry.target as HTMLElement).closest<HTMLElement>('.group');
          if (section) updateIndicator(section);
        }
      });

  const TAB_MOTION_MS = 180;
  const TAB_WIDTH_STEP = 2;
  const TAB_SHIFT_STEP = 2;
  let tabMotionToken = 0;

  interface TabPlacement {
    group: string;
    left: number;
    width: number;
  }

  function captureTabPlacements(): Map<string, TabPlacement> {
    const placements = new Map<string, TabPlacement>();
    options.container.querySelectorAll<HTMLElement>('.tab').forEach((element) => {
      const id = element.dataset.tab;
      const group = element.closest<HTMLElement>('.group')?.dataset.group;
      if (!id || !group) return;
      placements.set(id, { group, left: element.offsetLeft, width: element.offsetWidth });
    });
    return placements;
  }

  /* start the strip from its previous widths, then let it settle: a new tab
     grows in while the others squeeze or relax on the same curve */
  function animateTabChange(placements: Map<string, TabPlacement>): void {
    const elements = [...options.container.querySelectorAll<HTMLElement>('.tab')];
    if (elements.length === 0) return;

    const entries = elements
      .map((element) => ({
        element,
        id: element.dataset.tab ?? '',
        group: element.closest<HTMLElement>('.group')?.dataset.group ?? '',
        left: element.offsetLeft,
        width: element.offsetWidth
      }))
      .filter((entry) => entry.id && entry.group);

    const present = new Set(entries.map((entry) => entry.id));
    const touched = new Set<string>();

    for (const entry of entries) {
      const previous = placements.get(entry.id);
      if (!previous || previous.group !== entry.group) {
        touched.add(entry.group);
        if (previous) touched.add(previous.group);
        continue;
      }
      if (
        Math.abs(entry.width - previous.width) > TAB_WIDTH_STEP ||
        Math.abs(entry.left - previous.left) > TAB_SHIFT_STEP
      ) {
        touched.add(entry.group);
      }
    }
    for (const [id, previous] of placements) {
      if (!present.has(id)) touched.add(previous.group);
    }
    if (touched.size === 0) return;

    const previousWidths = new Map<string, number>();
    for (const previous of placements.values()) {
      previousWidths.set(
        previous.group,
        Math.max(previousWidths.get(previous.group) ?? 0, previous.left + previous.width)
      );
    }

    const previousCounts = new Map<string, number>();
    for (const previous of placements.values()) {
      previousCounts.set(previous.group, (previousCounts.get(previous.group) ?? 0) + 1);
    }
    const nextCounts = new Map<string, number>();
    for (const entry of entries) {
      nextCounts.set(entry.group, (nextCounts.get(entry.group) ?? 0) + 1);
    }

    const strips = new Map<string, { element: HTMLElement; from: number; to: number }>();
    for (const group of groups(layout)) {
      if (!touched.has(group.id)) continue;
      if ((nextCounts.get(group.id) ?? 0) >= (previousCounts.get(group.id) ?? 0)) continue;
      const tabsEl = groupElement(group.id)?.querySelector<HTMLElement>('.tabs');
      const previous = previousWidths.get(group.id);
      if (!tabsEl || previous == null) continue;
      const paddingRight = Number.parseFloat(window.getComputedStyle(tabsEl).paddingRight) || 0;
      const from = previous + paddingRight;
      const to = tabsEl.offsetWidth;
      if (from - to > TAB_SHIFT_STEP) strips.set(group.id, { element: tabsEl, from, to });
    }

    const token = ++tabMotionToken;
    const animated = new Set<HTMLElement>();
    const starts: Array<{ element: HTMLElement; left: number }> = [];

    for (const entry of entries) {
      if (!touched.has(entry.group)) continue;
      const previous = placements.get(entry.id);

      if (previous && previous.group === entry.group) {
        starts.push({ element: entry.element, left: previous.left });
      } else {
        entry.element.style.transition = 'none';
        entry.element.style.opacity = '0';
        entry.element.style.transform = 'translateX(-8px)';
        animated.add(entry.element);
      }
    }

    for (const strip of strips.values()) {
      strip.element.style.transition = 'none';
      strip.element.style.width = `${strip.from}px`;
    }

    void options.container.offsetWidth;

    for (const { element, left } of starts) {
      const shift = left - element.offsetLeft;
      if (Math.abs(shift) <= TAB_SHIFT_STEP) continue;
      element.style.transition = 'none';
      element.style.transform = `translateX(${shift}px)`;
      animated.add(element);
    }

    if (animated.size === 0 && strips.size === 0) return;

    void options.container.offsetWidth;

    const fluid = motionMode() === 'fluid';
    const motionMs = fluid ? 300 : TAB_MOTION_MS;

    for (const element of animated) {
      element.style.transition = fluid
        ? 'transform .3s var(--spring-soft), opacity .22s ease-out'
        : 'transform var(--dur-layout) var(--ease-in-out), opacity var(--dur) var(--ease-out)';
      element.style.willChange = 'transform';
      element.style.transform = 'none';
      element.style.opacity = '1';
    }

    /* hold the strip open while the right-hand tabs slide back, so the clip
       follows them instead of cropping them inside the already-shrunk bar */
    for (const strip of strips.values()) {
      strip.element.style.transition = fluid
        ? 'width .3s var(--ease-out-panel)'
        : 'width var(--dur-layout) var(--ease-in-out)';
      strip.element.style.width = `${strip.to}px`;
    }

    const sections = groups(layout)
      .filter((group) => touched.has(group.id))
      .map((group) => groupElement(group.id))
      .filter((section): section is HTMLElement => section !== null);

    const started = window.performance.now();
    const track = (): void => {
      if (token !== tabMotionToken) return;
      for (const section of sections) {
        const tabsEl = section.querySelector<HTMLElement>('.tabs');
        const indicator = tabsEl?.querySelector<HTMLElement>('.tab-indicator');
        const active = tabsEl?.querySelector<HTMLElement>('.tab.is-active');
        if (!tabsEl || !indicator || !active) continue;

        /* follow the tab's visual position, so the pill moves with a tab that
           is sliding back from its old slot */
        indicator.classList.add('is-instant');
        const bounds = tabsEl.getBoundingClientRect();
        const rect = active.getBoundingClientRect();
        indicator.style.width = `${rect.width}px`;
        indicator.style.left = `${rect.left - bounds.left}px`;
      }
      if (window.performance.now() - started < motionMs) window.requestAnimationFrame(track);
    };

    track();

    window.setTimeout(() => {
      if (token !== tabMotionToken) return;
      for (const element of animated) {
        element.style.transition = '';
        element.style.willChange = '';
        element.style.transform = '';
        element.style.opacity = '';
      }
      for (const strip of strips.values()) {
        strip.element.style.width = '';
        strip.element.style.transition = '';
      }
      for (const group of groups(layout)) {
        if (!touched.has(group.id)) continue;
        const section = groupElement(group.id);
        if (!section) continue;
        section.querySelector<HTMLElement>('.tab-indicator')?.classList.remove('is-instant');
        updateIndicator(section);
      }
    }, motionMs + 40);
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

  let paneOverlay: HTMLElement | null = null;
  let splitOverlay: HTMLElement | null = null;
  let drag: DragState | null = null;

  type PaneZone = 'center' | 'left' | 'right' | 'top' | 'bottom';

  type DragTarget =
    | { kind: 'strip'; group: string; index: number }
    | { kind: 'pane'; group: string; zone: PaneZone }
    | { kind: 'split'; split: string; index: number };

  interface DragState {
    group: string;
    tab: string;
    pointerId: number;
    startX: number;
    startY: number;
    element: HTMLElement;
    ghost: HTMLElement | null;
    placeholder: HTMLElement | null;
    offsetX: number;
    offsetY: number;
    active: boolean;
    target: DragTarget | null;
    key: string;
  }

  /* the nearest edge wins; the middle of a pane is a move, not a split */
  function paneZone(host: HTMLElement, clientX: number, clientY: number): PaneZone {
    const rect = host.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return 'center';

    const dx = (clientX - rect.left) / rect.width;
    const dy = (clientY - rect.top) / rect.height;
    const edges = [
      { zone: 'left' as const, distance: dx },
      { zone: 'right' as const, distance: 1 - dx },
      { zone: 'top' as const, distance: dy },
      { zone: 'bottom' as const, distance: 1 - dy }
    ];
    const nearest = edges.reduce((best, edge) => (edge.distance < best.distance ? edge : best));
    return nearest.distance < 0.25 ? nearest.zone : 'center';
  }

  function splitSide(zone: PaneZone): { dir: SplitDir; before: boolean } | null {
    if (zone === 'left') return { dir: 'row', before: true };
    if (zone === 'right') return { dir: 'row', before: false };
    if (zone === 'top') return { dir: 'column', before: true };
    if (zone === 'bottom') return { dir: 'column', before: false };
    return null;
  }

  function clearPaneOverlay(): void {
    paneOverlay?.remove();
    paneOverlay = null;
  }

  function showPaneOverlay(host: HTMLElement, zone: PaneZone): void {
    if (!paneOverlay) {
      paneOverlay = document.createElement('div');
      paneOverlay.className = 'pane-drop';
      paneOverlay.setAttribute('aria-hidden', 'true');
    }
    if (paneOverlay.parentElement !== host) host.appendChild(paneOverlay);
    paneOverlay.dataset.zone = zone;
  }

  function clearSplitOverlay(): void {
    splitOverlay?.remove();
    splitOverlay = null;
  }

  /* dropping on a sash inserts a pane between those two neighbours; the tint
     covers the share the new pane will take when the row/column goes equal */
  function showSplitOverlay(target: { split: string; index: number }): void {
    const splitEl =
      options.container.querySelector<HTMLElement>(`.split[data-split="${target.split}"]`);
    if (!splitEl) return;

    if (!splitOverlay) {
      splitOverlay = document.createElement('div');
      splitOverlay.className = 'split-drop';
      splitOverlay.setAttribute('aria-hidden', 'true');
    }
    if (splitOverlay.parentElement !== splitEl) splitEl.appendChild(splitOverlay);

    const panes = [...splitEl.querySelectorAll<HTMLElement>(':scope > .split__pane')];
    const first = panes[target.index];
    const second = panes[target.index + 1];
    const column = splitEl.dataset.dir === 'column';

    /* the new pane takes the middle third of its two neighbours' span, so
       the tint matches the trio equalisation the drop performs */
    if (first && second) {
      const host = splitEl.getBoundingClientRect();
      const a = first.getBoundingClientRect();
      const b = second.getBoundingClientRect();
      const span = column ? b.bottom - a.top : b.right - a.left;
      const start = (column ? a.top - host.top : a.left - host.left) + span / 3;
      const size = span / 3;

      splitOverlay.style.left = column ? '0' : `${start}px`;
      splitOverlay.style.right = column ? '0' : '';
      splitOverlay.style.width = column ? '' : `${size}px`;
      splitOverlay.style.top = column ? `${start}px` : '0';
      splitOverlay.style.bottom = column ? '' : '0';
      splitOverlay.style.height = column ? `${size}px` : '';
      return;
    }

    const count = panes.length;
    const insert = Math.max(0, Math.min(target.index + 1, count));
    const start = (insert / (count + 1)) * 100;
    const size = (1 / (count + 1)) * 100;

    splitOverlay.style.left = column ? '0' : `${start}%`;
    splitOverlay.style.right = column ? '0' : '';
    splitOverlay.style.width = column ? '' : `${size}%`;
    splitOverlay.style.top = column ? `${start}%` : '0';
    splitOverlay.style.bottom = column ? '' : '0';
    splitOverlay.style.height = column ? `${size}%` : '';
  }

  function tabInsertIndex(tabsEl: HTMLElement, clientX: number): number {
    const tabs = [...tabsEl.querySelectorAll<HTMLElement>('.tab')];
    for (let index = 0; index < tabs.length; index += 1) {
      const tab = tabs[index];
      if (!tab) continue;
      const rect = tab.getBoundingClientRect();
      if (clientX < rect.left + rect.width / 2) return index;
    }
    return tabs.length;
  }

  function captureTabLefts(): Map<HTMLElement, number> {
    const lefts = new Map<HTMLElement, number>();
    options.container.querySelectorAll<HTMLElement>('.tab').forEach((tab) => {
      lefts.set(tab, tab.offsetLeft);
    });
    return lefts;
  }

  /* tabs slide into their new slots while the dragged tab is in flight;
     transform-only, and the next slot move retargets it */
  function shiftTabs(lefts: Map<HTMLElement, number>): void {
    const moved: HTMLElement[] = [];
    for (const [tab, left] of lefts) {
      if (!tab.isConnected) continue;
      const delta = left - tab.offsetLeft;
      if (Math.abs(delta) <= 1) continue;
      tab.style.transition = 'none';
      tab.style.transform = `translateX(${delta}px)`;
      moved.push(tab);
    }
    if (moved.length === 0) return;

    void options.container.offsetWidth;

    const fluid = motionMode() === 'fluid';
    for (const tab of moved) {
      tab.style.transition = fluid
        ? 'transform .3s var(--spring-soft)'
        : 'transform var(--dur) var(--ease-out)';
      tab.style.transform = 'none';
    }
  }

  function setPlaceholder(strip: HTMLElement | null, index: number): void {
    const placeholder = drag?.placeholder;
    if (!placeholder) return;

    if (!strip) {
      if (!placeholder.parentElement) return;
      const lefts = captureTabLefts();
      placeholder.remove();
      shiftTabs(lefts);
      return;
    }

    const lefts = captureTabLefts();
    const tabs = [...strip.querySelectorAll<HTMLElement>('.tab')];
    strip.insertBefore(placeholder, tabs[index] ?? null);
    shiftTabs(lefts);
  }

  /* the pill belongs to the active tab; while a strip is reshaped mid-drag it
     snaps to the tab's new slot (or to the dragged tab's slot) */
  function syncDragIndicators(): void {
    const state = drag;
    for (const group of groups(layout)) {
      const section = groupElement(group.id);
      const tabsEl = section?.querySelector<HTMLElement>('.tabs');
      const indicator = tabsEl?.querySelector<HTMLElement>('.tab-indicator');
      if (!tabsEl || !indicator) continue;

      indicator.classList.add('is-instant');

      const active = tabsEl.querySelector<HTMLElement>('.tab.is-active');
      if (active) {
        const rect = indicatorStyle(active);
        indicator.style.width = rect.width;
        indicator.style.left = rect.left;
        continue;
      }

      const placeholder = state?.placeholder;
      if (placeholder && placeholder.parentElement === tabsEl && group.activeTab === state?.tab) {
        const rect = indicatorStyle(placeholder);
        indicator.style.width = rect.width;
        indicator.style.left = rect.left;
        continue;
      }

      indicator.style.width = '0px';
    }
  }

  function dragTargetAt(under: HTMLElement | null, clientX: number, clientY: number): DragTarget | null {
    const state = drag;
    if (!state || !under) return null;

    const strip = under.closest<HTMLElement>('.tabs');
    if (strip && options.container.contains(strip)) {
      const groupId = strip.closest<HTMLElement>('.group')?.dataset.group;
      if (groupId) return { kind: 'strip', group: groupId, index: tabInsertIndex(strip, clientX) };
    }

    /* the empty right-hand side of the bar (past the +) appends to the strip */
    const bar = under.closest<HTMLElement>('.group__bar');
    if (bar && options.container.contains(bar)) {
      const groupId = bar.closest<HTMLElement>('.group')?.dataset.group;
      const tabsEl = bar.querySelector<HTMLElement>('.tabs');
      if (groupId && tabsEl) {
        return { kind: 'strip', group: groupId, index: tabsEl.querySelectorAll('.tab').length };
      }
    }

    const sash = under.closest<HTMLElement>('.sash');
    if (sash && options.container.contains(sash)) {
      const splitId = sash.parentElement?.dataset.split;
      const index = Number(sash.dataset.sash);
      if (splitId && Number.isInteger(index)) return { kind: 'split', split: splitId, index };
    }

    const host = under.closest<HTMLElement>('.group__host');
    if (host && options.container.contains(host)) {
      const groupId = host.closest<HTMLElement>('.group')?.dataset.group;
      if (groupId) {
        const zone = paneZone(host, clientX, clientY);
        if (zone !== 'center' || groupId !== state.group) {
          return { kind: 'pane', group: groupId, zone };
        }
      }
    }
    return null;
  }

  function applyTarget(next: DragTarget | null): void {
    const state = drag;
    if (!state) return;

    const key = next
      ? `${next.kind}:${next.kind === 'split' ? next.split : next.group}:` +
        `${next.kind === 'strip' || next.kind === 'split' ? next.index : next.zone}`
      : '';
    if (key === state.key) return;
    state.key = key;
    state.target = next;

    if (!next) {
      clearPaneOverlay();
      clearSplitOverlay();
      setPlaceholder(null, 0);
    } else if (next.kind === 'strip') {
      clearPaneOverlay();
      clearSplitOverlay();
      const strip = groupElement(next.group)?.querySelector<HTMLElement>('.tabs');
      if (strip) setPlaceholder(strip, next.index);
    } else if (next.kind === 'split') {
      clearPaneOverlay();
      setPlaceholder(null, 0);
      showSplitOverlay(next);
    } else if (next.zone === 'center') {
      clearPaneOverlay();
      clearSplitOverlay();
      const strip = groupElement(next.group)?.querySelector<HTMLElement>('.tabs');
      if (strip) setPlaceholder(strip, strip.querySelectorAll('.tab').length);
    } else {
      clearSplitOverlay();
      setPlaceholder(null, 0);
      const host = groupElement(next.group)?.querySelector<HTMLElement>('.group__host');
      if (host) showPaneOverlay(host, next.zone);
    }

    syncDragIndicators();
  }

  function beginDrag(event: PointerEvent, groupId: string, tabId: string, element: HTMLElement): void {
    if (drag || event.button !== 0) return;
    drag = {
      group: groupId,
      tab: tabId,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      element,
      ghost: null,
      placeholder: null,
      offsetX: 0,
      offsetY: 0,
      active: false,
      target: null,
      key: ''
    };
  }

  function startDrag(event: PointerEvent): void {
    const state = drag;
    if (!state) return;

    const rect = state.element.getBoundingClientRect();
    const strip = state.element.closest<HTMLElement>('.tabs');
    if (!state.element.isConnected || !strip) {
      drag = null;
      return;
    }

    state.active = true;
    state.offsetX = event.clientX - rect.left;
    state.offsetY = event.clientY - rect.top;

    const ghost = state.element.cloneNode(true) as HTMLElement;
    ghost.removeAttribute('style');
    ghost.classList.add('tab-ghost', 'is-picked');
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    ghost.style.transform = `translate3d(${rect.left}px, ${rect.top}px, 0)`;
    document.body.appendChild(ghost);
    state.ghost = ghost;

    const placeholder = document.createElement('div');
    placeholder.className = 'tab-placeholder';
    placeholder.style.width = `${rect.width}px`;
    if (strip) strip.insertBefore(placeholder, state.element);
    state.placeholder = placeholder;

    state.element.remove();
    document.documentElement.setPointerCapture(state.pointerId);
    document.body.classList.add('is-tab-dragging');
    syncDragIndicators();
  }

  function finishDrag(commit: boolean): void {
    const state = drag;
    if (!state) return;

    drag = null;
    document.body.classList.remove('is-tab-dragging');
    const ghost = state.ghost;
    const landing = state.active ? state.placeholder?.getBoundingClientRect() ?? null : null;
    state.placeholder?.remove();
    clearPaneOverlay();
    clearSplitOverlay();

    if (document.documentElement.hasPointerCapture(state.pointerId)) {
      document.documentElement.releasePointerCapture(state.pointerId);
    }

    if (!state.active) {
      ghost?.remove();
      return;
    }
    if (ghost) settleGhost(ghost, landing);

    const target = commit ? state.target : null;
    let done = false;

    if (target?.kind === 'strip') {
      done = moveTab(state.group, target.group, state.tab, target.index);
    } else if (target?.kind === 'pane' && target.zone === 'center') {
      done = moveTab(state.group, target.group, state.tab);
    } else if (target?.kind === 'pane') {
      const side = splitSide(target.zone);
      if (side) done = splitWithTab(target.group, state.tab, side.dir, side.before);
    } else if (target?.kind === 'split') {
      done = splitAtSash(target.split, target.index, state.tab);
    }

    if (!done) render();
  }

  function onPointerMove(event: PointerEvent): void {
    const state = drag;
    if (!state || event.pointerId !== state.pointerId) return;

    if (!state.active) {
      if (Math.hypot(event.clientX - state.startX, event.clientY - state.startY) < 4) return;
      startDrag(event);
    }

    event.preventDefault();
    if (state.ghost) {
      state.ghost.style.transform =
        `translate3d(${event.clientX - state.offsetX}px, ${event.clientY - state.offsetY}px, 0)`;
    }
    const under = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
    applyTarget(dragTargetAt(under, event.clientX, event.clientY));
  }

  function onPointerUp(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    finishDrag(true);
  }

  function onPointerCancel(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    finishDrag(false);
  }

  function onDragKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !drag?.active) return;
    event.preventDefault();
    event.stopPropagation();
    finishDrag(false);
  }

  function onDragBlur(): void {
    if (drag?.active) finishDrag(false);
  }

  function renderSash(split: SplitNode, index: number): HTMLElement {
    const sash = document.createElement('button');
    sash.type = 'button';
    sash.className = 'sash';
    sash.dataset.sash = String(index);
    sash.setAttribute('role', 'separator');
    sash.setAttribute('aria-orientation', split.dir === 'row' ? 'vertical' : 'horizontal');
    sash.setAttribute('aria-valuenow', String(Math.round((split.sizes[index] ?? 0.5) * 100)));
    sash.tabIndex = 0;

    const apply = (ratio: number): void => {
      const clamped = Math.min(0.9, Math.max(0.1, ratio));
      const pair = (split.sizes[index] ?? 0) + (split.sizes[index + 1] ?? 0);
      const leading = pair * clamped;

      split.sizes[index] = leading;
      split.sizes[index + 1] = pair - leading;

      const panes = sash.parentElement?.querySelectorAll<HTMLElement>(':scope > .split__pane');
      const first = panes?.[index];
      const second = panes?.[index + 1];
      if (first && second) {
        first.style.flexGrow = String(leading);
        second.style.flexGrow = String(pair - leading);
      }
      sash.setAttribute('aria-valuenow', String(Math.round(clamped * 100)));
      fitAll();
    };

    sash.addEventListener('pointerdown', (event) => {
      sash.setPointerCapture(event.pointerId);
      const splitEl = sash.parentElement;
      if (!splitEl) return;
      splitEl.classList.add('is-resizing');

      const originX = event.clientX;
      const originY = event.clientY;
      let moved = false;

      const move = (moveEvent: PointerEvent): void => {
        if (!moved) {
          if (
            Math.abs(moveEvent.clientX - originX) < 3 &&
            Math.abs(moveEvent.clientY - originY) < 3
          ) return;
          moved = true;
        }
        const panes = splitEl.querySelectorAll<HTMLElement>(':scope > .split__pane');
        const first = panes[index];
        const second = panes[index + 1];
        if (!first || !second) return;

        const firstRect = first.getBoundingClientRect();
        const secondRect = second.getBoundingClientRect();
        const span = split.dir === 'row'
          ? secondRect.right - firstRect.left
          : secondRect.bottom - firstRect.top;
        if (span <= 0) return;

        const ratio = split.dir === 'row'
          ? (moveEvent.clientX - firstRect.left) / span
          : (moveEvent.clientY - firstRect.top) / span;
        apply(ratio);
      };
      const up = (): void => {
        sash.removeEventListener('pointermove', move);
        sash.removeEventListener('pointerup', up);
        splitEl.classList.remove('is-resizing');
      };

      sash.addEventListener('pointermove', move);
      sash.addEventListener('pointerup', up);
    });

    sash.addEventListener('keydown', (event) => {
      const step = 0.02;
      const pair = (split.sizes[index] ?? 0) + (split.sizes[index + 1] ?? 0);
      const current = pair > 0 ? (split.sizes[index] ?? 0) / pair : 0.5;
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

    sash.addEventListener('dblclick', () => {
      holdTerminalResizes();
      apply(0.5);
    });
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
    empty.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      showContextMenu(event, [[
        { label: 'New agent tab…', icon: 'i-agents', run: () => chooseAgent(groupId) },
        { label: 'New terminal tab', icon: 'i-terminal', run: () => { api.openTab(groupId, { type: 'terminal', cwd: '' }); } }
      ]]);
    });
    revealElement(empty, { y: 0, scale: 0.985 });
    return empty;
  }

  function tabMenu(event: MouseEvent, group: GroupNode, tab: Tab): void {
    const index = group.tabs.findIndex((entry) => entry.id === tab.id);
    const actions: ContextMenuItem[] = [
      { label: 'Close', icon: 'i-x', run: () => { void api.closeTab(group.id, tab.id); } },
      {
        label: 'Close others',
        icon: 'i-x',
        disabled: group.tabs.length <= 1,
        run: () => { void api.closeOthers(group.id, tab.id); }
      },
      {
        label: 'Close to the right',
        icon: 'i-x',
        disabled: index < 0 || index >= group.tabs.length - 1,
        run: () => { void api.closeRight(group.id, tab.id); }
      }
    ];

    if (!tab.pinned) {
      actions.push({ label: 'Pin tab', icon: 'i-star', run: () => api.pin(tab.id) });
    }

    const layoutActions: ContextMenuItem[] = [
      {
        label: 'Split right',
        icon: 'i-split',
        disabled: group.tabs.length <= 1,
        run: () => { api.splitWithTab(group.id, tab.id, 'row'); }
      },
      {
        label: 'Split down',
        icon: 'i-split-down',
        disabled: group.tabs.length <= 1,
        run: () => { api.splitWithTab(group.id, tab.id, 'column'); }
      }
    ];

    if (tab.type !== 'diff') {
      const reloadLabel = tab.type === 'agent'
        ? 'Reload agent'
        : tab.type === 'terminal'
          ? 'Reload terminal'
          : tab.type === 'extension' ? 'Reload surface' : 'Reload';
      layoutActions.push({ label: reloadLabel, icon: 'i-refresh', run: () => api.reload(tab.id) });
    }

    const pathActions: ContextMenuItem[] = [];
    const path = tab.path;
    if (path) {
      pathActions.push({
        label: 'Copy path',
        icon: 'i-copy',
        run: () => { void copyText(path); }
      });
      pathActions.push({
        label: 'Reveal in Explorer',
        icon: 'i-external',
        run: () => { void window.monolithApi.open_in_explorer(path); }
      });
    }

    const footer = path
      ?? tab.title
      ?? agentMeta(tab.agent)?.label
      ?? surfaces.get(tab.type)?.title(tab)
      ?? tab.type;
    showContextMenu(event, [actions, layoutActions, pathActions], { footer });
  }

  function groupMenu(event: MouseEvent, group: GroupNode): void {
    const actions: ContextMenuItem[] = [
      {
        label: 'New terminal tab',
        icon: 'i-terminal',
        run: () => { api.openTab(group.id, { type: 'terminal', cwd: '' }); }
      },
      { label: 'New agent tab…', icon: 'i-agents', run: () => chooseAgent(group.id) }
    ];
    const layoutActions: ContextMenuItem[] = [
      { label: 'Split right', icon: 'i-split', run: () => api.split(group.id, 'row', false) },
      { label: 'Split down', icon: 'i-split-down', run: () => api.split(group.id, 'column', false) }
    ];
    if (groups(layout).length > 1) {
      layoutActions.push({
        label: 'Close split',
        icon: 'i-x',
        danger: true,
        run: () => { void api.closeGroup(group.id); }
      });
    }
    showContextMenu(event, [actions, layoutActions]);
  }

  function extensionTabIcon(tab: Tab): HTMLElement | SVGElement {
    const resolution = surfaceExtensionState(tab.extensionId);
    if (resolution.usable && resolution.info) {
      const url = surfaceIconUrl(resolution.info);
      if (url) {
        if (isSvgIconPath(resolution.info.icon)) return createSurfaceTabIcon(url);
        const icon = document.createElement('img');
        icon.className = 'tab__icon';
        icon.alt = '';
        icon.src = url;
        icon.addEventListener('error', () => {
          icon.replaceWith(svgIcon('i-extensions', 'i i--sm'));
        }, { once: true });
        return icon;
      }
    }
    return svgIcon('i-extensions', 'i i--sm');
  }

  function renderTab(group: GroupNode, tab: Tab): HTMLElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tab' +
      (group.activeTab === tab.id ? ' is-active' : '') +
      (tab.pinned ? '' : ' is-preview');
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', group.activeTab === tab.id ? 'true' : 'false');
    button.dataset.tab = tab.id;

    const agent = tab.type === 'agent' ? agentMeta(tab.agent) : null;

    const icon = tab.type === 'file' && tab.path
      ? fileIconForPath(tab.path, tabIconStyle)
      : tab.type === 'extension'
        ? extensionTabIcon(tab)
        : svgIcon(
          agent?.icon ?? surfaces.get(tab.type)?.icon ?? 'i-file',
          agent?.mark ? 'i i--sm i--mark' : 'i i--sm'
        );
    button.appendChild(icon);

    const label = document.createElement('span');
    label.className = 'tab__label trunc';
    middleEllipsis(label, tab.title ?? agent?.label ?? surfaces.get(tab.type)?.title(tab) ?? tab.type);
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
    button.addEventListener('pointerdown', (event) => {
      if ((event.target as HTMLElement).closest('.tab__action')) return;
      beginDrag(event, group.id, tab.id, button);
    });
    button.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      tabMenu(event, group, tab);
    });

    return button;
  }

  function renderGroup(group: GroupNode, isRoot: boolean): HTMLElement {
    const section = document.createElement('section');
    section.className = 'group';
    section.dataset.group = group.id;
    if (group.id === activeGroupId) section.classList.add('is-active');
    if (group.id === trailGroupId(layout)) section.classList.add('is-trail');

    const bar = document.createElement('div');
    bar.className = 'group__bar';
    bar.dataset.tauriDragRegion = '';
    bar.addEventListener('mousedown', (event) => {
      if (event.button === 0) setActive(group.id);
    });
    bar.addEventListener('contextmenu', (event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      groupMenu(event, group);
    });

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
    host.addEventListener('mousedown', (event) => {
      if (event.button === 0) setActive(group.id);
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
    split.dataset.split = node.id;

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

  function chooseAgent(groupId: string): void {
    if (window.__monolithAgentSettings?.pickOnNewTab === false) {
      void api.openTab(groupId, { type: 'agent', agent: defaultAgentCommand(), cwd: '' });
      return;
    }

    const choices = agentChoices();
    const labels = [...choices.map((choice) => choice.label), 'Cancel'];
    void showChoice('New agent', labels).then((index) => {
      const picked = choices[index];
      if (!picked) return;
      void api.openTab(groupId, {
        type: 'agent',
        agent: picked.command,
        title: picked.label,
        cwd: ''
      });
    });
  }

  function openNewTabMenu(groupId: string, trigger: HTMLElement): void {
    let releaseOverlay: (() => void) | null = null;
    const menu = document.createElement('div');
    menu.className = 'ws-menu new-menu';
    const rect = trigger.getBoundingClientRect();
    const left = Math.max(4, rect.left - 80);
    menu.style.position = 'fixed';
    menu.style.top = `${rect.bottom + 4}px`;
    menu.style.left = `${left}px`;
    menu.style.width = 'var(--w-menu-sm)';
    menu.style.transformOrigin = `${rect.left + rect.width / 2 - left}px 0`;

    let submenu: HTMLElement | null = null;
    let subMorph: Animation[] = [];
    let menuMorph: Animation[] = [];
    let fusion: MenuFusion | null = null;
    let closing = false;
    let openTimer = 0;
    let closeTimer = 0;
    const picker = window.__monolithAgentSettings?.pickOnNewTab !== false;

    const agentRow = document.createElement('button');
    agentRow.type = 'button';
    agentRow.className = 'ws-menu__item';
    const agentText = document.createElement('span');
    agentText.textContent = 'Agent';
    agentRow.append(agentIcon('i-agents'), agentText);
    if (picker) {
      agentRow.setAttribute('aria-haspopup', 'menu');
      agentRow.setAttribute('aria-expanded', 'false');
      const agentTrail = document.createElement('span');
      agentTrail.className = 'ws-menu__trail';
      agentTrail.appendChild(agentIcon('i-chev'));
      agentRow.appendChild(agentTrail);
    }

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
      menuItem('Terminal', () => api.openTab(groupId, { type: 'terminal', cwd: '' }), 'i-terminal'),
      menuItem('Tasks', () => api.openTab(groupId, { type: 'tasks', cwd: '' }), 'i-tasks'),
      menuItem('Whiteboard', () => api.openTab(groupId, { type: 'whiteboard', cwd: '' }), 'i-whiteboard'),
      menuItem('Browser', () => api.openTab(groupId, { type: 'browser', cwd: '' }), 'i-globe')
    );

    const surfaceItems = enabledSurfaceExtensions();
    if (surfaceItems.length > 0) {
      const surfaceGroup = document.createElement('div');
      surfaceGroup.className = 'ws-menu__group new-menu__surfaces';
      const heading = document.createElement('div');
      heading.className = 'ws-menu__heading';
      heading.textContent = 'Surfaces';
      surfaceGroup.appendChild(heading);
      for (const info of surfaceItems) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'ws-menu__item';
        row.dataset.extensionSurface = info.id;
        const iconUrl = surfaceIconUrl(info);
        if (iconUrl) {
          const icon = document.createElement('img');
          icon.className = 'ws-menu__extension-icon';
          icon.alt = '';
          icon.src = iconUrl;
          icon.addEventListener('error', () => {
            icon.replaceWith(agentIcon('i-extensions'));
          }, { once: true });
          row.appendChild(icon);
        } else {
          row.appendChild(agentIcon('i-extensions'));
        }
        const label = document.createElement('span');
        label.textContent = info.name;
        row.appendChild(label);
        row.addEventListener('click', () => {
          close();
          api.openTab(groupId, {
            type: 'extension',
            extensionId: info.id,
            title: info.name,
            cwd: ''
          });
        });
        surfaceGroup.appendChild(row);
      }
      menu.appendChild(surfaceGroup);
    }

    const closeSubmenu = (refocus: boolean): void => {
      window.clearTimeout(openTimer);
      window.clearTimeout(closeTimer);
      if (!submenu) return;
      const leaving = submenu;
      submenu = null;
      for (const anim of subMorph) anim.cancel();
      subMorph = [];
      leaving.classList.add('is-leaving');
      window.setTimeout(() => leaving.remove(), menuExitMs());
      agentRow.setAttribute('aria-expanded', 'false');
      if (refocus) agentRow.focus();
    };

    const close = (): void => {
      if (closing) return;
      closing = true;
      releaseOverlay?.();
      releaseOverlay = null;
      closeSubmenu(false);
      for (const anim of menuMorph) anim.cancel();
      menuMorph = [];
      document.removeEventListener('mousedown', dismiss);
      trigger.focus();
      if (fusion) {
        fusion.close(() => {
          fusion = null;
          menu.remove();
        });
        return;
      }
      leaveMenu(menu);
    };

    const syncStars = (): void => {
      if (!submenu) return;
      const current = defaultAgentKey();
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

      const options = agentPickerChoices();

      const sub = document.createElement('div');
      sub.className = 'ws-menu new-menu agent-menu';
      sub.style.position = 'fixed';
      sub.style.width = 'var(--w-menu-sm)';

      const subGroup = document.createElement('div');
      subGroup.className = 'ws-menu__group';

      options.forEach((option) => {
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
        star.dataset.star = option.id;
        star.setAttribute('aria-label', `Set ${option.label} as default`);
        star.setAttribute('aria-pressed', 'false');
        star.appendChild(agentIcon('i-star'));
        star.addEventListener('click', (event) => {
          event.stopPropagation();
          const key = star.dataset.star;
          if (!key) return;
          void setDefaultAgent(key).then(() => {
            syncStars();
            if (motionMode() !== 'fluid') return;
            runAnim(star, [
              { transform: 'scale(0.7) rotate(-18deg)' },
              { transform: 'scale(1.18) rotate(4deg)', offset: 0.6 },
              { transform: 'none' }
            ], {
              duration: 440,
              easing: readEasing('--spring-hero', 'cubic-bezier(0.34, 1.56, 0.64, 1)')
            });
          });
        });

        row.append(pick, star);
        subGroup.appendChild(row);
      });
      sub.appendChild(subGroup);

      const addGroup = document.createElement('div');
      addGroup.className = 'ws-menu__group';
      const addButton = document.createElement('button');
      addButton.type = 'button';
      addButton.className = 'ws-menu__item';
      const addLabel = document.createElement('span');
      addLabel.textContent = 'Add custom agent';
      addButton.append(agentIcon('i-plus'), addLabel);
      addButton.addEventListener('click', () => {
        close();
        void import('./settings').then((module) => module.settings.openAt('agent'));
      });
      addGroup.appendChild(addButton);
      sub.appendChild(addGroup);

      submenu = sub;
      document.body.appendChild(sub);

      const rowRect = agentRow.getBoundingClientRect();
      const width = sub.offsetWidth;
      let left = rowRect.right + 6;
      let originX = 0;
      if (left + width > window.innerWidth - 8) {
        left = rowRect.left - width - 6;
        originX = width;
      }
      let top = rowRect.top - 4;
      const height = sub.offsetHeight;
      if (top + height > window.innerHeight - 8) top = window.innerHeight - height - 8;
      const placedLeft = Math.max(8, left);
      const placedTop = Math.max(8, top);
      sub.style.left = `${placedLeft}px`;
      sub.style.top = `${placedTop}px`;
      sub.style.transformOrigin = `${originX}px ${rowRect.top + rowRect.height / 2 - placedTop}px`;
      agentRow.setAttribute('aria-expanded', 'true');
      const morph = motionMode() === 'fluid'
        ? startMenuMorph(sub, placedLeft, placedTop, rowRect)
        : null;
      subMorph = morph ?? [];
      if (!morph) enterMenu(sub);

      syncStars();

      sub.addEventListener('pointerenter', () => {
        window.clearTimeout(closeTimer);
      });
      sub.addEventListener('pointerleave', () => {
        closeTimer = window.setTimeout(() => closeSubmenu(false), 140);
      });
      wireMenuKeys(sub, { close: () => closeSubmenu(true) });

      if (focus) sub.querySelector<HTMLElement>('.ws-menu__item')?.focus();
    };

    if (picker) {
      agentRow.addEventListener('pointerenter', () => {
        window.clearTimeout(openTimer);
        openTimer = window.setTimeout(() => openSubmenu(false), 240);
      });
      agentRow.addEventListener('pointerleave', () => {
        window.clearTimeout(openTimer);
        if (submenu) closeTimer = window.setTimeout(() => closeSubmenu(false), 140);
      });
    }
    agentRow.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (picker && target?.closest('.ws-menu__trail')) {
        openSubmenu(true);
        return;
      }
      const command = defaultAgentCommand();
      close();
      api.openTab(groupId, {
        type: 'agent',
        agent: command,
        title: agentLabel(command),
        cwd: ''
      });
    });
    agentRow.addEventListener('keydown', (event) => {
      if (picker && event.key === 'ArrowRight') {
        event.preventDefault();
        openSubmenu(true);
      }
    });

    const useFusion = motionMode() === 'fluid';
    let fusionContent: HTMLElement | null = null;
    if (useFusion) {
      fusionContent = document.createElement('div');
      fusionContent.className = 'ws-menu__content';
      while (menu.firstChild) fusionContent.appendChild(menu.firstChild);
      menu.appendChild(fusionContent);
    }
    document.body.appendChild(menu);
    const overlayRect = (): DOMRect | null => {
      const rects = [menu, submenu]
        .filter((element): element is HTMLElement => Boolean(element && element.isConnected))
        .map((element) => element.getBoundingClientRect())
        .filter((rect) => rect.width > 0 && rect.height > 0);
      if (rects.length === 0) return null;
      const left = Math.min(...rects.map((rect) => rect.left));
      const top = Math.min(...rects.map((rect) => rect.top));
      const right = Math.max(...rects.map((rect) => rect.right));
      const bottom = Math.max(...rects.map((rect) => rect.bottom));
      return { left, top, right, bottom, width: right - left, height: bottom - top } as DOMRect;
    };
    releaseOverlay = acquireOverlay(overlayRect);
    if (useFusion && fusionContent) {
      const width = menu.offsetWidth;
      const height = menu.offsetHeight;
      const placedLeft = Math.min(
        Math.max(8, rect.left),
        Math.max(8, window.innerWidth - width - 8)
      );
      const placedTop = Math.min(
        Math.max(8, rect.top),
        Math.max(8, window.innerHeight - height - 8)
      );
      menu.style.left = `${placedLeft}px`;
      menu.style.top = `${placedTop}px`;
      fusion = createMenuFusion({
        menu,
        content: fusionContent,
        trigger,
        anchor: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        menuLeft: placedLeft,
        menuTop: placedTop
      });
    } else {
      enterMenu(menu);
    }

    const dismiss = (event: MouseEvent): void => {
      const target = event.target as Node;
      if (menu.contains(target) || submenu?.contains(target)) return;
      close();
    };
    document.addEventListener('mousedown', dismiss);
    wireMenuKeys(menu, { close, focusFirst: true });
  }

  function render(): void {
    tabMotionToken += 1;
    options.container.textContent = '';
    options.container.appendChild(renderNode(layout, true));

    tabsObserver?.disconnect();
    options.container.querySelectorAll<HTMLElement>('.tabs').forEach((tabs) => tabsObserver?.observe(tabs));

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
      }
      notify();
    });
  }

  function openTab(groupId: string | null, input: NewTab): Tab | null {
    const target = groupId ? findGroup(layout, groupId) : activeGroup();
    if (!target) return null;

    const placements = captureTabPlacements();
    let replacedPreview = false;
    let insertAt = target.tabs.length;
    const tab: Tab = {
      ...input,
      id: input.id ?? `t${tabCounter++}`,
      pinned: input.pinned ?? true,
      surface: null
    };

    if ((tab.type === 'terminal' || tab.type === 'agent') && !tab.cwd) {
      tab.cwd = options.defaultCwd ?? '';
    }
    if ((tab.type === 'extension' || tab.type === 'tasks' || tab.type === 'browser' || tab.type === 'whiteboard') && !tab.root) {
      tab.root = options.defaultCwd ?? '';
    }

    if (!tab.pinned) {
      const previewIndex = target.tabs.findIndex((entry) => !entry.pinned);
      if (previewIndex >= 0) {
        target.tabs[previewIndex]?.surface?.dispose();
        target.tabs.splice(previewIndex, 1);
        insertAt = previewIndex;
        replacedPreview = true;
      }
    }

    target.tabs.splice(insertAt, 0, tab);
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
    if (!replacedPreview) animateTabChange(placements);
    activateTab(target.id, tab.id);
    return tab;
  }

  function activateTab(groupId: string, tabId: string): void {
    const group = findGroup(layout, groupId);
    const tab = group?.tabs.find((entry) => entry.id === tabId);
    if (!group || !tab) return;

    const changed = group.activeTab !== tabId;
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
    const surfaceNode = tab.surface?.node;
    const revealSurface = Boolean(surfaceNode && surfaceNode.hidden);
    if (host) {
      for (const entry of group.tabs) {
        if (entry.surface) entry.surface.node.hidden = entry.id !== tabId;
      }
      const empty = host.querySelector<HTMLElement>('.stage-empty');
      if (empty) {
        const wasHidden = empty.hidden;
        empty.hidden = group.tabs.length > 0;
        if (wasHidden && !empty.hidden) revealElement(empty, { y: 0, scale: 0.985 });
      }
    }
    if (revealSurface && surfaceNode) {
      revealElement(surfaceNode, {
        y: 2,
        scale: 0.997,
        duration: motionMode() === 'fluid' ? 260 : 130
      });
    }

    tab.surface?.focus();
    updateIndicator(section);
    if (changed) pulseIndicator(section);
    tab.surface?.fit();
    notify();
  }

  const settling = new Set<string>();

  /* the tab already landed in its new pane; give the emptied pane the same
     fade-and-collapse ×-close uses, then drop it from the tree */
  async function settleEmptyGroup(groupId: string): Promise<void> {
    const group = findGroup(layout, groupId);
    if (!group || group.tabs.length > 0 || groups(layout).length <= 1) return;
    if (settling.has(groupId)) return;

    const section = groupElement(groupId);
    if (!section?.closest('.split__pane')) return;

    settling.add(groupId);
    await collapsePane(section);
    settling.delete(groupId);

    const next = dropEmptyGroup(layout, groupId);
    if (!next) return;
    layout = next;
    render();
  }

  function animateClosedTab(ghost: HTMLElement | null, rect: DOMRect | null): void {
    if (!ghost || !rect) return;
    ghost.removeAttribute('style');
    ghost.classList.add('tab-ghost');
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    ghost.style.transform = `translate3d(${rect.left}px, ${rect.top}px, 0)`;
    document.body.appendChild(ghost);
    const fluid = motionMode() === 'fluid';
    const animation = runAnim(ghost, [
      { opacity: '1', transform: `translate3d(${rect.left}px, ${rect.top}px, 0) scale(1)` },
      { opacity: '0', transform: `translate3d(${rect.left}px, ${rect.top + (fluid ? 2 : 0)}px, 0) scale(${fluid ? '0.94' : '1'})` }
    ], { duration: fluid ? 200 : 120, easing: 'ease-in' });
    if (!animation) {
      ghost.remove();
      return;
    }
    animation.onfinish = () => ghost.remove();
    animation.oncancel = () => ghost.remove();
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

    const closingEl = options.container.querySelector<HTMLElement>(`.tab[data-tab="${tabId}"]`);
    const closingRect = closingEl?.getBoundingClientRect() ?? null;
    const closingGhost = closingEl && closingRect
      ? closingEl.cloneNode(true) as HTMLElement
      : null;
    const placements = captureTabPlacements();
    tab.surface?.dispose();
    removeTab(layout, tabId);
    render();
    animateTabChange(placements);
    animateClosedTab(closingGhost, closingRect);

    const next = findGroup(layout, groupId);
    if (next?.activeTab) activateTab(groupId, next.activeTab);
    await settleEmptyGroup(groupId);
    return true;
  }

  function closeTabById(tabId: string): Promise<boolean> {
    const group = groupOfTab(tabId);
    return group ? closeTab(group.id, tabId) : Promise.resolve(false);
  }

  async function closeOthers(groupId: string, tabId: string): Promise<boolean> {
    const group = findGroup(layout, groupId);
    if (!group) return false;
    const ids = group.tabs.filter((tab) => tab.id !== tabId).map((tab) => tab.id);
    for (const id of ids) {
      if (!(await closeTab(groupId, id))) return false;
    }
    return true;
  }

  async function closeRight(groupId: string, tabId: string): Promise<boolean> {
    const group = findGroup(layout, groupId);
    const index = group?.tabs.findIndex((tab) => tab.id === tabId) ?? -1;
    if (!group || index < 0) return false;
    const ids = group.tabs.slice(index + 1).map((tab) => tab.id);
    for (const id of ids) {
      if (!(await closeTab(groupId, id))) return false;
    }
    return true;
  }

  async function closeTabsUnder(path: string, types?: string[]): Promise<boolean> {
    const snapshot = groups(layout).flatMap((group) =>
      group.tabs.map((tab) => ({ groupId: group.id, tab }))
    );
    for (const { groupId, tab } of snapshot) {
      if (types && !types.includes(tab.type)) continue;
      const affected = Boolean(
        (tab.path && isPathUnder(tab.path, path))
        || (tab.cwd && isPathUnder(tab.cwd, path))
        || (tab.root && isPathUnder(tab.root, path))
      );
      if (!affected) continue;
      if (!(await closeTab(groupId, tab.id))) return false;
    }
    return true;
  }

  function updateTabLabel(tab: Tab): void {
    const label = options.container.querySelector<HTMLElement>(`.tab[data-tab="${tab.id}"] .tab__label`);
    if (!label) return;
    const agent = tab.type === 'agent' ? agentMeta(tab.agent) : null;
    middleEllipsis(
      label,
      tab.title ?? agent?.label ?? surfaces.get(tab.type)?.title(tab) ?? tab.type
    );
  }

  async function retargetPaths(from: string, to: string): Promise<void> {
    const snapshot = groups(layout).flatMap((group) =>
      group.tabs.map((tab) => ({ group, tab }))
    );
    for (const { group, tab } of snapshot) {
      if (tab.path && isPathUnder(tab.path, from)) {
        if (tab.type === 'diff') {
          await closeTab(group.id, tab.id);
          continue;
        }
        if (tab.type === 'file') {
          const next = replacePathPrefix(tab.path, from, to);
          tab.path = next;
          tab.surface?.retarget?.(next);
          updateTabLabel(tab);
        }
      }
      if (tab.cwd) tab.cwd = replacePathPrefix(tab.cwd, from, to);
      if (tab.root) tab.root = replacePathPrefix(tab.root, from, to);
    }
    notify();
  }

  function moveTab(fromGroupId: string, toGroupId: string, tabId: string, index?: number): boolean {
    const same = fromGroupId === toGroupId;
    if (same && index == null) return false;

    const from = findGroup(layout, fromGroupId);
    const to = findGroup(layout, toGroupId);
    if (!from || !to) return false;

    const placements = captureTabPlacements();
    if (!moveTabTo(layout, fromGroupId, toGroupId, tabId, index)) return false;

    if (!same) {
      setActive(to.id);
    }

    render();
    animateTabChange(placements);
    if (!same) {
      activateTab(to.id, tabId);
      void settleEmptyGroup(from.id);
    }
    return true;
  }

  function split(groupId: string, dir: SplitDir, moveActive: boolean): void {
    const placements = captureTabPlacements();
    const before = new Set(groups(layout).map((group) => group.id));
    layout = splitGroup(layout, groupId, dir, moveActive);

    const created = groups(layout).find((group) => !before.has(group.id));
    if (created) setActive(created.id);

    render();
    animateTabChange(placements);
    if (created) revealGroupHost(created.id);
    if (created?.activeTab) activateTab(created.id, created.activeTab);
  }

  function splitWithTab(groupId: string, tabId: string, dir: SplitDir, before: boolean): boolean {
    const source = groupOfTab(tabId);
    if (!source) return false;
    if (source.id === groupId && source.tabs.length === 1) return false;

    const placements = captureTabPlacements();
    layout = splitGroupWithTab(layout, groupId, dir, before, tabId);

    const created = groups(layout).find((group) => group.tabs.some((tab) => tab.id === tabId));
    if (!created || created.id === source.id) return false;

    setActive(created.id);

    render();
    animateTabChange(placements);
    revealGroupHost(created.id);
    if (created.activeTab) activateTab(created.id, created.activeTab);
    void settleEmptyGroup(source.id);
    return true;
  }

  function splitTab(groupId: string, tabId: string, dir: SplitDir): boolean {
    return splitWithTab(groupId, tabId, dir, false);
  }

  /* the trio shares land in one render; rewind the panes to their old shares
     for one frame so the new pane grows in and the neighbours ease back */
  function animateSplitSizes(split: SplitNode, before: number[] | null, index: number): void {
    if (!before) return;
    const splitEl = options.container.querySelector<HTMLElement>(`.split[data-split="${split.id}"]`);
    if (!splitEl) return;

    const panes = [...splitEl.querySelectorAll<HTMLElement>(':scope > .split__pane')];
    if (panes.length !== split.sizes.length) return;

    const sash = Math.max(0, Math.min(index, panes.length - 2));
    holdTerminalResizes();

    panes.forEach((pane, paneIndex) => {
      if (paneIndex === sash + 1) {
        pane.style.flexGrow = '0';
        return;
      }
      const oldIndex = paneIndex > sash + 1 ? paneIndex - 1 : paneIndex;
      pane.style.flexGrow = String(before[oldIndex] ?? 0);
    });
    void splitEl.offsetWidth;
    panes.forEach((pane, paneIndex) => {
      pane.style.flexGrow = String(split.sizes[paneIndex] ?? 0);
    });

    window.setTimeout(fitAll, TAB_MOTION_MS + 40);
  }

  function splitAtSash(splitId: string, index: number, tabId: string): boolean {
    const source = groupOfTab(tabId);
    if (!source) return false;

    const before = findNode(layout, splitId);
    const shares = before?.kind === 'split' ? [...before.sizes] : null;

    const placements = captureTabPlacements();
    layout = insertTabIntoSplit(layout, splitId, index, tabId);

    const split = findNode(layout, splitId);
    const created = groups(layout).find((group) => group.tabs.some((tab) => tab.id === tabId));
    if (!created || created.id === source.id || split?.kind !== 'split') return false;

    setActive(created.id);
    render();
    animateTabChange(placements);
    revealGroupHost(created.id);
    animateSplitSizes(split, shares, index);
    if (created.activeTab) activateTab(created.id, created.activeTab);
    void settleEmptyGroup(source.id);
    return true;
  }

  /* collapse the pane's flex share before the tree removes it, so the
     neighbours slide into the space on the sidebar's curve */
  function collapsePane(section: HTMLElement | null): Promise<void> {
    const pane = section?.closest<HTMLElement>('.split__pane');
    if (!pane) return Promise.resolve();
    holdTerminalResizes();
    pane.classList.add('is-closing');
    void pane.offsetWidth;
    pane.style.flexGrow = '0';

    return new Promise((resolve) => {
      window.setTimeout(resolve, TAB_MOTION_MS);
    });
  }

  async function closeGroup(groupId: string): Promise<boolean> {
    const group = findGroup(layout, groupId);
    if (!group || groups(layout).length <= 1) return false;

    if (group.tabs.length > 1 && !isDialogSuppressed('confirmCloseSplit')) {
      const choice = await showChoice(
        'Close split?',
        ['Close split', 'Cancel'],
        { prefKey: 'confirmCloseSplit' }
      );
      if (choice !== 0) return false;
    }

    await collapsePane(groupElement(groupId));

    const placements = captureTabPlacements();
    layout = closeGroupNode(layout, groupId);

    if (!findGroup(layout, activeGroupId)) {
      const first = groups(layout)[0];
      if (first) setActive(first.id);
    }
    render();
    animateTabChange(placements);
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

    const placements = captureTabPlacements();
    const [tab] = group.tabs.splice(index, 1);
    if (!tab) return;

    group.tabs.splice(target, 0, tab);
    render();
    animateTabChange(placements);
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

  function onSidebarChange(): void {
    const next = activeFileIconStyle();
    if (next === tabIconStyle) return;
    tabIconStyle = next;
    render();
  }

  function dispose(): void {
    window.removeEventListener('monolith:tabstate', onTabState);
    window.removeEventListener('monolith:tabtitle', onTabTitle);
    window.removeEventListener('monolith:tabclose', onTabCloseRequest);
    window.removeEventListener('monolith:sidebarchange', onSidebarChange);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    window.removeEventListener('keydown', onDragKey, true);
    window.removeEventListener('blur', onDragBlur);
    tabsObserver?.disconnect();
    for (const group of groups(layout)) {
      for (const tab of group.tabs) tab.surface?.dispose();
    }
    options.container.textContent = '';
  }

  function onTabState(event: Event): void {
    const detail = (event as CustomEvent<{ tab?: { id?: string }; dirty?: boolean }>).detail;
    const tabId = detail?.tab?.id;
    if (typeof detail?.dirty !== 'boolean' || !tabId) return;

    const tab = allTabs().find((entry) => entry.id === tabId);
    if (!tab) return;
    const tabEl = options.container.querySelector<HTMLElement>(`.tab[data-tab="${tabId}"]`);
    if (!detail.dirty) {
      tabEl?.querySelector('.tab__dot')?.remove();
      return;
    }

    if (!tab.pinned) {
      tab.pinned = true;
      tabEl?.classList.remove('is-preview');
      notify();
    }
    if (tabEl && !tabEl.querySelector('.tab__dot')) {
      const dot = document.createElement('span');
      dot.className = 'tab__dot';
      const action = tabEl.querySelector('.tab__action');
      tabEl.insertBefore(dot, action ?? null);
      if (motionMode() === 'fluid') {
        runAnim(dot, [
          { transform: 'scale(0.2)', opacity: '0' },
          { transform: 'scale(1)', opacity: '1' }
        ], {
          duration: 420,
          easing: readEasing('--spring-hero', 'cubic-bezier(0.34, 1.56, 0.64, 1)')
        });
      }
    }
  }

  function onTabTitle(event: Event): void {
    const detail = (event as CustomEvent<{ tab?: Tab }>).detail;
    const tab = detail?.tab;
    if (!tab?.id) return;
    if (!allTabs().some((entry) => entry.id === tab.id)) return;
    updateTabLabel(tab);
    notify();
  }

  function onTabCloseRequest(event: Event): void {
    const detail = (event as CustomEvent<{ tab?: Tab }>).detail;
    const target = detail?.tab;
    if (!target) return;
    for (const group of groups(layout)) {
      if (!group.tabs.includes(target)) continue;
      void closeTab(group.id, target.id);
      return;
    }
  }

  window.addEventListener('monolith:tabstate', onTabState);
  window.addEventListener('monolith:tabtitle', onTabTitle);
  window.addEventListener('monolith:tabclose', onTabCloseRequest);
  window.addEventListener('monolith:sidebarchange', onSidebarChange);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  window.addEventListener('keydown', onDragKey, true);
  window.addEventListener('blur', onDragBlur);

  const api: GroupsApi = {
    openTab,
    chooseAgent,
    activateTab,
    closeTab,
    closeTabById,
    closeOthers,
    closeRight,
    closeTabsUnder,
    retargetPaths,
    moveTab,
    split,
    splitWithTab: splitTab,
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
    dispose
  };

  render();
  return api;
}
