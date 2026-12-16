import { describe, expect, it } from 'vitest';
import { dragRatio, lerp, nearestCardIndex, nearestSegIndex, remapWindow, segPillRect, sliderRatio, springStep } from './motion';

describe('springStep', () => {
  it('clamps outside the unit range', () => {
    expect(springStep(-1)).toBe(0);
    expect(springStep(0)).toBe(0);
    expect(springStep(1)).toBe(1);
    expect(springStep(2)).toBe(1);
  });

  it('rises monotonically without overshoot', () => {
    const samples = [0.1, 0.3, 0.5, 0.7, 0.9].map((u) => springStep(u));
    for (let i = 1; i < samples.length; i += 1) {
      expect(samples[i] ?? 0).toBeGreaterThan(samples[i - 1] ?? 0);
    }
    expect(Math.max(...samples)).toBeLessThan(1);
  });
});

describe('progress helpers', () => {
  it('lerp interpolates between endpoints', () => {
    expect(lerp(10, 20, 0)).toBe(10);
    expect(lerp(10, 20, 0.25)).toBe(12.5);
    expect(lerp(10, 20, 1)).toBe(20);
  });

  it('remapWindow maps a progress slice onto the unit range', () => {
    expect(remapWindow(0.1, 0.2, 0.4)).toBe(0);
    expect(remapWindow(0.4, 0.2, 0.4)).toBeCloseTo(0.5);
    expect(remapWindow(0.9, 0.2, 0.4)).toBe(1);
  });
});

describe('dragRatio', () => {
  it('maps drag distance onto travel from the start ratio', () => {
    expect(dragRatio(0, 0, 17)).toBe(0);
    expect(dragRatio(0, 8.5, 17)).toBe(0.5);
    expect(dragRatio(1, -8.5, 17)).toBe(0.5);
    expect(dragRatio(0, 17, 17)).toBe(1);
  });

  it('clamps beyond the travel ends', () => {
    expect(dragRatio(0, 100, 17)).toBe(1);
    expect(dragRatio(1, -100, 17)).toBe(0);
  });
});

describe('sliderRatio', () => {
  it('maps a range value onto the unit interval', () => {
    expect(sliderRatio(0, 0, 100)).toBe(0);
    expect(sliderRatio(25, 0, 100)).toBe(0.25);
    expect(sliderRatio(180, 0, 360)).toBe(0.5);
    expect(sliderRatio(100, 0, 100)).toBe(1);
  });

  it('clamps out-of-range values and handles empty ranges', () => {
    expect(sliderRatio(-10, 0, 100)).toBe(0);
    expect(sliderRatio(120, 0, 100)).toBe(1);
    expect(sliderRatio(5, 10, 10)).toBe(0);
  });
});

describe('nearestSegIndex', () => {
  const rects = [
    { left: 0, width: 40 },
    { left: 42, width: 40 },
    { left: 84, width: 40 }
  ];

  it('picks the segment whose centre is closest to x', () => {
    expect(nearestSegIndex(rects, 5)).toBe(0);
    expect(nearestSegIndex(rects, 61)).toBe(1);
    expect(nearestSegIndex(rects, 120)).toBe(2);
  });
});

describe('nearestCardIndex', () => {
  const rects = [
    { left: 0, top: 0, width: 80, height: 60 },
    { left: 88, top: 0, width: 80, height: 60 },
    { left: 0, top: 68, width: 80, height: 60 }
  ];

  it('picks the nearest card by 2D centre distance', () => {
    expect(nearestCardIndex(rects, 10, 20)).toBe(0);
    expect(nearestCardIndex(rects, 150, 30)).toBe(1);
    expect(nearestCardIndex(rects, 20, 120)).toBe(2);
  });
});

describe('segPillRect', () => {
  const rects = [
    { left: 2, width: 60 },
    { left: 64, width: 40 }
  ];

  it('clamps to the first and last segments', () => {
    expect(segPillRect(rects, -10)).toEqual({ left: 2, width: 60 });
    expect(segPillRect(rects, 500)).toEqual({ left: 64, width: 40 });
  });

  it('interpolates between segment centres', () => {
    expect(segPillRect(rects, 32)).toEqual({ left: 2, width: 60 });
    expect(segPillRect(rects, 58)).toEqual({ left: 33, width: 50 });
    expect(segPillRect(rects, 84)).toEqual({ left: 64, width: 40 });
  });
});
