import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  baseName,
  canMoveInto,
  canPasteInto,
  collectIgnoredNames,
  joinPath,
  parseBranch,
  parsePorcelain,
  withoutRecentRoot
} from './sidebar';

describe('sidebar drag targets', () => {
  it('moves a file into a different folder', () => {
    expect(canMoveInto('C:\\repo\\a.ts', false, 'C:\\repo\\src')).toBe(true);
  });

  it('refuses a file dropped into its own folder', () => {
    expect(canMoveInto('C:\\repo\\a.ts', false, 'C:\\repo')).toBe(false);
  });

  it('refuses a folder into itself or a descendant', () => {
    expect(canMoveInto('C:\\repo\\src', true, 'C:\\repo\\src')).toBe(false);
    expect(canMoveInto('C:\\repo\\src', true, 'C:\\repo\\src\\nested')).toBe(false);
  });

  it('allows a folder into a sibling folder', () => {
    expect(canMoveInto('C:\\repo\\src', true, 'C:\\repo\\docs')).toBe(true);
  });
});

describe('sidebar clipboard paste targets', () => {
  it('allows copying a file into its own folder (auto-rename duplicate)', () => {
    expect(canPasteInto({ path: 'C:\\repo\\a.txt', isDir: false, mode: 'copy' }, 'C:\\repo')).toBe(true);
  });

  it('refuses copying a folder into itself or a descendant', () => {
    const folder = { path: 'C:\\repo\\src', isDir: true, mode: 'copy' as const };
    expect(canPasteInto(folder, 'C:\\repo\\src')).toBe(false);
    expect(canPasteInto(folder, 'C:\\repo\\src\\inner')).toBe(false);
    expect(canPasteInto(folder, 'C:\\repo')).toBe(true);
    expect(canPasteInto(folder, 'C:\\other')).toBe(true);
  });

  it('refuses cutting into the same folder, allows cutting elsewhere', () => {
    const file = { path: 'C:\\repo\\a.txt', isDir: false, mode: 'cut' as const };
    expect(canPasteInto(file, 'C:\\repo')).toBe(false);
    expect(canPasteInto(file, 'C:\\repo\\sub')).toBe(true);
    const folder = { path: 'C:\\repo\\src', isDir: true, mode: 'cut' as const };
    expect(canPasteInto(folder, 'C:\\repo\\src\\inner')).toBe(false);
  });
});

describe('sidebar ignored files', () => {
  it('retries ignore checks after a transient git failure', async () => {
    let calls = 0;
    const runGit = async () => {
      calls += 1;
      if (calls === 1) {
        return { code: 128, stdout: '', stderr: 'fatal: unable to read .gitignore' };
      }
      return { code: 0, stdout: 'ignored.txt\n', stderr: '' };
    };
    const workspaceId = 'w-ignore-transient';
    const first = await collectIgnoredNames(workspaceId, 'C:\\repo', ['ignored.txt'], runGit);
    const second = await collectIgnoredNames(workspaceId, 'C:\\repo', ['ignored.txt'], runGit);
    expect([...first]).toEqual([]);
    expect([...second]).toEqual(['ignored.txt']);
  });
});

describe('sidebar recent directories', () => {
  it('removes only the matching recent root', () => {
    expect(withoutRecentRoot(['C:\\Repo', 'D:\\Work', 'c:\\REPO'], 'C:\\repo'))
      .toEqual(['D:\\Work']);
    expect(withoutRecentRoot(['C:\\Repo'], 'D:\\Work')).toEqual(['C:\\Repo']);
  });
});

describe('sidebar view entrance animation', () => {
  const css = readFileSync(new URL('../shell.css', import.meta.url), 'utf8');

  it('uses row reveals instead of a container animation for view switches', () => {
    expect(css).not.toMatch(/\.sidebar__view\s*\{[^}]*animation:/);
    expect(css).not.toContain('sidebar-view-in');
  });
});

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
