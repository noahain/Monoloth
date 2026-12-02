import { showContextMenu, type ContextMenuItem } from './context-menu';
import { showConfirm, showPrompt } from './dialog';
import { isPathUnder, replacePathPrefix } from './paths';
import { matches } from './shortcuts';
import { syncSegIndicator } from './seg';
import { shell } from './shell';
import { show as showToast } from './toast';
import { middleEllipsis, watchMiddleEllipsis } from './truncate';
import { workspace, type Workspace } from './workspace';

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
  isMenuOpen(): boolean;
  closeMenu(): void;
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
let menuOpen = false;
let menuExitTimer: number | null = null;
let renderToken = 0;
let rowMotionToken = 0;
let pendingChevron: { path: string; wasOpen: boolean } | null = null;
let fileIconStyle: FileIconStyle = 'mono';
let iconSaturation = 100;
let folderIcons = true;
const gitlessWorkspaces = new Set<string>();
let menuToken = 0;
let disposingMenu: (() => void) | null = null;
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
let gitFrame = 0;
const GIT_OVERSCAN = 8;

type FileIconStyle = 'mono' | 'color' | 'off';

interface DirEntry {
  name: string;
  isDir: boolean;
  extension?: string;
  ignored?: boolean;
}

const FILE_ICON_BY_NAME: Record<string, string> = {
  'package.json': 'npm',
  'package-lock.json': 'npm',
  'npm-shrinkwrap.json': 'npm',
  'yarn.lock': 'npm',
  'pnpm-lock.yaml': 'npm',
  'cargo.toml': 'rust',
  'cargo.lock': 'rust',
  'tsconfig.json': 'ts',
  'jsconfig.json': 'js',
  '.gitignore': 'git',
  '.gitattributes': 'git',
  '.gitmodules': 'git',
  'dockerfile': 'docker',
  'docker-compose.yml': 'docker',
  'docker-compose.yaml': 'docker',
  'readme.md': 'md',
  'readme': 'md',
  'readme.txt': 'md',
  'license': 'text',
  'licence': 'text',
  'copying': 'text',
  'makefile': 'terminal',
  'cmakelists.txt': 'config'
};

const FILE_ICON_BY_EXTENSION: Record<string, string> = {
  '.ts': 'ts',
  '.mts': 'ts',
  '.cts': 'ts',
  '.tsx': 'react',
  '.jsx': 'react',
  '.js': 'js',
  '.mjs': 'js',
  '.cjs': 'js',
  '.rs': 'rust',
  '.py': 'py',
  '.pyw': 'py',
  '.go': 'go',
  '.java': 'java',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.hxx': 'cpp',
  '.cs': 'cs',
  '.rb': 'rb',
  '.php': 'php',
  '.swift': 'swift',
  '.kt': 'kt',
  '.kts': 'kt',
  '.html': 'html',
  '.htm': 'html',
  '.css': 'css',
  '.less': 'css',
  '.scss': 'sass',
  '.sass': 'sass',
  '.vue': 'vue',
  '.svelte': 'svelte',
  '.json': 'json',
  '.jsonc': 'json',
  '.md': 'md',
  '.mdx': 'md',
  '.markdown': 'md',
  '.sh': 'sh',
  '.bash': 'sh',
  '.zsh': 'sh',
  '.fish': 'sh',
  '.ps1': 'terminal',
  '.bat': 'terminal',
  '.cmd': 'terminal',
  '.yml': 'config',
  '.yaml': 'config',
  '.toml': 'config',
  '.ini': 'config',
  '.cfg': 'config',
  '.conf': 'config',
  '.xml': 'config',
  '.properties': 'config',
  '.sql': 'config',
  '.txt': 'text',
  '.log': 'text',
  '.rst': 'text',
  '.pdf': 'text',
  '.csv': 'text',
  '.tsv': 'text',
  '.lock': 'text',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.gif': 'image',
  '.webp': 'image',
  '.svg': 'image',
  '.ico': 'image',
  '.bmp': 'image',
  '.tiff': 'image',
  '.avif': 'image',
  '.zip': 'archive',
  '.tar': 'archive',
  '.gz': 'archive',
  '.tgz': 'archive',
  '.xz': 'archive',
  '.7z': 'archive',
  '.rar': 'archive',
  '.bz2': 'archive',
  '.mp3': 'play',
  '.wav': 'play',
  '.flac': 'play',
  '.ogg': 'play',
  '.m4a': 'play',
  '.mp4': 'play',
  '.mov': 'play',
  '.mkv': 'play',
  '.webm': 'play',
  '.avi': 'play'
};

