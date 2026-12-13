import { describe, expect, it } from 'vitest';
import { isPathWithinDir, isPreviewLinkMessage, PREVIEW_LINK_MESSAGE } from './html-preview';

describe('isPreviewLinkMessage', () => {
  it('accepts the preview link message shape', () => {
    expect(isPreviewLinkMessage({ type: PREVIEW_LINK_MESSAGE, href: 'other.html' })).toBe(true);
  });

  it('rejects other messages', () => {
    expect(isPreviewLinkMessage(null)).toBe(false);
    expect(isPreviewLinkMessage('monolith-preview-link')).toBe(false);
    expect(isPreviewLinkMessage({ type: 'other', href: 'x.html' })).toBe(false);
    expect(isPreviewLinkMessage({ type: PREVIEW_LINK_MESSAGE, href: 42 })).toBe(false);
    expect(isPreviewLinkMessage({ type: PREVIEW_LINK_MESSAGE })).toBe(false);
  });
});

describe('isPathWithinDir', () => {
  it('accepts files under the directory, case-insensitively', () => {
    expect(isPathWithinDir('C:\\repo\\site\\a.css', 'c:\\repo\\site')).toBe(true);
    expect(isPathWithinDir('/repo/site/img/x.png', '/repo/site/')).toBe(true);
    expect(isPathWithinDir('/repo/site', '/repo/site')).toBe(true);
  });

  it('rejects files outside the directory', () => {
    expect(isPathWithinDir('C:\\Users\\x\\.ssh\\id_rsa', 'C:\\repo\\site')).toBe(false);
    expect(isPathWithinDir('/repo/site2/a.css', '/repo/site')).toBe(false);
    expect(isPathWithinDir('/repo/site/../secret.txt', '/repo/site')).toBe(false);
    expect(isPathWithinDir('D:\\other\\a.css', 'C:\\repo')).toBe(false);
  });

  it('accepts .. segments that stay inside the directory', () => {
    expect(isPathWithinDir('/repo/site/sub/../a.css', '/repo/site')).toBe(true);
  });
});
