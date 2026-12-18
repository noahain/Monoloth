import { extensionAssetUrl } from './extension-bridge';
import type { ExtensionInfo } from './tauri-bridge';
import type { ExtensionTheme, SkinId } from './theme';

const SKIN_NAMES: Record<SkinId, string> = {
  solid: 'Solid',
  transparent: 'Transparent',
  acrylic: 'Acrylic',
  glass: 'Liquid Glass',
  frosted: 'Frosted Glass',
  aero: 'Aero'
};

const PERMISSION_LABELS: Record<string, string> = {
  storage: 'Saves its own data',
  'workspace:read': 'Sees the current workspace name and folder',
  'local-service': 'Connects to local services you approve',
  'launch-service': 'Starts approved local agents'
};

let items: ExtensionInfo[] = [];
let safeMode = false;

function isSkinId(value: string | undefined): value is SkinId {
  return value === 'solid'
    || value === 'transparent'
    || value === 'acrylic'
    || value === 'glass'
    || value === 'frosted'
    || value === 'aero';
}

export function skinDisplayName(id: string | undefined): string {
  return isSkinId(id) ? SKIN_NAMES[id] : SKIN_NAMES.solid;
}

export function extensionThemeHint(info: ExtensionInfo): string {
  const description = info.description?.trim();
  if (description) return description;
  const author = info.author?.trim();
  if (author) return `By ${author}`;
  return `Extends ${skinDisplayName(info.extends)}`;
}

export function toExtensionTheme(info: ExtensionInfo): ExtensionTheme | null {
  if (info.type !== 'theme' || !info.enabled || info.error) return null;
  return {
    id: info.id,
    name: info.name,
    hint: extensionThemeHint(info),
    base: isSkinId(info.extends) ? info.extends : 'solid',
    stylesheetUrl: extensionAssetUrl(info.assetBase, info.entry, info.version)
  };
}

export function themeListFor(source: ExtensionInfo[], safe: boolean): ExtensionTheme[] {
  if (safe) return [];
  return source
    .map(toExtensionTheme)
    .filter((theme): theme is ExtensionTheme => theme !== null);
}

export function permissionLabels(permissions: string[]): string[] {
  return permissions.map((permission) => PERMISSION_LABELS[permission] ?? permission);
}

export function extensionItems(): ExtensionInfo[] {
  return items.slice();
}

export function extensionSafeMode(): boolean {
  return safeMode;
}

export function findExtension(id: string): ExtensionInfo | null {
  return items.find((item) => item.id === id) ?? null;
}

export function extensionThemes(): ExtensionTheme[] {
  return themeListFor(items, safeMode);
}

export type SurfaceState = 'ok' | 'missing' | 'disabled' | 'error' | 'safe-mode' | 'wrong-type';

export interface SurfaceResolution {
  info: ExtensionInfo | null;
  state: SurfaceState;
  usable: boolean;
}

export function surfaceListFor(source: ExtensionInfo[], safe: boolean): ExtensionInfo[] {
  if (safe) return [];
  return source.filter((item) =>
    item.type === 'surface'
    && item.enabled
    && !item.error
    && Boolean(item.assetBase)
  );
}

export function surfaceStateFor(
  source: ExtensionInfo[],
  id: string | undefined,
  safe: boolean
): SurfaceResolution {
  const info = id ? source.find((item) => item.id === id) ?? null : null;
  if (safe) return { info, state: 'safe-mode', usable: false };
  if (!info) return { info: null, state: 'missing', usable: false };
  if (info.type !== 'surface') return { info, state: 'wrong-type', usable: false };
  if (info.error) return { info, state: 'error', usable: false };
  if (!info.enabled) return { info, state: 'disabled', usable: false };
  if (!info.assetBase) return { info, state: 'error', usable: false };
  return { info, state: 'ok', usable: true };
}

export function enabledSurfaceExtensions(): ExtensionInfo[] {
  return surfaceListFor(items, safeMode);
}

export function surfaceExtensionState(id: string | undefined): SurfaceResolution {
  return surfaceStateFor(items, id, safeMode);
}

export function surfaceEntryUrl(info: ExtensionInfo): string {
  return info.assetBase ? extensionAssetUrl(info.assetBase, info.entry, info.version) : '';
}

export function surfaceIconUrl(info: ExtensionInfo | null): string | null {
  if (!info?.assetBase || !info.icon) return null;
  return extensionAssetUrl(info.assetBase, info.icon, info.version);
}

function syncTheme(): void {
  window.MonolithTheme?.setExtensionThemes(extensionThemes());
  window.dispatchEvent(new CustomEvent('monolith:extensionschange'));
}

async function loadState(): Promise<boolean> {
  const result = await window.monolithApi.list_extensions();
  if (!result.success) return false;
  items = result.items;
  safeMode = result.safeMode;
  return true;
}

export async function initExtensions(): Promise<void> {
  await loadState();
}

export async function refreshExtensions(): Promise<boolean> {
  const ok = await loadState();
  if (ok) syncTheme();
  return ok;
}
