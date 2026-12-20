import { describe, expect, it } from 'vitest';
import { BROWSER_WIDTH_PRESETS, browserWidthPreset, hostForUrl, isBrowserWidthPreset, isHttpUrl, normalizeBrowserInput } from './browser-url';

describe('normalizeBrowserInput', () => {
  it('adds http for localhost, loopback, and explicit ports', () => {
    expect(normalizeBrowserInput('localhost:3000')).toBe('http://localhost:3000/');
    expect(normalizeBrowserInput('127.0.0.1:8080/app')).toBe('http://127.0.0.1:8080/app');
    expect(normalizeBrowserInput(':5173')).toBeNull();
    expect(normalizeBrowserInput('example.com:8443')).toBe('https://example.com:8443/');
  });

  it('adds https for ordinary hosts without a scheme', () => {
    expect(normalizeBrowserInput('example.com/docs')).toBe('https://example.com/docs');
    expect(normalizeBrowserInput('  example.com  ')).toBe('https://example.com/');
  });

  it('keeps explicit http and https URLs', () => {
    expect(normalizeBrowserInput('http://localhost:1420')).toBe('http://localhost:1420/');
    expect(normalizeBrowserInput('https://example.com/a?b=1#c')).toBe('https://example.com/a?b=1#c');
  });

  it('rejects empty and non-http schemes', () => {
    expect(normalizeBrowserInput('')).toBeNull();
    expect(normalizeBrowserInput('javascript:alert(1)')).toBeNull();
    expect(normalizeBrowserInput('data:text/html,hi')).toBeNull();
    expect(normalizeBrowserInput('file:///C:/secret.txt')).toBeNull();
  });
});

describe('isHttpUrl and hostForUrl', () => {
  it('accepts only http and https', () => {
    expect(isHttpUrl('https://example.com')).toBe(true);
    expect(isHttpUrl('http://localhost')).toBe(true);
    expect(isHttpUrl('about:blank')).toBe(false);
    expect(isHttpUrl('javascript:void(0)')).toBe(false);
  });

  it('returns the host or Browser fallback', () => {
    expect(hostForUrl('http://localhost:3000/x')).toBe('localhost:3000');
    expect(hostForUrl('https://example.com/x')).toBe('example.com');
    expect(hostForUrl('about:blank')).toBe('Browser');
    expect(hostForUrl('not a url')).toBe('Browser');
  });
});

describe('browser width presets', () => {
  it('uses one preset list for validation and fallback', () => {
    expect(BROWSER_WIDTH_PRESETS).toEqual(['s', 'm', 'l', 'full']);
    expect(isBrowserWidthPreset('m')).toBe(true);
    expect(isBrowserWidthPreset('huge')).toBe(false);
    expect(browserWidthPreset('l')).toBe('l');
    expect(browserWidthPreset(undefined)).toBe('full');
  });
});
