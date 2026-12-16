import { show as showToast } from './toast';

export type SkinId = 'solid' | 'transparent' | 'acrylic' | 'glass' | 'frosted' | 'aero';

export type MotionId = 'legacy' | 'fluid';

export interface Skin {
  id: SkinId;
  name: string;
  hint: string;
}

export type ColorKey =
  | 'ink'
  | 'canvas'
  | 'pane'
  | 'raised'
  | 'overlay'
  | 'sunken'
  | 'accent'
  | 'green'
  | 'red'
  | 'warning'
  | 'blue';

export type ColorValues = Record<ColorKey, string>;

export interface CustomColorSet {
  id: string;
  name: string;
  colors: ColorValues;
}

export interface ColorSetSummary {
  id: string;
  name: string;
  tag: string;
  swatches: string[];
  builtin: boolean;
  colors?: ColorValues;
}

export interface ThemeState {
  skin: SkinId;
  color: string;
  custom: CustomColorSet[];
  motion: MotionId;
}

export interface ThemeSaveResult {
  ok: boolean;
  error?: string;
  set?: CustomColorSet;
}

export interface ColorSetDefinition {
  id?: string;
  name?: string;
  colors?: unknown;
}

export interface ThemeStyle {
  id: string;
  textContent: string | null;
}

export interface ThemeHost {
  root: { dataset: DOMStringMap };
  head: { appendChild(node: ThemeStyle): void };
  createStyle(): ThemeStyle;
  getComputedStyle(): { getPropertyValue(name: string): string };
  dispatch(type: string, detail: unknown): void;
  persist(state: ThemeState): void;
}

export interface ThemeApi {
  init(raw: unknown): void;
  getSkins(): Skin[];
  getColorSets(): ColorSetSummary[];
  getState(): ThemeState;
  setSkin(id: string): boolean;
  setColor(id: string): boolean;
  setMotion(id: string): boolean;
  readCurrentColors(): ColorValues;
  previewColors(colors: unknown): boolean;
  cancelPreview(): void;
  saveColorSet(definition?: ColorSetDefinition): ThemeSaveResult;
  deleteColorSet(id: string): boolean;
  contrastRatio(first: string, second: string): number;
}

interface BuiltinColorSet {
  id: string;
  name: string;
  tag: string;
  swatches: string[];
}

const SKINS: readonly Skin[] = [
  { id: 'solid', name: 'Solid', hint: 'Opaque surfaces. The current look.' },
  { id: 'transparent', name: 'Transparent', hint: 'Solid surfaces at reduced opacity. The desktop shows through.' },
  { id: 'acrylic', name: 'Acrylic', hint: 'Mica-style wallpaper tint with a soft blur and grain.' },
  { id: 'glass', name: 'Liquid Glass', hint: 'Clear liquid refraction over a translucent background.' },
  { id: 'frosted', name: 'Frosted Glass', hint: 'Heavier frost blur over a translucent background.' },
  { id: 'aero', name: 'Aero', hint: 'Glossy Vista-era chrome, modernized.' }
];

const BUILTIN_COLORS: readonly BuiltinColorSet[] = [
  {
    id: 'graphite',
    name: 'Graphite',
    tag: 'Built-in',
    swatches: ['#1b1a19', '#202020', '#746e87', '#ffffff']
  },
  {
    id: 'clay',
    name: 'Claude',
    tag: 'Built-in',
    swatches: ['#262624', '#2b2b28', '#d97757', '#f5f4ee']
  },
  {
    id: 'cupertino',
    name: 'Apple',
    tag: 'Built-in',
    swatches: ['#1e1e22', '#232327', '#0a84ff', '#e6e6ea']
  },
  {
    id: 'dragon',
    name: 'Dragon',
    tag: 'Built-in',
    swatches: ['#181616', '#1d1c19', '#8ba4b0', '#c5c9c5']
  },
  {
    id: 'nightfall',
    name: 'Nightfall',
    tag: 'Built-in',
    swatches: ['#1a1b26', '#1f2335', '#7aa2f7', '#c0caf5']
  },
  {
    id: 'fjord',
    name: 'Fjord',
    tag: 'Built-in',
    swatches: ['#2e3440', '#343b47', '#88c0d0', '#e5e9f0']
  },
  {
    id: 'kiln',
    name: 'Kiln',
    tag: 'Built-in',
    swatches: ['#282828', '#32302f', '#fe8019', '#ebdbb2']
  },
  {
    id: 'harbor',
    name: 'Harbor',
    tag: 'Built-in',
    swatches: ['#162025', '#1b272d', '#6aa9ad', '#d3e0e4']
  },
  {
    id: 'espresso',
    name: 'OLED',
    tag: 'Built-in',
    swatches: ['#000000', '#0b0907', '#c99a6a', '#efe4d2']
  }
];

