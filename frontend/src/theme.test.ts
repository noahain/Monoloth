import { describe, expect, it } from 'vitest';
import {
  collectRootCssVariables,
  createTheme,
  type ColorValues,
  type ExtensionTheme,
  type ThemeHost,
  type ThemeState
} from './theme';

function declaration(...names: string[]) {
  return {
    length: names.length,
    item: (index: number) => names[index] ?? ''
  };
}

function createHarness(options: {
  cssVariables?: Record<string, string>;
  computedColors?: Record<string, string>;
} = {}) {
  const writes: ThemeState[] = [];
  const events: Array<{ type: string; detail: unknown }> = [];
  const styles: Array<{ id: string; textContent: string | null }> = [];
  const appliedThemes: Array<ExtensionTheme | null> = [];
  const dataset: DOMStringMap = {};

  const host: ThemeHost = {
    root: { dataset },
    head: {
      appendChild(node): void {
        styles.push(node);
      }
    },
    createStyle() {
      return { id: '', textContent: '' };
    },
    getComputedStyle() {
      return {
        getPropertyValue: (name: string) => options.computedColors?.[name] ?? '#000000'
      };
    },
    readCssVariables() {
      return { ...(options.cssVariables ?? {}) };
    },
    dispatch(type, detail) {
      events.push({ type, detail });
    },
    persist(state) {
      writes.push(state);
    },
    setExtensionStylesheet(theme) {
      appliedThemes.push(theme);
    }
  };

  return { theme: createTheme(host), dataset, writes, events, styles, appliedThemes };
}

const GRAPHITE: ColorValues = {
  ink: '#ffffff',
  canvas: '#1b1a19',
  pane: '#202020',
  raised: '#262626',
  overlay: '#353535',
  sunken: '#141414',
  accent: '#746e87',
  green: '#8ca38e',
  red: '#b57a7a',
  warning: '#c2a06e',
  blue: '#7e93ad'
};

