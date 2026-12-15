import { describe, expect, it } from 'vitest';
import {
  buildDisplacementPixels,
  circleMap,
  gradSdRoundedRect,
  sdRoundedRect
} from './liquid-glass';

function pixel(data: Uint8ClampedArray, width: number, x: number, y: number): number[] {
  const index = (y * width + x) * 4;
  return [data[index] ?? -1, data[index + 1] ?? -1, data[index + 2] ?? -1, data[index + 3] ?? -1];
}

describe('circleMap', () => {
  it('maps 0 to 0 and 1 to 1', () => {
    expect(circleMap(0)).toBe(0);
    expect(circleMap(1)).toBe(1);
  });

  it('clamps inputs outside the unit range', () => {
    expect(circleMap(-2)).toBe(1);
    expect(circleMap(3)).toBe(1);
  });
});

describe('sdRoundedRect', () => {
  it('is negative inside, zero on the edge, positive outside', () => {
    expect(sdRoundedRect(0, 0, 50, 50, 10)).toBeLessThan(0);
    expect(sdRoundedRect(50, 0, 50, 50, 10)).toBe(0);
    expect(sdRoundedRect(60, 0, 50, 50, 10)).toBeGreaterThan(0);
  });

  it('reports the centre depth of a 100px square', () => {
    expect(sdRoundedRect(0, 0, 50, 50, 10)).toBe(-50);
  });
});

describe('gradSdRoundedRect', () => {
  it('points outward on the right and top edges', () => {
    expect(gradSdRoundedRect(50, 0, 50, 50, 10)).toEqual([1, 0]);
    expect(gradSdRoundedRect(0, -50, 50, 50, 10)).toEqual([0, -1]);
  });
});

describe('buildDisplacementPixels', () => {
  const options = { radius: 10, amount: 20, refractionHeight: 24, depthEffect: 1 };

  it('produces one RGBA pixel per input pixel', () => {
    expect(buildDisplacementPixels(100, 80, options)).toHaveLength(100 * 80 * 4);
  });

  it('leaves the centre neutral with full alpha', () => {
    const data = buildDisplacementPixels(100, 100, options);
    expect(pixel(data, 100, 50, 50)).toEqual([128, 128, 128, 255]);
  });

  it('leaves the interior beyond the refraction band neutral', () => {
    const data = buildDisplacementPixels(100, 100, options);
    expect(pixel(data, 100, 50, 25)).toEqual([128, 128, 128, 255]);
  });

  it('displaces inward at all four edges', () => {
    const data = buildDisplacementPixels(100, 100, options);
    expect(pixel(data, 100, 50, 1)[1]).toBeGreaterThan(128);
    expect(pixel(data, 100, 50, 98)[1]).toBeLessThan(128);
    expect(pixel(data, 100, 1, 50)[0]).toBeGreaterThan(128);
    expect(pixel(data, 100, 98, 50)[0]).toBeLessThan(128);
  });

  it('keeps blue neutral and alpha opaque in the band', () => {
    const data = buildDisplacementPixels(100, 100, options);
    expect(pixel(data, 100, 50, 1)).toEqual(
      expect.arrayContaining([expect.any(Number), expect.any(Number), 128, 255])
    );
  });
});
