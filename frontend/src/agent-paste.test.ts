import { describe, expect, it } from 'vitest';
import { imagePasteSequence } from './agent-paste';

describe('agent image paste', () => {
  it('uses Alt+V for Claude Code on Windows', () => {
    expect(imagePasteSequence('claude', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'))
      .toBe('\x1bv');
  });

  it('uses Ctrl+V for OpenCode on Windows', () => {
    expect(imagePasteSequence('opencode', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'))
      .toBe('\x16');
  });

  it('uses Ctrl+V for Claude Code off Windows', () => {
    expect(imagePasteSequence('claude', 'Mozilla/5.0 (Macintosh; Intel Mac OS X)'))
      .toBe('\x16');
  });
});