describe('theme engine', () => {
  it('defaults to solid/graphite and exposes six skins', () => {
    const h = createHarness();
    h.theme.init(null);

    expect(h.theme.getState().skin).toBe('solid');
    expect(h.theme.getState().color).toBe('graphite');
    expect(h.theme.getSkins()).toHaveLength(6);
    expect(h.theme.getSkins().map((skin) => skin.id)).toEqual([
      'solid',
      'transparent',
      'acrylic',
      'glass',
      'frosted',
      'aero'
    ]);
    expect(h.dataset.skin).toBe('solid');
  });

  it('restores a saved skin and colour set', () => {
    const h = createHarness();
    h.theme.init({ skin: 'glass', color: 'graphite', custom: [] });

    expect(h.dataset.skin).toBe('glass');
    expect(h.theme.getState().skin).toBe('glass');
  });

  it('falls back on unknown skin and colour id', () => {
    const h = createHarness();
    h.theme.init({ skin: 'nope', color: 'nope', custom: [] });

    expect(h.theme.getState().skin).toBe('solid');
    expect(h.theme.getState().color).toBe('graphite');
  });

  it('setSkin applies and writes config', () => {
    const h = createHarness();
    h.theme.init(null);
    h.theme.setSkin('aero');

    expect(h.dataset.skin).toBe('aero');
    expect(h.writes).toHaveLength(1);
    expect(h.writes[0]?.skin).toBe('aero');
  });

  it('defaults to fluid motion and setMotion applies and writes config', () => {
    const h = createHarness();
    h.theme.init(null);

    expect(h.theme.getState().motion).toBe('fluid');
    expect(h.dataset.motion).toBe('fluid');

    expect(h.theme.setMotion('legacy')).toBe(true);
    expect(h.theme.getState().motion).toBe('legacy');
    expect(h.dataset.motion).toBe('legacy');
    expect(h.writes[h.writes.length - 1]?.motion).toBe('legacy');

    expect(h.theme.setMotion('nope')).toBe(false);
    expect(h.theme.getState().motion).toBe('legacy');
  });

  it('saves a colour set, activates it, and round-trips through init', () => {
    const h = createHarness();
    h.theme.init(null);

    const result = h.theme.saveColorSet({ name: 'Dusk', colors: GRAPHITE });
    expect(result.ok).toBe(true);
    expect(result.set?.id).toMatch(/^custom-dusk$/);
    expect(h.theme.getState().color).toBe(result.set?.id);

    const saved = h.writes[h.writes.length - 1];
    expect(saved).toBeDefined();

    const h2 = createHarness();
    h2.theme.init(saved);
    expect(h2.theme.getState().color).toBe(result.set?.id);
    expect(h2.theme.getColorSets().some((set) => set.id === result.set?.id)).toBe(true);
  });

  it('ships built-in colour sets with unique ids and names', () => {
    const h = createHarness();
    h.theme.init(null);
    const sets = h.theme.getColorSets();

    expect(sets.length).toBeGreaterThan(1);
    expect(new Set(sets.map((set) => set.id)).size).toBe(sets.length);
    expect(new Set(sets.map((set) => set.name.toLowerCase())).size).toBe(sets.length);
  });

  it('rejects a duplicate name', () => {
    const h = createHarness();
    h.theme.init(null);

    const result = h.theme.saveColorSet({ name: 'Graphite', colors: GRAPHITE });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/already in use/i);
  });

  it('rejects an invalid hex value', () => {
    const h = createHarness();
    h.theme.init(null);

    const result = h.theme.saveColorSet({
      name: 'Broken',
      colors: { ...GRAPHITE, ink: '#ff' }
    });
    expect(result.ok).toBe(false);
  });

  it('keeps the id stable across a rename', () => {
    const h = createHarness();
    h.theme.init(null);

    const created = h.theme.saveColorSet({ name: 'Dusk', colors: GRAPHITE });
    const renamed = h.theme.saveColorSet({
      id: created.set?.id,
      name: 'Dusk Two',
      colors: GRAPHITE
    });

    expect(renamed.ok).toBe(true);
    expect(renamed.set?.id).toBe(created.set?.id);
    expect(renamed.set?.name).toBe('Dusk Two');
  });

  it('deleting the active set falls back to graphite', () => {
    const h = createHarness();
    h.theme.init(null);

    const created = h.theme.saveColorSet({ name: 'Dusk', colors: GRAPHITE });
    if (created.set) h.theme.deleteColorSet(created.set.id);

    expect(h.theme.getState().color).toBe('graphite');
    expect(h.dataset.colors).toBe('graphite');
  });

  it('preview applies a draft and cancel restores the active set', () => {
    const h = createHarness();
    h.theme.init(null);

    h.theme.previewColors({ ...GRAPHITE, canvas: '#101010' });
    expect(h.dataset.colors).toBe('__draft');

    h.theme.cancelPreview();
    expect(h.dataset.colors).toBe('graphite');
  });

  it('light sets derive color-scheme and darker shadow values', () => {
    const h = createHarness();
    h.theme.init(null);

    h.theme.saveColorSet({
      name: 'Paper',
      colors: { ...GRAPHITE, canvas: '#f5f5f5' }
    });

    const css = h.styles.map((node) => node.textContent ?? '').join('\n');
    expect(css).toContain('color-scheme:light');
    expect(css).toContain('rgb(0 0 0 / 0.18)');
    expect(css).toContain('rgb(0 0 0 / 0.32)');
  });

  it('emits themechange on skin and colour changes', () => {
    const h = createHarness();
    h.theme.init(null);

    h.theme.setSkin('glass');
    h.theme.setColor('graphite');

    expect(h.events).toHaveLength(2);
    expect(h.events[0]?.type).toBe('monolith:themechange');
    expect((h.events[0]?.detail as { skin: string }).skin).toBe('glass');
  });

  const MIDNIGHT: ExtensionTheme = {
    id: 'friend.midnight',
    name: 'Midnight',
    hint: 'By Friend',
    base: 'glass',
    stylesheetUrl: 'http://monoloth-ext.localhost/friend.midnight/theme.css?v=1.0.0'
  };

  it('applies an extension theme on its base skin and clears it for built-in skins', () => {
    const h = createHarness();
    h.theme.setExtensionThemes([MIDNIGHT]);
    h.theme.init(null);

    expect(h.theme.setExtensionTheme('friend.midnight')).toBe(true);
    expect(h.theme.getState().skin).toBe('glass');
    expect(h.theme.getState().extension).toBe('friend.midnight');
    expect(h.dataset.skin).toBe('glass');
    expect(h.dataset.extensionTheme).toBe('friend.midnight');
    expect(h.appliedThemes[h.appliedThemes.length - 1]?.stylesheetUrl).toBe(MIDNIGHT.stylesheetUrl);
    expect(h.writes[h.writes.length - 1]?.extension).toBe('friend.midnight');

    h.theme.setSkin('solid');
    expect(h.theme.getState().extension).toBeNull();
    expect(h.dataset.extensionTheme).toBeUndefined();
    expect(h.appliedThemes[h.appliedThemes.length - 1]).toBeNull();
  });

  it('restores a registered extension theme and skips an unknown one', () => {
    const h = createHarness();
    h.theme.setExtensionThemes([MIDNIGHT]);
    h.theme.init({ skin: 'solid', color: 'graphite', custom: [], extension: 'friend.midnight' });
    expect(h.theme.getState().extension).toBe('friend.midnight');
    expect(h.theme.getState().skin).toBe('glass');
    expect(h.dataset.extensionTheme).toBe('friend.midnight');

    const fallback = createHarness();
    fallback.theme.setExtensionThemes([]);
    fallback.theme.init({ skin: 'solid', color: 'graphite', custom: [], extension: 'missing.theme' });
    expect(fallback.theme.getState().extension).toBeNull();
    expect(fallback.theme.getState().skin).toBe('solid');
    expect(fallback.dataset.extensionTheme).toBeUndefined();
  });

  it('clears an active extension theme when the pack disappears', () => {
    const h = createHarness();
    h.theme.setExtensionThemes([MIDNIGHT]);
    h.theme.init(null);
    h.theme.setExtensionTheme('friend.midnight');

    h.theme.setExtensionThemes([]);
    expect(h.theme.getState().extension).toBeNull();
    expect(h.theme.getState().skin).toBe('glass');
    expect(h.dataset.extensionTheme).toBeUndefined();
    expect(h.writes[h.writes.length - 1]?.extension).toBeNull();
  });

  it('exposes palette, css variables, skin and motion for surfaces', () => {
    const h = createHarness({
      cssVariables: {
        '--font-sans': "'Helvetica Neue', sans-serif",
        '--surface-pane': '#202020'
      },
      computedColors: {
        '--c-ink': '#f5f4ee',
        '--c-accent': 'rgb(217, 119, 87)'
      }
    });
    h.theme.init({ skin: 'glass', color: 'clay', custom: [], motion: 'legacy' });

    const payload = h.theme.readSurfaceTheme();
    expect(payload.skin).toBe('glass');
    expect(payload.motion).toBe('legacy');
    expect(payload.palette.ink).toBe('#f5f4ee');
    expect(payload.palette.accent).toBe('#d97757');
    expect(payload.palette.canvas).toBe('#000000');
    expect(payload.variables).toEqual({
      '--font-sans': "'Helvetica Neue', sans-serif",
      '--surface-pane': '#202020'
    });
  });
});

