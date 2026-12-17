import { describe, expect, it } from 'vitest';
import { terminalClipboardAction, webglEnabledFor } from './terminal';

describe('terminal webgl settings', () => {
  it('defaults both terminal and agent tabs to WebGL on', () => {
    expect(webglEnabledFor('terminal', undefined, undefined)).toBe(true);
    expect(webglEnabledFor('agent', undefined, undefined)).toBe(true);
  });

  it('keeps terminal and agent WebGL settings independent', () => {
    expect(webglEnabledFor('terminal', false, true)).toBe(false);
    expect(webglEnabledFor('agent', false, true)).toBe(true);
    expect(webglEnabledFor('terminal', true, false)).toBe(true);
    expect(webglEnabledFor('agent', true, false)).toBe(false);
  });
});

describe('terminal clipboard keys', () => {
  function keyEvent(key: string, overrides: Partial<KeyboardEvent> = {}): Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'> {
    return { key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...overrides };
  }

  it('copies selected text on Ctrl+C but leaves Ctrl+C as interrupt when nothing is selected', () => {
    const event = keyEvent('c', { ctrlKey: true });
    expect(terminalClipboardAction(event, true)).toBe('copy');
    expect(terminalClipboardAction(event, false)).toBe('pass');
    expect(terminalClipboardAction(keyEvent('C', { ctrlKey: true, shiftKey: true }), false)).toBe('consume');
  });

  it('keeps Ctrl+C as interrupt on macOS while Cmd+C copies', () => {
    expect(terminalClipboardAction(keyEvent('c', { ctrlKey: true }), true, true)).toBe('pass');
    expect(terminalClipboardAction(keyEvent('c', { metaKey: true }), true, true)).toBe('copy');
    expect(terminalClipboardAction(keyEvent('c', { metaKey: true }), false, true)).toBe('consume');
  });

  it('keeps paste shortcuts working', () => {
    expect(terminalClipboardAction(keyEvent('v', { ctrlKey: true }), false)).toBe('paste');
    expect(terminalClipboardAction(keyEvent('v', { metaKey: true }), false)).toBe('paste');
    expect(terminalClipboardAction(keyEvent('Insert', { shiftKey: true }), false)).toBe('paste');
    expect(terminalClipboardAction(keyEvent('c'), false)).toBe('pass');
  });
});
