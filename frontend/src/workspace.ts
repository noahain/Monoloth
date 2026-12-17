import { isDialogSuppressed, showChoice } from './dialog';
import {
  createGroups,
  emptyGroup,
  groups,
  restore,
  serialize,
  type GroupsApi,
  type LayoutNode,
  type SerializedNode,
  type SerializedTab,
  type Tab
} from './groups';
import { limitPreparedWorkspaces, prepareSession, type PreparedWorkspace, type SessionPayload } from './session';
import { motionMode, revealElement } from './motion';
import { shell } from './shell';
import { matches } from './shortcuts';
import { surfaces } from './surfaces';
import { show as showToast } from './toast';

export interface Workspace {
  id: string;
  root: string;
  missing: boolean;
  pinned: boolean;
  layout: LayoutNode;
  activeGroup: string;
  groups: GroupsApi | null;
  container: HTMLElement;
  mounted: boolean;
  lastActive: number;
}

interface WorkspaceSettings {
  saveState: boolean;
  cacheLimit: number;
  keepLoaded: 'off' | 'dynamic' | 'on';
}

const DEFAULT_SETTINGS: WorkspaceSettings = {
  saveState: true,
  cacheLimit: 20,
  keepLoaded: 'on'
};

const UNLOAD_DELAY_MS = 5 * 60 * 1000;

export interface WorkspaceApi {
  init(raw: unknown): Promise<void>;
  open(root?: string): Promise<void>;
  close(id: string): Promise<boolean>;
  reorder(id: string, toIndex: number): void;
  togglePinned(id: string): void;
  relocate(id: string, newRoot: string): Promise<boolean>;
  activate(id: string): void;
  unload(id: string): void;
  list(): Workspace[];
  active(): Workspace | null;
  activeRoot(): string;
  activeGroups(): GroupsApi | null;
  canCloseAll(): Promise<boolean>;
  serialize(): SessionPayload;
  prev(): void;
  next(): void;
  handleKeydown(event: KeyboardEvent): boolean;
}

let list: Workspace[] = [];
let pinnedRoots: string[] = [];
let activeId = '';
let stage: HTMLElement | null = null;
let settings: WorkspaceSettings = { ...DEFAULT_SETTINGS };
const unloadTimers = new Map<string, number>();
let sweeping = false;
let policyQueue: Promise<void> = Promise.resolve();

function queuePolicy(task: () => Promise<void>): void {
  policyQueue = policyQueue.then(task, task).catch(() => {});
}

function parseSettings(raw: unknown): WorkspaceSettings {
  const config = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const limit = typeof config.cacheLimit === 'number' && Number.isFinite(config.cacheLimit)
    ? config.cacheLimit
    : DEFAULT_SETTINGS.cacheLimit;
  return {
    saveState: config.saveState !== false,
    cacheLimit: Math.min(50, Math.max(1, Math.round(limit))),
    keepLoaded: config.keepLoaded === 'off' || config.keepLoaded === 'dynamic'
      ? config.keepLoaded
      : 'on'
  };
}

function clearUnloadTimer(id: string): void {
  const timer = unloadTimers.get(id);
  if (timer === undefined) return;
  window.clearTimeout(timer);
  unloadTimers.delete(id);
}

function clearUnloadTimers(): void {
  for (const timer of unloadTimers.values()) window.clearTimeout(timer);
  unloadTimers.clear();
}

function workspaceName(workspace: Workspace): string {
  return workspace.root.split(/[\\/]/).filter(Boolean).pop() ?? workspace.root;
}

function loadMode(): WorkspaceSettings['keepLoaded'] {
  return settings.keepLoaded;
}

function blankLayout(id: string): SerializedNode {
  return { kind: 'group', id: `g-blank-${id}`, activeTab: null, tabs: [] };
}

function emit(type = 'monolith:workspacechange', detail: unknown = activeId): void {
  window.dispatchEvent(new CustomEvent(type, { detail }));
}

let workspaceCounter = 0;

function nextWorkspaceId(): string {
  workspaceCounter += 1;
  return `w${workspaceCounter}`;
}

export function rootKey(value: string): string {
  const trimmed = value.replace(/[\\/]+$/, '');
  return /^[a-zA-Z]:/.test(trimmed) || trimmed.includes('\\') ? trimmed.toLowerCase() : trimmed;
}

export function sameRoot(first: string, second: string): boolean {
  return rootKey(first) === rootKey(second);
}

export function isPinnedRoot(root: string): boolean {
  return pinnedRoots.some((path) => sameRoot(path, root));
}

