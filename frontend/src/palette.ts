import { defaultAgent } from './groups';
import { settings } from './settings';
import { binding, matches } from './shortcuts';
import { sidebar } from './sidebar';
import { shell } from './shell';
import { show as showToast } from './toast';
import { workspace } from './workspace';

interface PaletteRow {
  id: string;
  label: string;
  group: string;
  hint: string;
  run(): void | Promise<void>;
}

let dialog: HTMLDialogElement | null = null;
let input: HTMLInputElement | null = null;
let list: HTMLElement | null = null;
let trigger: HTMLElement | null = null;
let rows: PaletteRow[] = [];
let filtered: PaletteRow[] = [];
let active = 0;
let fileToken = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function filterRows(all: PaletteRow[], query: string): PaletteRow[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return all;
  return all.filter((row) =>
    row.label.toLowerCase().includes(needle) || row.hint.toLowerCase().includes(needle));
}

function groups() {
  return workspace.activeGroups();
}

function actionRows(): PaletteRow[] {
  const rows: PaletteRow[] = [];
  const add = (id: string, label: string, hint: string, run: () => void | Promise<void>): void => {
    rows.push({ id, label, group: 'Actions', hint, run });
  };

  add('new-agent', 'New agent tab', binding('new_agent_tab'), () => {
    groups()?.openTab(null, { type: 'agent', agent: defaultAgent(), cwd: workspace.activeRoot() });
  });
  add('new-terminal', 'New terminal tab', binding('new_terminal_tab'), () => {
    groups()?.openTab(null, { type: 'terminal', cwd: workspace.activeRoot() });
  });
  add('quick-shell', 'Quick shell', binding('quick_shell'), () => {
    const groupsApi = groups();
    if (!groupsApi) return;
    groupsApi.split(groupsApi.activeGroupId(), 'row', false);
    groupsApi.openTab(groupsApi.activeGroupId(), { type: 'terminal', cwd: workspace.activeRoot() });
  });
  add('split-right', 'Split right', binding('split_right'), () => {
    const groupsApi = groups();
    if (groupsApi) groupsApi.split(groupsApi.activeGroupId(), 'row', true);
  });
  add('split-down', 'Split down', binding('split_down'), () => {
    const groupsApi = groups();
    if (groupsApi) groupsApi.split(groupsApi.activeGroupId(), 'column', true);
  });
  add('close-tab', 'Close tab', binding('close_tab'), () => {
    const groupsApi = groups();
    const tabId = groupsApi?.activeTabId();
    if (groupsApi && tabId) void groupsApi.closeTab(groupsApi.activeGroupId(), tabId);
  });
  add('close-group', 'Close group', binding('close_group'), () => {
    const groupsApi = groups();
    if (groupsApi) void groupsApi.closeGroup(groupsApi.activeGroupId());
  });
  add('pin-tab', 'Pin tab', binding('pin_tab'), () => {
    const groupsApi = groups();
    const tabId = groupsApi?.activeTabId();
    if (groupsApi && tabId) groupsApi.pin(tabId);
  });
  add('reload-tab', 'Reload active tab', binding('reload_surface'), () => {
    const groupsApi = groups();
    const tabId = groupsApi?.activeTabId();
    if (groupsApi && tabId) groupsApi.reload(tabId);
  });
  add('toggle-sidebar', 'Toggle sidebar', binding('toggle_sidebar'), () => {
    shell.setCollapsed(!shell.isCollapsed());
  });
  add('sidebar-files', 'Sidebar: Files', binding('sidebar_files'), () => sidebar.showView('files'));
  add('sidebar-git', 'Sidebar: Git', binding('sidebar_git'), () => sidebar.showView('git'));
  add('new-file', 'New file', binding('new_file'), () => sidebar.newFile());
  add('new-folder', 'New folder', binding('new_folder'), () => sidebar.newFolder());
  add('filter-files', 'Filter files', binding('filter_files'), () => sidebar.focusFilter());
  add('refresh-git', 'Refresh Git status', '', () => sidebar.refreshGit());
  add('filter-git', 'Filter changes', '', () => sidebar.filterGit());
  add('copy-branch', 'Copy branch name', '', () => sidebar.copyBranch());
  add('settings', 'Open settings', binding('settings'), () => settings.open());

  for (const skin of window.MonolithTheme?.getSkins() ?? []) {
    add(`skin-${skin.id}`, `Skin: ${skin.name}`, '', () => {
      window.MonolithTheme?.setSkin(skin.id);
    });
  }

  add('open-folder', 'Open folder…', binding('open_folder'), async () => {
    const picked = await window.monolithApi.native_pick_directory();
    if (picked.success && picked.path) await workspace.open(picked.path);
  });
  add('reveal', 'Reveal in Explorer', '', () => {
    void window.monolithApi.open_in_explorer(workspace.activeRoot());
  });
  add('external-terminal', 'Open external terminal', '', () => {
    void window.monolithApi.open_external_terminal('', workspace.activeRoot());
  });
  add('copy-path', 'Copy workspace path', '', () => {
    void navigator.clipboard.writeText(workspace.activeRoot());
  });
  add('close-workspace', 'Close workspace', '', async () => {
    const entry = workspace.active();
    if (entry) await workspace.close(entry.id);
  });

  for (const entry of workspace.list()) {
    rows.push({
      id: `workspace-${entry.id}`,
      label: entry.root.split(/[\\/]/).filter(Boolean).pop() ?? entry.root,
      group: 'Workspaces',
      hint: entry.root,
      run: () => workspace.activate(entry.id)
    });
  }

  return rows;
}

