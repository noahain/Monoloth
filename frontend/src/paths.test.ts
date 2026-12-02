import { describe, expect, it } from 'vitest';
import { isPathUnder, replacePathPrefix } from './paths';

describe('path prefixes', () => {
  it('treats Windows paths case-insensitively and respects boundaries', () => {
    expect(isPathUnder('C:\\repo\\src\\a.ts', 'C:\\repo')).toBe(true);
    expect(isPathUnder('c:\\REPO\\src', 'C:\\repo')).toBe(true);
    expect(isPathUnder('C:\\repository\\a.ts', 'C:\\repo')).toBe(false);
  });

  it('handles POSIX paths', () => {
    expect(isPathUnder('/repo/src/a.ts', '/repo')).toBe(true);
    expect(isPathUnder('/repository/a.ts', '/repo')).toBe(false);
  });

  it('replaces a matching prefix only', () => {
    expect(replacePathPrefix('C:\\repo\\src\\a.ts', 'C:\\repo', 'D:\\new')).toBe('D:\\new\\src\\a.ts');
    expect(replacePathPrefix('C:\\other\\a.ts', 'C:\\repo', 'D:\\new')).toBe('C:\\other\\a.ts');
  });
});