function persistPinnedRoots(): void {
  if (!window.monolithApi) return;
  void window.monolithApi.set_config_strict('pinned_workspaces', pinnedRoots)
    .catch(() => showToast('Could not save pinned workspaces'));
}

async function loadPinnedRoots(): Promise<void> {
  pinnedRoots = [];
  if (!window.monolithApi) return;
  try {
    const raw = await window.monolithApi.get_config('pinned_workspaces');
    if (!Array.isArray(raw)) return;
    for (const entry of raw) {
      if (typeof entry !== 'string') continue;
      const path = entry.trim();
      if (!path || pinnedRoots.some((existing) => sameRoot(existing, path))) continue;
      pinnedRoots.push(path);
    }
  } catch {
    pinnedRoots = [];
  }
}

function tabFromSaved(entry: SerializedTab, root: string): Tab | null {
  if (entry.type === 'diff' || entry.type === 'browser') return null;
  if (!surfaces.get(entry.type)) return null;
  return { ...entry, root, pinned: true, surface: null };
}

function errorCard(text: string): HTMLElement {
  const card = document.createElement('div');
  card.className = 'empty';
  const title = document.createElement('span');
  title.className = 'empty__title';
  title.textContent = 'Workspace root is missing';
  const detail = document.createElement('span');
  detail.textContent = text;
  card.append(title, detail);
  return card;
}

function mount(workspace: Workspace): void {
  if (workspace.mounted || !stage) return;

  workspace.container = document.createElement('div');
  workspace.container.className = 'workspace-host';
  workspace.container.dataset.workspace = workspace.id;
  workspace.container.inert = workspace.missing;
  stage.appendChild(workspace.container);

  workspace.groups = createGroups({
    container: workspace.container,
    layout: workspace.layout,
    activeGroup: workspace.activeGroup,
    deferSurfaces: true,
    defaultCwd: workspace.root,
    onActiveGroupChange: (id) => {
      workspace.activeGroup = id;
    },
    onChange: () => emit()
  });

  workspace.mounted = true;

  if (workspace.missing) {
    for (const host of workspace.container.querySelectorAll<HTMLElement>('.group__host')) {
      host.appendChild(errorCard(workspace.root));
    }
  }
}

function activate(id: string): void {
  const workspace = list.find((entry) => entry.id === id);
  if (!workspace) return;

  const previous = activeId;
  const previousWorkspace = list.find((entry) => entry.id === previous);
  const previousIndex = list.findIndex((entry) => entry.id === previous);
  const nextIndex = list.findIndex((entry) => entry.id === id);
  if (previousWorkspace) previousWorkspace.lastActive = Date.now();
  activeId = id;
  workspace.lastActive = Date.now();

  if (!workspace.mounted) mount(workspace);
  for (const entry of list) {
    if (entry.mounted) entry.container.hidden = entry.id !== id;
  }
  if (previous && previous !== id) {
    revealElement(workspace.container, {
      x: previousIndex >= 0 && nextIndex >= 0 && nextIndex < previousIndex ? -10 : 10,
      y: 0,
      duration: motionMode() === 'fluid' ? 420 : 160
    });
  }

  const bar = workspace.container.querySelector<HTMLElement>('.group__bar');
  if (bar) shell.setGroupBar(bar);

  if (!workspace.missing) {
    workspace.groups?.materialize();
    workspace.groups?.focusActive();
  }

  clearUnloadTimer(id);
  if (previous !== id) queuePolicy(sweepInactive);

  emit('monolith:workspaceactivate', id);
  emit();
}

async function unloadGuard(workspace: Workspace): Promise<boolean> {
  const tabs = workspace.groups?.tabs() ?? [];
  const dirty = tabs.filter((tab) => tab.surface?.isDirty?.());
  const busy = tabs.filter((tab) => tab.surface?.isBusy?.());
  if (dirty.length === 0 && busy.length === 0) return true;

  if (isDialogSuppressed('confirmWorkspaceUnload')) return true;
  const labels = dirty.length > 0 && busy.length > 0
    ? ['Save and stop all', 'Discard and stop', 'Cancel']
    : dirty.length > 0
      ? ['Save all', 'Discard all', 'Cancel']
      : ['Stop and unload', 'Cancel'];
  const choice = await showChoice(
    `Unload ${workspaceName(workspace)}?`,
    labels,
    { prefKey: 'confirmWorkspaceUnload' }
  );
  if (choice === labels.length - 1) return false;

  if (choice === 0 && dirty.length > 0) {
    for (const tab of dirty) {
      const saved = await tab.surface?.save?.();
      if (!saved) return false;
    }
  }
  return true;
}

