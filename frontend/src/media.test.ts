import { describe, expect, it } from 'vitest';
import { isMarkdownPath, isSvgPath, mediaKind, resolveLocalMediaPath } from './media';

describe('media classification', () => {
  it('recognises image, video, and audio extensions case-insensitively', () => {
    expect(mediaKind('shot.PNG')).toBe('image');
    expect(mediaKind('clip.webm')).toBe('video');
    expect(mediaKind('song.MP3')).toBe('audio');
    expect(mediaKind('notes.md')).toBeNull();
  });

  it('keeps SVG and markdown in the editor path', () => {
    expect(mediaKind('icon.svg')).toBeNull();
    expect(isSvgPath('icon.svg')).toBe(true);
    expect(isMarkdownPath('README.md')).toBe(true);
  });
});

describe('markdown local media resolution', () => {
  it('resolves relative paths against the document folder', () => {
    expect(resolveLocalMediaPath('C:\\repo\\docs\\readme.md', './img/a.png'))
      .toBe('C:\\repo\\docs\\img\\a.png');
    expect(resolveLocalMediaPath('/repo/docs/readme.md', 'img/a.png'))
      .toBe('/repo/docs/img/a.png');
  });

  it('strips query strings and fragments before resolving', () => {
    expect(resolveLocalMediaPath('/repo/readme.md', 'img/a.png?raw=1#view'))
      .toBe('/repo/img/a.png');
  });

  it('keeps literal percent signs in file names', () => {
    expect(resolveLocalMediaPath('/repo/readme.md', 'img/100%.png'))
      .toBe('/repo/img/100%.png');
  });

  it('leaves remote, absolute, and anchor sources alone', () => {
    expect(resolveLocalMediaPath('/repo/readme.md', 'https://x.dev/a.png')).toBeNull();
    expect(resolveLocalMediaPath('/repo/readme.md', '#section')).toBeNull();
    expect(resolveLocalMediaPath('/repo/readme.md', '/abs/a.png')).toBe('/abs/a.png');
    expect(resolveLocalMediaPath('C:\\repo\\readme.md', 'D:\\pics\\a.png')).toBe('D:\\pics\\a.png');
  });
});
