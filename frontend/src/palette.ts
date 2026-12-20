import { copyText } from './clipboard';
import { cancelReveal, motionMode, revealElement } from './motion';
import { acquireOverlay, overlayViewportRect } from './overlay-lock';
import { closeDialogFusion, openDialogFusion } from './overlay-fusion';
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
let closing = false;
let rows: PaletteRow[] = [];
let filtered: PaletteRow[] = [];
let active = 0;
let fileToken = 0;
const rowEls = new Map<string, HTMLButtonElement>();
let renderedNodes: HTMLButtonElement[] = [];
let indicator: HTMLElement | null = null;
let paletteMotionToken = 0;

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
    const groupsApi = groups();
    if (groupsApi) groupsApi.chooseAgent(groupsApi.activeGroupId());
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
    void copyText(workspace.activeRoot());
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
    render(true);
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
    render(true);
  }
}
function groupRows(): Array<{ label: string; rows: PaletteRow[] }> {
  const order = ['Actions', 'Files', 'Recent folders', 'Workspaces'];
  return order
    .map((label) => ({ label, rows: filtered.filter((row) => row.group === label) }))
    .filter((group) => group.rows.length > 0);
}

function paletteButton(row: PaletteRow): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'palette__item';
  button.dataset.rowId = row.id;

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
  return button;
}

function ensureIndicator(): HTMLElement {
  if (!indicator) {
    indicator = document.createElement('span');
    indicator.className = 'palette__indicator';
    indicator.setAttribute('aria-hidden', 'true');
  }
  return indicator;
}

function syncPaletteIndicator(instant: boolean): void {
  const marker = ensureIndicator();
  const node = renderedNodes[active];
  if (!list || !node) {
    marker.style.opacity = '0';
    return;
  }
  marker.style.opacity = '';
  const left = node.offsetLeft;
  const top = node.offsetTop;
  const width = node.offsetWidth;
  const height = node.offsetHeight;
  const place = (): void => {
    marker.style.width = `${width}px`;
    marker.style.height = `${height}px`;
    marker.style.transform = `translate3d(${left}px, ${top}px, 0)`;
  };
  if (!instant) {
    marker.classList.remove('is-instant');
    place();
    return;
  }
  marker.classList.add('is-instant');
  place();
  marker.getBoundingClientRect();
  window.requestAnimationFrame(() => marker.classList.remove('is-instant'));
}

function render(animateEnter = false): void {
  if (!list) return;
  const previousTops = new Map<string, number>();
  renderedNodes.forEach((node) => {
    const id = node.dataset.rowId;
    if (id) previousTops.set(id, node.offsetTop);
  });

  const grouped = groupRows();
  filtered = grouped.flatMap((group) => group.rows);
  if (active >= filtered.length) active = Math.max(0, filtered.length - 1);

  const fragment = document.createDocumentFragment();
  const ordered: HTMLButtonElement[] = [];
  const fresh: HTMLButtonElement[] = [];
  let index = 0;
  for (const group of grouped) {
    const heading = document.createElement('div');
    heading.className = 'palette__group-label';
    heading.textContent = group.label;
    fragment.appendChild(heading);

    for (const row of group.rows) {
      let button = rowEls.get(row.id);
      if (!button) {
        button = paletteButton(row);
        rowEls.set(row.id, button);
      }
      if (!previousTops.has(row.id)) fresh.push(button);
      button.dataset.index = String(index);
      button.classList.toggle('is-active', index === active);
      fragment.appendChild(button);
      ordered.push(button);
      index += 1;
    }
  }

  renderedNodes = ordered;
  list.classList.add('has-indicator');
  fragment.appendChild(ensureIndicator());
  list.replaceChildren(fragment);
  syncPaletteIndicator(true);

  const motionToken = ++paletteMotionToken;
  const moving: HTMLElement[] = [];
  ordered.forEach((node) => {
    cancelReveal(node);
    node.style.transition = '';
    node.style.transform = '';
    const id = node.dataset.rowId ?? '';
    const previous = previousTops.get(id);
    if (previous == null) return;
    const delta = previous - node.offsetTop;
    if (Math.abs(delta) < 1) return;
    node.style.transition = 'none';
    node.style.transform = `translate3d(0, ${delta}px, 0)`;
    moving.push(node);
  });
  if (moving.length > 0) {
    void list.offsetWidth;
    const fluid = motionMode() === 'fluid';
    for (const node of moving) {
      node.style.transition = fluid
        ? 'transform .26s var(--spring-soft)'
        : 'transform var(--dur) var(--ease-out)';
      node.style.transform = 'none';
    }
    window.setTimeout(() => {
      if (motionToken !== paletteMotionToken) return;
      for (const node of moving) {
        node.style.transition = '';
        node.style.transform = '';
      }
    }, fluid ? 300 : 180);
  }

  if (animateEnter) {
    const fluid = motionMode() === 'fluid';
    fresh.forEach((node, freshIndex) => {
      revealElement(node, {
        y: 4,
        delay: fluid ? Math.min(freshIndex * 16, 128) : 0,
        duration: fluid ? 220 : 140
      });
    });
  }
}

