import { copyText } from './clipboard';
import { closeContextMenu, isContextMenuOpen, showContextMenu, showMenuAt, type ContextMenuItem } from './context-menu';
import { isDialogSuppressed, showConfirm, showPrompt } from './dialog';
import { EVENTS } from './events';
import { fileIconElement, type FileIconStyle } from './file-icons';
import { svgIcon } from './icons';
import { motionMode, readEasing, revealElement, runAnim, settleGhost } from './motion';
import { baseName, isPathUnder, joinPath, pathKey, replacePathPrefix } from './paths';
import { matches } from './shortcuts';
import { syncSegIndicator } from './seg';
import { shell } from './shell';
import { show as showToast } from './toast';
import { middleEllipsis, watchMiddleEllipsis } from './truncate';
import { isPinnedRoot, rootKey, sameRoot, workspace, type Workspace } from './workspace';

export { baseName, joinPath };

export interface WorkspaceViewState {
  expanded: string[];
  scrollTop: number;
  activePath: string;
  view: 'files' | 'git';
}

export interface SidebarUiState {
  workspaces: Record<string, WorkspaceViewState>;
}

export interface SidebarApi {
  init(): void;
  applyUi(raw: unknown): void;
  serializeUi(): SidebarUiState;
  syncWorkspace(): void;
  handleKeydown(event: KeyboardEvent): boolean;
  focusFilter(): void;
  newFile(): void;
  newFolder(): void;
  filterGit(): void;
  refreshGit(): void;
  copyBranch(): void;
  showView(view: 'files' | 'git'): void;
}

export interface Change {
  x: string;
  y: string;
  path: string;
}

export interface GitState {
  branch: string;
  ahead: number;
  behind: number;
  changes: Change[];
  log: Array<{ hash: string; subject: string }>;
  error: boolean;
  status: string;
}

const states = new Map<string, WorkspaceViewState>();
const treeCache = new Map<string, DirEntry[]>();
let initialized = false;
let filter = '';
let selectedDir = '';
let lastWorkspaceId = '';
let renderToken = 0;
let rowMotionToken = 0;
let treeSignature = { workspaceId: '', value: '' };
let pendingChevron: { path: string; wasOpen: boolean } | null = null;
let fileIconStyle: FileIconStyle = 'color';
let iconSaturation = 40;
let folderIcons = true;
const gitlessWorkspaces = new Set<string>();
let git: GitState = {
  branch: '',
  ahead: 0,
  behind: 0,
  changes: [],
  log: [],
  error: false,
  status: ''
};
let gitList: HTMLElement | null = null;
let gitChanges: Change[] = [];
let gitEntry: Workspace | null = null;
let gitWindowStart = -1;
let gitWindowEnd = -1;
let gitRenderSignature = '';
let gitFrame = 0;
const GIT_OVERSCAN = 8;

interface DirEntry {
  name: string;
  isDir: boolean;
  extension?: string;
  ignored?: boolean;
}

export function parseBranch(text: string): { branch: string; ahead: number; behind: number } {
  const line = text.split('\n').find((entry) => entry.startsWith('## ')) ?? '';
  const value = line.replace(/^## /, '').split('...')[0] ?? '';
  const ahead = Number(/ahead (\d+)/.exec(text)?.[1] ?? 0);
  const behind = Number(/behind (\d+)/.exec(text)?.[1] ?? 0);
  return { branch: value.trim(), ahead, behind };
}

export function parsePorcelain(text: string): Change[] {
  return text
    .split('\n')
    .filter((line) => line.trim().length > 2 && !line.startsWith('## '))
    .map((line) => {
      const x = line[0] ?? ' ';
      const y = line[1] ?? ' ';
      let path = line.slice(3).trim();
      const renamed = path.split(' -> ').pop();
      if (renamed) path = renamed;
      return { x, y, path: path.replace(/^"|"$/g, '') };
    });
}

function icon(name: string, className = 'i i--sm'): SVGSVGElement {
  return svgIcon(name, className);
}

function fileIcon(item: DirEntry): SVGSVGElement {
  return fileIconElement(item, fileIconStyle);
}

function current(): Workspace | null {
  return workspace.active();
}

function stateFor(entry: Workspace): WorkspaceViewState {
  const existing = states.get(entry.id);
  if (existing) return existing;

  const created: WorkspaceViewState = {
    expanded: [],
    scrollTop: 0,
    activePath: '',
    view: 'files'
  };
  states.set(entry.id, created);
  return created;
}

function cacheKey(workspaceId: string, dir: string): string {
  return `${workspaceId}\u0000${dir}`;
}

export interface IgnoreGitResult {
  code: number;
  stdout: string;
  stderr?: string;
}

export async function collectIgnoredNames(
  workspaceId: string,
  dir: string,
  names: string[],
  runGit: (cwd: string, args: string[]) => Promise<IgnoreGitResult | null>
): Promise<Set<string>> {
  const ignored = new Set<string>();
  if (names.length === 0 || gitlessWorkspaces.has(workspaceId)) return ignored;

  for (let index = 0; index < names.length; index += 64) {
    const batch = names.slice(index, index + 64);
    const result = await runGit(dir, ['check-ignore', '--', ...batch]).catch(() => null);
    if (!result || (result.code !== 0 && result.code !== 1)) {
      if (result && /not a git repository/i.test(result.stderr ?? '')) {
        gitlessWorkspaces.add(workspaceId);
      }
      return ignored;
    }
    for (const line of result.stdout.split('\n')) {
      const path = line.trim().replace(/^"|"$/g, '');
      const name = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
      if (name) ignored.add(name);
    }
  }
  return ignored;
}

async function ignoredNames(entry: Workspace, dir: string, names: string[]): Promise<Set<string>> {
  return collectIgnoredNames(
    entry.id,
    dir,
    names,
    (cwd, args) => window.monolithApi.run_git(cwd, args)
  );
}

async function loadDir(entry: Workspace, dir: string): Promise<DirEntry[]> {
  const key = cacheKey(entry.id, dir);
  const cached = treeCache.get(key);
  if (cached) return cached;

  const result = await window.monolithApi.list_directory(dir);
  if (!result.success) throw new Error(result.error ?? 'Cannot read directory');
  const entries = ((result.entries ?? []) as DirEntry[]).sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  });
  const ignored = await ignoredNames(entry, dir, entries.map((item) => item.name));
  const decorated = entries.map((item) => ignored.has(item.name) ? { ...item, ignored: true } : item);
  treeCache.set(key, decorated);
  return decorated;
}

function row(entry: Workspace, depth: number, item: DirEntry, dir: string): HTMLElement | null {
  const state = stateFor(entry);
  if (filter && !item.name.toLowerCase().includes(filter)) return null;

  const full = joinPath(dir, item.name);
  const element = document.createElement('div');
  element.className = 'row';
  element.style.setProperty('--depth', String(depth));
  element.classList.toggle('is-ignored', item.ignored === true);
  element.classList.toggle(
    'is-cut',
    clipboardEntry?.mode === 'cut' && clipboardEntry.path === full
  );

  if (item.isDir) {
    element.dataset.dir = full;
    if (state.expanded.includes(full)) element.classList.add('is-open');
    const chevron = icon('i-chev', 'i i--sm row__chev');
    if (pendingChevron?.path === full) {
      chevron.style.transform = pendingChevron.wasOpen ? 'rotate(90deg)' : 'none';
    }
    element.appendChild(chevron);
    if (folderIcons) element.appendChild(icon('i-folder'));
  } else {
    element.dataset.file = full;
    if (state.activePath === full) element.classList.add('is-active');
    element.appendChild(fileIcon(item));
  }

  const name = document.createElement('span');
  name.className = 'row__name trunc';
  middleEllipsis(name, item.name);
  element.appendChild(name);

  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    beginFileDrag(event, full, item.isDir, element);
  });

  element.addEventListener('click', (event) => {
    if (Date.now() < suppressRowClickUntil) return;
    if (event.detail > 1) return;
    if (item.isDir) {
      selectedDir = full;
      void toggleDir(entry, full);
      return;
    }
    openFile(full, false);
  });

  element.addEventListener('dblclick', () => {
    if (Date.now() < suppressRowClickUntil) return;
    if (item.isDir) return;
    const groups = workspace.activeGroups();
    const activeTab = groups?.activeTabId();
    if (groups && activeTab) groups.pin(activeTab);
  });

  element.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    fileRowMenu(event, entry, full, item.isDir, item.isDir && state.expanded.includes(full));
  });

  return element;
}

async function appendDir(
  container: HTMLElement | DocumentFragment,
  entry: Workspace,
  dir: string,
  depth: number,
  token: number,
  signature: string[]
): Promise<void> {
  const entries = await loadDir(entry, dir);
  if (token !== renderToken) return;

  const state = stateFor(entry);
  for (const item of entries) {
    const element = row(entry, depth, item, dir);
    if (!element) continue;
    const full = joinPath(dir, item.name);
    const open = item.isDir && state.expanded.includes(full);
    signature.push(
      `${depth}\u0000${full}\u0000${item.isDir ? (open ? 'open' : 'closed') : 'file'}\u0000${item.ignored ? 'ignored' : ''}`
    );
    container.appendChild(element);

    if (open) {
      await appendDir(container, entry, full, depth + 1, token, signature);
    }
  }
}

