import { describe, expect, it } from 'vitest';
import { releaseForVersion, shouldShowWhatsNew } from './whats-new';

describe('whats new releases', () => {
  it('returns the curated highlight list for a known version', () => {
    const release = releaseForVersion('3.1.1');
    expect(release?.version).toBe('3.1.1');
    expect(release?.items.length).toBeGreaterThan(0);
    for (const item of release?.items ?? []) {
      expect(item.icon).toMatch(/^i-/);
      expect(item.title.length).toBeGreaterThan(0);
      expect(item.body.length).toBeGreaterThan(0);
      expect(item.title).not.toContain('—');
      expect(item.body).not.toContain('—');
    }
    const copy = (release?.items ?? []).map((item) => `${item.title} ${item.body}`).join(' ');
    expect(copy).toMatch(/tooltip/i);
    expect(copy).toMatch(/webgl/i);
    expect(copy).toMatch(/file icon/i);
    expect(copy).toMatch(/app icon/i);
    expect(copy).toMatch(/windows 11/i);
    expect(copy).toMatch(/row reveal/i);
    expect(copy).not.toMatch(/separator/i);
  });

  it('keeps the previous release notes', () => {
    expect(releaseForVersion('3.1.0')?.version).toBe('3.1.0');
  });

  it('returns null for versions without curated notes', () => {
    expect(releaseForVersion('3.1.2')).toBeNull();
    expect(releaseForVersion('3.0.8')).toBeNull();
    expect(releaseForVersion('3.0.7')).toBeNull();
    expect(releaseForVersion('')).toBeNull();
  });

  it('shows once when the version differs from the saved version', () => {
    expect(shouldShowWhatsNew('3.1.1', '3.1.0')).toBe(true);
    expect(shouldShowWhatsNew('3.1.1', '')).toBe(true);
    expect(shouldShowWhatsNew('3.1.1', null)).toBe(true);
    expect(shouldShowWhatsNew('3.1.1', '3.1.1')).toBe(false);
    expect(shouldShowWhatsNew('3.1.1', ' 3.1.1 ')).toBe(false);
    expect(shouldShowWhatsNew('3.0.7', '3.0.6')).toBe(false);
    expect(shouldShowWhatsNew('3.0.8', '3.0.7')).toBe(false);
  });
});
