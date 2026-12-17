import { describe, expect, it } from 'vitest';
import {
  filterFontOptions,
  fontNameFromPath,
  fontOptionsFor,
  fontStackFor,
  normalizeFontSettings,
  type CustomFont
} from './fonts';

const custom: CustomFont[] = [
  { id: 'custom-inter', name: 'Inter', path: 'C:\\Monoloth\\fonts\\Inter.ttf' }
];

describe('normalizeFontSettings', () => {
  it('falls back to defaults for missing or unknown selections', () => {
    expect(normalizeFontSettings(null))
      .toEqual({ app: 'default', agent: 'default', terminal: 'default', custom: [] });
    expect(normalizeFontSettings({ app: 'missing', agent: 'custom-gone', terminal: 'gone', custom: [] }))
      .toEqual({ app: 'default', agent: 'default', terminal: 'default', custom: [] });
  });

  it('keeps valid custom fonts and their selections', () => {
    const result = normalizeFontSettings({
      app: 'custom-inter',
      agent: 'mono',
      terminal: 'serif',
      custom: [
        { id: 'custom-inter', name: 'Inter', path: 'C:\\Monoloth\\fonts\\Inter.ttf' }
      ]
    });
    expect(result).toEqual({
      app: 'custom-inter',
      agent: 'mono',
      terminal: 'serif',
      custom: [{ id: 'custom-inter', name: 'Inter', path: 'C:\\Monoloth\\fonts\\Inter.ttf' }]
    });
  });

  it('drops malformed and duplicate custom entries', () => {
    const result = normalizeFontSettings({
      custom: [
        { id: 'custom-one', name: 'One', path: '/fonts/One.ttf' },
        { id: 'custom-one', name: 'Duplicate id', path: '/fonts/Other.ttf' },
        { id: 'custom-two', name: 'Two', path: '/fonts/ONE.TTF' },
        { id: 'bad id', name: 'Bad', path: '/fonts/Bad.ttf' },
        { id: 'custom-three', name: '', path: '/fonts/Empty.ttf' },
        null
      ]
    });
    expect(result.custom).toEqual([{ id: 'custom-one', name: 'One', path: '/fonts/One.ttf' }]);
  });
});

describe('font options', () => {
  it('offers the built-ins plus shared custom fonts with context stacks', () => {
    const appOptions = fontOptionsFor('app', custom);
    const agentOptions = fontOptionsFor('agent', custom);
    const terminalOptions = fontOptionsFor('terminal', custom);
    expect(appOptions.map((option) => option.label)).toEqual([
      'Default', 'Bricolage Grotesk', 'Junicode', 'JetBrains Mono', 'Inter'
    ]);
    expect(agentOptions.map((option) => option.label)).toEqual(appOptions.map((option) => option.label));
    expect(terminalOptions.map((option) => option.label)).toEqual(appOptions.map((option) => option.label));
    expect(appOptions[0]?.stack).toContain('Helvetica Neue');
    expect(agentOptions[0]?.stack).toContain('Cascadia Mono');
    expect(terminalOptions[0]?.stack).toContain('Cascadia Mono');
    expect(appOptions[4]?.stack).toContain('"Monoloth Custom custom-inter"');
    expect(terminalOptions[4]?.stack).toContain('"Monoloth Custom custom-inter"');
  });

  it('filters case-insensitively by label and returns every option for an empty query', () => {
    const options = fontOptionsFor('app', custom);
    expect(filterFontOptions(options, '').length).toBe(options.length);
    expect(filterFontOptions(options, '  INTER ').map((option) => option.label)).toEqual(['Inter']);
    expect(filterFontOptions(options, 'grotesk').map((option) => option.label)).toEqual(['Bricolage Grotesk']);
    expect(filterFontOptions(options, 'nope')).toEqual([]);
  });

  it('falls back to the context default for unknown stacks', () => {
    expect(fontStackFor('missing', 'app', custom)).toContain('Helvetica Neue');
    expect(fontStackFor('missing', 'agent', custom)).toContain('Cascadia Mono');
    expect(fontStackFor('missing', 'terminal', custom)).toContain('Cascadia Mono');
    expect(fontStackFor('custom-inter', 'agent', custom))
      .toContain('"Monoloth Custom custom-inter", "Cascadia Mono"');
    expect(fontStackFor('custom-inter', 'terminal', custom))
      .toContain('"Monoloth Custom custom-inter", "Cascadia Mono"');
  });
});

describe('fontNameFromPath', () => {
  it('builds readable names from Windows and Unix font paths', () => {
    expect(fontNameFromPath('C:\\Users\\me\\Fonts\\MyFont-Bold.ttf')).toBe('MyFont Bold');
    expect(fontNameFromPath('/home/me/fonts/source_serif.otf')).toBe('source serif');
    expect(fontNameFromPath('.ttf')).toBe('Custom font');
  });
});
