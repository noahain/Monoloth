import { describe, expect, it } from 'vitest';
import { lerp, remapWindow, springStep } from './motion';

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
