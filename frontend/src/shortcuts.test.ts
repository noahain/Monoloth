import { afterEach, describe, expect, it } from 'vitest';
import {
  ACTIONS,
  GROUP_ORDER,
  applyOverrides,
  binding,
  canonical,
  conflictFor,
  matches,
  setOverride
} from './shortcuts';

function event(init: Partial<KeyboardEvent>): KeyboardEvent {
  return { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, key: '', ...init } as KeyboardEvent;
}

describe('shortcut registry', () => {
  afterEach(() => applyOverrides({}));

  it('matches modifiers exactly', () => {
    expect(matches(event({ ctrlKey: true, key: 'p' }), 'palette')).toBe(true);
    expect(matches(event({ ctrlKey: true, shiftKey: true, key: 'P' }), 'palette')).toBe(false);
    expect(matches(event({ ctrlKey: true, shiftKey: true, key: 'T' }), 'new_terminal_tab')).toBe(true);
  });

  it('normalizes punctuation and canonical order', () => {
    expect(canonical('shift+ctrl+t')).toBe('Ctrl+Shift+T');
    expect(canonical('ctrl+,')).toBe('Ctrl+Comma');
    expect(matches(event({ ctrlKey: true, key: ',' }), 'settings')).toBe(true);
  });

  it('applies overrides and reports conflicts', () => {
    setOverride('palette', 'Ctrl+Shift+P');
    expect(binding('palette')).toBe('Ctrl+Shift+P');
    expect(conflictFor('Ctrl+Shift+P', 'palette')).toBeNull();
    expect(conflictFor('Ctrl+Shift+T', 'palette')).toBe('new_terminal_tab');
  });

  it('drops unknown ids from stored overrides', () => {
    applyOverrides({ palette: 'Ctrl+Shift+P', nope: 'Ctrl+Z', settings: 4 });
    expect(binding('palette')).toBe('Ctrl+Shift+P');
    expect(binding('settings')).toBe('Ctrl+,');
  });

  it('assigns every action to a known group', () => {
    for (const action of ACTIONS) expect(GROUP_ORDER).toContain(action.group);
  });
});