async function addRecentAndFiles(): Promise<void> {
  const token = fileToken;
  const root = workspace.activeRoot();

  const recent = await window.monolithApi.get_recent_directories();
  const available = recent.filter((path) => !workspace.list().some((entry) => entry.root.toLowerCase() === path.toLowerCase())).slice(0, 5);
  for (const path of available) {
    rows.push({
      id: `recent-${path}`,
      label: path.split(/[\\/]/).filter(Boolean).pop() ?? path,
      group: 'Recent folders',
      hint: path,
      run: () => workspace.open(path)
    });
  }

  if (!root || token !== fileToken) {
    filtered = filterRows(rows, input?.value ?? '');
    render();
    return;
  }

  const result = await window.monolithApi.list_directory(root);
  if (token !== fileToken) return;

  if (result.success) {
    const entries = (result.entries ?? []).filter((entry) => !entry.isDir).slice(0, 50);
    for (const entry of entries) {
      const separator = root.includes('\\') ? '\\' : '/';
      const path = `${root.replace(/[\\/]+$/, '')}${separator}${entry.name}`;
      rows.push({
        id: `file-${path}`,
        label: entry.name,
        group: 'Files',
        hint: root,
        run: () => {
          const groupsApi = groups();
          groupsApi?.openTab(null, { type: 'file', path, root, pinned: false });
        }
      });
    }
  }

  if (token === fileToken) {
    filtered = filterRows(rows, input?.value ?? '');
    render();
  }
}
function groupRows(): Array<{ label: string; rows: PaletteRow[] }> {
  const order = ['Actions', 'Files', 'Recent folders', 'Workspaces'];
  return order
    .map((label) => ({ label, rows: filtered.filter((row) => row.group === label) }))
    .filter((group) => group.rows.length > 0);
}

function render(): void {
  if (!list) return;
  list.textContent = '';
  const grouped = groupRows();
  filtered = grouped.flatMap((group) => group.rows);
  if (active >= filtered.length) active = Math.max(0, filtered.length - 1);

  let index = 0;
  for (const group of grouped) {
    const heading = document.createElement('div');
    heading.className = 'palette__group-label';
    heading.textContent = group.label;
    list.appendChild(heading);

    for (const row of group.rows) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `palette__item${index === active ? ' is-active' : ''}`;
      button.dataset.index = String(index);

      const label = document.createElement('span');
      label.textContent = row.label;
      button.appendChild(label);

      if (row.hint) {
        const hint = document.createElement('span');
        hint.className = 'palette__path';
        hint.textContent = row.hint;
        button.appendChild(hint);
      }

      button.addEventListener('click', () => run(row));
      list.appendChild(button);
      index += 1;
    }
  }
}

function run(row: PaletteRow): void {
  close();
  Promise.resolve(row.run()).catch((error: unknown) => showToast(String(error)));
}

function move(delta: number): void {
  if (filtered.length === 0) return;
  active = (active + delta + filtered.length) % filtered.length;
  render();
  document.querySelector<HTMLElement>(`.palette__item[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
}

function init(): void {
  dialog = document.getElementById('palette-dialog') as HTMLDialogElement | null;
  input = document.getElementById('palette-input') as HTMLInputElement | null;
  list = document.getElementById('palette-list');
  if (!dialog || !input || !list) return;

  input.addEventListener('input', () => {
    active = 0;
    filtered = filterRows(rows, input?.value ?? '');
    render();
  });

  dialog.addEventListener('close', () => {
    trigger?.focus();
  });
}

function open(): void {
  if (!dialog) init();
  if (!dialog || dialog.open) return;

  trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  rows = actionRows();
  filtered = rows;
  active = 0;
  if (input) input.value = '';
  render();
  dialog.showModal();
  input?.focus();

  const token = ++fileToken;
  void addRecentAndFiles().then(() => {
    if (token === fileToken) {
      filtered = filterRows(rows, input?.value ?? '');
      render();
    }
  });
}

function close(): void {
  if (dialog?.open) dialog.close();
}

function handleKeydown(event: KeyboardEvent): boolean {
  if (!dialog?.open) return false;

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    move(event.key === 'ArrowDown' ? 1 : -1);
    return true;
  }
  if (event.key === 'PageDown' || event.key === 'PageUp') {
    event.preventDefault();
    move(event.key === 'PageDown' ? 5 : -5);
    return true;
  }
  if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault();
    active = event.key === 'Home' ? 0 : Math.max(0, filtered.length - 1);
    render();
    return true;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    const row = filtered[active];
    if (row) run(row);
    return true;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    close();
    return true;
  }
  return false;
}

export const palette = {
  init,
  open,
  close,
  isOpen: () => Boolean(dialog?.open),
  handleKeydown
};
