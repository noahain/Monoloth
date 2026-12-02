export type ActionGroup = 'General' | 'Tabs' | 'Splits' | 'Sidebar' | 'Workspace';

export interface Action {
  id: string;
  label: string;
  keys: string;
  group: ActionGroup;
}

export const ACTIONS: readonly Action[] = [
  { id: 'palette', label: 'Command palette', keys: 'Ctrl+P', group: 'General' },
  { id: 'settings', label: 'Settings', keys: 'Ctrl+,', group: 'General' },
  { id: 'split_right', label: 'Split right', keys: 'Ctrl+\\', group: 'Splits' },
  { id: 'split_down', label: 'Split down', keys: 'Ctrl+Shift+\\', group: 'Splits' },
  { id: 'quick_shell', label: 'Quick shell', keys: 'Ctrl+Alt+T', group: 'Splits' },
  { id: 'close_group', label: 'Close group', keys: 'Ctrl+Alt+W', group: 'Splits' },
  { id: 'new_terminal_tab', label: 'New terminal tab', keys: 'Ctrl+Shift+T', group: 'Tabs' },
  { id: 'new_agent_tab', label: 'New agent tab', keys: 'Ctrl+T', group: 'Tabs' },
  { id: 'close_tab', label: 'Close tab', keys: 'Ctrl+W', group: 'Tabs' },
  { id: 'pin_tab', label: 'Pin tab', keys: 'Alt+P', group: 'Tabs' },
  { id: 'reload_surface', label: 'Reload surface', keys: 'Ctrl+R', group: 'Tabs' },
  { id: 'next_tab', label: 'Next tab', keys: 'Ctrl+Tab', group: 'Tabs' },
  { id: 'prev_tab', label: 'Previous tab', keys: 'Ctrl+Shift+Tab', group: 'Tabs' },
  { id: 'move_tab_left', label: 'Move tab left', keys: 'Ctrl+Shift+PageUp', group: 'Tabs' },
  { id: 'move_tab_right', label: 'Move tab right', keys: 'Ctrl+Shift+PageDown', group: 'Tabs' },
  { id: 'move_tab_prev_group', label: 'Move tab to previous group', keys: 'Ctrl+Alt+Left', group: 'Tabs' },
  { id: 'move_tab_next_group', label: 'Move tab to next group', keys: 'Ctrl+Alt+Right', group: 'Tabs' },
  { id: 'toggle_sidebar', label: 'Toggle sidebar', keys: 'Ctrl+Shift+B', group: 'Sidebar' },
  { id: 'sidebar_files', label: 'Sidebar: Files', keys: 'Ctrl+Shift+E', group: 'Sidebar' },
  { id: 'sidebar_git', label: 'Sidebar: Git', keys: 'Ctrl+Shift+G', group: 'Sidebar' },
  { id: 'new_file', label: 'New file', keys: 'Ctrl+N', group: 'Sidebar' },
  { id: 'new_folder', label: 'New folder', keys: 'Ctrl+Shift+N', group: 'Sidebar' },
  { id: 'filter_files', label: 'Filter files', keys: 'Ctrl+Shift+F', group: 'Sidebar' },
  { id: 'workspace_menu', label: 'Workspace menu', keys: 'Alt+W', group: 'Workspace' },
  { id: 'prev_workspace', label: 'Previous workspace', keys: 'Ctrl+Alt+PageUp', group: 'Workspace' },
  { id: 'next_workspace', label: 'Next workspace', keys: 'Ctrl+Alt+PageDown', group: 'Workspace' },
  { id: 'open_folder', label: 'Open folder', keys: 'Ctrl+Shift+O', group: 'Workspace' }
];

export const GROUP_ORDER: readonly ActionGroup[] = [
  'General',
  'Tabs',
  'Splits',
  'Sidebar',
  'Workspace'
];

export const DEFAULTS: Readonly<Record<string, string>> = Object.fromEntries(
  ACTIONS.map((action) => [action.id, action.keys])
);

let overrides: Record<string, string> = {};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

export function applyOverrides(raw: unknown): void {
  const record = asRecord(raw);
  if (!record) {
    overrides = {};
    return;
  }

  overrides = {};
  for (const [id, value] of Object.entries(record)) {
    if (!(id in DEFAULTS) || typeof value !== 'string' || !value.trim()) continue;
    overrides[id] = value.trim();
  }
}

export async function loadOverrides(): Promise<void> {
  const raw = await window.monolithApi.get_config('shortcut_overrides');
  applyOverrides(raw);
}

export function overridesSnapshot(): Record<string, string> {
  return { ...overrides };
}

export function binding(id: string): string {
  return overrides[id] ?? DEFAULTS[id] ?? '';
}

export function effectiveBindings(): Array<Action & { effective: string }> {
  return ACTIONS.map((action) => ({ ...action, effective: binding(action.id) }));
}

const KEY_ALIASES: Record<string, string> = {
  ' ': 'Space',
  ',': 'Comma',
  '.': 'Period',
  '+': 'Plus',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
  Up: 'ArrowUp',
  Down: 'ArrowDown'
};

function keyName(key: string): string {
  return KEY_ALIASES[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

interface Parsed {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  key: string;
}

function parse(bindingText: string): Parsed | null {
  const parts = bindingText.split('+').filter(Boolean);
  const key = parts.pop();
  if (!key) return null;

  const lower = parts.map((part) => part.toLowerCase());
  return {
    ctrl: lower.includes('ctrl') || lower.includes('control'),
    alt: lower.includes('alt'),
    shift: lower.includes('shift'),
    meta: lower.includes('meta') || lower.includes('cmd'),
    key: keyName(key)
  };
}

export function canonical(bindingText: string): string {
  const parsed = parse(bindingText);
  if (!parsed) return '';
  return [
    parsed.ctrl ? 'Ctrl' : '',
    parsed.alt ? 'Alt' : '',
    parsed.shift ? 'Shift' : '',
    parsed.meta ? 'Meta' : '',
    parsed.key
  ].filter(Boolean).join('+');
}

export function matches(event: KeyboardEvent, id: string): boolean {
  const parsed = parse(binding(id));
  if (!parsed) return false;

  const ctrl = event.ctrlKey || event.metaKey;
  if (parsed.ctrl !== ctrl) return false;
  if (parsed.alt !== event.altKey) return false;
  if (parsed.shift !== event.shiftKey) return false;
  if (parsed.meta && !event.metaKey) return false;
  return keyName(event.key) === parsed.key;
}

export function conflictFor(bindingText: string, exceptId: string): string | null {
  const target = canonical(bindingText);
  if (!target) return null;
  for (const action of ACTIONS) {
    if (action.id === exceptId) continue;
    if (canonical(binding(action.id)) === target) return action.id;
  }
  return null;
}

export function captureBinding(event: KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return null;
  if (event.key === 'Escape') return null;

  const key = event.key === ' ' ? 'Space' : event.key;
  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

export function setOverride(id: string, keys: string | null): void {
  if (!(id in DEFAULTS)) return;
  if (keys) overrides[id] = keys;
  else delete overrides[id];
}
