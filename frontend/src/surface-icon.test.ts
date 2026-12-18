import { describe, expect, it } from 'vitest';
import { isSvgIconPath } from './surface-icon';

describe('surface icon helpers', () => {
  it('detects svg icon paths case-insensitively', () => {
    expect(isSvgIconPath('icon.svg')).toBe(true);
    expect(isSvgIconPath('assets/ICON.SVG')).toBe(true);
    expect(isSvgIconPath('icon.png')).toBe(false);
    expect(isSvgIconPath('')).toBe(false);
    expect(isSvgIconPath(undefined)).toBe(false);
  });
});
