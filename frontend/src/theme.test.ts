import { describe, expect, it } from 'vitest';
import { createTheme, type ColorValues, type ThemeHost, type ThemeState } from './theme';

function createHarness() {
  const writes: ThemeState[] = [];
  const events: Array<{ type: string; detail: unknown }> = [];
  const styles: Array<{ id: string; textContent: string | null }> = [];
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
      return { getPropertyValue: () => '#000000' };
    },
    dispatch(type, detail) {
      events.push({ type, detail });
    },
    persist(state) {
      writes.push(state);
    }
  };

  return { theme: createTheme(host), dataset, writes, events, styles };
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
});
