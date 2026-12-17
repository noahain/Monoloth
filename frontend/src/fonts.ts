export type FontContext = 'app' | 'agent' | 'terminal';

export interface CustomFont {
  id: string;
  name: string;
  path: string;
}

export interface FontSettings {
  app: string;
  agent: string;
  terminal: string;
  custom: CustomFont[];
}

export interface FontOption {
  value: string;
  label: string;
  stack: string;
  custom?: CustomFont;
}

const SANS_STACK = "'Helvetica Neue', 'TeX Gyre Heros', Helvetica, Arial, sans-serif";
const DISPLAY_STACK = "'Bricolage Grotesk', 'Helvetica Neue', 'TeX Gyre Heros', Helvetica, Arial, sans-serif";
const SERIF_STACK = "'Junicode', Georgia, serif";
const MONO_STACK = "'JetBrains Mono', monospace";
const AGENT_DEFAULT_STACK =
  '"Cascadia Mono", "Consolas", "Segoe UI Emoji", "Lucida Console", "Courier New", monospace';

const BUILTIN_FONTS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'default', label: 'Default' },
  { value: 'display', label: 'Bricolage Grotesk' },
  { value: 'serif', label: 'Junicode' },
  { value: 'mono', label: 'JetBrains Mono' }
];

const BUILTIN_VALUES = new Set(BUILTIN_FONTS.map((font) => font.value));

let settings: FontSettings = { app: 'default', agent: 'default', terminal: 'default', custom: [] };
const loadedFaces = new Map<string, FontFace>();
let loadPromise: Promise<void> | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function customFontFamily(id: string): string {
  return `Monoloth Custom ${id}`;
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'font';
}

function uniqueCustomFontId(name: string, existing: CustomFont[]): string {
  const base = `custom-${slug(name)}`;
  let id = base;
  let suffix = 2;
  while (existing.some((entry) => entry.id === id)) {
    id = `${base}-${suffix}`;
    suffix += 1;
  }
  return id;
}

export function fontNameFromPath(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? '';
  const stem = file.replace(/\.[^.]+$/, '');
  const cleaned = stem.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, 60) || 'Custom font';
}

export function normalizeFontSettings(raw: unknown): FontSettings {
  const record = isRecord(raw) ? raw : {};
  const custom: CustomFont[] = [];
  const seenIds = new Set<string>();
  const seenPaths = new Set<string>();

  if (Array.isArray(record.custom)) {
    for (const entry of record.custom) {
      if (!isRecord(entry)) continue;
      const id = typeof entry.id === 'string' ? entry.id.trim() : '';
      const name = typeof entry.name === 'string' ? entry.name.trim() : '';
      const path = typeof entry.path === 'string' ? entry.path.trim() : '';
      if (!/^custom-[a-z0-9-]+$/.test(id) || !name || !path) continue;
      const pathKey = path.toLowerCase();
      if (seenIds.has(id) || seenPaths.has(pathKey)) continue;
      seenIds.add(id);
      seenPaths.add(pathKey);
      custom.push({ id, name: name.slice(0, 60), path });
    }
  }

  const validValues = new Set<string>([...BUILTIN_VALUES, ...custom.map((entry) => entry.id)]);
  const rawRecord = record as Record<string, unknown>;
  const app = typeof rawRecord.app === 'string' && validValues.has(rawRecord.app)
    ? rawRecord.app
    : 'default';
  const agent = typeof rawRecord.agent === 'string' && validValues.has(rawRecord.agent)
    ? rawRecord.agent
    : 'default';
  const terminal = typeof rawRecord.terminal === 'string' && validValues.has(rawRecord.terminal)
    ? rawRecord.terminal
    : 'default';

  return { app, agent, terminal, custom };
}

export function fontStackFor(value: string, context: FontContext, custom: CustomFont[]): string {
  if (value === 'display') return DISPLAY_STACK;
  if (value === 'serif') return SERIF_STACK;
  if (value === 'mono') return MONO_STACK;

  const fallback = context === 'app' ? SANS_STACK : AGENT_DEFAULT_STACK;
  if (value === 'default') return fallback;

  const customEntry = custom.find((entry) => entry.id === value);
  if (!customEntry) return fallback;
  return `"${customFontFamily(customEntry.id)}", ${fallback}`;
}

export function fontOptionsFor(context: FontContext, custom: CustomFont[] = settings.custom): FontOption[] {
  const builtin = BUILTIN_FONTS.map((font) => ({
    value: font.value,
    label: font.label,
    stack: fontStackFor(font.value, context, custom)
  }));
  const customOptions = custom.map((entry) => ({
    value: entry.id,
    label: entry.name,
    stack: fontStackFor(entry.id, context, custom),
    custom: entry
  }));
  return [...builtin, ...customOptions];
}

export function filterFontOptions(options: FontOption[], query: string): FontOption[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...options];
  return options.filter((option) => option.label.toLowerCase().includes(needle));
}

