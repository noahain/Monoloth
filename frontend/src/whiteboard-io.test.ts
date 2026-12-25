import { describe, expect, it } from 'vitest';
import { DEFAULT_STYLE, createElement } from './whiteboard-model';
import { buildSvg, escapeXml, exportTargets, imageFitSize, sanitizeFileName, type SvgPalette } from './whiteboard-io';

const palette: SvgPalette = {
  canvas: 'rgb(20, 20, 20)',
  swatches: {
    ink: 'rgb(240, 240, 240)', muted: 'rgb(120, 120, 120)', accent: 'rgb(130, 120, 180)', red: 'rgb(200, 100, 100)',
    orange: 'rgb(210, 160, 90)', yellow: 'rgb(220, 200, 110)', green: 'rgb(130, 170, 130)', blue: 'rgb(130, 160, 190)',
    violet: 'rgb(150, 130, 190)', pink: 'rgb(210, 130, 170)'
  },
  fills: {
    ink: 'rgba(240, 240, 240, 0.1)', muted: 'rgba(240, 240, 240, 0.06)', accent: 'rgba(130, 120, 180, 0.22)', red: 'rgba(200, 100, 100, 0.22)',
    orange: 'rgba(210, 160, 90, 0.22)', yellow: 'rgba(220, 200, 110, 0.26)', green: 'rgba(130, 170, 130, 0.22)', blue: 'rgba(130, 160, 190, 0.22)',
    violet: 'rgba(150, 130, 190, 0.22)', pink: 'rgba(210, 130, 170, 0.22)'
  },
  fontHand: 'Segoe Print, cursive',
  fontSans: 'Helvetica, sans-serif',
  fontMono: 'Consolas, monospace',
  frameLabel: 'rgb(200, 200, 200)',
  frameLine: 'rgb(90, 90, 90)'
};

describe('export helpers', () => {
  it('sanitizes file names and keeps an extension once', () => {
    expect(sanitizeFileName('My: Plan / v2?', 'png')).toBe('My Plan v2.png');
    expect(sanitizeFileName('  ...  ', '.svg')).toBe('Untitled board.svg');
    expect(sanitizeFileName('diagram.PNG', 'png')).toBe('diagram.PNG');
  });

  it('escapes XML special characters', () => {
    expect(escapeXml(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&apos;');
  });

  it('prefers the selection when exporting', () => {
    const first = createElement('rectangle', 0, 0, 50, 50, DEFAULT_STYLE, { id: 'a' });
    const second = createElement('rectangle', 60, 0, 50, 50, DEFAULT_STYLE, { id: 'b' });
    expect(exportTargets([first, second], ['b']).map((element) => element.id)).toEqual(['b']);
    expect(exportTargets([first, second], [])).toHaveLength(2);
    expect(exportTargets([first, second], ['missing'])).toHaveLength(2);
  });

  it('fits pasted images inside a maximum side', () => {
    expect(imageFitSize(1920, 1080)).toEqual({ width: 480, height: 270 });
    expect(imageFitSize(100, 50)).toEqual({ width: 100, height: 50 });
  });

});

describe('SVG export', () => {
  it('returns null for an empty scene', () => {
    expect(buildSvg([], { palette })).toBeNull();
  });

  it('renders shapes, text with escaping, and image data', () => {
    const rectangle = createElement('rectangle', 10, 20, 100, 60, DEFAULT_STYLE, { id: 'r1', strokeColor: 'blue', backgroundColor: 'yellow' });
    const text = createElement('text', 30, 40, 120, 25, DEFAULT_STYLE, { id: 't1', text: 'A < B & "C"', fontSize: 20 });
    const image = createElement('image', 200, 20, 80, 40, DEFAULT_STYLE, { id: 'i1', assetId: 'as1', naturalWidth: 400, naturalHeight: 200 });
    const svg = buildSvg([rectangle, text, image], {
      palette,
      assets: new Map([['as1', { mimeType: 'image/png', dataBase64: 'QUJD' }]])
    });
    expect(svg).not.toBeNull();
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('fill="rgb(20, 20, 20)"');
    expect(svg).toContain('<path ');
    expect(svg).toContain('A &lt; B &amp; &quot;C&quot;');
    expect(svg).toContain('href="data:image/png;base64,QUJD"');
  });

  it('renders lines, arrows, freedraw, stickies, and frames', () => {
    const line = createElement('line', 0, 0, 100, 0, DEFAULT_STYLE, { id: 'l1', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] });
    const arrow = createElement('arrow', 0, 50, 100, 0, DEFAULT_STYLE, { id: 'a1', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], arrowhead: 'triangle' });
    const pen = createElement('freedraw', 0, 80, 40, 20, DEFAULT_STYLE, { id: 'f1', points: [{ x: 0, y: 0 }, { x: 20, y: 10 }, { x: 40, y: 20 }] });
    const sticky = createElement('sticky', 150, 0, 180, 120, DEFAULT_STYLE, { id: 's1', text: 'Remember this' });
    const boardFrame = createElement('frame', 0, 150, 300, 200, DEFAULT_STYLE, { id: 'fr1', name: 'Flow' });
    const svg = buildSvg([line, arrow, pen, sticky, boardFrame], { palette })!;
    expect(svg).toContain('<polygon');
    expect(svg).toContain('fill="none"');
    expect(svg).toContain('Remember this');
    expect(svg).toContain('stroke-dasharray="6 4"');
    expect(svg).toContain('>Flow</text>');
  });
});
