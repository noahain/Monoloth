import { describe, expect, it, vi } from 'vitest';
import { readClipboardText } from './clipboard';

describe('clipboard', () => {
  it('reads text through the app bridge', async () => {
    const read_clipboard = vi.fn(() => Promise.resolve('pasted'));
    (globalThis as unknown as { window: unknown }).window = {
      monolithApi: { read_clipboard }
    };

    await expect(readClipboardText()).resolves.toBe('pasted');
    expect(read_clipboard).toHaveBeenCalled();
  });
});
