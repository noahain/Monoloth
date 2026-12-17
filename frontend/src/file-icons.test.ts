import { describe, expect, it } from 'vitest';
import { activeFileIconStyle, fileIconKey, fileIconNameForPath } from './file-icons';

describe('file icon mapping', () => {
  it('gives every archive family its own mark', () => {
    expect(fileIconKey('release.zip', '.zip')).toBe('zip');
    expect(fileIconKey('release.tar', '.tar')).toBe('tar');
    expect(fileIconKey('release.gz', '.gz')).toBe('gz');
    expect(fileIconKey('release.7z', '.7z')).toBe('7z');
    expect(fileIconKey('release.rar', '.rar')).toBe('rar');
    expect(fileIconKey('release.tgz', '.tgz')).toBe('tar');
    expect(fileIconKey('release.xz', '.xz')).toBe('gz');
  });

  it('falls back to the generic file mark for unknown extensions', () => {
    expect(fileIconNameForPath('C:\\repo\\notes.unknown', 'color')).toBe('i-file');
  });

  it('keeps the color and mono marks tied to the selected style', () => {
    expect(fileIconNameForPath('C:\\repo\\a.ts', 'color')).toBe('i-file-ts-color');
    expect(fileIconNameForPath('C:\\repo\\a.ts', 'mono')).toBe('i-file-ts-mono');
    expect(fileIconNameForPath('C:\\repo\\a.zip', 'color')).toBe('i-file-zip');
    expect(fileIconNameForPath('C:\\repo\\a.zip', 'off')).toBe('i-file');
  });

  it('uses the music note for audio formats', () => {
    expect(fileIconKey('song.mp3', '.mp3')).toBe('audio');
    expect(fileIconKey('sound.flac', '.flac')).toBe('audio');
    expect(fileIconNameForPath('C:\\repo\\song.opus', 'color')).toBe('i-file-audio');
  });

  it('matches special file names before extensions', () => {
    expect(fileIconKey('readme.md', '.md')).toBe('md');
    expect(fileIconKey('.env', '')).toBe('config');
    expect(fileIconKey('.env.local', '.local')).toBe('config');
  });

  it('defaults to colored file icons when no setting is loaded', () => {
    expect(activeFileIconStyle()).toBe('color');
  });
});
