import { describe, expect, it } from 'vitest';
import { appIconLabel, iconNameFromPath, normalizeAppIconSettings } from './app-icon';

describe('app icon settings', () => {
  it('falls back to the default icon for missing or unknown presets', () => {
    expect(normalizeAppIconSettings(null)).toEqual({ selected: 'default', custom: null });
    expect(normalizeAppIconSettings({ selected: 'missing' }))
      .toEqual({ selected: 'default', custom: null });
  });

  it('keeps a valid custom icon selection and falls back when its file is missing', () => {
    const custom = { name: 'My Icon', path: 'C:\\Monoloth\\app-icons\\My Icon.png' };
    expect(normalizeAppIconSettings({ selected: 'custom', custom }))
      .toEqual({ selected: 'custom', custom });
    expect(normalizeAppIconSettings({ selected: 'custom', custom: { name: '', path: '' } }))
      .toEqual({ selected: 'default', custom: null });
  });

  it('keeps a saved custom entry even when a preset is selected', () => {
    const custom = { name: 'Saved', path: '/tmp/saved.png' };
    expect(normalizeAppIconSettings({ selected: 'default', custom }))
      .toEqual({ selected: 'default', custom });
  });

  it('builds readable labels and file names', () => {
    expect(appIconLabel('default')).toBe('Default');
    expect(appIconLabel('night-owl')).toBe('Night Owl');
    expect(iconNameFromPath('C:\\Users\\me\\Icons\\Blue_Orbit.png')).toBe('Blue Orbit');
    expect(iconNameFromPath('.png')).toBe('Custom icon');
  });
});
