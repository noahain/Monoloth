import { DEFAULTS, canonical } from './shortcuts';
import { show as showToast } from './toast';
import type { ThemeState } from './theme';

export interface MigrationApi {
  getConfig(key: string): Promise<unknown>;
  backup(): Promise<unknown>;
  getProfiles(): Promise<{ active: string }>;
  getAll(profile: string): Promise<Record<string, unknown>>;
  setMany(entries: Record<string, unknown>): Promise<unknown>;
  setConfig(key: string, value: unknown): Promise<unknown>;
}

export interface MigrationResult {
  theme: unknown;
  changed: boolean;
}

const DROP = new Set([
  'cmd_panel',
  'new_panel_tab',
  'toggle_side_dock',
  'switch_profile',
  'back_to_launcher',
  'new_main_tab',
  'clear_terminal'
]);

const MAP: Record<string, string> = {
  command_palette: 'palette',
  split_pane_right: 'split_right',
  split_pane_down: 'split_down'
};

const SAME_KEYS = [
  'last_directory',
  'recent_directories',
  'confirm_dialog_prefs',
  'file_picker_type',
  'bg_type',
  'bg_image',
  'bg_color',
  'bg_gradient',
  'bg_transparency',
  'bg_layer'
];

const TERMINAL_KEYS: Array<[string, string]> = [
  ['startup_command', 'startupCommand'],
  ['startup_command_type', 'startupCommandType'],
  ['secondary_commands', 'secondaryCommands']
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function migrateShortcuts(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) return {};

  const defaults = new Set(Object.values(DEFAULTS).map((binding) => canonical(binding)));
  const result: Record<string, string> = {};

  for (const [id, value] of Object.entries(raw)) {
    if (DROP.has(id)) continue;
    if (typeof value !== 'string' || !value.trim()) continue;

    const mapped = MAP[id] ?? id;
    const keys = value.trim();
    if (defaults.has(canonical(keys))) continue;
    result[mapped] = keys;
  }

  return result;
}

export async function runMigration(savedTheme: unknown, api: MigrationApi): Promise<MigrationResult> {
  // The Phase 1-4 devbar can write `theme` before this phase runs. A marker,
  // not the presence of `theme`, is the one-time gate. Existing theme choices
  // are preserved; only the missing profile keys and shortcuts are copied.
  const migrated = await api.getConfig('v3_migrated').catch(() => false);
  if (migrated === true) {
    return { theme: savedTheme, changed: false };
  }

  await api.backup().catch(() => {});

  let active = 'Default';
  let all: Record<string, unknown> = {};
  try {
    const profiles = await api.getProfiles();
    active = profiles.active || 'Default';
    all = await api.getAll(active);
  } catch {
    all = {};
  }

  const hasTheme = isRecord(savedTheme) && typeof savedTheme.skin === 'string';
  const theme: ThemeState = hasTheme
    ? (savedTheme as unknown as ThemeState)
    : {
        skin: all.cta_button_style === 'glass' ? 'glass' : 'solid',
        color: 'graphite',
        custom: []
      };

  const entries: Record<string, unknown> = {};
  for (const key of SAME_KEYS) {
    if (all[key] !== undefined) entries[key] = all[key];
  }

  const terminal: Record<string, unknown> = {};
  for (const [from, to] of TERMINAL_KEYS) {
    if (all[from] !== undefined) terminal[to] = all[from];
  }
  if (Object.keys(terminal).length > 0) entries.terminal = terminal;

  const shortcuts = migrateShortcuts(all.shortcuts);
  if (Object.keys(shortcuts).length > 0) entries.shortcut_overrides = shortcuts;

  if (Object.keys(entries).length > 0) {
    await api.setMany(entries).catch(() => {});
  }
  if (!hasTheme) await api.setConfig('theme', theme);
  await api.setConfig('v3_migrated', true);

  return { theme, changed: true };
}

export async function migrateTheme(savedTheme: unknown): Promise<unknown> {
  if (!window.monolithApi) return savedTheme;

  const result = await runMigration(savedTheme, {
    getConfig: (key) => window.monolithApi.get_config(key),
    backup: () => window.monolithApi.backup_config(),
    getProfiles: () => window.monolithApi.get_profiles().then((list) => ({ active: list.active })),
    getAll: (profile) => window.monolithApi.get_all_config_for_profile(profile),
    setMany: (entries) => window.monolithApi.set_many_config(entries),
    setConfig: (key, value) => window.monolithApi.set_config(key, value)
  }).catch(() => ({ theme: savedTheme, changed: false }));

  if (result.changed) showToast('Theme moved to skins and colour sets');
  return result.theme;
}