async function renderFiles(animate = false): Promise<void> {
  const container = document.getElementById('view-files');
  const entry = current();
  if (!container || !entry) return;

  const token = ++renderToken;
  const state = stateFor(entry);
  const fragment = document.createDocumentFragment();
  const tops = animate && treeSignature.workspaceId === entry.id ? captureRowTops() : null;
  const cutPath = clipboardEntry && clipboardEntry.mode === 'cut' ? clipboardEntry.path : '';
  const signature = [
    `${entry.id}\u0000${entry.root}\u0000${fileIconStyle}\u0000${iconSaturation}\u0000${folderIcons}\u0000${filter}\u0000${cutPath}`
  ];

  if (entry.missing) {
    const card = document.createElement('div');
    card.className = 'empty';
    const title = document.createElement('span');
    title.className = 'empty__title';
    title.textContent = 'Workspace root is missing';
    const path = document.createElement('span');
    path.textContent = entry.root;
    const locate = document.createElement('button');
    locate.className = 'btn';
    locate.textContent = 'Locate…';
    locate.addEventListener('click', () => {
      void window.monolithApi.native_pick_directory().then((picked) => {
        if (!picked.success || !picked.path) return;
        return workspace.relocate(entry.id, picked.path).then((moved) => {
          if (moved) void renderFiles();
        });
      });
    });
    card.append(title, path, locate);
    fragment.appendChild(card);
    container.replaceChildren(fragment);
    container.scrollTop = state.scrollTop;
    treeSignature = { workspaceId: '', value: '' };
    watchedKey = '';
    void setWatch([], false)?.catch(() => {});
    return;
  }

  try {
    await appendDir(fragment, entry, entry.root, 0, token, signature);
  } catch (error: unknown) {
    const line = document.createElement('div');
    line.className = 'row';
    line.textContent = String(error);
    fragment.appendChild(line);
    signature.push(`error\u0000${String(error)}`);
  }

  if (token !== renderToken) return;

  const value = signature.join('\n');
  if (treeSignature.workspaceId === entry.id && treeSignature.value === value) {
    syncWatch(entry);
    return;
  }
  treeSignature = { workspaceId: entry.id, value };
  container.replaceChildren(fragment);
  container.scrollTop = state.scrollTop;
  if (tops) animateRows(tops);
  syncWatch(entry);
}

function captureRowTops(): Map<string, number> {
  const tops = new Map<string, number>();
  document.querySelectorAll<HTMLElement>('#view-files .row').forEach((element) => {
    const key = element.dataset.file ?? element.dataset.dir;
    if (key) tops.set(key, element.offsetTop);
  });
  return tops;
}

/* rows below the folder slide to their new slots; revealed children fade in,
   so the tree grows instead of jumping a row at a time */
function animateRows(tops: Map<string, number>): void {
  const container = document.getElementById('view-files');
  if (!container) return;

  const moving: HTMLElement[] = [];
  const entering: HTMLElement[] = [];

  container.querySelectorAll<HTMLElement>('.row').forEach((element) => {
    const key = element.dataset.file ?? element.dataset.dir;
    if (!key) return;
    const previous = tops.get(key);
    if (previous == null) {
      entering.push(element);
      return;
    }
    const delta = previous - element.offsetTop;
    if (Math.abs(delta) < 1) return;
    element.style.transition = 'none';
    element.style.transform = `translateY(${delta}px)`;
    moving.push(element);
  });

  if (moving.length === 0 && entering.length === 0) return;

  const fluid = motionMode() === 'fluid';

  for (const element of entering) {
    element.style.transition = 'none';
    element.style.transform = 'translateY(-4px)';
    element.style.opacity = '0';
  }
  void container.offsetWidth;

  for (const element of moving) {
    element.style.transition = fluid
      ? 'transform .3s var(--spring-soft)'
      : 'transform var(--dur) var(--ease-in-out)';
    element.style.transform = 'none';
  }
  for (const [index, element] of entering.entries()) {
    if (fluid) {
      const delay = Math.min(index * 30, 240);
      element.style.transition =
        `opacity .22s ease-out ${delay}ms, transform .3s var(--spring-soft) ${delay}ms`;
    } else {
      element.style.transition =
        'opacity var(--dur-fast) var(--ease-out), transform var(--dur) var(--ease-out)';
    }
    element.style.transform = 'none';
    element.style.opacity = '1';
  }

  const token = ++rowMotionToken;
  window.setTimeout(() => {
    if (token !== rowMotionToken) return;
    for (const element of [...moving, ...entering]) {
      element.style.transition = '';
      element.style.transform = '';
      element.style.opacity = '';
    }
  }, fluid ? 580 : 220);
}

function animateChevron(path: string, wasOpen: boolean): void {
  const container = document.getElementById('view-files');
  if (!container) return;
  const target = [...container.querySelectorAll<HTMLElement>('.row[data-dir]')]
    .find((element) => element.dataset.dir === path);
  const chevron = target?.querySelector<SVGElement>('.row__chev');
  if (!chevron) return;

  chevron.style.transition = 'none';
  chevron.style.transform = wasOpen ? 'rotate(90deg)' : 'none';
  void chevron.getBoundingClientRect();
  chevron.style.transition = '';
  chevron.style.transform = '';
}

async function toggleDir(entry: Workspace, path: string): Promise<void> {
  const tops = captureRowTops();
  const state = stateFor(entry);
  const index = state.expanded.indexOf(path);
  const wasOpen = index >= 0;
  if (wasOpen) state.expanded.splice(index, 1);
  else state.expanded.push(path);

  if (!wasOpen) {
    treeCache.delete(cacheKey(entry.id, path));
    await loadDir(entry, path).catch(() => {});
  }

  const motion = { path, wasOpen };
  pendingChevron = motion;
  const token = renderToken + 1;
  await renderFiles();
  if (pendingChevron === motion) pendingChevron = null;
  if (renderToken !== token || current()?.id !== entry.id) return;
  animateChevron(path, wasOpen);
  animateRows(tops);
}

function syncActiveFile(): void {
  const entry = current();
  if (!entry) return;

  const groups = workspace.activeGroups();
  const active = groups?.tabs().find((tab) => tab.id === groups.activeTabId());
  const state = stateFor(entry);
  state.activePath = active?.type === 'file' ? active.path ?? '' : '';

  document.querySelectorAll<HTMLElement>('#view-files .row[data-file]').forEach((element) => {
    element.classList.toggle('is-active', element.dataset.file === state.activePath);
  });
}

function openFile(path: string, pinned: boolean): void {
  const groups = workspace.activeGroups();
  const root = workspace.activeRoot();
  const entry = current();
  if (!groups || !entry) return;

  const existing = groups.tabs().find((tab) => tab.type === 'file' && tab.path === path);
  if (existing) {
    if (pinned) groups.pin(existing.id);
    groups.focusTab(existing.id);
    return;
  }

  stateFor(entry).activePath = path;
  groups.openTab(null, { type: 'file', path, root, pinned });
  void renderFiles();
}

function targetDir(): string {
  const entry = current();
  if (!entry) return '';
  if (selectedDir) return selectedDir;
  const state = stateFor(entry);
  const active = state.activePath;
  if (!active) return entry.root;
  return active.replace(/[\\/][^\\/]+$/, '') || entry.root;
}

function createFile(entry: Workspace, dir: string): void {
  void showPrompt('New file', 'name').then((name) => {
    if (!name) return;
    const path = joinPath(dir, name);
    return window.monolithApi.write_text_file(path, '').then(() => {
      treeCache.delete(cacheKey(entry.id, dir));
      void renderFiles(true);
      openFile(path, true);
    });
  }).catch((error: unknown) => showToast(String(error)));
}

function createFolder(entry: Workspace, dir: string): void {
  void showPrompt('New folder', 'name').then((name) => {
    if (!name) return;
    return window.monolithApi.create_directory(joinPath(dir, name)).then(() => {
      treeCache.delete(cacheKey(entry.id, dir));
      void renderFiles(true);
    });
  }).catch((error: unknown) => showToast(String(error)));
}

function newFile(): void {
  const entry = current();
  if (entry) createFile(entry, targetDir());
}

function newFolder(): void {
  const entry = current();
  if (entry) createFolder(entry, targetDir());
}

function clearTree(entry: Workspace): void {
  const prefix = `${entry.id}\u0000`;
  for (const key of [...treeCache.keys()]) {
    if (key.startsWith(prefix)) treeCache.delete(key);
  }
}

function refreshTree(entry: Workspace): void {
  gitlessWorkspaces.delete(entry.id);
  clearTree(entry);
  void renderFiles();
}

let watchedKey = '';

function setWatch(paths: string[], recursive: boolean): Promise<unknown> | null {
  if (typeof window.monolithApi.watch_tree !== 'function') return null;
  return window.monolithApi.watch_tree(paths, recursive);
}

function syncWatch(entry: Workspace): void {
  const state = stateFor(entry);
  const recursive = state.view === 'git';
  const paths = recursive ? [entry.root] : [entry.root, ...state.expanded];
  const key = `${recursive ? 'r' : 'n'}\u0000${paths.join('\u0000')}`;
  if (key === watchedKey) return;
  watchedKey = key;
  const request = setWatch(paths, recursive);
  if (!request) {
    watchedKey = '';
    return;
  }
  void request.catch(() => {
    watchedKey = '';
  });
}

