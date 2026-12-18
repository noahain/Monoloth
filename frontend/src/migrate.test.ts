import { describe, expect, it, vi } from 'vitest';
import { migrateShortcuts, runMigration, type MigrationApi } from './migrate';

function fakeApi(all: Record<string, unknown>, active = 'Default', migrated = false): MigrationApi & {
  backup: ReturnType<typeof vi.fn>;
  setMany: ReturnType<typeof vi.fn>;
  setConfig: ReturnType<typeof vi.fn>;
} {
  return {
    getConfig: vi.fn(() => Promise.resolve(migrated)),
    backup: vi.fn(() => Promise.resolve()),
    getProfiles: vi.fn(() => Promise.resolve({ active })),
    getAll: vi.fn(() => Promise.resolve(all)),
    setMany: vi.fn(() => Promise.resolve()),
    setConfig: vi.fn(() => Promise.resolve())
  } as never;
}

describe('theme migration', () => {
  it('maps glass to Glass and everything else to Solid', async () => {
    const glass = fakeApi({ cta_button_style: 'glass' });
    expect((await runMigration(null, glass)).theme).toMatchObject({ skin: 'glass' });

    const blur = fakeApi({ cta_button_style: 'blur' });
    expect((await runMigration(null, blur)).theme).toMatchObject({ skin: 'solid' });
  });

  it('maps light mode to Solid/Graphite and discards the v2 accent', async () => {
    const api = fakeApi({ theme_mode: 'light', cta_button_style: 'outline' });
    expect((await runMigration(null, api)).theme).toEqual({
      skin: 'solid',
      color: 'graphite',
      custom: [],
      motion: 'fluid',
      extension: null
    });
  });

  it('does nothing when the v3_migrated marker is already set', async () => {
    const api = fakeApi({}, 'Default', true);
    const saved = { skin: 'aero', color: 'graphite', custom: [] };
    const result = await runMigration(saved, api);

    expect(result.changed).toBe(false);
    expect(api.backup).not.toHaveBeenCalled();
    expect(api.setConfig).not.toHaveBeenCalled();
  });

  it('keeps an existing theme but still copies the missing keys', async () => {
    const api = fakeApi({ startup_command: 'pwsh' });
    const saved = { skin: 'aero', color: 'graphite', custom: [] };

    const result = await runMigration(saved, api);
    expect(result.theme).toBe(saved);
    expect(api.setConfig).not.toHaveBeenCalledWith('theme', expect.anything());
    expect(api.setMany).toHaveBeenCalledWith({ terminal: { startupCommand: 'pwsh' } });
    expect(api.setConfig).toHaveBeenCalledWith('v3_migrated', true);
  });

  it('writes the default theme when profiles are missing', async () => {
    const api = fakeApi({});
    api.getProfiles = vi.fn(() => Promise.reject(new Error('no profiles'))) as never;

    const result = await runMigration(null, api);
    expect(result.theme).toEqual({
      skin: 'solid',
      color: 'graphite',
      custom: [],
      motion: 'fluid',
      extension: null
    });
    expect(api.setConfig).toHaveBeenCalledWith('theme', result.theme);
  });

  it('copies profile keys and terminal keys into set_many_config', async () => {
    const api = fakeApi({
      last_directory: 'C:\\repo',
      bg_type: 'image',
      startup_command: 'pwsh',
      cta_button_style: 'glass'
    });

    await runMigration(null, api);
    expect(api.setMany).toHaveBeenCalledWith({
      last_directory: 'C:\\repo',
      bg_type: 'image',
      terminal: { startupCommand: 'pwsh' }
    });
  });
});

describe('shortcut migration', () => {
  it('drops removed ids, renames split actions, and drops colliding bindings', () => {
    expect(migrateShortcuts({
      new_panel_tab: 'Ctrl+Shift+T',
      new_main_tab: 'Ctrl+Shift+Y',
      clear_terminal: 'Ctrl+L',
      split_pane_right: 'Ctrl+Alt+X',
      split_pane_down: 'Ctrl+Shift+\\',
      command_palette: 'Ctrl+Shift+J',
      custom_action: 'Ctrl+Shift+K'
    })).toEqual({
      palette: 'Ctrl+Shift+J',
      split_right: 'Ctrl+Alt+X',
      custom_action: 'Ctrl+Shift+K'
    });
  });
});