export function currentFontSettings(): FontSettings {
  return {
    app: settings.app,
    agent: settings.agent,
    terminal: settings.terminal,
    custom: settings.custom.map((entry) => ({ ...entry }))
  };
}

export function fontFamilyFor(context: FontContext): string {
  return fontStackFor(settings[context], context, settings.custom);
}

export function agentFontFamily(): string {
  return fontFamilyFor('agent');
}

export function terminalFontFamily(): string {
  return fontFamilyFor('terminal');
}

function notifyFontsChanged(): void {
  window.dispatchEvent(new CustomEvent('monolith:fontchange'));
}

function applyAppFont(): void {
  const root = document.documentElement;
  if (settings.app === 'default') {
    root.style.removeProperty('--font-sans');
    root.style.removeProperty('--font-display');
    return;
  }
  const stack = fontStackFor(settings.app, 'app', settings.custom);
  root.style.setProperty('--font-sans', stack);
  root.style.setProperty('--font-display', stack);
}

async function loadCustomFontFace(entry: CustomFont): Promise<void> {
  if (loadedFaces.has(entry.id)) return;
  if (!window.monolithApi) throw new Error('Monolith API unavailable');
  if (typeof FontFace === 'undefined' || !document.fonts) {
    throw new Error('Font loading is not supported');
  }
  const result = await window.monolithApi.read_font_as_data_url(entry.path);
  if (!result.success || !result.dataUrl) {
    throw new Error(result.error ?? 'Could not read font');
  }
  const face = new FontFace(customFontFamily(entry.id), result.dataUrl);
  await face.load();
  document.fonts.add(face);
  loadedFaces.set(entry.id, face);
}

async function saveFontSettings(): Promise<void> {
  if (!window.monolithApi) throw new Error('Monolith API unavailable');
  await window.monolithApi.set_config_strict('fonts', settings);
}

export function loadFontSettings(): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    let raw: unknown = null;
    if (window.monolithApi) {
      try {
        raw = await window.monolithApi.get_config('fonts');
      } catch {
        raw = null;
      }
    }
    const normalized = normalizeFontSettings(raw);
    const available: CustomFont[] = [];
    for (const entry of normalized.custom) {
      try {
        await loadCustomFontFace(entry);
        available.push(entry);
      } catch {
        /* a moved or invalid custom font is skipped until re-imported */
      }
    }
    settings = { ...normalized, custom: available };
    applyAppFont();
    notifyFontsChanged();
  })();
  return loadPromise;
}

export async function selectFont(context: FontContext, value: string): Promise<void> {
  if (!fontOptionsFor(context).some((option) => option.value === value)) return;
  settings = context === 'app'
    ? { ...settings, app: value }
    : context === 'agent'
      ? { ...settings, agent: value }
      : { ...settings, terminal: value };
  if (context === 'app') applyAppFont();
  notifyFontsChanged();
  await saveFontSettings();
}

export async function importCustomFont(context: FontContext): Promise<CustomFont | null> {
  if (!window.monolithApi) throw new Error('Monolith API unavailable');
  const picked = await window.monolithApi.native_pick_file('Fonts|*.ttf;*.otf;*.woff;*.woff2');
  if (!picked.success) {
    if (picked.error) throw new Error(picked.error);
    return null;
  }
  if (!picked.path) return null;

  const imported = await window.monolithApi.import_font(picked.path);
  if (!imported.success || !imported.path) {
    throw new Error(imported.error ?? 'Could not import font');
  }
  const path = imported.path;
  const name = fontNameFromPath(path);
  const entry: CustomFont = {
    id: uniqueCustomFontId(name, settings.custom),
    name,
    path
  };

  try {
    await loadCustomFontFace(entry);
  } catch (error) {
    await window.monolithApi.remove_font(path).catch(() => {});
    throw error;
  }

  settings = context === 'app'
    ? { ...settings, app: entry.id, custom: [...settings.custom, entry] }
    : context === 'agent'
      ? { ...settings, agent: entry.id, custom: [...settings.custom, entry] }
      : { ...settings, terminal: entry.id, custom: [...settings.custom, entry] };
  if (context === 'app') applyAppFont();
  notifyFontsChanged();
  await saveFontSettings();
  return entry;
}

export async function removeCustomFont(id: string): Promise<void> {
  const entry = settings.custom.find((item) => item.id === id);
  if (!entry) return;
  const face = loadedFaces.get(id);
  if (face) {
    document.fonts.delete(face);
    loadedFaces.delete(id);
  }
  settings = {
    ...settings,
    app: settings.app === id ? 'default' : settings.app,
    agent: settings.agent === id ? 'default' : settings.agent,
    terminal: settings.terminal === id ? 'default' : settings.terminal,
    custom: settings.custom.filter((item) => item.id !== id)
  };
  applyAppFont();
  notifyFontsChanged();
  await saveFontSettings();
  if (window.monolithApi) {
    await window.monolithApi.remove_font(entry.path).catch(() => {});
  }
}