let fsRefreshTimer: number | null = null;

function onFsChange(): void {
  if (fsRefreshTimer !== null) window.clearTimeout(fsRefreshTimer);
  fsRefreshTimer = window.setTimeout(() => {
    fsRefreshTimer = null;
    const entry = current();
    if (!entry) return;
    gitlessWorkspaces.delete(entry.id);
    clearTree(entry);
    if (stateFor(entry).view === 'git') refreshGit();
    else void renderFiles(true);
  }, 250);
}

function rewriteViewPaths(entry: Workspace, from: string, to: string): void {
  const state = stateFor(entry);
  state.expanded = state.expanded.map((path) => replacePathPrefix(path, from, to));
  state.activePath = replacePathPrefix(state.activePath, from, to);
  selectedDir = replacePathPrefix(selectedDir, from, to);
  window.dispatchEvent(new CustomEvent('monolith:uichange'));
}

function forgetViewPaths(entry: Workspace, path: string): void {
  const state = stateFor(entry);
  state.expanded = state.expanded.filter((item) => !isPathUnder(item, path));
  if (isPathUnder(state.activePath, path)) state.activePath = '';
  if (isPathUnder(selectedDir, path)) selectedDir = '';
  window.dispatchEvent(new CustomEvent('monolith:uichange'));
}

function parentDir(path: string): string {
  const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
  if (cut > 0) return path.slice(0, cut);
  return path.startsWith('/') ? '/' : '';
}

export function canMoveInto(source: string, isDir: boolean, destination: string): boolean {
  if (pathKey(parentDir(source)) === pathKey(destination)) return false;
  if (isDir && isPathUnder(destination, source)) return false;
  return true;
}

export interface ClipboardEntry {
  path: string;
  isDir: boolean;
  mode: 'copy' | 'cut';
}

let clipboardEntry: ClipboardEntry | null = null;

export function canPasteInto(clipped: ClipboardEntry, destination: string): boolean {
  if (clipped.mode === 'cut') return canMoveInto(clipped.path, clipped.isDir, destination);
  return !(clipped.isDir && isPathUnder(destination, clipped.path));
}

interface DropTarget {
  dir: string;
  row: HTMLElement | null;
}

let externalDropMode: 'copy' | 'move' = 'copy';
let fileDrag: FileDrag | null = null;
let suppressRowClickUntil = 0;
let externalDropInstalled = false;

interface FileDrag {
  path: string;
  isDir: boolean;
  pointerId: number;
  startX: number;
  startY: number;
  active: boolean;
  ghost: HTMLElement | null;
  row: HTMLElement;
  targetDir: string;
}

function dropTargetAt(clientX: number, clientY: number): DropTarget | null {
  const container = document.getElementById('view-files');
  const entry = current();
  if (!container || !entry || container.hidden) return null;

  const rect = container.getBoundingClientRect();
  if (
    clientX < rect.left || clientX > rect.right
    || clientY < rect.top || clientY > rect.bottom
  ) return null;

  const element = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
  const row = element?.closest<HTMLElement>('#view-files .row') ?? null;
  if (!row) return { dir: entry.root, row: null };
  if (row.dataset.dir) return { dir: row.dataset.dir, row };
  if (row.dataset.file) return { dir: parentDir(row.dataset.file), row };
  return { dir: entry.root, row: null };
}

function clearDropHighlight(): void {
  document.querySelectorAll<HTMLElement>('#view-files .row.is-drop-target').forEach((element) => {
    element.classList.remove('is-drop-target');
  });
  document.getElementById('view-files')?.classList.remove('is-drop-root');
}

function highlightDropTarget(target: DropTarget | null): void {
  clearDropHighlight();
  if (!target) return;
  if (target.row) target.row.classList.add('is-drop-target');
  else document.getElementById('view-files')?.classList.add('is-drop-root');
}

function moveFileGhost(x: number, y: number): void {
  const ghost = fileDrag?.ghost;
  if (!ghost) return;
  ghost.style.transform = `translate3d(${x + 12}px, ${y + 10}px, 0)`;
}

function startFileDrag(event: PointerEvent): void {
  const state = fileDrag;
  if (!state) return;

  state.active = true;
  const ghost = document.createElement('div');
  ghost.className = 'file-ghost is-picked';
  const icon = state.row.querySelector<SVGElement>('.i:not(.row__chev)');
  if (icon) ghost.appendChild(icon.cloneNode(true));
  const label = document.createElement('span');
  label.className = 'file-ghost__name';
  label.textContent = baseName(state.path);
  ghost.appendChild(label);
  document.body.appendChild(ghost);
  state.ghost = ghost;
  document.body.classList.add('is-file-dragging');
  document.documentElement.setPointerCapture(state.pointerId);
  moveFileGhost(event.clientX, event.clientY);
}

function beginFileDrag(
  event: PointerEvent,
  path: string,
  isDir: boolean,
  row: HTMLElement
): void {
  if (fileDrag || event.button !== 0) return;
  fileDrag = {
    path,
    isDir,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    active: false,
    ghost: null,
    row,
    targetDir: ''
  };
}

function finishFileDrag(commit: boolean): void {
  const state = fileDrag;
  if (!state) return;

  fileDrag = null;
  document.body.classList.remove('is-file-dragging');
  const ghost = state.ghost;
  const targetRect = state.active
    ? document.querySelector<HTMLElement>('#view-files .row.is-drop-target')?.getBoundingClientRect() ?? null
    : null;
  clearDropHighlight();
  if (document.documentElement.hasPointerCapture(state.pointerId)) {
    document.documentElement.releasePointerCapture(state.pointerId);
  }
  if (!state.active) {
    ghost?.remove();
    return;
  }
  if (ghost) settleGhost(ghost, targetRect);

  suppressRowClickUntil = Date.now() + 300;
  if (commit && state.targetDir) {
    void moveEntry(state.path, state.isDir, state.targetDir);
  }
}

function onFilePointerMove(event: PointerEvent): void {
  const state = fileDrag;
  if (!state || event.pointerId !== state.pointerId) return;

  if (!state.active) {
    if (Math.hypot(event.clientX - state.startX, event.clientY - state.startY) < 4) return;
    startFileDrag(event);
  }

  event.preventDefault();
  moveFileGhost(event.clientX, event.clientY);
  const target = dropTargetAt(event.clientX, event.clientY);
  const dir = target && canMoveInto(state.path, state.isDir, target.dir) ? target.dir : '';
  state.targetDir = dir;
  highlightDropTarget(dir ? target : null);
}

function onFilePointerUp(event: PointerEvent): void {
  const state = fileDrag;
  if (!state || event.pointerId !== state.pointerId) return;
  if (state.active) {
    const target = dropTargetAt(event.clientX, event.clientY);
    state.targetDir = target && canMoveInto(state.path, state.isDir, target.dir)
      ? target.dir
      : '';
  }
  finishFileDrag(true);
}

function onFilePointerCancel(event: PointerEvent): void {
  if (!fileDrag || event.pointerId !== fileDrag.pointerId) return;
  finishFileDrag(false);
}

function onFileDragKey(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !fileDrag?.active) return;
  event.preventDefault();
  event.stopPropagation();
  finishFileDrag(false);
}

function onFileDragBlur(): void {
  if (fileDrag?.active) finishFileDrag(false);
}

async function prepareRelocation(
  entry: Workspace,
  full: string,
  isDir: boolean,
  action: 'Move' | 'Rename'
): Promise<boolean> {
  const groups = workspace.activeGroups();
  if (!isDir || !groups) return true;

  const terminals = groups.tabs().filter((tab) =>
    (tab.type === 'terminal' || tab.type === 'agent')
    && (
      (tab.cwd !== undefined && isPathUnder(tab.cwd, full))
      || (tab.root !== undefined && isPathUnder(tab.root, full))
    )
  );
  if (terminals.length > 0 && !isDialogSuppressed('confirmCloseFolderTabs')) {
    const confirmed = await showConfirm(
      `${action} folder`,
      `Close ${terminals.length} terminal tab${terminals.length === 1 ? '' : 's'} inside this folder first?`,
      { prefKey: 'confirmCloseFolderTabs' }
    );
    if (!confirmed) return false;
  }
  return groups.closeTabsUnder(full, ['terminal', 'agent']);
}

async function finishRelocation(entry: Workspace, from: string, to: string): Promise<void> {
  const groups = workspace.activeGroups();
  clearTree(entry);
  rewriteViewPaths(entry, from, to);
  if (groups) await groups.retargetPaths(from, to);
  void renderFiles();
  if (stateFor(entry).view === 'git') refreshGit();
}

async function moveEntry(from: string, isDir: boolean, destDir: string): Promise<boolean> {
  const entry = current();
  if (!entry || !canMoveInto(from, isDir, destDir)) return false;
  if (!(await prepareRelocation(entry, from, isDir, 'Move'))) return false;

  try {
    const result = await window.monolithApi.move_path(from, joinPath(destDir, baseName(from)));
    if (!result.success || !result.path) {
      showToast(result.error ?? 'Cannot move that item');
      return false;
    }
    if (result.path === from) return false;
    await finishRelocation(entry, from, result.path);
    return true;
  } catch (error: unknown) {
    showToast(String(error));
    return false;
  }
}