const GENERIC_FILE_ICONS = new Set(['text', 'image', 'archive', 'config', 'terminal', 'play']);
const TINTED_FILE_ICONS = new Set(['react', 'rust', 'sass', 'md', 'json']);

export function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function joinPath(root: string, relative: string): string {
  if (/^[a-zA-Z]:[\\/]/.test(relative) || relative.startsWith('/') || relative.startsWith('\\\\')) {
    return relative;
  }
  const separator = root.includes('\\') || /^[a-zA-Z]:$/.test(root) ? '\\' : '/';
  return `${root.replace(/[\\/]+$/, '')}${separator}${relative.replace(/[\\/]+/g, separator)}`;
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
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', className);
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${name}`);
  svg.appendChild(use);
  return svg;
}

function fileIconKey(item: DirEntry): string {
  const name = item.name.toLowerCase();
  const byName = FILE_ICON_BY_NAME[name];
  if (byName) return byName;
  if (name === '.env' || name.startsWith('.env.')) return 'config';
  return FILE_ICON_BY_EXTENSION[(item.extension ?? '').toLowerCase()] ?? '';
}

function fileIcon(item: DirEntry): SVGSVGElement {
  if (fileIconStyle === 'off') return icon('i-file');
  const key = fileIconKey(item);
  if (!key) return icon('i-file');
  if (GENERIC_FILE_ICONS.has(key)) return icon(`i-file-${key}`);

  const svg = icon(`i-file-${key}-${fileIconStyle === 'color' ? 'color' : 'mono'}`, 'i i--sm file-icon');
  if (fileIconStyle === 'color') {
    svg.classList.add('file-icon--color');
    if (TINTED_FILE_ICONS.has(key)) svg.classList.add(`file-icon--${key}`);
  }
  return svg;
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

async function ignoredNames(entry: Workspace, dir: string, names: string[]): Promise<Set<string>> {
  const ignored = new Set<string>();
  if (names.length === 0 || gitlessWorkspaces.has(entry.id)) return ignored;

  for (let index = 0; index < names.length; index += 64) {
    const batch = names.slice(index, index + 64);
    const result = await window.monolithApi
      .run_git(dir, ['check-ignore', '--', ...batch])
      .catch(() => null);
    if (!result || (result.code !== 0 && result.code !== 1)) {
      gitlessWorkspaces.add(entry.id);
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

async function loadDir(entry: Workspace, dir: string): Promise<DirEntry[]> {
  const key = cacheKey(entry.id, dir);
  const cached = treeCache.get(key);
  if (cached) return cached;

  const result = await window.monolithApi.list_directory(dir);
  if (!result.success) throw new Error(result.error ?? 'Cannot read directory');
  const entries = (result.entries ?? []) as DirEntry[];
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

  element.addEventListener('click', (event) => {
    if (event.detail > 1) return;
    if (item.isDir) {
      selectedDir = full;
      void toggleDir(entry, full);
      return;
    }
    openFile(full, false);
  });

  element.addEventListener('dblclick', () => {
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
  container: HTMLElement,
  entry: Workspace,
  dir: string,
  depth: number,
  token: number
): Promise<void> {
  const entries = await loadDir(entry, dir);
  if (token !== renderToken) return;

  const state = stateFor(entry);
  for (const item of entries) {
    const element = row(entry, depth, item, dir);
    if (!element) continue;
    container.appendChild(element);

    if (item.isDir && state.expanded.includes(joinPath(dir, item.name))) {
      await appendDir(container, entry, joinPath(dir, item.name), depth + 1, token);
    }
  }
}

async function renderFiles(): Promise<void> {
  const container = document.getElementById('view-files');
  const entry = current();
  if (!container || !entry) return;

  const token = ++renderToken;
  const state = stateFor(entry);
  container.textContent = '';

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
    container.appendChild(card);
    return;
  }

  try {
    await appendDir(container, entry, entry.root, 0, token);
  } catch (error: unknown) {
    const line = document.createElement('div');
    line.className = 'row';
    line.textContent = String(error);
    container.appendChild(line);
  }

  if (token === renderToken) container.scrollTop = state.scrollTop;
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

  for (const element of entering) {
    element.style.transition = 'none';
    element.style.transform = 'translateY(-4px)';
    element.style.opacity = '0';
  }
  void container.offsetWidth;

  for (const element of moving) {
    element.style.transition = 'transform var(--dur) var(--ease-out)';
    element.style.transform = 'none';
  }
  for (const element of entering) {
    element.style.transition =
      'opacity var(--dur-fast) var(--ease-out), transform var(--dur) var(--ease-out)';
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
  }, 220);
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

  if (!wasOpen) await loadDir(entry, path).catch(() => {});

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
      void renderFiles();
      openFile(path, true);
    });
  }).catch((error: unknown) => showToast(String(error)));
}

function createFolder(entry: Workspace, dir: string): void {
  void showPrompt('New folder', 'name').then((name) => {
    if (!name) return;
    return window.monolithApi.create_directory(joinPath(dir, name)).then(() => {
      treeCache.delete(cacheKey(entry.id, dir));
      void renderFiles();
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
  clearTree(entry);
  void renderFiles();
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
  const groups = workspace.activeGroups();

  if (isDir && groups) {
    const terminals = groups.tabs().filter((tab) =>
      (tab.type === 'terminal' || tab.type === 'agent')
      && (
        (tab.cwd !== undefined && isPathUnder(tab.cwd, full))
        || (tab.root !== undefined && isPathUnder(tab.root, full))
      )
    );
    if (terminals.length > 0) {
      const confirmed = await showConfirm(
        'Rename folder',
        `Close ${terminals.length} terminal tab${terminals.length === 1 ? '' : 's'} inside this folder first?`
      );
      if (!confirmed) return;
    }
    if (!(await groups.closeTabsUnder(full, ['terminal', 'agent']))) return;
  }

  try {
    await window.monolithApi.rename_path(full, dest);
  } catch (error: unknown) {
    showToast(String(error));
    return;
  }

  clearTree(entry);
  rewriteViewPaths(entry, full, dest);
  if (groups) await groups.retargetPaths(full, dest);
  void renderFiles();
  if (stateFor(entry).view === 'git') refreshGit();
}

async function deleteEntry(entry: Workspace, full: string, isDir: boolean): Promise<void> {
  const confirmed = await showConfirm(
    isDir ? 'Delete folder' : 'Delete file',
    `Delete ${full}? This cannot be undone.`
  );
  if (!confirmed) return;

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

  items.push([
    { label: 'Rename…', icon: 'i-pencil', run: () => { void renameEntry(entry, full, isDir); } },
    { label: 'Delete…', icon: 'i-x', danger: true, run: () => { void deleteEntry(entry, full, isDir); } }
  ]);

  items.push([
    { label: 'Copy path', icon: 'i-copy', run: () => { void navigator.clipboard.writeText(full); } },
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
    { label: 'Refresh', icon: 'i-refresh', run: () => refreshTree(entry) }
  ], [
    {
      label: 'Copy path',
      icon: 'i-copy',
      run: () => { void navigator.clipboard.writeText(entry.root); }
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
    { label: 'Copy path', icon: 'i-copy', run: () => { void navigator.clipboard.writeText(full); } },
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
      run: () => { void navigator.clipboard.writeText(branch); }
    },
    { label: 'Refresh status', icon: 'i-refresh', run: refreshGit }
  ]], { footer: branch });
}

function commitMenu(event: MouseEvent, commit: { hash: string; subject: string }): void {
  showContextMenu(event, [[
    {
      label: 'Copy hash',
      icon: 'i-copy',
      run: () => { void navigator.clipboard.writeText(commit.hash); }
    },
    {
      label: 'Copy message',
      icon: 'i-copy',
      run: () => { void navigator.clipboard.writeText(commit.subject); }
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

function menuItem(label: string, iconName: string, run: () => void, currentItem = false): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `ws-menu__item${currentItem ? ' is-current' : ''}`;
  button.appendChild(icon(iconName));
  const text = document.createElement('span');
  text.textContent = label;
  button.appendChild(text);
  button.addEventListener('click', () => {
    closeMenu();
    run();
  });
  return button;
}

function menuGroup(): HTMLElement {
  const group = document.createElement('div');
  group.className = 'ws-menu__group';
  return group;
}

function addRecent(entry: Workspace): void {
  void window.monolithApi.get_recent_directories().then((recent) => {
    const next = [entry.root, ...recent.filter((path) => path.toLowerCase() !== entry.root.toLowerCase())].slice(0, 10);
    return window.monolithApi.set_recent_directories(next);
  });
}

function renderMenu(): void {
  const menu = document.getElementById('ws-menu');
  const entry = current();
  if (!menu || !entry) return;
  const token = ++menuToken;
  menu.textContent = '';

  const openGroup = menuGroup();
  for (const item of workspace.list()) {
    openGroup.appendChild(menuItem(baseName(item.root), 'i-folder', () => workspace.activate(item.id), item.id === entry.id));
  }
  menu.appendChild(openGroup);

  void window.monolithApi.get_recent_directories().then((recent) => {
    const missing = recent
      .filter((path) => !workspace.list().some((item) => item.root.toLowerCase() === path.toLowerCase()))
      .slice(0, 5);
    if (missing.length === 0 || !menu.isConnected || token !== menuToken) return;

    const recentGroup = menuGroup();
    for (const path of missing) {
      recentGroup.appendChild(menuItem(baseName(path), 'i-folder', () => { void workspace.open(path); }));
    }
    menu.insertBefore(recentGroup, menu.children[1] ?? null);
  });

  const buttons = window.__monolithWorkspaceSettings?.customButtons ?? [];
  if (buttons.length > 0) {
    const commands = menuGroup();
    for (const button of buttons) {
      commands.appendChild(menuItem(button.name, 'i-command', () => {
        void window.monolithApi.execute_background(button.command, entry.root)
          .then((result) => {
            if (!result.success) showToast(result.error ?? 'Command failed');
          })
          .catch((error: unknown) => showToast(String(error)));
      }));
    }
    menu.appendChild(commands);
  }

  const actions = menuGroup();
  actions.appendChild(menuItem('Reveal in Explorer', 'i-external', () => {
    void window.monolithApi.open_in_explorer(entry.root);
  }));
  actions.appendChild(menuItem('Open external terminal', 'i-terminal', () => {
    void window.monolithApi.open_external_terminal('', entry.root);
  }));
  actions.appendChild(menuItem('Copy workspace path', 'i-copy', () => {
    void navigator.clipboard.writeText(entry.root);
  }));
  menu.appendChild(actions);

  const manage = menuGroup();
  manage.appendChild(menuItem('Open folder…', 'i-plus', () => { void openFolder(); }));
  manage.appendChild(menuItem('Close workspace', 'i-x', () => { void workspace.close(entry.id); }));
  menu.appendChild(manage);

  const pathGroup = menuGroup();
  const path = document.createElement('div');
  path.className = 'ws-menu__path trunc';
  middleEllipsis(path, entry.root);
  pathGroup.appendChild(path);
  menu.appendChild(pathGroup);
}

function dismissMenu(event: MouseEvent): void {
  const menu = document.getElementById('ws-menu');
  const chip = document.getElementById('ws-chip');
  if (menu?.contains(event.target as Node) || chip?.contains(event.target as Node)) return;
  closeMenu();
}

function openMenu(point?: { x: number; y: number }): void {
  const menu = document.getElementById('ws-menu');
  const chip = document.getElementById('ws-chip');
  if (!menu || !chip) return;

  renderMenu();
  const wasHidden = menu.hidden;
  menu.hidden = false;
  if (menuExitTimer) {
    window.clearTimeout(menuExitTimer);
    menuExitTimer = null;
  }
  menu.classList.remove('is-leaving');
  chip.setAttribute('aria-expanded', 'true');

  const chipRect = chip.getBoundingClientRect();
  const anchorX = point ? point.x : chipRect.left;
  const anchorY = point ? point.y : chipRect.bottom + 4;
  const left = Math.max(8, Math.min(anchorX, window.innerWidth - menu.offsetWidth - 8));
  const top = Math.max(8, Math.min(anchorY, window.innerHeight - menu.offsetHeight - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.style.transformOrigin = point
    ? `${point.x - left}px ${point.y - top}px`
    : `${chipRect.left + chipRect.width / 2 - left}px 0`;

  if (wasHidden) {
    menu.classList.add('is-entering');
    void menu.offsetWidth;
    menu.classList.remove('is-entering');
  }

  menuOpen = true;
  menu.querySelector<HTMLElement>('.ws-menu__item')?.focus();
  disposingMenu?.();
  document.addEventListener('mousedown', dismissMenu);
  disposingMenu = () => document.removeEventListener('mousedown', dismissMenu);
}

function closeMenu(): void {
  const menu = document.getElementById('ws-menu');
  const chip = document.getElementById('ws-chip');
  if (!menu || !chip) return;
  chip.setAttribute('aria-expanded', 'false');
  menuOpen = false;
  disposingMenu?.();
  disposingMenu = null;
  chip.focus();
  if (menu.hidden || menu.classList.contains('is-leaving')) return;

  menu.classList.remove('is-entering');
  menu.classList.add('is-leaving');
  menuExitTimer = window.setTimeout(() => {
    menu.hidden = true;
    menu.classList.remove('is-leaving');
    menuExitTimer = null;
  }, 120);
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
  stateFor(entry).view = view;

  document.getElementById('view-files')?.toggleAttribute('hidden', view !== 'files');
  document.getElementById('view-git')?.toggleAttribute('hidden', view !== 'git');
  document.getElementById('sidebar-acts')?.toggleAttribute('hidden', view !== 'files');
  document.getElementById('sidebar-acts-git')?.toggleAttribute('hidden', view !== 'git');
  document.getElementById('git-commit')?.toggleAttribute('hidden', view !== 'git');

  document.querySelectorAll<HTMLElement>('#sideviews button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.view === view));
  });
  syncSideviewIndicator();

  if (view === 'git') refreshGit();
  else void renderFiles();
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
  document.title = `${baseName(entry.root)} — Monoloth`;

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

  syncActiveFile();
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
  fileIconStyle = config.fileIcons === 'color' || config.fileIcons === 'off' ? config.fileIcons : 'mono';
  const saturation = typeof config.iconSaturation === 'number' ? config.iconSaturation : 100;
  iconSaturation = Math.min(100, Math.max(0, Math.round(saturation)));
  folderIcons = config.folderIcons !== false;
  document.documentElement.style.setProperty('--file-icon-saturation', String(iconSaturation / 100));
  window.__monolithSidebarSettings = { fileIcons: fileIconStyle, iconSaturation, folderIcons };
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
    if (menuOpen) closeMenu();
    else openMenu();
  });
  document.getElementById('ws-chip')?.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    openMenu({ x: event.clientX, y: event.clientY });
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
  window.addEventListener('monolith:workspacechange', () => {
    if (menuOpen) renderMenu();
    syncActiveFile();
  });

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
        run: () => { void navigator.clipboard.writeText(git.branch); }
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
    const prefix = `${id}\u0000`;
    for (const key of [...treeCache.keys()]) {
      if (key.startsWith(prefix)) treeCache.delete(key);
    }
  });

  syncWorkspace();
}

function copyBranch(): void {
  if (git.branch) void navigator.clipboard.writeText(git.branch);
}

function filterGit(): void {
  setView('git');
  focusFilter();
}

function handleKeydown(event: KeyboardEvent): boolean {
  if (menuOpen) {
    const items = [...document.querySelectorAll<HTMLElement>('#ws-menu .ws-menu__item')];
    const index = items.indexOf(document.activeElement as HTMLElement);

    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu();
      return true;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      items[(index + delta + items.length) % items.length]?.focus();
      return true;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      items[event.key === 'Home' ? 0 : items.length - 1]?.focus();
      return true;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const match = items.find((item) => item.textContent?.trim().toLowerCase().startsWith(event.key.toLowerCase()));
      if (match) {
        event.preventDefault();
        match.focus();
        return true;
      }
    }
    return false;
  }

  if (matches(event, 'workspace_menu')) {
    event.preventDefault();
    if (menuOpen) closeMenu();
    else openMenu();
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
  isMenuOpen: () => menuOpen,
  closeMenu,
  focusFilter,
  newFile,
  newFolder,
  filterGit,
  refreshGit,
  copyBranch,
  showView: setView
};