async function maybeUnload(workspace: Workspace): Promise<void> {
  if (workspace.id === activeId || !workspace.mounted) return;
  if (!(await unloadGuard(workspace))) return;
  if (workspace.id === activeId || !workspace.mounted) return;
  unload(workspace);
}

function unloadById(id: string): void {
  const workspace = list.find((entry) => entry.id === id);
  if (!workspace || workspace.id === activeId || !workspace.mounted) return;
  queuePolicy(() => maybeUnload(workspace));
}

function unload(workspace: Workspace): void {
  if (!workspace.mounted || workspace.id === activeId) return;

  const layout = workspace.groups?.serialize() ?? serialize(workspace.layout);
  workspace.layout = restore(layout, (entry) => tabFromSaved(entry, workspace.root));
  workspace.activeGroup = workspace.groups?.activeGroupId() ?? workspace.activeGroup;

  workspace.groups?.dispose();
  workspace.container.remove();
  workspace.groups = null;
  workspace.container = document.createElement('div');
  workspace.mounted = false;
  clearUnloadTimer(workspace.id);
  emit();
}

function scheduleUnload(workspace: Workspace): void {
  if (workspace.id === activeId || !workspace.mounted || unloadTimers.has(workspace.id)) return;
  const timer = window.setTimeout(() => {
    unloadTimers.delete(workspace.id);
    queuePolicy(() => maybeUnload(workspace));
  }, UNLOAD_DELAY_MS);
  unloadTimers.set(workspace.id, timer);
}

async function sweepInactive(): Promise<void> {
  if (sweeping) return;
  sweeping = true;
  try {
    if (loadMode() === 'on') {
      clearUnloadTimers();
      return;
    }

    for (const workspace of list) {
      if (loadMode() === 'on') {
        clearUnloadTimers();
        return;
      }
      if (workspace.id === activeId || !workspace.mounted) {
        clearUnloadTimer(workspace.id);
        continue;
      }
      if (loadMode() === 'off') await maybeUnload(workspace);
      else scheduleUnload(workspace);
    }
  } finally {
    sweeping = false;
  }
}

function removeWorkspace(workspace: Workspace): void {
  const index = list.indexOf(workspace);
  if (index >= 0) list.splice(index, 1);
  clearUnloadTimer(workspace.id);
  workspace.groups?.dispose();
  workspace.container.remove();
  workspace.groups = null;
  workspace.mounted = false;
  emit('monolith:workspaceremove', workspace.id);
  emit();
}

async function enforceLimit(): Promise<void> {
  while (list.length > settings.cacheLimit) {
    const candidates = list
      .filter((workspace) => workspace.id !== activeId && !workspace.pinned)
      .sort((a, b) => a.lastActive - b.lastActive);
    let removed = false;

    for (const victim of candidates) {
      if (victim.mounted && !(await unloadGuard(victim))) continue;
      removeWorkspace(victim);
      removed = true;
      break;
    }

    if (!removed) return;
  }
}

async function homeRoot(): Promise<string> {
  const home = navigator.userAgent.includes('Windows') ? '%USERPROFILE%' : '~';
  const info = await window.monolithApi.get_path_info(home);
  return info.absolute || home;
}

async function fallbackRoot(): Promise<string> {
  const saved = await window.monolithApi.get_last_directory();
  if (saved.path) return saved.path;
  return homeRoot();
}

async function open(root?: string): Promise<void> {
  const target = (root ?? '').trim() || (await fallbackRoot());
  const existing = list.find((workspace) => sameRoot(workspace.root, target));
  if (existing) {
    activate(existing.id);
    return;
  }

  const pinned = isPinnedRoot(target);
  const workspace: Workspace = {
    id: nextWorkspaceId(),
    root: target,
    missing: false,
    pinned,
    layout: emptyGroup(),
    activeGroup: '',
    groups: null,
    container: document.createElement('div'),
    mounted: false,
    lastActive: Date.now()
  };
  workspace.activeGroup = groups(workspace.layout)[0]?.id ?? '';

  const info = await window.monolithApi.get_path_info(target);
  workspace.missing = !info.exists;
  const insertAt = pinned
    ? 0
    : list.filter((entry) => entry.pinned).length;
  list.splice(insertAt, 0, workspace);
  activate(workspace.id);
  queuePolicy(enforceLimit);

  void window.monolithApi.set_config('last_directory', target);
}

