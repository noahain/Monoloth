import { describe, expect, it } from 'vitest';
import { releaseForVersion, shouldShowWhatsNew } from './whats-new';

describe('whats new releases', () => {
  it('returns the curated highlight list for a known version', () => {
    const release = releaseForVersion('3.2.0');
    expect(release?.version).toBe('3.2.0');
    expect(release?.items.length).toBe(5);
    for (const item of release?.items ?? []) {
      expect(item.icon).toMatch(/^i-/);
      expect(item.title.length).toBeGreaterThan(0);
      expect(item.body.length).toBeGreaterThan(0);
      expect(item.title).not.toContain('—');
      expect(item.body).not.toContain('—');
    }
    const copy = (release?.items ?? []).map((item) => `${item.title} ${item.body}`).join(' ');
    expect(copy).toMatch(/extension/i);
    expect(copy).toMatch(/theme/i);
    expect(copy).toMatch(/surface/i);
    expect(copy).toMatch(/local/i);
    expect(copy).toMatch(/managed/i);
    expect(copy).not.toMatch(/storage|checkbox/i);
    expect(copy).not.toMatch(/separator/i);
  });

  it('has curated highlights for 3.3.0', () => {
    const release = releaseForVersion('3.3.0');
    expect(release?.version).toBe('3.3.0');
    expect(release?.items.length).toBe(4);
    for (const item of release?.items ?? []) {
      expect(item.icon).toMatch(/^i-/);
      expect(item.title.length).toBeGreaterThan(0);
      expect(item.body.length).toBeGreaterThan(0);
    }
  });

  it('has curated highlights for 3.4.0', () => {
    const release = releaseForVersion('3.4.0');
    expect(release?.version).toBe('3.4.0');
    expect(release?.items.length).toBe(4);
    for (const item of release?.items ?? []) {
      expect(item.icon).toMatch(/^i-/);
      expect(item.title.length).toBeGreaterThan(0);
      expect(item.body.length).toBeGreaterThan(0);
      expect(item.title).not.toContain('—');
      expect(item.body).not.toContain('—');
    }
  });

  it('has curated highlights for 3.5.0', () => {
    const release = releaseForVersion('3.5.0');
    expect(release?.version).toBe('3.5.0');
    expect(release?.items.length).toBe(4);
    const copy = (release?.items ?? []).map((item) => `${item.title} ${item.body}`).join(' ');
    for (const item of release?.items ?? []) {
      expect(item.icon).toMatch(/^i-/);
      expect(item.title.length).toBeGreaterThan(0);
      expect(item.body.length).toBeGreaterThan(0);
      expect(item.title).not.toMatch(/[—–]/);
      expect(item.body).not.toMatch(/[—–]/);
    }
    expect(copy).toMatch(/WebSocket/i);
    expect(copy).toMatch(/32 MiB/i);
    expect(copy).toMatch(/stop their own/i);
    expect(copy).toMatch(/clipboard/i);
  });

  it('keeps the previous release notes', () => {
    expect(releaseForVersion('3.1.1')?.version).toBe('3.1.1');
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
