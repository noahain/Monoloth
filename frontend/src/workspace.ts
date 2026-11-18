import { showChoice } from './dialog';
import {
  createGroups,
  emptyGroup,
  groups,
  restore,
  serialize,
  type GroupsApi,
  type LayoutNode,
  type SerializedTab,
  type Tab
} from './groups';
import { prepareSession, type PreparedWorkspace, type SessionPayload } from './session';
import { shell } from './shell';
import { matches } from './shortcuts';
import { surfaces } from './surfaces';

export interface Workspace {
  id: string;
  root: string;
  missing: boolean;
  layout: LayoutNode;
  activeGroup: string;
  groups: GroupsApi | null;
  container: HTMLElement;
  mounted: boolean;
}

export interface WorkspaceApi {
  init(raw: unknown): Promise<void>;
  open(root?: string): Promise<void>;
  close(id: string): Promise<boolean>;
  relocate(id: string, newRoot: string): Promise<boolean>;
  activate(id: string): void;
  list(): Workspace[];
  active(): Workspace | null;
  activeRoot(): string;
  activeGroups(): GroupsApi | null;
  canCloseAll(): Promise<boolean>;
  serialize(): SessionPayload;
  setConfirmSplitClose(value: boolean): void;
  prev(): void;
  next(): void;
  handleKeydown(event: KeyboardEvent): boolean;
}

let list: Workspace[] = [];
let activeId = '';
let confirmSplitClose = true;
let stage: HTMLElement | null = null;

function emit(type = 'monolith:workspacechange', detail: unknown = activeId): void {
  window.dispatchEvent(new CustomEvent(type, { detail }));
}

function nextWorkspaceId(): string {
  const highest = list.reduce((max, workspace) => {
    const match = /^w(\d+)$/.exec(workspace.id);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return `w${highest + 1}`;
}

function rootKey(value: string): string {
  const trimmed = value.replace(/[\\/]+$/, '');
  return /^[a-zA-Z]:/.test(trimmed) || trimmed.includes('\\') ? trimmed.toLowerCase() : trimmed;
}

function sameRoot(first: string, second: string): boolean {
  return rootKey(first) === rootKey(second);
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
    confirmSplitClose,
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

  activeId = id;
  for (const entry of list) entry.container.hidden = entry.id !== id;

  const bar = workspace.container.querySelector<HTMLElement>('.group__bar');
  if (bar) shell.setGroupBar(bar);

  if (!workspace.missing) {
    workspace.groups?.materialize();
    workspace.groups?.focusActive();
  }

  emit('monolith:workspaceactivate', id);
  emit();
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

  const workspace: Workspace = {
    id: nextWorkspaceId(),
    root: target,
    missing: false,
    layout: emptyGroup(),
    activeGroup: '',
    groups: null,
    container: document.createElement('div'),
    mounted: false
  };
  workspace.activeGroup = groups(workspace.layout)[0]?.id ?? '';

  const info = await window.monolithApi.get_path_info(target);
  workspace.missing = !info.exists;
  list.push(workspace);
  mount(workspace);
  activate(workspace.id);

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

  const choice = await showChoice(
    `Close ${dirty.length + busy.length} active item${dirty.length + busy.length === 1 ? '' : 's'}?`,
    ['Save all', 'Discard all', 'Cancel']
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

async function close(id: string): Promise<boolean> {
  const index = list.findIndex((workspace) => workspace.id === id);
  const workspace = list[index];
  if (!workspace) return false;
  if (!(await guard([workspace]))) return false;

  const wasActive = workspace.id === activeId;
  workspace.groups?.dispose();
  workspace.container.remove();
  list.splice(index, 1);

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

async function relocate(id: string, newRoot: string): Promise<boolean> {
  const workspace = list.find((entry) => entry.id === id);
  if (!workspace) return false;

  const target = newRoot.trim();
  const info = await window.monolithApi.get_path_info(target);
  if (!info.exists) return false;

  const oldRoot = workspace.root;
  workspace.root = target;
  workspace.missing = false;

  for (const tab of workspace.groups?.tabs() ?? []) {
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

  const prepared = await prepareSession(raw, {
    pathExists: (path) => window.monolithApi.get_path_info(path).then((info) => info.exists)
  });

  if (!prepared) {
    await open(await fallbackRoot());
    return;
  }

  list = prepared.workspaces.map((saved) => savedToWorkspace(saved));
  for (const workspace of list) mount(workspace);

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
    layout,
    activeGroup,
    groups: null,
    container: document.createElement('div'),
    mounted: false
  };
}

function serializeAll(): SessionPayload {
  return {
    v: 1,
    activeWorkspace: activeId,
    workspaces: list.map((workspace) => ({
      id: workspace.id,
      root: workspace.root,
      activeGroup: workspace.groups?.activeGroupId() ?? workspace.activeGroup,
      layout: workspace.groups?.serialize() ?? serialize(workspace.layout)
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
  relocate,
  activate,
  list: () => list.slice(),
  active: () => list.find((workspace) => workspace.id === activeId) ?? null,
  activeRoot: () => list.find((workspace) => workspace.id === activeId)?.root ?? '',
  activeGroups: () => {
    const entry = list.find((workspace) => workspace.id === activeId);
    return entry && !entry.missing ? entry.groups : null;
  },
  canCloseAll: () => guard(list),
  serialize: serializeAll,
  setConfirmSplitClose: (value: boolean) => {
    confirmSplitClose = value;
    for (const entry of list) entry.groups?.setConfirmSplitClose(value);
  },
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