function run(row: PaletteRow): void {
  close();
  Promise.resolve(row.run()).catch((error: unknown) => showToast(String(error)));
}

function setActiveIndex(next: number): void {
  if (filtered.length === 0) {
    active = 0;
    renderedNodes.forEach((node) => node.classList.remove('is-active'));
    syncPaletteIndicator(false);
    return;
  }
  active = Math.max(0, Math.min(next, filtered.length - 1));
  renderedNodes.forEach((node, index) => node.classList.toggle('is-active', index === active));
  syncPaletteIndicator(false);
  renderedNodes[active]?.scrollIntoView({ block: 'nearest' });
}

function move(delta: number): void {
  if (filtered.length === 0) return;
  setActiveIndex((active + delta + filtered.length) % filtered.length);
}

function init(): void {
  dialog = document.getElementById('palette-dialog') as HTMLDialogElement | null;
  input = document.getElementById('palette-input') as HTMLInputElement | null;
  list = document.getElementById('palette-list');
  if (!dialog || !input || !list) return;

  input.addEventListener('input', () => {
    active = 0;
    filtered = filterRows(rows, input?.value ?? '');
    render(true);
  });

  dialog.addEventListener('close', () => {
    overlayRelease?.();
    overlayRelease = null;
    closing = false;
    trigger?.focus();
  });
}

let overlayRelease: (() => void) | null = null;

function open(): void {
  if (!dialog) init();
  if (!dialog || dialog.open) return;
  closing = false;

  trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  rowEls.clear();
  renderedNodes = [];
  rows = actionRows();
  filtered = rows;
  active = 0;
  if (input) input.value = '';
  render();
  dialog.showModal();
  overlayRelease = acquireOverlay(() => dialog?.open ? overlayViewportRect() : null);
  const triggerBox = trigger?.getBoundingClientRect();
  const anchor = trigger && triggerBox && triggerBox.width > 0
    && triggerBox.width <= 160 && triggerBox.height <= 80
    ? trigger
    : document.getElementById('btn-palette');
  openDialogFusion(dialog, anchor);
  syncPaletteIndicator(true);
  input?.focus();
  const fluid = motionMode() === 'fluid';
  renderedNodes.forEach((node, index) => {
    revealElement(node, {
      y: 4,
      delay: Math.min(index * 18, 162),
      duration: fluid ? 280 : 140
    });
  });

  fileToken += 1;
  void addRecentAndFiles();
}

function close(): void {
  if (!dialog?.open || closing) return;
  closing = true;
  if (closeDialogFusion(dialog, () => { dialog?.close(); })) return;
  closing = false;
  dialog.close();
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
    setActiveIndex(event.key === 'Home' ? 0 : Math.max(0, filtered.length - 1));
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
