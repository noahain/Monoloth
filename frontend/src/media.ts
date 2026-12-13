import { extOfPath } from './file-icons';
import { joinPath } from './paths';

export type MediaKind = 'image' | 'video' | 'audio';

const IMAGE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'avif', 'tif', 'tiff'
]);

const VIDEO_EXTENSIONS = new Set([
  'mp4', 'm4v', 'webm', 'mov', 'ogv', 'mkv', 'avi'
]);

const AUDIO_EXTENSIONS = new Set([
  'mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wma'
]);

export function mediaKind(path: string): MediaKind | null {
  const ext = extOfPath(path);
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  return null;
}

export function isMarkdownPath(path: string): boolean {
  const ext = extOfPath(path);
  return ext === 'md' || ext === 'markdown';
}

export function isSvgPath(path: string): boolean {
  return extOfPath(path) === 'svg';
}

export function isHtmlPath(path: string): boolean {
  const ext = extOfPath(path);
  return ext === 'html' || ext === 'htm';
}

export function isCsvPath(path: string): boolean {
  const ext = extOfPath(path);
  return ext === 'csv' || ext === 'tsv';
}

export type PreviewKind = 'markdown' | 'svg' | 'html' | 'csv';

export function previewKindForPath(path: string): PreviewKind | null {
  if (isMarkdownPath(path)) return 'markdown';
  if (isSvgPath(path)) return 'svg';
  if (isHtmlPath(path)) return 'html';
  if (isCsvPath(path)) return 'csv';
  return null;
}

export function fileDir(path: string): string {
  const cut = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'));
  if (cut > 0) return path.slice(0, cut);
  return path.startsWith('/') ? '/' : '';
}

export function resolveLocalMediaPath(documentPath: string, source: string): string | null {
  const value = source.trim();
  if (!value || value.startsWith('#') || value.startsWith('//')) return null;
  if (/^[a-zA-Z]:[\\/]/.test(value)) return value;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null;

  const raw = value.split('#')[0]?.split('?')[0] ?? '';
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  if (!decoded) return null;
  if (decoded.startsWith('/') || decoded.startsWith('\\\\')) return decoded;
  const dir = fileDir(documentPath);
  if (!dir) return decoded;
  return joinPath(dir, decoded.replace(/^\.[\\/]/, ''));
}

export function convertFileSrc(path: string): string | null {
  return window.__TAURI__?.core?.convertFileSrc?.(path) ?? null;
}

export function loadAssetUrl(path: string): Promise<string> {
  if (!window.monolithApi) return Promise.reject(new Error('Bridge unavailable'));
  return window.monolithApi.allow_asset_file(path).then((result) => {
    if (!result.success || !result.path) {
      throw new Error(result.error ?? 'Cannot open file');
    }
    const url = convertFileSrc(result.path);
    if (!url) throw new Error('Asset protocol unavailable');
    return url;
  });
}