const COLOR_KEYS: readonly ColorKey[] = [
  'ink', 'canvas', 'pane', 'raised', 'overlay', 'sunken',
  'accent', 'green', 'red', 'warning', 'blue'
];

const COLOR_VARS: Record<ColorKey, string> = {
  ink: '--c-ink',
  canvas: '--c-canvas',
  pane: '--c-pane',
  raised: '--c-raised',
  overlay: '--c-overlay',
  sunken: '--c-sunken',
  accent: '--c-accent',
  green: '--c-accent-green',
  red: '--c-accent-red',
  warning: '--c-accent-warning',
  blue: '--c-accent-blue'
};

const FALLBACK_COLORS: ColorValues = {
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

export function normalizeHex(value: unknown): string | null {
  if (!value) return null;
  const text = String(value).trim();

  if (/^#[0-9a-f]{6}$/i.test(text)) return text.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(text)) {
    const r = text[1] ?? '';
    const g = text[2] ?? '';
    const b = text[3] ?? '';
    return (`#${r}${r}${g}${g}${b}${b}`).toLowerCase();
  }

  let match = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(text);
  if (!match && typeof document !== 'undefined') {
    const context = document.createElement('canvas').getContext('2d');
    if (context) {
      context.fillStyle = '#000000';
      context.fillStyle = text;
      const normalized = String(context.fillStyle);
      if (/^#[0-9a-f]{6}$/i.test(normalized)) return normalized.toLowerCase();
      match = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(normalized);
    }
  }
  if (!match) return null;

  const parts = [match[1] ?? '0', match[2] ?? '0', match[3] ?? '0'];
  return `#${parts
    .map((part) => Math.max(0, Math.min(255, Number(part))).toString(16).padStart(2, '0'))
    .join('')}`;
}

function validateColors(colors: unknown): ColorValues | null {
  if (!colors || typeof colors !== 'object') return null;
  const record = colors as Record<string, unknown>;
  const normalized = {} as ColorValues;

  for (const key of COLOR_KEYS) {
    const value = normalizeHex(record[key]);
    if (!value) return null;
    normalized[key] = value;
  }
  return normalized;
}

function luminance(hex: string): number {
  const value = normalizeHex(hex) ?? '#000000';
  const channels = [1, 3, 5].map((start) => {
    const channel = parseInt(value.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

function modeFor(colors: ColorValues): 'light' | 'dark' {
  return luminance(colors.canvas) > 0.4 ? 'light' : 'dark';
}

function contrastText(color: string): string {
  const value = luminance(color);
  const light = luminance('#f4f4f3');
  const dark = luminance('#141414');
  const onLight = (Math.max(value, light) + 0.05) / (Math.min(value, light) + 0.05);
  const onDark = (Math.max(value, dark) + 0.05) / (Math.min(value, dark) + 0.05);
  return onLight >= onDark ? '#f4f4f3' : '#141414';
}

export function contrastRatio(first: string, second: string): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function slug(value: string): string {
  return String(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'set';
}

function ruleFor(id: string, colors: ColorValues): string {
  const mode = modeFor(colors);
  const shadow = mode === 'light' ? 'rgb(0 0 0 / 0.18)' : 'rgb(0 0 0 / 0.50)';
  const backdrop = mode === 'light' ? 'rgb(0 0 0 / 0.32)' : 'rgb(0 0 0 / 0.58)';
  const declarations = [`color-scheme:${mode}`];

  for (const key of COLOR_KEYS) declarations.push(`${COLOR_VARS[key]}:${colors[key]}`);
  declarations.push(`--c-accent-contrast:${contrastText(colors.accent)}`);
  declarations.push(`--c-shadow-color:${shadow}`);
  declarations.push(`--c-backdrop:${backdrop}`);

  return `[data-colors="${id}"]{${declarations.join(';')}}`;
}

export function createTheme(host: ThemeHost): ThemeApi {
  let state: ThemeState = { skin: 'solid', color: 'graphite', custom: [], motion: 'fluid' };
  let customStyle: ThemeStyle | null = null;
  let draftStyle: ThemeStyle | null = null;

  function findSet(id: string | undefined): BuiltinColorSet | CustomColorSet | null {
    if (!id) return null;
    const builtin = BUILTIN_COLORS.find((set) => set.id === id);
    if (builtin) return builtin;
    return state.custom.find((set) => set.id === id) ?? null;
  }

  function findCustom(id: string): CustomColorSet | null {
    return state.custom.find((set) => set.id === id) ?? null;
  }

  function uniqueId(name: string): string {
    const base = `custom-${slug(name)}`;
    let id = base;
    let suffix = 2;
    while (findSet(id)) {
      id = `${base}-${suffix}`;
      suffix += 1;
    }
    return id;
  }

  type NameCheck = { ok: true; name: string } | { ok: false; error: string };

  function validateName(name: string | undefined, excludeId: string | null): NameCheck {
    const trimmed = String(name ?? '').trim();
    if (!trimmed) return { ok: false, error: 'Give the color set a name.' };
    if (trimmed.length > 60) return { ok: false, error: 'Keep the name under 60 characters.' };

    const lower = trimmed.toLowerCase();
    const all: Array<BuiltinColorSet | CustomColorSet> = [...BUILTIN_COLORS, ...state.custom];
    for (const entry of all) {
      if (entry.id === excludeId) continue;
      if (entry.name.toLowerCase() === lower) {
        return { ok: false, error: 'That name is already in use.' };
      }
    }
    return { ok: true, name: trimmed };
  }

  function ensureStyles(): void {
    if (!customStyle) {
      customStyle = host.createStyle();
      customStyle.id = 'monolith-custom-colors';
      host.head.appendChild(customStyle);
    }
    if (!draftStyle) {
      draftStyle = host.createStyle();
      draftStyle.id = 'monolith-draft-colors';
      host.head.appendChild(draftStyle);
    }
  }

  function buildCustomCss(): void {
    ensureStyles();
    if (!customStyle) return;
    customStyle.textContent = state.custom.map((set) => ruleFor(set.id, set.colors)).join('\n');
  }

  function apply(): void {
    host.root.dataset.skin = state.skin;
    host.root.dataset.colors = state.color;
    host.root.dataset.motion = state.motion;
  }

  function emit(): void {
    host.dispatch('monolith:themechange', { skin: state.skin, color: state.color, motion: state.motion });
  }

  function persist(): void {
    host.persist({
      skin: state.skin,
      color: state.color,
      custom: state.custom.slice(),
      motion: state.motion
    });
  }

  function sanitizeSet(raw: unknown): CustomColorSet | null {
    if (!raw || typeof raw !== 'object') return null;
    const record = raw as Record<string, unknown>;
    const name = String(record.name ?? '').trim();
    const colors = validateColors(record.colors);
    const id = String(record.id ?? '');

    if (!name || !colors) return null;
    if (!/^custom-[a-z0-9-]+$/.test(id)) return null;
    return { id, name, colors };
  }

  function applySaved(raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const record = raw as Record<string, unknown>;

    if (typeof record.skin === 'string' && SKINS.some((skin) => skin.id === record.skin)) {
      state.skin = record.skin as SkinId;
    }

    if (record.motion === 'legacy' || record.motion === 'fluid') {
      state.motion = record.motion;
    }

    if (Array.isArray(record.custom)) {
      const seenIds = new Set<string>();
      const seenNames = new Set<string>();

      for (const entry of record.custom) {
        const set = sanitizeSet(entry);
        if (!set) continue;
        if (seenIds.has(set.id) || seenNames.has(set.name.toLowerCase())) continue;
        seenIds.add(set.id);
        seenNames.add(set.name.toLowerCase());
        state.custom.push(set);
      }
    }

    if (typeof record.color === 'string' && findSet(record.color)) {
      state.color = record.color;
    }
  }

  function readCurrentColors(): ColorValues {
    const styles = host.getComputedStyle();
    const colors = {} as ColorValues;

    for (const key of COLOR_KEYS) {
      colors[key] = normalizeHex(styles.getPropertyValue(COLOR_VARS[key]).trim()) ?? FALLBACK_COLORS[key];
    }
    return colors;
  }

  function setSkin(id: string): boolean {
    const skin = SKINS.find((entry) => entry.id === id);
    if (!skin) return false;

    state.skin = skin.id;
    apply();
    persist();
    emit();
    return true;
  }

  function setColor(id: string): boolean {
    if (!findSet(id)) return false;

    state.color = id;
    apply();
    persist();
    emit();
    return true;
  }

  function setMotion(id: string): boolean {
    if (id !== 'legacy' && id !== 'fluid') return false;

    state.motion = id;
    apply();
    persist();
    emit();
    return true;
  }

  function previewColors(colors: unknown): boolean {
    const normalized = validateColors(colors);
    if (!normalized) return false;

    ensureStyles();
    if (draftStyle) draftStyle.textContent = ruleFor('__draft', normalized);
    host.root.dataset.colors = '__draft';
    return true;
  }

  function cancelPreview(): void {
    if (draftStyle) draftStyle.textContent = '';
    apply();
  }

  function saveColorSet(definition: ColorSetDefinition = {}): ThemeSaveResult {
    const colors = validateColors(definition.colors);
    if (!colors) return { ok: false, error: 'Every color needs a valid hex value.' };

    const custom = definition.id ? findCustom(definition.id) : null;
    if (definition.id && !custom) return { ok: false, error: 'That color set no longer exists.' };

    const nameCheck = validateName(definition.name, custom?.id ?? null);
    if (!nameCheck.ok) return nameCheck;

    const set: CustomColorSet = {
      id: custom ? custom.id : uniqueId(nameCheck.name),
      name: nameCheck.name,
      colors
    };

    if (custom) {
      state.custom[state.custom.indexOf(custom)] = set;
    } else {
      state.custom.push(set);
    }

    if (draftStyle) draftStyle.textContent = '';
    state.color = set.id;
    buildCustomCss();
    apply();
    persist();
    emit();
    return { ok: true, set };
  }

  function deleteColorSet(id: string): boolean {
    const custom = findCustom(id);
    if (!custom) return false;

    state.custom.splice(state.custom.indexOf(custom), 1);
    if (state.color === id) state.color = 'graphite';

    if (draftStyle) draftStyle.textContent = '';
    buildCustomCss();
    apply();
    persist();
    emit();
    return true;
  }

  function getSkins(): Skin[] {
    return SKINS.map((skin) => ({ ...skin }));
  }

  function getColorSets(): ColorSetSummary[] {
    const sets: ColorSetSummary[] = BUILTIN_COLORS.map((set) => ({
      id: set.id,
      name: set.name,
      tag: set.tag,
      swatches: [...set.swatches],
      builtin: true
    }));

    for (const set of state.custom) {
      sets.push({
        id: set.id,
        name: set.name,
        tag: 'Custom',
        swatches: [set.colors.canvas, set.colors.pane, set.colors.accent, set.colors.ink],
        colors: set.colors,
        builtin: false
      });
    }
    return sets;
  }

  function getState(): ThemeState {
    return {
      skin: state.skin,
      color: state.color,
      custom: state.custom.slice(),
      motion: state.motion
    };
  }

  function init(raw: unknown): void {
    state = { skin: 'solid', color: 'graphite', custom: [], motion: 'fluid' };
    applySaved(raw);
    buildCustomCss();
    if (draftStyle) draftStyle.textContent = '';
    apply();
  }

  return {
    init,
    getSkins,
    getColorSets,
    getState,
    setSkin,
    setColor,
    setMotion,
    readCurrentColors,
    previewColors,
    cancelPreview,
    saveColorSet,
    deleteColorSet,
    contrastRatio
  };
}

export function installTheme(): ThemeApi {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last: ThemeState | null = null;

  function write(state: ThemeState): void {
    const api = window.monolithApi;
    if (!api) return;
    void api.set_config_strict('theme', state)
      .catch(() => showToast('Theme could not be saved'));
  }

  const host: ThemeHost = {
    root: document.documentElement,
    head: {
      appendChild(node: ThemeStyle): void {
        document.head.appendChild(node as HTMLStyleElement);
      }
    },
    createStyle(): ThemeStyle {
      return document.createElement('style');
    },
    getComputedStyle(): { getPropertyValue(name: string): string } {
      return window.getComputedStyle(document.documentElement);
    },
    dispatch(type: string, detail: unknown): void {
      window.dispatchEvent(new CustomEvent(type, { detail }));
    },
    persist(state: ThemeState): void {
      last = state;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        write(state);
      }, 250);
    }
  };

  const api = createTheme(host);
  window.MonolithTheme = api;

  window.addEventListener('beforeunload', () => {
    if (!timer || !last) return;
    clearTimeout(timer);
    timer = null;
    write(last);
  });

  return api;
}

declare global {
  interface Window {
    MonolithTheme?: ThemeApi;
  }
}
