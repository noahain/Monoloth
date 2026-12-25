import { isBrowserWidthPreset, isHttpUrl } from './browser-url';
import { normalizeSizes, type SerializedNode, type SerializedTab } from './groups';
import { surfaces } from './surfaces';

export const SESSION_VERSION = 1;

export interface SerializedWorkspace {
  id: string;
  root: string;
  activeGroup: string;
  layout: SerializedNode;
}

export interface SessionPayload {
  v: 1;
  activeWorkspace: string;
  workspaces: SerializedWorkspace[];
}

export interface PreparedWorkspace extends SerializedWorkspace {
  missing: boolean;
  pinned?: boolean;
}

export interface PreparedSession {
  v: 1;
  activeWorkspace: string;
  workspaces: PreparedWorkspace[];
}

export interface SessionIo {
  pathExists(path: string): Promise<boolean>;
}

export interface SessionWriterDeps {
  workspace: { serialize(): SessionPayload };
  sidebar: { serializeUi(): unknown };
  save(key: string, value: unknown): Promise<unknown>;
}

export interface SessionWriter {
  schedule(): void;
  flush(): Promise<void>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function firstGroupId(node: SerializedNode): string | null {
  if (node.kind === 'group') return node.id;
  for (const child of node.children) {
    const found = firstGroupId(child);
    if (found) return found;
  }
  return null;
}

function sanitizeTab(raw: unknown, knownTypes: Set<string>): SerializedTab | null {
  const record = asRecord(raw);
  if (!record) return null;

  const id = typeof record.id === 'string' ? record.id : '';
  const type = typeof record.type === 'string' ? record.type : '';
  if (!id || !type) return null;
  if (record.pinned === false) return null;
  if (type === 'diff') return null;
  if (!knownTypes.has(type)) return null;
  if (type === 'file' && typeof record.path !== 'string') return null;
  if (type === 'extension') {
    if (typeof record.extensionId !== 'string' || !record.extensionId || record.extensionId.length > 64) {
      return null;
    }
  }

  const tab: SerializedTab = { id, type, pinned: true };
  if (typeof record.agent === 'string') tab.agent = record.agent;
  if (typeof record.cwd === 'string') tab.cwd = record.cwd;
  if (typeof record.path === 'string') tab.path = record.path;
  if (typeof record.root === 'string') tab.root = record.root;
  if (type === 'extension' && typeof record.extensionId === 'string') {
    tab.extensionId = record.extensionId;
    if (typeof record.title === 'string') {
      const title = record.title.trim();
      if (title) tab.title = title.slice(0, 80);
    }
  }
  if (type === 'browser') {
    if (typeof record.url === 'string' && isHttpUrl(record.url)) tab.url = record.url;
    if (isBrowserWidthPreset(record.widthPreset)) tab.widthPreset = record.widthPreset;
  }
  if (type === 'whiteboard') {
    if (typeof record.boardId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(record.boardId)) return null;
    tab.boardId = record.boardId;
    if (typeof record.title === 'string') {
      const title = record.title.trim();
      if (title) tab.title = title.slice(0, 120);
    }
  }
  return tab;
}

function sanitizeNode(raw: unknown, knownTypes: Set<string>): SerializedNode | null {
  const record = asRecord(raw);
  if (!record) return null;

  if (record.kind === 'group') {
    const entries = Array.isArray(record.tabs) ? record.tabs : [];
    const tabs = entries
      .map((entry) => sanitizeTab(entry, knownTypes))
      .filter((tab): tab is SerializedTab => tab !== null);
    if (entries.length > 0 && tabs.length === 0) return null;
    const id = typeof record.id === 'string' ? record.id : `g${Math.random().toString(36).slice(2, 8)}`;
    const activeTab = typeof record.activeTab === 'string' && tabs.some((tab) => tab.id === record.activeTab)
      ? record.activeTab
      : tabs[0]?.id ?? null;
    return { kind: 'group', id, activeTab, tabs };
  }

  if (record.kind === 'split' && Array.isArray(record.children)) {
    const children = record.children
      .map((child) => sanitizeNode(child, knownTypes))
      .filter((child): child is SerializedNode => child !== null);
    if (children.length === 0) return null;
    if (children.length === 1) return children[0] ?? null;

    return {
      kind: 'split',
      id: typeof record.id === 'string' ? record.id : `s${Math.random().toString(36).slice(2, 8)}`,
      dir: record.dir === 'column' ? 'column' : 'row',
      sizes: normalizeSizes(Array.isArray(record.sizes) ? (record.sizes as number[]) : [], children.length),
      children
    };
  }

  return null;
}

function freshGroup(): SerializedNode {
  return { kind: 'group', id: `g${Math.random().toString(36).slice(2, 8)}`, activeTab: null, tabs: [] };
}

export function sanitizeSession(raw: unknown, knownTypes: Set<string>): SessionPayload | null {
  const record = asRecord(raw);
  if (!record || record.v !== SESSION_VERSION || !Array.isArray(record.workspaces)) return null;

  const seen = new Set<string>();
  const workspaces: SerializedWorkspace[] = [];

  for (const entry of record.workspaces) {
    const value = asRecord(entry);
    if (!value) continue;

    const id = typeof value.id === 'string' ? value.id : '';
    const root = typeof value.root === 'string' ? value.root : '';
    if (!id || !root || seen.has(id)) continue;

    const layout = sanitizeNode(value.layout, knownTypes) ?? freshGroup();
    const activeGroup = typeof value.activeGroup === 'string' && firstGroupId(layout)
      ? value.activeGroup
      : firstGroupId(layout) ?? '';

    seen.add(id);
    workspaces.push({ id, root, activeGroup, layout });
  }

  if (workspaces.length === 0) return null;

  const activeWorkspace = typeof record.activeWorkspace === 'string'
    && workspaces.some((workspace) => workspace.id === record.activeWorkspace)
    ? record.activeWorkspace
    : workspaces[0]!.id;

  return { v: 1, activeWorkspace, workspaces };
}

function mapNode(
  node: SerializedNode,
  transform: (tab: SerializedTab) => SerializedTab | null
): SerializedNode | null {
  if (node.kind === 'group') {
    const tabs = node.tabs
      .map(transform)
      .filter((tab): tab is SerializedTab => tab !== null);
    if (node.tabs.length > 0 && tabs.length === 0) return null;
    return { ...node, activeTab: tabs.some((tab) => tab.id === node.activeTab) ? node.activeTab : tabs[0]?.id ?? null, tabs };
  }

  const children = node.children
    .map((child) => mapNode(child, transform))
    .filter((child): child is SerializedNode => child !== null);
  if (children.length === 0) return null;
  if (children.length === 1) return children[0] ?? null;
  return { ...node, sizes: normalizeSizes(node.sizes, children.length), children };
}

function filePaths(node: SerializedNode): string[] {
  if (node.kind === 'group') {
    return node.tabs.filter((tab) => tab.type === 'file' && tab.path).map((tab) => tab.path!);
  }
  return node.children.flatMap((child) => filePaths(child));
}

export function limitPreparedWorkspaces(
  workspaces: PreparedWorkspace[],
  active: string,
  limit: number
): PreparedWorkspace[] {
  if (workspaces.length <= limit) return workspaces;

  const keep = new Set<string>();
  for (const workspace of workspaces) {
    if (workspace.id === active || workspace.pinned === true) keep.add(workspace.id);
  }
  for (let index = workspaces.length - 1; index >= 0 && keep.size < limit; index -= 1) {
    const workspace = workspaces[index];
    if (workspace) keep.add(workspace.id);
  }
  return workspaces.filter((workspace) => keep.has(workspace.id));
}

export async function prepareSession(
  raw: unknown,
  io: SessionIo,
  knownTypes: Set<string> = new Set(surfaces.types())
): Promise<PreparedSession | null> {
  const session = sanitizeSession(raw, knownTypes);
  if (!session) return null;

  const roots = await Promise.all(session.workspaces.map((workspace) => io.pathExists(workspace.root)));

  const paths = [...new Set(session.workspaces.flatMap((workspace, index) =>
    roots[index] ? filePaths(workspace.layout) : []))];
  const exists = new Map<string, boolean>();
  await Promise.all(paths.map(async (path) => {
    exists.set(path, await io.pathExists(path));
  }));

  const workspaces: PreparedWorkspace[] = session.workspaces.map((workspace, index) => {
    const rootExists = roots[index] === true;
    const cleaned = mapNode(workspace.layout, (tab) => {
      if (tab.type !== 'file' || !rootExists) return tab;
      return exists.get(tab.path ?? '') ? tab : null;
    });

    return {
      ...workspace,
      activeGroup: workspace.activeGroup,
      layout: cleaned ?? freshGroup(),
      missing: !rootExists
    };
  });

  return {
    v: 1,
    activeWorkspace: session.activeWorkspace,
    workspaces
  };
}

export function createSessionWriter(deps: SessionWriterDeps): SessionWriter {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending = false;

  async function flush(): Promise<void> {
    if (!pending) return;
    pending = false;
    const session = deps.workspace.serialize();
    const ui = deps.sidebar.serializeUi();
    await Promise.all([
      deps.save('session', session),
      deps.save('ui', ui)
    ]);
  }

  function schedule(): void {
    pending = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, 500);
  }

  return { schedule, flush };
}

export function startSession(deps: {
  workspace: { serialize(): SessionPayload; canCloseAll(): Promise<boolean> };
  sidebar: { serializeUi(): unknown };
}): void {
  const writer = createSessionWriter({
    workspace: deps.workspace,
    sidebar: deps.sidebar,
    save: (key, value) => window.monolithApi.set_config(key, value)
  });

  window.addEventListener('monolith:workspacechange', () => writer.schedule());
  window.addEventListener('monolith:uichange', () => writer.schedule());
  window.addEventListener('beforeunload', () => {
    void writer.flush();
  });
}