function setClipboard(path: string, isDir: boolean, mode: 'copy' | 'cut'): void {
  clipboardEntry = { path, isDir, mode };
  void window.monolithApi.write_clipboard_files([path]).catch(() => {});
  void renderFiles();
}

async function pasteEntry(destDir: string): Promise<void> {
  const entry = current();
  const clipped = clipboardEntry;
  if (!entry || !clipped || !canPasteInto(clipped, destDir)) return;

  const state = stateFor(entry);
  if (destDir !== entry.root && !state.expanded.includes(destDir)) state.expanded.push(destDir);

  if (clipped.mode === 'cut') {
    if (await moveEntry(clipped.path, clipped.isDir, destDir)) {
      clipboardEntry = null;
      void renderFiles();
    }
    return;
  }

  try {
    const result = await window.monolithApi.copy_path(
      clipped.path,
      joinPath(destDir, baseName(clipped.path))
    );
    if (!result.success || !result.path) {
      showToast(result.error ?? 'Cannot copy that item');
      return;
    }
    showToast(`Copied ${baseName(result.path)}`);
    clearTree(entry);
    void renderFiles(true);
    if (state.view === 'git') refreshGit();
  } catch (error: unknown) {
    showToast(String(error));
  }
}

function importExternal(paths: string[], destination: string): void {
  const entry = current();
  if (!entry || paths.length === 0) return;
  const move = externalDropMode === 'move';

  void window.monolithApi.import_paths(paths, destination, move)
    .then((result) => {
      if (!result.success) {
        showToast(result.error ?? 'Cannot import those files');
        return;
      }
      if (result.count === 0) return;
      showToast(`${move ? 'Moved' : 'Copied'} ${result.count} item${result.count === 1 ? '' : 's'}`);
      clearTree(entry);
      void renderFiles(true);
      if (stateFor(entry).view === 'git') refreshGit();
    })
    .catch((error: unknown) => showToast(String(error)));
}

function installExternalDrop(): void {
  if (externalDropInstalled) return;
  const webview = window.__TAURI__?.webview?.getCurrentWebview?.();
  if (!webview?.onDragDropEvent) return;

  externalDropInstalled = true;
  void webview.onDragDropEvent((event) => {
    const payload = event.payload;
    if (payload.type === 'leave') {
      clearDropHighlight();
      return;
    }

    const position = payload.position;
    if (!position) return;
    const logical = typeof position.toLogical === 'function'
      ? position.toLogical(window.devicePixelRatio)
      : {
        x: position.x / window.devicePixelRatio,
        y: position.y / window.devicePixelRatio
      };
    const paths = payload.paths ?? [];
    if (payload.type === 'drop' && paths.length > 0) {
      const claimed = !window.dispatchEvent(new CustomEvent(EVENTS.whiteboardDropWindow, {
        detail: { x: logical.x, y: logical.y, paths },
        cancelable: true
      }));
      if (claimed) {
        clearDropHighlight();
        return;
      }
    }
    const target = dropTargetAt(logical.x, logical.y);
    if (!target) {
      clearDropHighlight();
      return;
    }

    highlightDropTarget(target);
    if (payload.type !== 'drop') return;

    clearDropHighlight();
    if (paths.length > 0) importExternal(paths, target.dir);
  }).catch(() => {});
}

async function renameEntry(entry: Workspace, full: string, isDir: boolean): Promise<void> {
  const name = baseName(full);
  const next = await showPrompt('Rename', name, name);
  if (next === null) return;

  const nextName = next.trim();
  if (!nextName || nextName === name) return;
  if (/[\\/]/.test(nextName) || nextName === '.' || nextName === '..') {
    showToast('Enter a name without path separators');
    return;
  }

  const cut = Math.max(full.lastIndexOf('\\'), full.lastIndexOf('/'));
  const parent = cut > 0 ? full.slice(0, cut) : full.startsWith('/') ? '/' : '';
  if (!parent) return;
  const dest = joinPath(parent, nextName);
  if (!(await prepareRelocation(entry, full, isDir, 'Rename'))) return;

  try {
    await window.monolithApi.rename_path(full, dest);
  } catch (error: unknown) {
    showToast(String(error));
    return;
  }

  await finishRelocation(entry, full, dest);
}

async function deleteEntry(entry: Workspace, full: string, isDir: boolean): Promise<void> {
  if (!isDialogSuppressed('confirmDeleteEntry')) {
    const confirmed = await showConfirm(
      isDir ? 'Delete folder' : 'Delete file',
      `Delete ${full}? This cannot be undone.`,
      { destructive: true, prefKey: 'confirmDeleteEntry' }
    );
    if (!confirmed) return;
  }

  const groups = workspace.activeGroups();
  if (groups && !(await groups.closeTabsUnder(full))) return;

  try {
    await window.monolithApi.delete_path(full);
  } catch (error: unknown) {
    showToast(String(error));
    return;
  }

  clearTree(entry);
  forgetViewPaths(entry, full);
  void renderFiles();
  if (stateFor(entry).view === 'git') refreshGit();
}

function fileRowMenu(
  event: MouseEvent,
  entry: Workspace,
  full: string,
  isDir: boolean,
  isOpen: boolean
): void {
  const parent = full.replace(/[\\/][^\\/]+$/, '') || entry.root;
  const items: ContextMenuItem[][] = [];
  const ensureExpanded = (): void => {
    const state = stateFor(entry);
    if (state.expanded.includes(full)) return;
    state.expanded.push(full);
    window.dispatchEvent(new CustomEvent('monolith:uichange'));
  };

  if (isDir) {
    items.push([
      { label: 'New file…', icon: 'i-file-plus', run: () => { ensureExpanded(); createFile(entry, full); } },
      { label: 'New folder…', icon: 'i-folder-plus', run: () => { ensureExpanded(); createFolder(entry, full); } },
      {
        label: isOpen ? 'Collapse' : 'Expand',
        icon: 'i-chev',
        run: () => { void toggleDir(entry, full); }
      }
    ]);
  } else {
    items.push([{ label: 'Open', icon: 'i-file', run: () => openFile(full, false) }]);
  }

  const targetDir = isDir ? full : parent;
  items.push([
    { label: 'Cut', icon: 'i-cut', run: () => setClipboard(full, isDir, 'cut') },
    { label: 'Copy', icon: 'i-copy', run: () => setClipboard(full, isDir, 'copy') },
    {
      label: 'Paste',
      icon: 'i-clipboard',
      disabled: !clipboardEntry || !canPasteInto(clipboardEntry, targetDir),
      run: () => { void pasteEntry(targetDir); }
    }
  ]);

  items.push([
    { label: 'Rename…', icon: 'i-pencil', run: () => { void renameEntry(entry, full, isDir); } },
    { label: 'Delete…', icon: 'i-x', danger: true, run: () => { void deleteEntry(entry, full, isDir); } }
  ]);

  items.push([
    { label: 'Copy path', icon: 'i-copy', run: () => { void copyText(full); } },
    {
      label: 'Reveal in Explorer',
      icon: 'i-external',
      run: () => { void window.monolithApi.open_in_explorer(full); }
    },
    {
      label: 'Open in terminal',
      icon: 'i-terminal',
      run: () => { void window.monolithApi.open_external_terminal('', isDir ? full : parent); }
    }
  ]);

  showContextMenu(event, items, { footer: full });
}

function fileRootMenu(event: MouseEvent, entry: Workspace): void {
  showContextMenu(event, [[
    { label: 'New file…', icon: 'i-file-plus', run: () => createFile(entry, entry.root) },
    { label: 'New folder…', icon: 'i-folder-plus', run: () => createFolder(entry, entry.root) },
    { label: 'Refresh', icon: 'i-refresh', run: () => refreshTree(entry) },
    {
      label: 'Paste',
      icon: 'i-clipboard',
      disabled: !clipboardEntry || !canPasteInto(clipboardEntry, entry.root),
      run: () => { void pasteEntry(entry.root); }
    }
  ], [
    {
      label: 'Copy path',
      icon: 'i-copy',
      run: () => { void copyText(entry.root); }
    },
    {
      label: 'Reveal in Explorer',
      icon: 'i-external',
      run: () => { void window.monolithApi.open_in_explorer(entry.root); }
    },
    {
      label: 'Open in terminal',
      icon: 'i-terminal',
      run: () => { void window.monolithApi.open_external_terminal('', entry.root); }
    }
  ]], { footer: entry.root });
}

function focusFilter(): void {
  document.querySelector<HTMLElement>('.sidebar__filter')?.classList.add('is-open');
  const input = document.getElementById('sidebar-filter') as HTMLInputElement | null;
  input?.focus();
  input?.select();
}

function closeFilter(): void {
  const wrapper = document.querySelector<HTMLElement>('.sidebar__filter');
  const input = document.getElementById('sidebar-filter') as HTMLInputElement | null;
  if (input) input.value = '';
  filter = '';
  wrapper?.classList.remove('is-open');
  void renderFiles();
  const entry = current();
  if (entry && stateFor(entry).view === 'git') renderGit();
}

