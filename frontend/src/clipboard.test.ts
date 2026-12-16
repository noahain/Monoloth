import { describe, expect, it, vi } from 'vitest';
import { copyText, readClipboardText } from './clipboard';
import { show as showToast } from './toast';

vi.mock('./toast', () => ({ show: vi.fn() }));

function mockClipboard(writeText: () => Promise<void>): void {
  vi.stubGlobal('navigator', { clipboard: { writeText } });
}

describe('clipboard', () => {
  it('reads text through the app bridge', async () => {
    const read_clipboard = vi.fn(() => Promise.resolve('pasted'));
    (globalThis as unknown as { window: unknown }).window = {
      monolithApi: { read_clipboard }
    };

    await expect(readClipboardText()).resolves.toBe('pasted');
    expect(read_clipboard).toHaveBeenCalled();
  });

  it('copyText resolves true and toasts the done message', async () => {
    mockClipboard(() => Promise.resolve());

    await expect(copyText('abc', 'Copied')).resolves.toBe(true);
    expect(showToast).toHaveBeenCalledWith('Copied');
  });

  it('copyText stays silent on success without a message', async () => {
    vi.mocked(showToast).mockClear();
    mockClipboard(() => Promise.resolve());

    await expect(copyText('abc')).resolves.toBe(true);
    expect(showToast).not.toHaveBeenCalled();
  });

  it('copyText resolves false and toasts the failure', async () => {
    vi.mocked(showToast).mockClear();
    mockClipboard(() => Promise.reject(new Error('denied')));

    await expect(copyText('abc')).resolves.toBe(false);
    expect(showToast).toHaveBeenCalledWith('Could not copy');
  });
});
