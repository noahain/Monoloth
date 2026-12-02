import { describe, expect, it } from 'vitest';
import { baseName, joinPath, parseBranch, parsePorcelain } from './sidebar';

describe('sidebar path helpers', () => {
  it('joins POSIX and Windows roots without doubling separators', () => {
    expect(joinPath('C:\\repo\\', 'src\\a.ts')).toBe('C:\\repo\\src\\a.ts');
    expect(joinPath('/repo/', 'src/a.ts')).toBe('/repo/src/a.ts');
    expect(joinPath('/repo', '/abs/a.ts')).toBe('/abs/a.ts');
  });

  it('returns the basename for both separators', () => {
    expect(baseName('C:\\repo\\src\\a.ts')).toBe('a.ts');
    expect(baseName('/repo/src')).toBe('src');
  });
});

describe('sidebar git parsing', () => {
  it('reads branch, ahead, and behind', () => {
    expect(parseBranch('## main...origin/main [ahead 2, behind 1]\n M a.ts')).toEqual({
      branch: 'main',
      ahead: 2,
      behind: 1
    });
  });

  it('parses porcelain rows including renames', () => {
    expect(parsePorcelain(' M src/a.ts\nA  src/b.ts\nR  old.ts -> new.ts\n')).toEqual([
      { x: ' ', y: 'M', path: 'src/a.ts' },
      { x: 'A', y: ' ', path: 'src/b.ts' },
      { x: 'R', y: ' ', path: 'new.ts' }
    ]);
  });

  it('ignores the branch header when status runs with -b', () => {
    expect(parsePorcelain('## beta...origin/beta [ahead 1]\n M src/a.ts\n?? src/b.ts\n')).toEqual([
      { x: ' ', y: 'M', path: 'src/a.ts' },
      { x: '?', y: '?', path: 'src/b.ts' }
    ]);
  });
});
