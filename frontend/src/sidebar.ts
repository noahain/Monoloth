import { showPrompt } from './dialog';
import { matches } from './shortcuts';
import { shell } from './shell';
import { show as showToast } from './toast';
import { workspace, type Workspace } from './workspace';

export interface WorkspaceViewState {
  expanded: string[];
  scrollTop: number;
  activePath: string;
  view: 'files' | 'git';
}

export interface SidebarUiState {
  tabCloseButtons: boolean;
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
let renderToken = 0;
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

interface DirEntry {
  name: string;
  isDir: boolean;
}

export function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function joinPath(root: string, relative: string): string {
  if (/^[a-zA-Z]:[\\/]/.test(relative) || relative.startsWith('/') || relative.startsWith('\\\\')) {
    return relative;
  }
  const separator = root.includes('\\') ? '\\' : '/';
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
    .filter((line) => line.trim().length > 2)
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

function loadDir(entry: Workspace, dir: string): Promise<DirEntry[]> {
  const key = cacheKey(entry.id, dir);
  const cached = treeCache.get(key);
  if (cached) return Promise.resolve(cached);

  return window.monolithApi.list_directory(dir).then((result) => {
    if (!result.success) throw new Error(result.error ?? 'Cannot read directory');
    const entries = (result.entries ?? []) as DirEntry[];
    treeCache.set(key, entries);
    return entries;
  });
}

function row(entry: Workspace, depth: number, item: DirEntry, dir: string): HTMLElement | null {
  const state = stateFor(entry);
  if (filter && !item.name.toLowerCase().includes(filter)) return null;

  const full = joinPath(dir, item.name);
  const element = document.createElement('div');
  element.className = 'row';
  element.style.setProperty('--depth', String(depth));

  if (item.isDir) {
    element.dataset.dir = full;
    if (state.expanded.includes(full)) element.classList.add('is-open');
    element.appendChild(icon('i-chev', 'i i--sm row__chev'));
    element.appendChild(icon('i-folder'));
  } else {
    element.dataset.file = full;
    if (state.activePath === full) element.classList.add('is-active');
    element.appendChild(icon('i-file'));
  }

  const name = document.createElement('span');
  name.className = 'row__name';
  name.textContent = item.name;
  element.appendChild(name);

  element.addEventListener('click', (event) => {
    if (item.isDir) {
      selectedDir = full;
      const index = state.expanded.indexOf(full);
      if (index >= 0) state.expanded.splice(index, 1);
      else state.expanded.push(full);
      void renderFiles();
      return;
    }
    if (event.detail > 1) return;
    openFile(full, false);
  });

  element.addEventListener('dblclick', () => {
    if (item.isDir) return;
    const groups = workspace.activeGroups();
    const activeTab = groups?.activeTabId();
    if (groups && activeTab) groups.pin(activeTab);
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

function newFile(): void {
  const entry = current();
  if (!entry) return;
  void showPrompt('New file', 'name').then((name) => {
    if (!name) return;
    const dir = targetDir();
    const path = joinPath(dir, name);
    return window.monolithApi.write_text_file(path, '').then(() => {
      treeCache.delete(cacheKey(entry.id, dir));
      void renderFiles();
      openFile(path, true);
    });
  }).catch((error: unknown) => showToast(String(error)));
}

function newFolder(): void {
  const entry = current();
  if (!entry) return;
  void showPrompt('New folder', 'name').then((name) => {
    if (!name) return;
    const dir = targetDir();
    return window.monolithApi.create_directory(joinPath(dir, name)).then(() => {
      treeCache.delete(cacheKey(entry.id, dir));
      void renderFiles();
    });
  }).catch((error: unknown) => showToast(String(error)));
}

function focusFilter(): void {
  document.querySelector<HTMLElement>('.sidebar__filter')?.removeAttribute('hidden');
  const input = document.getElementById('sidebar-filter') as HTMLInputElement | null;
  input?.focus();
  input?.select();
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

function changeRow(entry: Workspace, change: Change): HTMLElement {
  const element = document.createElement('div');
  element.className = 'row';
  element.dataset.change = change.path;

  const name = document.createElement('span');
  name.className = 'row__name';
  name.textContent = baseName(change.path);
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

  return element;
}

function renderGit(): void {
  const container = document.getElementById('view-git');
  const entry = current();
  if (!container || !entry) return;
  container.textContent = '';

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
  branchName.className = 'row__name';
  branchName.textContent = git.branch || 'detached';
  branchRow.appendChild(branchName);
  const meta = document.createElement('span');
  meta.className = 'row__meta';
  meta.textContent = `↑${git.ahead} ↓${git.behind}`;
  branchRow.appendChild(meta);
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
  for (const change of visibleChanges) changes.appendChild(changeRow(entry, change));
  container.appendChild(changes);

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
    history.appendChild(rowEntry);
  }
  container.appendChild(history);

  updateCommitStatus();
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
    window.monolithApi.run_git(root, ['status', '-sb']).catch(() => null),
    window.monolithApi.run_git(root, ['status', '--porcelain']).catch(() => null),
    window.monolithApi.run_git(root, ['log', '--oneline', '-10']).catch(() => null)
  ]).then(([branchResult, changesResult, logResult]) => {
    if (!branchResult || !changesResult || !logResult || branchResult.code !== 0) {
      git = { branch: '', ahead: 0, behind: 0, changes: [], log: [], error: true, status: '' };
      renderGit();
      return;
    }

    const parsed = parseBranch(branchResult.stdout);
    git = {
      branch: parsed.branch,
      ahead: parsed.ahead,
      behind: parsed.behind,
      changes: changesResult.code === 0 ? parsePorcelain(changesResult.stdout) : [],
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
  path.className = 'ws-menu__path';
  path.textContent = entry.root;
  pathGroup.appendChild(path);
  menu.appendChild(pathGroup);
}

function dismissMenu(event: MouseEvent): void {
  const menu = document.getElementById('ws-menu');
  const chip = document.getElementById('ws-chip');
  if (menu?.contains(event.target as Node) || chip?.contains(event.target as Node)) return;
  closeMenu();
}

function openMenu(): void {
  const menu = document.getElementById('ws-menu');
  const chip = document.getElementById('ws-chip');
  if (!menu || !chip) return;

  renderMenu();
  menu.hidden = false;
  chip.setAttribute('aria-expanded', 'true');
  menuOpen = true;
  menu.querySelector<HTMLElement>('.ws-menu__item')?.focus();
  document.addEventListener('mousedown', dismissMenu);
  disposingMenu = () => document.removeEventListener('mousedown', dismissMenu);
}

function closeMenu(): void {
  const menu = document.getElementById('ws-menu');
  const chip = document.getElementById('ws-chip');
  if (!menu || !chip) return;
  menu.hidden = true;
  chip.setAttribute('aria-expanded', 'false');
  menuOpen = false;
  disposingMenu?.();
  disposingMenu = null;
  chip.focus();
}

async function openFolder(): Promise<void> {
  const picked = await window.monolithApi.native_pick_directory();
  if (!picked.success || !picked.path) return;
  await workspace.open(picked.path);
  const entry = current();
  if (entry) addRecent(entry);
}

function syncSideviewIndicator(instant = false): void {
  const seg = document.getElementById('sideviews');
  if (!seg) return;

  let indicator = seg.querySelector<HTMLElement>(':scope > .seg__indicator');
  if (!indicator) {
    indicator = document.createElement('span');
    indicator.className = 'seg__indicator';
    seg.insertBefore(indicator, seg.firstChild);
    seg.classList.add('has-indicator');
  }

  const pill = indicator;
  const active = seg.querySelector<HTMLElement>('button[aria-pressed="true"]');
  const place = (): void => {
    if (!active) {
      pill.style.width = '0px';
      return;
    }
    pill.style.left = `${active.offsetLeft}px`;
    pill.style.width = `${active.offsetWidth}px`;
  };

  if (!instant) {
    place();
    return;
  }

  pill.classList.add('is-instant');
  place();
  pill.getBoundingClientRect();
  requestAnimationFrame(() => pill.classList.remove('is-instant'));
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
  if (chipName) chipName.textContent = baseName(entry.root);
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
    tabCloseButtons: !document.body.classList.contains('tab-close-hidden'),
    workspaces: Object.fromEntries(states)
  };
}

function init(): void {
  if (initialized) return;
  initialized = true;

  const body = document.querySelector<HTMLElement>('.sidebar__body');
  if (body && !document.getElementById('sidebar-filter')) {
    const wrapper = document.createElement('div');
    wrapper.className = 'sidebar__filter';
    wrapper.hidden = true;
    const input = document.createElement('input');
    input.className = 'field field--compact';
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
      input.value = '';
      filter = '';
      wrapper.hidden = true;
      void renderFiles();
    });
    wrapper.appendChild(input);
    body.insertBefore(wrapper, body.firstChild);
  }

  document.getElementById('ws-chip')?.addEventListener('click', () => {
    if (menuOpen) closeMenu();
    else openMenu();
  });

  document.getElementById('act-filter-files')?.addEventListener('click', () => {
    const wrapper = document.querySelector<HTMLElement>('.sidebar__filter');
    if (wrapper) wrapper.hidden = false;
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
    document.querySelector<HTMLElement>('.sidebar__filter')?.removeAttribute('hidden');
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
