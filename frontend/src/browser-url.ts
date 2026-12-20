export const BROWSER_WIDTH_PRESETS = ['s', 'm', 'l', 'full'] as const;
export type BrowserWidthPreset = (typeof BROWSER_WIDTH_PRESETS)[number];

export function isBrowserWidthPreset(value: unknown): value is BrowserWidthPreset {
  return typeof value === 'string' && (BROWSER_WIDTH_PRESETS as readonly string[]).includes(value);
}

export function browserWidthPreset(value: unknown): BrowserWidthPreset {
  return isBrowserWidthPreset(value) ? value : 'full';
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function normalizeBrowserInput(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  const loopback = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$)/i.test(value);
  const explicitPort = /^[^/\s:]+:\d+(\/|$)/.test(value);
  if (loopback || explicitPort) {
    const candidate = `${loopback ? 'http' : 'https'}://${value}`;
    return isHttpUrl(candidate) ? new URL(candidate).href : null;
  }
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(value)) {
    return isHttpUrl(value) ? new URL(value).href : null;
  }
  const candidate = `https://${value}`;
  return isHttpUrl(candidate) ? new URL(candidate).href : null;
}

export function hostForUrl(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'Browser';
    return url.host || 'Browser';
  } catch {
    return 'Browser';
  }
}