describe('root css variable collection', () => {
  it('collects nested rule declarations, property rules, and inline styles', () => {
    const sheets = [
      {
        cssRules: [
          { style: declaration('--surface-pane', 'color', '--bad name') },
          {
            cssRules: [
              { style: declaration('--accent') },
              { name: '--dur' }
            ]
          }
        ]
      },
      {
        get cssRules(): never {
          throw new Error('cross-origin stylesheet');
        }
      }
    ];
    const inline = declaration('--font-sans', '--empty-var');
    const values: Record<string, string> = {
      '--surface-pane': ' color-mix(in srgb, #202020 80%, transparent) ',
      '--accent': '#746e87',
      '--dur': '150ms',
      '--font-sans': "'Helvetica Neue', sans-serif",
      '--empty-var': '   '
    };

    const variables = collectRootCssVariables(sheets, inline, {
      getPropertyValue: (name) => values[name] ?? ''
    });

    expect(variables).toEqual({
      '--accent': '#746e87',
      '--dur': '150ms',
      '--font-sans': "'Helvetica Neue', sans-serif",
      '--surface-pane': 'color-mix(in srgb, #202020 80%, transparent)'
    });
  });

  it('skips oversized computed values', () => {
    const oversized = 'x'.repeat(8193);
    const variables = collectRootCssVariables(
      [{ cssRules: [{ style: declaration('--ok', '--huge') }] }],
      null,
      { getPropertyValue: (name) => (name === '--ok' ? '1rem' : oversized) }
    );

    expect(variables).toEqual({ '--ok': '1rem' });
  });
});
