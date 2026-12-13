import { fileDir, loadAssetUrl, resolveLocalMediaPath } from './media';

export const PREVIEW_LINK_MESSAGE = 'monolith-preview-link';

export interface PreviewLinkMessage {
  type: typeof PREVIEW_LINK_MESSAGE;
  href: string;
}

export function isPreviewLinkMessage(data: unknown): data is PreviewLinkMessage {
  if (!data || typeof data !== 'object') return false;
  const record = data as Record<string, unknown>;
  return record.type === PREVIEW_LINK_MESSAGE && typeof record.href === 'string';
}

function normalizePath(path: string): string {
  const absolute = /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('/') || path.startsWith('\\');
  const parts: string[] = [];
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return `${absolute ? '/' : ''}${parts.join('/')}`;
}

export function isPathWithinDir(path: string, dir: string): boolean {
  const normalizedPath = normalizePath(path).toLowerCase();
  const normalizedDir = normalizePath(dir).toLowerCase().replace(/\/+$/, '');
  return normalizedPath === normalizedDir || normalizedPath.startsWith(`${normalizedDir}/`);
}

const LINK_INTERCEPTOR = `
document.addEventListener('click', (event) => {
  const target = event.target;
  const anchor = target instanceof Element ? target.closest('a[href]') : null;
  if (!anchor) return;
  const href = anchor.getAttribute('href');
  if (!href || href.startsWith('#')) return;
  event.preventDefault();
  event.stopPropagation();
  window.parent.postMessage({ type: '${PREVIEW_LINK_MESSAGE}', href }, '*');
}, true);
`;

const PREVIEW_CSP =
  "default-src 'none'; script-src * 'unsafe-inline'; style-src * 'unsafe-inline'; "
  + "img-src * data: blob:; media-src * data: blob:; font-src * data:; "
  + "connect-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'";

const SINGLE_URL_ATTRS: Array<[string, string]> = [
  ['img[src]', 'src'],
  ['script[src]', 'src'],
  ['link[href]', 'href'],
  ['source[src]', 'src'],
  ['video[src]', 'src'],
  ['video[poster]', 'poster'],
  ['audio[src]', 'src']
];

async function assetUrlFor(
  documentPath: string,
  scopeDir: string,
  raw: string,
  cache: Map<string, Promise<string | null>>
): Promise<string | null> {
  const local = resolveLocalMediaPath(documentPath, raw);
  if (!local || !isPathWithinDir(local, scopeDir)) return null;
  let pending = cache.get(local);
  if (!pending) {
    pending = loadAssetUrl(local).catch(() => null);
    cache.set(local, pending);
  }
  return pending;
}

async function rewriteSrcset(
  value: string,
  documentPath: string,
  scopeDir: string,
  cache: Map<string, Promise<string | null>>
): Promise<string> {
  if (value.includes('data:')) return value;
  const candidates = [];
  for (const part of value.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const url = trimmed.split(/\s+/)[0] ?? '';
    const descriptor = trimmed.slice(url.length).trim();
    const asset = await assetUrlFor(documentPath, scopeDir, url, cache);
    candidates.push(asset ? `${asset}${descriptor ? ` ${descriptor}` : ''}` : trimmed);
  }
  return candidates.join(', ');
}

export async function rewriteHtmlResources(
  html: string,
  documentPath: string,
  scopeDir: string = fileDir(documentPath)
): Promise<string> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const cache = new Map<string, Promise<string | null>>();

  const rewrites: Promise<void>[] = [];
  for (const [selector, attribute] of SINGLE_URL_ATTRS) {
    for (const element of Array.from(doc.querySelectorAll(selector))) {
      const raw = element.getAttribute(attribute);
      if (!raw) continue;
      rewrites.push(assetUrlFor(documentPath, scopeDir, raw, cache).then((url) => {
        if (url) element.setAttribute(attribute, url);
      }));
    }
  }

  for (const element of Array.from(doc.querySelectorAll('img[srcset], source[srcset]'))) {
    const raw = element.getAttribute('srcset');
    if (!raw) continue;
    rewrites.push(rewriteSrcset(raw, documentPath, scopeDir, cache).then((next) => {
      element.setAttribute('srcset', next);
    }));
  }

  await Promise.all(rewrites);

  const policy = doc.createElement('meta');
  policy.setAttribute('http-equiv', 'Content-Security-Policy');
  policy.content = PREVIEW_CSP;
  (doc.head ?? doc.documentElement).prepend(policy);

  const interceptor = doc.createElement('script');
  interceptor.textContent = LINK_INTERCEPTOR;
  (doc.body ?? doc.head ?? doc.documentElement).appendChild(interceptor);

  const serialized = doc.documentElement.outerHTML;
  return /^\s*<!doctype/i.test(html) ? `<!DOCTYPE html>\n${serialized}` : serialized;
}