function emptyGit(title: string, action?: { label: string; run: () => void }): HTMLElement {
  const card = document.createElement('div');
  card.className = 'empty';
  const heading = document.createElement('span');
  heading.className = 'empty__title';
  heading.textContent = title;
  card.appendChild(heading);
  if (action) {
    const button = document.createElement('button');
    button.className = 'btn';
    button.textContent = action.label;
    button.addEventListener('click', action.run);
    card.appendChild(button);
  }
  return card;
}

function stageChange(entry: Workspace, path: string): void {
  void window.monolithApi.run_git(entry.root, ['add', '--', path])
    .then(refreshGit)
    .catch((error: unknown) => showToast(String(error)));
}

function unstageChange(entry: Workspace, path: string): void {
  void window.monolithApi.run_git(entry.root, ['restore', '--staged', '--', path])
    .then(refreshGit)
    .catch((error: unknown) => showToast(String(error)));
}

function changeMenu(event: MouseEvent, entry: Workspace, change: Change): void {
  const full = joinPath(entry.root, change.path);
  const staged = change.x !== ' ' && change.x !== '?';
  const stageItem: ContextMenuItem = staged
    ? { label: 'Unstage', icon: 'i-check', run: () => unstageChange(entry, change.path) }
    : { label: 'Stage', icon: 'i-check', run: () => stageChange(entry, change.path) };

  showContextMenu(event, [[
    {
      label: 'Open diff',
      icon: 'i-git',
      run: () => {
        workspace.activeGroups()?.openTab(null, {
          type: 'diff',
          path: full,
          root: entry.root,
          pinned: false
        });
      }
    },
    stageItem
  ], [
    { label: 'Copy path', icon: 'i-copy', run: () => { void copyText(full); } },
    {
      label: 'Reveal in Explorer',
      icon: 'i-external',
      run: () => { void window.monolithApi.open_in_explorer(full); }
    }
  ]], { footer: full });
}

function branchMenu(event: MouseEvent, branch: string): void {
  showContextMenu(event, [[
    {
      label: 'Copy branch name',
      icon: 'i-copy',
      disabled: !branch,
      run: () => { void copyText(branch); }
    },
    { label: 'Refresh status', icon: 'i-refresh', run: refreshGit }
  ]], { footer: branch });
}

function commitMenu(event: MouseEvent, commit: { hash: string; subject: string }): void {
  showContextMenu(event, [[
    {
      label: 'Copy hash',
      icon: 'i-copy',
      run: () => { void copyText(commit.hash); }
    },
    {
      label: 'Copy message',
      icon: 'i-copy',
      run: () => { void copyText(commit.subject); }
    }
  ]], { footer: commit.hash });
}

function changeRow(entry: Workspace, change: Change): HTMLElement {
  const element = document.createElement('div');
  element.className = 'row';
  element.dataset.change = change.path;

  const name = document.createElement('span');
  name.className = 'row__name trunc';
  middleEllipsis(name, baseName(change.path));
  element.appendChild(name);

  const meta = document.createElement('span');
  meta.className = 'row__meta';
  meta.textContent = change.path.replace(/[\\/][^\\/]+$/, '');
  element.appendChild(meta);

  const label = document.createElement('label');
  label.className = 'check';
  const input = document.createElement('input');
  input.type = 'checkbox';
  const staged = change.x !== ' ' && change.x !== '?';
  input.checked = staged;
  input.disabled = staged;
  input.dataset.stage = change.path;
  input.setAttribute('aria-label', `Stage ${change.path}`);
  input.addEventListener('change', () => {
    void window.monolithApi.run_git(entry.root, ['add', '--', change.path])
      .then(() => refreshGit())
      .catch((error: unknown) => showToast(String(error)));
  });

  const box = document.createElement('span');
  box.className = 'check__box';
  box.appendChild(icon('i-check', 'i i--xs'));
  label.append(input, box);
  element.appendChild(label);

  element.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('.check')) return;
    const groups = workspace.activeGroups();
    groups?.openTab(null, {
      type: 'diff',
      path: joinPath(entry.root, change.path),
      root: entry.root,
      pinned: false
    });
  });

  element.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    changeMenu(event, entry, change);
  });

  return element;
}

const GIT_ROW_SELECTOR = ':scope > .row, :scope > .git__section > .git__head, :scope > .git__section > .git__list > .row, :scope > .git__section > .commit, :scope > .empty';

function animateSidebarRows(container: HTMLElement, selector: string): void {
  if (container.hidden) return;
  const rows = [...container.querySelectorAll<HTMLElement>(selector)];
  const fluid = motionMode() === 'fluid';
  rows.forEach((row, index) => {
    revealElement(row, {
      y: 4,
      delay: fluid ? Math.min(index * 16, 128) : 0,
      duration: fluid ? 260 : 140
    });
  });
}

function renderGit(): void {
  const container = document.getElementById('view-git');
  const entry = current();
  if (!container || !entry) return;

  const scrollTop = container.scrollTop;
  container.textContent = '';
  gitList = null;
  gitChanges = [];
  gitEntry = entry;
  gitWindowStart = -1;
  gitWindowEnd = -1;
  const signature = JSON.stringify([
    entry.id,
    git.error,
    git.branch,
    git.ahead,
    git.behind,
    git.status,
    filter,
    git.changes.map((change) => `${change.x}${change.y}:${change.path}`),
    git.log.map((commitEntry) => `${commitEntry.hash}:${commitEntry.subject}`)
  ]);

  const commit = document.getElementById('git-commit');
  commit?.toggleAttribute('hidden', stateFor(entry).view !== 'git');
  const branchLabel = document.querySelector<HTMLElement>('.git-commit__branch');
  if (branchLabel) branchLabel.textContent = git.branch || '';

  if (git.error) {
    container.appendChild(emptyGit('Not a git repository', {
      label: 'Initialize repository…',
      run: () => {
        void window.monolithApi.run_git(entry.root, ['init'])
          .then(() => refreshGit())
          .catch((error: unknown) => showToast(String(error)));
      }
    }));
    if (signature !== gitRenderSignature) {
      gitRenderSignature = signature;
      animateSidebarRows(container, GIT_ROW_SELECTOR);
    }
    return;
  }

  const branchRow = document.createElement('div');
  branchRow.className = 'row';
  branchRow.appendChild(icon('i-git'));
  const branchName = document.createElement('span');
  branchName.className = 'row__name trunc';
  middleEllipsis(branchName, git.branch || 'detached');
  branchRow.appendChild(branchName);
  const meta = document.createElement('span');
  meta.className = 'row__meta';
  meta.textContent = `↑${git.ahead} ↓${git.behind}`;
  branchRow.appendChild(meta);
  branchRow.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    branchMenu(event, git.branch);
  });
  container.appendChild(branchRow);

  const changes = document.createElement('div');
  changes.className = 'git__section';
  const changesHead = document.createElement('div');
  changesHead.className = 'git__head';
  changesHead.textContent = 'Changes';
  const count = document.createElement('span');
  count.className = 'git__count';
  count.textContent = String(git.changes.length);
  changesHead.appendChild(count);
  changes.appendChild(changesHead);

  const visibleChanges = filter
    ? git.changes.filter((change) => change.path.toLowerCase().includes(filter))
    : git.changes;

  const list = document.createElement('div');
  list.className = 'git__list';
  list.style.height = `${visibleChanges.length * gitRowHeight(container)}px`;
  changes.appendChild(list);
  container.appendChild(changes);

  gitList = list;
  gitChanges = visibleChanges;

  const history = document.createElement('div');
  history.className = 'git__section';
  const historyHead = document.createElement('div');
  historyHead.className = 'git__head';
  historyHead.textContent = 'History';
  history.appendChild(historyHead);

  const visibleLog = filter
    ? git.log.filter((commitEntry) => commitEntry.subject.toLowerCase().includes(filter))
    : git.log;
  for (const commitEntry of visibleLog) {
    const rowEntry = document.createElement('div');
    rowEntry.className = 'commit';
    const message = document.createElement('span');
    message.className = 'commit__msg';
    message.textContent = commitEntry.subject;
    const metaRow = document.createElement('span');
    metaRow.className = 'commit__meta';
    const hash = document.createElement('span');
    hash.textContent = commitEntry.hash;
    metaRow.appendChild(hash);
    rowEntry.append(message, metaRow);
    rowEntry.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      commitMenu(event, commitEntry);
    });
    history.appendChild(rowEntry);
  }
  container.appendChild(history);

  container.scrollTop = scrollTop;
  updateCommitStatus();
  paintGitWindow(true);
  if (signature !== gitRenderSignature) {
    gitRenderSignature = signature;
    animateSidebarRows(container, GIT_ROW_SELECTOR);
  }
}

function gitRowHeight(host: HTMLElement): number {
  const value = Number.parseFloat(getComputedStyle(host).getPropertyValue('--h-row'));
  return Number.isFinite(value) && value > 0 ? value : 24;
}

