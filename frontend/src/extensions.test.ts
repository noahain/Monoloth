import { describe, expect, it } from 'vitest';
import {
  extensionThemeHint,
  permissionLabels,
  surfaceEntryUrl,
  surfaceIconUrl,
  surfaceListFor,
  surfaceStateFor,
  themeListFor,
  toExtensionTheme
} from './extensions';
import type { ExtensionInfo } from './tauri-bridge';

function info(overrides: Partial<ExtensionInfo> = {}): ExtensionInfo {
  return {
    id: 'friend.midnight',
    name: 'Midnight',
    version: '1.2.0',
    apiVersion: 1,
    type: 'theme',
    entry: 'assets/theme file.css',
    permissions: [],
    enabled: true,
    assetBase: 'http://monoloth-ext.localhost/friend.midnight/',
    ...overrides
  };
}

describe('extension themes', () => {
  it('maps an enabled theme pack to a versioned stylesheet URL', () => {
    expect(toExtensionTheme(info())).toEqual({
      id: 'friend.midnight',
      name: 'Midnight',
      hint: 'Extends Solid',
      base: 'solid',
      stylesheetUrl: 'http://monoloth-ext.localhost/friend.midnight/assets/theme%20file.css?v=1.2.0'
    });
  });

  it('uses the declared built-in base skin or falls back to solid', () => {
    expect(toExtensionTheme(info({ extends: 'glass' }))?.base).toBe('glass');
    expect(toExtensionTheme(info({ extends: 'nope' }))?.base).toBe('solid');
  });

  it('skips disabled, broken, and surface packs', () => {
    expect(toExtensionTheme(info({ enabled: false }))).toBeNull();
    expect(toExtensionTheme(info({ error: 'Broken CSS' }))).toBeNull();
    expect(toExtensionTheme(info({ type: 'surface', entry: 'index.html' }))).toBeNull();
  });

  it('returns no themes in safe mode', () => {
    expect(themeListFor([info()], true)).toEqual([]);
    expect(themeListFor([info()], false)).toHaveLength(1);
  });

  it('uses description, then author, then base skin in the hint', () => {
    expect(extensionThemeHint(info({ description: 'Dusk colours', author: 'Noah' }))).toBe('Dusk colours');
    expect(extensionThemeHint(info({ author: 'Noah' }))).toBe('By Noah');
    expect(extensionThemeHint(info({ extends: 'glass' }))).toBe('Extends Liquid Glass');
  });

  it('turns declared permissions into plain language', () => {
    expect(permissionLabels(['storage', 'workspace:read'])).toEqual([
      'Saves its own data',
      'Sees the current workspace name and folder'
    ]);
  });
});

describe('surface extensions', () => {
  const surface = info({
    id: 'demo.field-notes',
    name: 'Field Notes',
    type: 'surface',
    entry: 'pages/index.html',
    icon: 'icon.svg',
    permissions: ['storage', 'workspace:read'],
    assetBase: 'http://monoloth-ext.localhost/demo.field-notes/'
  });

  it('lists only enabled usable surfaces and nothing in safe mode', () => {
    const items = [
      surface,
      info({ id: 'demo.off', type: 'surface', enabled: false }),
      info({ id: 'demo.broken', type: 'surface', error: 'Missing entry' }),
      info({ id: 'demo.theme' })
    ];
    expect(surfaceListFor(items, false).map((item) => item.id)).toEqual(['demo.field-notes']);
    expect(surfaceListFor(items, true)).toEqual([]);
  });

  it('explains each unavailable surface state', () => {
    const items = [
      surface,
      info({ id: 'demo.off', type: 'surface', enabled: false }),
      info({ id: 'demo.broken', type: 'surface', error: 'Missing entry' }),
      info({ id: 'demo.theme' })
    ];
    expect(surfaceStateFor(items, 'demo.field-notes', false)).toMatchObject({ state: 'ok', usable: true });
    expect(surfaceStateFor(items, 'demo.missing', false)).toMatchObject({ state: 'missing', usable: false });
    expect(surfaceStateFor(items, 'demo.off', false)).toMatchObject({ state: 'disabled', usable: false });
    expect(surfaceStateFor(items, 'demo.broken', false)).toMatchObject({ state: 'error', usable: false });
    expect(surfaceStateFor(items, 'demo.theme', false)).toMatchObject({ state: 'wrong-type', usable: false });
    expect(surfaceStateFor(items, 'demo.field-notes', true)).toMatchObject({ state: 'safe-mode', usable: false });
  });

  it('builds versioned entry and icon URLs', () => {
    expect(surfaceEntryUrl(surface)).toBe('http://monoloth-ext.localhost/demo.field-notes/pages/index.html?v=1.2.0');
    expect(surfaceIconUrl(surface)).toBe('http://monoloth-ext.localhost/demo.field-notes/icon.svg?v=1.2.0');
    expect(surfaceIconUrl(info({ ...surface, icon: undefined }))).toBeNull();
    expect(surfaceEntryUrl(info({ ...surface, assetBase: '' }))).toBe('');
  });
});
