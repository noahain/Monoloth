import { svgIcon } from './icons';
import { show as showToast } from './toast';

export interface CustomAppIcon {
  name: string;
  path: string;
}

export interface AppIconSettings {
  selected: string;
  custom: CustomAppIcon | null;
}

interface AppIconOption {
  id: string;
  label: string;
  url: string;
}

const PRESET_URLS = import.meta.glob('./app-icons/*.png', {
  eager: true,
  query: '?url',
  import: 'default'
}) as Record<string, string>;

const ICON_FILTER = 'Images|*.png;*.jpg;*.jpeg;*.webp;*.bmp';

let state: AppIconSettings = { selected: 'default', custom: null };
let customData: { path: string; dataUrl: string } | null = null;
const presetDataCache = new Map<string, string>();
let initialized = false;
let busy = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function presetIdFromPath(path: string): string {
  return path.replace(/^\.\/app-icons\//, '').replace(/\.png$/i, '');
}

export function appIconLabel(id: string): string {
  if (id === 'default') return 'Default';
  return id
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function iconNameFromPath(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? '';
  const stem = file.replace(/\.[^.]+$/, '');
  const cleaned = stem.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, 60) || 'Custom icon';
}

function presetOptions(): AppIconOption[] {
  const entries = Object.entries(PRESET_URLS).map(([path, url]) => {
    const id = presetIdFromPath(path);
    return { id, label: appIconLabel(id), url: String(url) };
  });
  return entries.sort((first, second) => {
    if (first.id === 'default') return -1;
    if (second.id === 'default') return 1;
    return first.id.localeCompare(second.id);
  });
}

export function normalizeAppIconSettings(raw: unknown): AppIconSettings {
  const record = isRecord(raw) ? raw : {};
  let custom: CustomAppIcon | null = null;
  if (isRecord(record.custom)) {
    const name = typeof record.custom.name === 'string' ? record.custom.name.trim() : '';
    const path = typeof record.custom.path === 'string' ? record.custom.path.trim() : '';
    if (name && path) custom = { name: name.slice(0, 60), path };
  }
  const presetIds = new Set(presetOptions().map((option) => option.id));
  const rawSelected = typeof record.selected === 'string' ? record.selected.trim() : 'default';
  const selected = rawSelected === 'custom'
    ? custom ? 'custom' : 'default'
    : presetIds.has(rawSelected) ? rawSelected : 'default';
  return { selected, custom };
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Could not read icon'));
    reader.readAsDataURL(blob);
  });
}

async function presetDataUrl(id: string): Promise<string> {
  const cached = presetDataCache.get(id);
  if (cached) return cached;
  const option = presetOptions().find((entry) => entry.id === id)
    ?? presetOptions().find((entry) => entry.id === 'default');
  if (!option) throw new Error('Default icon is missing');
  const response = await fetch(option.url);
  if (!response.ok) throw new Error('Could not load icon');
  const dataUrl = await readAsDataUrl(await response.blob());
  presetDataCache.set(option.id, dataUrl);
  return dataUrl;
}

async function customDataUrl(path: string): Promise<string> {
  if (customData?.path === path) return customData.dataUrl;
  if (!window.monolithApi) throw new Error('Monolith API unavailable');
  const result = await window.monolithApi.read_image_as_data_url(path);
  if (!result.success || !result.dataUrl) {
    throw new Error(result.error ?? 'Could not read icon');
  }
  customData = { path, dataUrl: result.dataUrl };
  return result.dataUrl;
}

async function dataUrlFor(target: AppIconSettings): Promise<string> {
  if (target.selected === 'custom' && target.custom) {
    return customDataUrl(target.custom.path);
  }
  return presetDataUrl(target.selected);
}

async function applyIcon(dataUrl: string): Promise<void> {
  if (!window.monolithApi) throw new Error('Monolith API unavailable');
  const result = await window.monolithApi.set_app_icon(dataUrl);
  if (!result.success) throw new Error(result.error ?? 'Could not change app icon');
}

async function saveAppIconSettings(): Promise<void> {
  if (!window.monolithApi) throw new Error('Monolith API unavailable');
  await window.monolithApi.set_config_strict('app_icon', {
    selected: state.selected,
    custom: state.custom
  });
}

function checkBadge(): HTMLElement {
  const badge = document.createElement('span');
  badge.className = 'app-icon-option__check';
  badge.setAttribute('aria-hidden', 'true');
  badge.appendChild(svgIcon('i-check', 'i i--xs'));
  return badge;
}