/* only the rows in view are built, so a 5,000-change tree paints instantly */
function paintGitWindow(force = false): void {
  const container = document.getElementById('view-git');
  const list = gitList;
  const entry = gitEntry;
  if (!container || !list || !entry || !list.isConnected) return;

  const rowHeight = gitRowHeight(container);
  const listTop =
    list.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
  const offset = Math.max(0, container.scrollTop - listTop);
  const start = Math.max(0, Math.floor(offset / rowHeight) - GIT_OVERSCAN);
  const end = Math.min(
    gitChanges.length,
    Math.ceil((offset + container.clientHeight) / rowHeight) + GIT_OVERSCAN
  );

  if (!force && start === gitWindowStart && end === gitWindowEnd) return;
  gitWindowStart = start;
  gitWindowEnd = end;

  list.textContent = '';
  for (let index = start; index < end; index += 1) {
    const change = gitChanges[index];
    if (!change) continue;
    const row = changeRow(entry, change);
    row.style.position = 'absolute';
    row.style.top = `${index * rowHeight}px`;
    row.style.left = '0';
    row.style.right = '0';
    list.appendChild(row);
  }
}

function updateCommitStatus(): void {
  const status = document.getElementById('git-stage-status');
  if (!status) return;
  const staged = git.changes.filter((change) => change.x !== ' ' && change.x !== '?').length;
  status.textContent = git.status || (staged ? `${staged} staged` : 'Nothing staged');
  document.getElementById('git-stage-status-row')?.classList.toggle('is-staged', staged > 0);
}

function refreshGit(): void {
  const entry = current();
  if (!entry) return;
  const root = entry.root;

  if (entry.missing) {
    git = { branch: '', ahead: 0, behind: 0, changes: [], log: [], error: true, status: '' };
    renderGit();
    return;
  }

  Promise.all([
    window.monolithApi.run_git(root, ['status', '--porcelain', '-b']).catch(() => null),
    window.monolithApi.run_git(root, ['log', '--oneline', '-10']).catch(() => null)
  ]).then(([statusResult, logResult]) => {
    if (!statusResult || !logResult || statusResult.code !== 0) {
      git = { branch: '', ahead: 0, behind: 0, changes: [], log: [], error: true, status: '' };
      renderGit();
      return;
    }

    const parsed = parseBranch(statusResult.stdout);
    git = {
      branch: parsed.branch,
      ahead: parsed.ahead,
      behind: parsed.behind,
      changes: parsePorcelain(statusResult.stdout),
      log: (logResult.stdout || '')
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [hash = '', ...rest] = line.split(' ');
          return { hash, subject: rest.join(' ') };
        }),
      error: false,
      status: ''
    };
    renderGit();
  });
}

function addRecent(entry: Workspace): void {
  void window.monolithApi.get_recent_directories().then((recent) => {
    const next = [entry.root, ...withoutRecentRoot(recent, entry.root)].slice(0, 10);
    return window.monolithApi.set_recent_directories(next);
  });
}

export function withoutRecentRoot(roots: string[], root: string): string[] {
  return roots.filter((path) => rootKey(path) !== rootKey(root));
}

async function removeRecent(root: string): Promise<void> {
  const recent = await window.monolithApi.get_recent_directories();
  const next = withoutRecentRoot(recent, root);
  if (next.length === recent.length) return;
  await window.monolithApi.set_recent_directories(next);
}

async function dismissWorkspace(item: Workspace): Promise<void> {
  if (await workspace.close(item.id)) await removeRecent(item.root);
}

function pathActions(root: string, copyLabel = 'Copy path'): ContextMenuItem[] {
  return [
    {
      label: 'Reveal in Explorer',
      icon: 'i-external',
      run: () => { void window.monolithApi.open_in_explorer(root); }
    },
    {
      label: 'Open external terminal',
      icon: 'i-terminal',
      run: () => { void window.monolithApi.open_external_terminal('', root); }
    },
    {
      label: copyLabel,
      icon: 'i-copy',
      run: () => { void copyText(root); }
    }
  ];
}