async function guard(workspaces: Workspace[]): Promise<boolean> {
  const tabs = workspaces.flatMap((workspace) => workspace.groups?.tabs() ?? []);
  const prefs = window.__monolithGuardPrefs;
  const dirty = prefs?.confirmDirtyClose === false
    ? []
    : tabs.filter((tab) => tab.surface?.isDirty?.());
  const busy = prefs?.confirmAgentClose === false
    ? []
    : tabs.filter((tab) => tab.surface?.isBusy?.());
  if (dirty.length === 0 && busy.length === 0) return true;
  if (isDialogSuppressed('confirmWorkspaceClose')) return true;

  const choice = await showChoice(
    `Close ${dirty.length + busy.length} active item${dirty.length + busy.length === 1 ? '' : 's'}?`,
    ['Save all', 'Discard all', 'Cancel'],
    { prefKey: 'confirmWorkspaceClose' }
  );
  if (choice === 2) return false;

  if (choice === 0) {
    for (const tab of dirty) {
      const saved = await tab.surface?.save?.();
      if (!saved) return false;
    }
  }
  return true;
}

export function moved<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [entry] = next.splice(from, 1);
  if (entry === undefined) return [...items];
  const target = Math.min(Math.max(to, 0), next.length);
  next.splice(target, 0, entry);
  return next;
}

async function close(id: string): Promise<boolean> {
  const index = list.findIndex((workspace) => workspace.id === id);
  const workspace = list[index];
  if (!workspace) return false;
  if (!(await guard([workspace]))) return false;

  const wasActive = workspace.id === activeId;
  clearUnloadTimer(workspace.id);
  workspace.groups?.dispose();
  workspace.container.remove();
  workspace.mounted = false;
  list.splice(index, 1);
  emit('monolith:workspaceremove', workspace.id);

  if (list.length === 0) {
    activeId = '';
    await open(await homeRoot());
    return true;
  }

  if (wasActive) {
    activate(list[Math.min(index, list.length - 1)]?.id ?? list[0]!.id);
  } else {
    emit();
  }
  return true;
}

export function reorderWithinGroup<T extends { pinned: boolean }>(
  items: readonly T[],
  from: number,
  toIndex: number
): T[] {
  const entry = items[from];
  if (!entry) return [...items];
  const pinnedCount = items.filter((item) => item.pinned).length;
  const minimum = entry.pinned ? 0 : pinnedCount;
  const maximum = entry.pinned ? pinnedCount - 1 : items.length - 1;
  const target = Math.min(Math.max(toIndex, minimum), maximum);
  return moved(items, from, target);
}

function reorder(id: string, toIndex: number): void {
  const from = list.findIndex((entry) => entry.id === id);
  if (from < 0) return;
  const next = reorderWithinGroup(list, from, toIndex);
  if (next.every((entry, index) => entry === list[index])) return;
  list = next;
  emit('monolith:uichange');
}

function togglePinned(id: string): void {
  const workspace = list.find((entry) => entry.id === id);
  if (!workspace) return;
  const nextPinned = !workspace.pinned;
  workspace.pinned = nextPinned;
  if (nextPinned) {
    pinnedRoots = [workspace.root, ...pinnedRoots.filter((path) => !sameRoot(path, workspace.root))];
    list = [workspace, ...list.filter((entry) => entry !== workspace)];
  } else {
    pinnedRoots = pinnedRoots.filter((path) => !sameRoot(path, workspace.root));
    const remaining = list.filter((entry) => entry !== workspace);
    const pinnedCount = remaining.filter((entry) => entry.pinned).length;
    remaining.splice(pinnedCount, 0, workspace);
    list = remaining;
  }
  persistPinnedRoots();
  emit('monolith:uichange');
}

async function relocate(id: string, newRoot: string): Promise<boolean> {
  const workspace = list.find((entry) => entry.id === id);
  if (!workspace) return false;

  const target = newRoot.trim();
  const info = await window.monolithApi.get_path_info(target);
  if (!info.exists) return false;

  const oldRoot = workspace.root;
  workspace.root = target;
  workspace.missing = false;
  if (workspace.pinned) {
    pinnedRoots = pinnedRoots.map((path) => sameRoot(path, oldRoot) ? target : path);
    persistPinnedRoots();
  }

  const tabs = workspace.groups?.tabs()
    ?? groups(workspace.layout).flatMap((group) => group.tabs);
  for (const tab of tabs) {
    if (tab.path?.startsWith(oldRoot)) {
      tab.path = target + tab.path.slice(oldRoot.length);
    }
    if (tab.cwd?.startsWith(oldRoot)) {
      tab.cwd = target + tab.cwd.slice(oldRoot.length);
    }
    tab.root = target;
  }

  workspace.container.inert = false;
  workspace.container.querySelectorAll('.empty').forEach((card) => card.remove());
  workspace.groups?.materialize();
  activate(id);
  emit();
  return true;
}