export function renderAppIconGrid(): void {
  const grid = document.getElementById('app-icon-grid');
  if (!grid) return;
  grid.textContent = '';

  for (const option of presetOptions()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'app-icon-option';
    button.dataset.appIcon = option.id;
    button.setAttribute('aria-pressed', String(state.selected === option.id));
    button.setAttribute('aria-label', `Use ${option.label} icon`);
    const image = document.createElement('img');
    image.className = 'app-icon-option__img';
    image.src = option.url;
    image.alt = '';
    image.draggable = false;
    const label = document.createElement('span');
    label.className = 'app-icon-option__label';
    label.textContent = option.label;
    button.append(image, label);
    if (state.selected === option.id) button.appendChild(checkBadge());
    grid.appendChild(button);
  }

  if (state.custom) {
    const wrap = document.createElement('div');
    wrap.className = 'app-icon-option-wrap';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'app-icon-option';
    button.dataset.appIcon = 'custom';
    const selected = state.selected === 'custom';
    button.setAttribute('aria-pressed', String(selected));
    button.setAttribute('aria-label', `Use ${state.custom.name} icon`);
    const image = document.createElement('img');
    image.className = 'app-icon-option__img';
    image.src = customData?.path === state.custom.path
      ? customData.dataUrl
      : presetOptions().find((option) => option.id === 'default')?.url ?? '';
    image.alt = '';
    image.draggable = false;
    const label = document.createElement('span');
    label.className = 'app-icon-option__label';
    label.textContent = state.custom.name;
    button.append(image, label);
    if (selected) button.appendChild(checkBadge());
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'app-icon-option__remove';
    remove.dataset.removeAppIcon = 'true';
    remove.setAttribute('aria-label', `Remove ${state.custom.name} icon`);
    remove.setAttribute('data-tip', 'Remove custom icon');
    remove.appendChild(svgIcon('i-x', 'i i--xs'));
    wrap.append(button, remove);
    grid.appendChild(wrap);
  }

  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'app-icon-option app-icon-option--add';
  add.dataset.addAppIcon = 'true';
  add.setAttribute('aria-label', 'Add custom icon');
  const addPreview = document.createElement('span');
  addPreview.className = 'app-icon-option__add-preview';
  addPreview.setAttribute('aria-hidden', 'true');
  addPreview.appendChild(svgIcon('i-plus', 'i'));
  const addLabel = document.createElement('span');
  addLabel.className = 'app-icon-option__label';
  addLabel.textContent = 'Add custom';
  add.append(addPreview, addLabel);
  grid.appendChild(add);
  window.MonolothTooltip?.scan(grid);
}

async function chooseIcon(id: string): Promise<void> {
  if (busy) return;
  if (id === 'custom') {
    if (!state.custom || state.selected === 'custom') return;
  } else if (!presetOptions().some((option) => option.id === id) || state.selected === id) {
    return;
  }
  const previous = state;
  const next: AppIconSettings = { ...state, selected: id };
  busy = true;
  try {
    await applyIcon(await dataUrlFor(next));
    state = next;
    renderAppIconGrid();
    await saveAppIconSettings();
  } catch (error) {
    state = previous;
    renderAppIconGrid();
    throw error;
  } finally {
    busy = false;
  }
}

async function addCustomIcon(): Promise<void> {
  if (busy || !window.monolithApi) return;
  const picked = await window.monolithApi.native_pick_file(ICON_FILTER);
  if (!picked.success) {
    if (picked.error) throw new Error(picked.error);
    return;
  }
  if (!picked.path) return;

  const imported = await window.monolithApi.import_app_icon(picked.path);
  if (!imported.success || !imported.path) {
    throw new Error(imported.error ?? 'Could not import icon');
  }
  const path = imported.path;
  const previous = state;
  let applied = false;
  busy = true;
  try {
    const read = await window.monolithApi.read_image_as_data_url(path);
    if (!read.success || !read.dataUrl) throw new Error(read.error ?? 'Could not read icon');
    const entry: CustomAppIcon = { name: iconNameFromPath(path), path };
    const next: AppIconSettings = { selected: 'custom', custom: entry };
    await applyIcon(read.dataUrl);
    applied = true;
    customData = { path, dataUrl: read.dataUrl };
    state = next;
    renderAppIconGrid();
    await saveAppIconSettings();
  } catch (error) {
    if (!applied) {
      state = previous;
      renderAppIconGrid();
      await window.monolithApi.remove_app_icon(path).catch(() => {});
    }
    throw error;
  } finally {
    busy = false;
  }
}

async function removeCustomIcon(): Promise<void> {
  if (busy || !state.custom) return;
  const entry = state.custom;
  const previous = state;
  const next: AppIconSettings = {
    selected: state.selected === 'custom' ? 'default' : state.selected,
    custom: null
  };
  busy = true;
  try {
    if (state.selected === 'custom') {
      await applyIcon(await dataUrlFor(next));
    }
    state = next;
    customData = null;
    renderAppIconGrid();
    await saveAppIconSettings();
    if (window.monolithApi) await window.monolithApi.remove_app_icon(entry.path).catch(() => {});
  } catch (error) {
    state = previous;
    renderAppIconGrid();
    throw error;
  } finally {
    busy = false;
  }
}

export function initAppIconPicker(): void {
  if (initialized) return;
  const grid = document.getElementById('app-icon-grid');
  if (!grid) return;
  initialized = true;
  grid.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest('[data-app-icon-remove]')) {
      void removeCustomIcon().catch(() => showToast('Could not remove app icon'));
      return;
    }
    if (target.closest('[data-add-app-icon]')) {
      void addCustomIcon().catch((error: unknown) => {
        showToast(error instanceof Error ? error.message : String(error));
      });
      return;
    }
    const option = target.closest<HTMLElement>('[data-app-icon]');
    const id = option?.dataset.appIcon;
    if (id) {
      void chooseIcon(id).catch(() => showToast('Could not change app icon'));
    }
  });
  renderAppIconGrid();
}

export async function loadAppIconSettings(): Promise<void> {
  let raw: unknown = null;
  if (window.monolithApi) {
    try {
      raw = await window.monolithApi.get_config('app_icon');
    } catch {
      raw = null;
    }
  }
  state = normalizeAppIconSettings(raw);
  customData = null;
  if (state.custom) {
    try {
      await customDataUrl(state.custom.path);
    } catch {
      state = {
        selected: state.selected === 'custom' ? 'default' : state.selected,
        custom: null
      };
    }
  }
  renderAppIconGrid();
  if (!window.monolithApi) return;
  try {
    await applyIcon(await dataUrlFor(state));
  } catch {
    /* keep the default icon if a stored choice cannot be applied */
  }
}