interface MenuRowSnapshot {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface WorkspaceMenuSnapshot {
  rows: Map<string, MenuRowSnapshot>;
  height: number;
}

let pendingWorkspaceMenuSnapshot: WorkspaceMenuSnapshot | null = null;
let pendingWorkspaceIconKey: string | null = null;

function captureWorkspaceMenuSnapshot(): void {
  const menu = document.querySelector<HTMLElement>('.ws-menu.context-menu--wide');
  if (!menu) {
    pendingWorkspaceMenuSnapshot = null;
    return;
  }
  const rows = new Map<string, MenuRowSnapshot>();
  menu.querySelectorAll<HTMLElement>('[data-menu-key]').forEach((element) => {
    const key = element.dataset.menuKey;
    if (!key) return;
    const rect = element.getBoundingClientRect();
    rows.set(key, { left: rect.left, top: rect.top, width: rect.width, height: rect.height });
  });
  pendingWorkspaceMenuSnapshot = { rows, height: menu.getBoundingClientRect().height };
}

function animateWorkspaceMenuUpdate(): void {
  const snapshot = pendingWorkspaceMenuSnapshot;
  const iconKey = pendingWorkspaceIconKey;
  pendingWorkspaceMenuSnapshot = null;
  pendingWorkspaceIconKey = null;
  if (!snapshot) return;
  const menu = document.querySelector<HTMLElement>('.ws-menu.context-menu--wide');
  if (!menu) return;
  const fluid = motionMode() === 'fluid';
  const easing = fluid
    ? readEasing('--spring-soft', 'cubic-bezier(0.22, 1, 0.36, 1)')
    : readEasing('--ease-out', 'cubic-bezier(0.23, 1, 0.32, 1)');
  const rows = [...menu.querySelectorAll<HTMLElement>('[data-menu-key]')];
  for (const row of rows) {
    const key = row.dataset.menuKey;
    if (!key) continue;
    const previous = snapshot.rows.get(key);
    const current = row.getBoundingClientRect();
    if (!previous) {
      runAnim(row, [
        { opacity: '0', transform: 'translate3d(0, -4px, 0)' },
        { opacity: '1', transform: 'translate3d(0, 0, 0)' }
      ], { duration: fluid ? 220 : 140, easing });
      continue;
    }
    const dx = previous.left - current.left;
    const dy = previous.top - current.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    runAnim(row, [
      { transform: `translate3d(${dx}px, ${dy}px, 0)` },
      { transform: 'translate3d(0, 0, 0)' }
    ], { duration: fluid ? 340 : 180, easing });
  }

  const oldHeight = snapshot.height;
  const newHeight = menu.getBoundingClientRect().height;
  if (Math.abs(oldHeight - newHeight) > 1) {
    menu.style.overflow = 'hidden';
    const animation = runAnim(menu, [
      { height: `${oldHeight}px` },
      { height: `${newHeight}px` }
    ], { duration: fluid ? 280 : 180, easing, fill: 'both' });
    if (!animation) {
      menu.style.overflow = '';
    } else {
      const cleanup = (): void => {
        animation.onfinish = null;
        animation.oncancel = null;
        animation.cancel();
        menu.style.overflow = '';
      };
      animation.onfinish = cleanup;
      animation.oncancel = cleanup;
    }
  }

  if (iconKey) {
    const row = rows.find((element) => element.dataset.menuKey === iconKey);
    const icon = row?.querySelector<HTMLElement>('.ws-menu__icon');
    if (icon) {
      runAnim(icon, [
        { transform: 'scale(0.3) rotate(-28deg)', opacity: '0.3' },
        { transform: 'scale(1.18) rotate(6deg)', opacity: '1', offset: 0.6 },
        { transform: 'none', opacity: '1' }
      ], {
        duration: fluid ? 440 : 220,
        easing: fluid
          ? readEasing('--spring-hero', 'cubic-bezier(0.34, 1.56, 0.64, 1)')
          : easing
      });
    }
  }
}

function showStackedItemMenu(event: MouseEvent, groups: ContextMenuItem[][], footer: string): void {
  captureWorkspaceMenuSnapshot();
  const target = event.target instanceof Element ? event.target : null;
  const row = target?.closest<HTMLElement>('.ws-menu__row')
    ?? target?.closest<HTMLElement>('.ws-menu__item') ?? null;
  row?.classList.add('is-context-target');
  showContextMenu(event, groups, {
    footer,
    trigger: document.getElementById('ws-chip') ?? undefined,
    stacked: true,
    onClose: () => row?.classList.remove('is-context-target')
  });
}

function showWorkspaceItemMenu(event: MouseEvent, item: Workspace): void {
  const isCurrent = workspace.active()?.id === item.id;
  const groups: ContextMenuItem[][] = [[
    {
      label: 'Open',
      icon: 'i-folder',
      disabled: isCurrent,
      run: () => workspace.activate(item.id)
    },
    {
      label: item.pinned ? 'Unpin' : 'Pin',
      icon: 'i-star',
      run: () => {
        workspace.togglePinned(item.id);
        reopenWorkspaceMenu(`workspace:${item.id}`);
      }
    },
    {
      label: 'Unload',
      icon: 'i-min',
      disabled: isCurrent || !item.mounted,
      run: () => workspace.unload(item.id)
    }
  ]];

  if (item.missing) {
    groups.push([{
      label: 'Locate…',
      icon: 'i-search',
      run: () => {
        void window.monolithApi.native_pick_directory().then((picked) => {
          if (!picked.success || !picked.path) return;
          return workspace.relocate(item.id, picked.path).then((moved) => {
            if (moved) void renderFiles();
          });
        });
      }
    }]);
  }

  groups.push(pathActions(item.root));

  if (!item.pinned) {
    groups.push([{
      label: 'Remove from recent',
      icon: 'i-x',
      danger: true,
      run: () => {
        void dismissWorkspace(item).then(
          () => reopenWorkspaceMenu(),
          () => reopenWorkspaceMenu()
        );
      }
    }]);
  }

  showStackedItemMenu(event, groups, item.root);
}

function showRecentItemMenu(event: MouseEvent, path: string): void {
  const pinned = isPinnedRoot(path);
  const groups: ContextMenuItem[][] = [
    [{
      label: 'Open',
      icon: pinned ? 'i-star-fill' : 'i-folder',
      run: () => { void workspace.open(path); }
    }],
    pathActions(path)
  ];
  if (!pinned) {
    groups.push([{
      label: 'Remove from recent',
      icon: 'i-x',
      danger: true,
      run: () => {
        void removeRecent(path).then(
          () => reopenWorkspaceMenu(),
          () => reopenWorkspaceMenu()
        );
      }
    }]);
  }
  showStackedItemMenu(event, groups, path);
}

function workspaceMenuGroups(entry: Workspace): { groups: ContextMenuItem[][]; openGroupCount: number } {
  const workspaces = workspace.list();
  const pinnedCount = workspaces.filter((item) => item.pinned).length;
  const groups: ContextMenuItem[][] = [];

  for (const pinned of [true, false]) {
    const items = workspaces.filter((item) => item.pinned === pinned);
    if (items.length === 0) continue;
    const offset = pinned ? 0 : pinnedCount;
    groups.push(items.map((item) => ({
      label: baseName(item.root),
      key: `workspace:${item.id}`,
      icon: item.pinned ? 'i-star-fill' : 'i-folder',
      current: item.id === entry.id,
      run: () => workspace.activate(item.id),
      draggable: true,
      onReorder: (toIndex) => workspace.reorder(item.id, offset + toIndex),
      onContextMenu: (event) => showWorkspaceItemMenu(event, item),
      action: item.mounted && item.id !== entry.id
        ? {
            icon: 'i-x',
            label: `Unload ${baseName(item.root)}`,
            run: () => workspace.unload(item.id)
          }
        : undefined
    })));
  }
  const openGroupCount = groups.length;

  const buttons = window.__monolithWorkspaceSettings?.customButtons ?? [];
  if (buttons.length > 0) {
    groups.push(buttons.map((button) => ({
      label: button.name,
      key: `button:${button.name}`,
      icon: 'i-command',
      run: () => {
        void window.monolithApi.execute_background(button.command, entry.root)
          .then((result) => {
            if (!result.success) showToast(result.error ?? 'Command failed');
          })
          .catch((error: unknown) => showToast(String(error)));
      }
    })));
  }

  groups.push(pathActions(entry.root, 'Copy workspace path'));

  groups.push([
    { label: 'Open folder…', icon: 'i-plus', run: () => { void openFolder(); } },
    { label: 'Close workspace', icon: 'i-x', run: () => { void workspace.close(entry.id); } }
  ]);

  return { groups, openGroupCount };
}

function reopenWorkspaceMenu(iconKey?: string): void {
  pendingWorkspaceIconKey = iconKey ?? null;
  void openWorkspaceMenu({ instant: true });
}

async function openWorkspaceMenu(point?: { x?: number; y?: number; instant?: boolean }): Promise<void> {
  if (!point && isContextMenuOpen()) {
    closeContextMenu(true);
    return;
  }

  const entry = current();
  if (!entry) return;

  const recent = await window.monolithApi.get_recent_directories().catch(() => []);
  if (current()?.id !== entry.id) return;

  const missing = recent
    .filter((path) => !workspace.list().some((item) => sameRoot(item.root, path)))
    .slice(0, 5)
    .map((path): ContextMenuItem => ({
      label: baseName(path),
      key: `recent:${rootKey(path)}`,
      icon: isPinnedRoot(path) ? 'i-star-fill' : 'i-folder',
      run: () => { void workspace.open(path); },
      onContextMenu: (event) => showRecentItemMenu(event, path)
    }));

  const { groups, openGroupCount } = workspaceMenuGroups(entry);
  if (missing.length > 0) groups.splice(openGroupCount, 0, missing);

  const footer = document.createElement('div');
  footer.className = 'ws-menu__path trunc';
  middleEllipsis(footer, entry.root);

  const chip = document.getElementById('ws-chip');
  const rect = chip?.getBoundingClientRect();
  const hasPoint = typeof point?.x === 'number' && typeof point?.y === 'number';
  const anchor = hasPoint && point
    ? { x: point.x!, y: point.y! }
    : rect
      ? { x: rect.left + rect.width / 2, y: rect.bottom + 4 }
      : { x: 0, y: 0 };

  const instant = point?.instant === true;
  if (!instant) pendingWorkspaceMenuSnapshot = null;
  showMenuAt(anchor.x, anchor.y, groups, {
    footerElement: footer,
    className: 'context-menu context-menu--wide',
    trigger: chip ?? undefined,
    fuseAnchor: true,
    instant,
    anchorRect: rect
      ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
      : undefined,
    onClose: () => chip?.setAttribute('aria-expanded', 'false')
  });
  chip?.setAttribute('aria-expanded', 'true');
  if (instant) animateWorkspaceMenuUpdate();
}

async function openFolder(): Promise<void> {
  const picked = await window.monolithApi.native_pick_directory();
  if (!picked.success || !picked.path) return;
  await workspace.open(picked.path);
  const entry = current();
  if (entry) addRecent(entry);
}

function syncSideviewIndicator(instant = false): void {
  syncSegIndicator(document.getElementById('sideviews'), instant);
}

function setView(view: 'files' | 'git'): void {
  const entry = current();
  if (!entry) return;
  const state = stateFor(entry);
  const changed = state.view !== view;
  state.view = view;

  document.getElementById('view-files')?.toggleAttribute('hidden', view !== 'files');
  document.getElementById('view-git')?.toggleAttribute('hidden', view !== 'git');
  document.getElementById('sidebar-acts')?.toggleAttribute('hidden', view !== 'files');
  document.getElementById('sidebar-acts-git')?.toggleAttribute('hidden', view !== 'git');
  document.getElementById('git-commit')?.toggleAttribute('hidden', view !== 'git');

  document.querySelectorAll<HTMLElement>('#sideviews button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.view === view));
  });
  syncSideviewIndicator();

  if (view === 'git') {
    if (changed) {
      gitRenderSignature = '';
      const container = document.getElementById('view-git');
      if (container) container.textContent = '';
    }
    syncWatch(entry);
    refreshGit();
  } else if (changed) {
    const container = document.getElementById('view-files');
    if (!container) {
      void renderFiles();
    } else {
      container.style.visibility = 'hidden';
      const task = renderFiles();
      const token = renderToken;
      void task.then(() => {
        container.style.visibility = '';
        if (renderToken !== token) return;
        if (current()?.id === entry.id && stateFor(entry).view === 'files') {
          animateSidebarRows(container, '.row, .empty');
        }
      });
    }
  } else {
    void renderFiles();
  }
  window.dispatchEvent(new CustomEvent('monolith:uichange'));
}

function commit(): void {
  const entry = current();
  const input = document.getElementById('git-commit-input') as HTMLTextAreaElement | null;
  const status = document.getElementById('git-stage-status');
  if (!entry || !input) return;

  const message = input.value.trim();
  if (!message) {
    if (status) status.textContent = 'Commit message required';
    return;
  }

  const staged = git.changes.some((change) => change.x !== ' ' && change.x !== '?');
  const prepare = staged
    ? Promise.resolve()
    : window.monolithApi.run_git(entry.root, ['add', '-A']);

  void prepare
    .then(() => window.monolithApi.run_git(entry.root, ['commit', '-m', message]))
    .then((result) => {
      if (status) status.textContent = result.code === 0 ? 'Committed' : (result.stderr || result.stdout || 'Commit failed');
      input.value = '';
      refreshGit();
    })
    .catch((error: unknown) => {
      if (status) status.textContent = String(error);
    });
}

function push(): void {
  const entry = current();
  const status = document.getElementById('git-stage-status');
  if (!entry) return;
  void window.monolithApi.run_git(entry.root, ['push'])
    .then((result) => {
      if (status) status.textContent = result.code === 0 ? 'Pushed' : (result.stderr || 'Push failed');
      refreshGit();
    })
    .catch((error: unknown) => {
      if (status) status.textContent = String(error);
    });
}

function syncWorkspace(): void {
  const entry = current();
  if (!entry) return;

  const previous = states.get(lastWorkspaceId);
  const list = document.getElementById('view-files');
  if (previous && list) previous.scrollTop = list.scrollTop;
  lastWorkspaceId = entry.id;

  const chipName = document.querySelector<HTMLElement>('.ws-chip__name');
  if (chipName) middleEllipsis(chipName, baseName(entry.root));
  document.title = `${baseName(entry.root)} - Monoloth`;

  const state = stateFor(entry);
  document.getElementById('view-files')?.toggleAttribute('hidden', state.view !== 'files');
  document.getElementById('view-git')?.toggleAttribute('hidden', state.view !== 'git');
  document.getElementById('sidebar-acts')?.toggleAttribute('hidden', state.view !== 'files');
  document.getElementById('sidebar-acts-git')?.toggleAttribute('hidden', state.view !== 'git');
  document.getElementById('git-commit')?.toggleAttribute('hidden', state.view !== 'git');
  document.querySelectorAll<HTMLElement>('#sideviews button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
  });
  syncSideviewIndicator();

  gitlessWorkspaces.delete(entry.id);
  clearTree(entry);
  syncActiveFile();
  syncWatch(entry);
  void renderFiles();
  if (state.view === 'git') refreshGit();
}