async function init(raw: unknown): Promise<void> {
  stage = document.getElementById('stage');
  if (!stage) throw new Error('stage is missing');

  if (!window.monolithApi) {
    const card = errorCard('The Tauri bridge did not start.');
    stage.appendChild(card);
    return;
  }

  await loadPinnedRoots();
  settings = parseSettings(window.__monolithWorkspaceSettings);
  window.addEventListener('monolith:workspacesettings', (event) => {
    const detail = (event as CustomEvent<{ keepLoadedChanged?: boolean; cacheLimitChanged?: boolean }>).detail;
    settings = parseSettings(window.__monolithWorkspaceSettings);
    if (detail?.keepLoadedChanged) queuePolicy(sweepInactive);
    if (detail?.cacheLimitChanged) queuePolicy(enforceLimit);
  });

  const prepared = await prepareSession(raw, {
    pathExists: (path) => window.monolithApi.get_path_info(path).then((info) => info.exists)
  });

  if (!prepared) {
    await open(await fallbackRoot());
    return;
  }

  for (const workspace of prepared.workspaces) {
    const match = /^w(\d+)$/.exec(workspace.id);
    if (match) workspaceCounter = Math.max(workspaceCounter, Number(match[1]));
  }

  const withPins = prepared.workspaces.map((saved) => ({
    ...saved,
    pinned: isPinnedRoot(saved.root)
  }));
  const selected = limitPreparedWorkspaces(withPins, prepared.activeWorkspace, settings.cacheLimit);
  const restored = selected.map((saved) => savedToWorkspace(settings.saveState ? saved : {
    ...saved,
    layout: blankLayout(saved.id),
    activeGroup: ''
  }));
  list = [...restored.filter((entry) => entry.pinned), ...restored.filter((entry) => !entry.pinned)];

  const now = Date.now();
  list.forEach((workspace, index) => {
    workspace.lastActive = now - (list.length - index) * 1000;
  });

  const preferred = list.some((workspace) => workspace.id === prepared.activeWorkspace)
    ? prepared.activeWorkspace
    : list[0]?.id;
  if (preferred) activate(preferred);
}

function savedToWorkspace(saved: PreparedWorkspace): Workspace {
  const layout = restore(saved.layout, (entry) => tabFromSaved(entry, saved.root));
  const all = groups(layout);
  const activeGroup = all.some((group) => group.id === saved.activeGroup)
    ? saved.activeGroup
    : all[0]?.id ?? '';

  return {
    id: saved.id,
    root: saved.root,
    missing: saved.missing,
    pinned: saved.pinned === true,
    layout,
    activeGroup,
    groups: null,
    container: document.createElement('div'),
    mounted: false,
    lastActive: Date.now()
  };
}

function serializeAll(): SessionPayload {
  return {
    v: 1,
    activeWorkspace: activeId,
    workspaces: list.map((workspace) => ({
      id: workspace.id,
      root: workspace.root,
      activeGroup: settings.saveState
        ? (workspace.groups?.activeGroupId() ?? workspace.activeGroup)
        : '',
      layout: settings.saveState
        ? (workspace.groups?.serialize() ?? serialize(workspace.layout))
        : blankLayout(workspace.id)
    }))
  };
}

function step(direction: 1 | -1): void {
  if (list.length < 2) return;
  const index = list.findIndex((workspace) => workspace.id === activeId);
  const next = list[(index + direction + list.length) % list.length];
  if (next) activate(next.id);
}

export const workspace: WorkspaceApi = {
  init,
  open,
  close,
  reorder,
  togglePinned,
  relocate,
  activate,
  unload: unloadById,
  list: () => list.slice(),
  active: () => list.find((workspace) => workspace.id === activeId) ?? null,
  activeRoot: () => list.find((workspace) => workspace.id === activeId)?.root ?? '',
  activeGroups: () => {
    const entry = list.find((workspace) => workspace.id === activeId);
    return entry && !entry.missing ? entry.groups : null;
  },
  canCloseAll: () => guard(list),
  serialize: serializeAll,
  prev: () => step(-1),
  next: () => step(1),
  handleKeydown: (event: KeyboardEvent): boolean => {
    if (matches(event, 'prev_workspace')) {
      event.preventDefault();
      step(-1);
      return true;
    }
    if (matches(event, 'next_workspace')) {
      event.preventDefault();
      step(1);
      return true;
    }
    return false;
  }
};