function applyUi(raw: unknown): void {
  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const workspaces = record.workspaces && typeof record.workspaces === 'object'
    ? (record.workspaces as Record<string, unknown>)
    : {};

  states.clear();
  for (const [id, value] of Object.entries(workspaces)) {
    const entry = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    states.set(id, {
      expanded: Array.isArray(entry.expanded)
        ? entry.expanded.filter((path): path is string => typeof path === 'string')
        : [],
      scrollTop: typeof entry.scrollTop === 'number' ? entry.scrollTop : 0,
      activePath: typeof entry.activePath === 'string' ? entry.activePath : '',
      view: entry.view === 'git' ? 'git' : 'files'
    });
  }

  const entry = current();
  if (entry && !states.has(entry.id)) stateFor(entry);
}

function serializeUi(): SidebarUiState {
  const entry = current();
  if (entry) {
    const container = document.getElementById('view-files');
    const state = stateFor(entry);
    if (container) state.scrollTop = container.scrollTop;
  }

  return {
    workspaces: Object.fromEntries(states)
  };
}

function applySidebarSettings(raw: unknown): void {
  const config = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  fileIconStyle = config.fileIcons === 'mono' || config.fileIcons === 'off' ? config.fileIcons : 'color';
  const saturation = typeof config.iconSaturation === 'number' ? config.iconSaturation : 40;
  iconSaturation = Math.min(100, Math.max(0, Math.round(saturation)));
  folderIcons = config.folderIcons !== false;
  externalDropMode = config.externalDrop === 'move' ? 'move' : 'copy';
  document.documentElement.style.setProperty('--file-icon-saturation', String(iconSaturation / 100));
  window.__monolithSidebarSettings = {
    fileIcons: fileIconStyle,
    iconSaturation,
    folderIcons,
    externalDrop: externalDropMode
  };
}

function init(): void {
  if (initialized) return;
  initialized = true;

  const body = document.querySelector<HTMLElement>('.sidebar__body');
  if (body && !document.getElementById('sidebar-filter')) {
    const wrapper = document.createElement('div');
    wrapper.className = 'sidebar__filter';
    const inner = document.createElement('div');
    inner.className = 'sidebar__filter__inner';
    const input = document.createElement('input');
    input.className = 'field';
    input.id = 'sidebar-filter';
    input.placeholder = 'Filter loaded files';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.addEventListener('input', () => {
      filter = input.value.trim().toLowerCase();
      void renderFiles();
      const entry = current();
      if (entry && stateFor(entry).view === 'git') renderGit();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      closeFilter();
    });
    inner.appendChild(input);
    wrapper.appendChild(inner);
    body.insertBefore(wrapper, body.firstChild);
  }

  const chipName = document.querySelector<HTMLElement>('.ws-chip__name');
  if (chipName) watchMiddleEllipsis(chipName);
  document.getElementById('ws-chip')?.addEventListener('click', () => {
    if (isContextMenuOpen()) closeContextMenu(true);
    else void openWorkspaceMenu();
  });
  document.getElementById('ws-chip')?.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    void openWorkspaceMenu({ x: event.clientX, y: event.clientY });
  });

  document.getElementById('act-filter-files')?.addEventListener('click', () => {
    const wrapper = document.querySelector<HTMLElement>('.sidebar__filter');
    if (!wrapper) return;
    if (wrapper.classList.contains('is-open')) {
      closeFilter();
      return;
    }
    focusFilter();
  });
  document.getElementById('act-new-file')?.addEventListener('click', newFile);
  document.getElementById('act-new-folder')?.addEventListener('click', newFolder);
  document.getElementById('act-refresh-git')?.addEventListener('click', refreshGit);
  document.getElementById('act-filter-git')?.addEventListener('click', focusFilter);
  document.getElementById('act-copy-branch')?.addEventListener('click', copyBranch);

  document.querySelectorAll<HTMLElement>('#sideviews button').forEach((button) => {
    button.addEventListener('click', () => setView(button.dataset.view === 'git' ? 'git' : 'files'));
  });
  syncSideviewIndicator(true);
  const sideviews = document.getElementById('sideviews');
  if (sideviews && window.ResizeObserver) {
    new ResizeObserver(() => syncSideviewIndicator()).observe(sideviews);
  }

  const commitInput = document.getElementById('git-commit-input') as HTMLTextAreaElement | null;
  commitInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      commit();
    }
  });
  document.getElementById('git-commit-btn')?.addEventListener('click', commit);
  document.getElementById('git-push-btn')?.addEventListener('click', push);

  window.addEventListener('monolith:workspaceactivate', syncWorkspace);
  window.addEventListener('monolith:fschange', onFsChange);
  window.addEventListener('focus', onFsChange);
  window.addEventListener('monolith:workspacechange', () => {
    if (isContextMenuOpen()) closeContextMenu(false);
    syncActiveFile();
  });

  document.addEventListener('pointermove', onFilePointerMove);
  document.addEventListener('pointerup', onFilePointerUp);
  document.addEventListener('pointercancel', onFilePointerCancel);
  window.addEventListener('keydown', onFileDragKey, true);
  window.addEventListener('blur', onFileDragBlur);
  installExternalDrop();

  const fileView = document.getElementById('view-files');
  fileView?.addEventListener('scroll', () => {
    const entry = current();
    if (entry && fileView) stateFor(entry).scrollTop = fileView.scrollTop;
  }, { passive: true });
  fileView?.addEventListener('contextmenu', (event) => {
    if (event.defaultPrevented) return;
    const entry = current();
    if (!entry) return;
    event.preventDefault();
    fileRootMenu(event, entry);
  });

  const gitView = document.getElementById('view-git');
  gitView?.addEventListener('scroll', () => {
    if (gitFrame) return;
    gitFrame = window.requestAnimationFrame(() => {
      gitFrame = 0;
      paintGitWindow();
    });
  }, { passive: true });
  gitView?.addEventListener('contextmenu', (event) => {
    if (event.defaultPrevented) return;
    const entry = current();
    if (!entry) return;
    event.preventDefault();
    showContextMenu(event, [[
      { label: 'Refresh status', icon: 'i-refresh', run: refreshGit },
      {
        label: 'Copy branch name',
        icon: 'i-copy',
        disabled: !git.branch,
        run: () => { void copyText(git.branch); }
      }
    ]], { footer: git.branch });
  });

  void window.monolithApi.get_config('sidebar').then((raw) => {
    const previousStyle = fileIconStyle;
    const previousFolders = folderIcons;
    applySidebarSettings(raw);
    if (fileIconStyle !== previousStyle || folderIcons !== previousFolders) void renderFiles();
  });
  window.addEventListener('monolith:sidebarchange', () => {
    const settings = window.__monolithSidebarSettings;
    if (!settings) return;
    const previousStyle = fileIconStyle;
    const previousFolders = folderIcons;
    applySidebarSettings(settings);
    if (fileIconStyle !== previousStyle || folderIcons !== previousFolders) void renderFiles();
  });
  window.addEventListener('monolith:workspaceremove', (event) => {
    const id = (event as CustomEvent<string>).detail;
    if (!id) return;
    states.delete(id);
    gitlessWorkspaces.delete(id);
    const prefix = `${id}\u0000`;
    for (const key of [...treeCache.keys()]) {
      if (key.startsWith(prefix)) treeCache.delete(key);
    }
  });

  syncWorkspace();
}

function copyBranch(): void {
  if (git.branch) void copyText(git.branch);
}

function filterGit(): void {
  setView('git');
  focusFilter();
}

function handleKeydown(event: KeyboardEvent): boolean {
  if (matches(event, 'workspace_menu')) {
    event.preventDefault();
    void openWorkspaceMenu();
    return true;
  }
  if (matches(event, 'toggle_sidebar')) {
    event.preventDefault();
    shell.setCollapsed(!shell.isCollapsed());
    return true;
  }
  if (matches(event, 'sidebar_files')) {
    event.preventDefault();
    setView('files');
    return true;
  }
  if (matches(event, 'sidebar_git')) {
    event.preventDefault();
    setView('git');
    return true;
  }
  if (matches(event, 'new_file')) {
    event.preventDefault();
    newFile();
    return true;
  }
  if (matches(event, 'new_folder')) {
    event.preventDefault();
    newFolder();
    return true;
  }
  if (matches(event, 'filter_files')) {
    event.preventDefault();
    focusFilter();
    return true;
  }
  if (matches(event, 'open_folder')) {
    event.preventDefault();
    void openFolder();
    return true;
  }
  return false;
}

export const sidebar: SidebarApi = {
  init,
  applyUi,
  serializeUi,
  syncWorkspace,
  handleKeydown,
  focusFilter,
  newFile,
  newFolder,
  filterGit,
  refreshGit,
  copyBranch,
  showView: setView
};
