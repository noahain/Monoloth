import { describe, expect, it } from 'vitest';
import {
  GRADIENT_MAX_COLORS,
  defaultGradient,
  gradientCss,
  nextGradientPosition,
  normalizeCustomGradients
} from './gradients';

describe('gradient css', () => {
  it('renders a linear gradient with its angle and stops', () => {
    expect(gradientCss({
      name: 'Dusk',
      type: 'linear',
      angle: 135,
      stops: [
        { color: '#0a0a0a', position: 0 },
        { color: '#1a1a2e', position: 100 }
      ]
    })).toBe('linear-gradient(135deg, #0a0a0a 0%, #1a1a2e 100%)');
  });

  it('renders custom stop positions', () => {
    expect(gradientCss({
      name: 'Dusk',
      type: 'linear',
      angle: 90,
      stops: [
        { color: '#000000', position: 20 },
        { color: '#ffffff', position: 80 }
      ]
    })).toBe('linear-gradient(90deg, #000000 20%, #ffffff 80%)');
  });

  it('sorts stops by position before rendering', () => {
    expect(gradientCss({
      name: 'Dusk',
      type: 'linear',
      angle: 0,
      stops: [
        { color: '#ffffff', position: 100 },
        { color: '#000000', position: 0 }
      ]
    })).toBe('linear-gradient(0deg, #000000 0%, #ffffff 100%)');
  });

  it('renders a centered radial gradient and ignores the angle', () => {
    expect(gradientCss({
      name: 'Dusk',
      type: 'radial',
      angle: 12,
      stops: [
        { color: '#1a1a2e', position: 0 },
        { color: '#0a0a0a', position: 100 }
      ]
    })).toBe('radial-gradient(ellipse at center, #1a1a2e 0%, #0a0a0a 100%)');
  });
});

describe('custom gradient normalization', () => {
  it('keeps valid stops, trims the name, and lowercases colors', () => {
    expect(normalizeCustomGradients([{
      name: '  Dusk  ',
      type: 'linear',
      angle: 45,
      stops: [
        { color: '#AABBCC', position: 10 },
        { color: '#DDEEFF', position: 90 }
      ]
    }])).toEqual([{
      name: 'Dusk',
      type: 'linear',
      angle: 45,
      stops: [
        { color: '#aabbcc', position: 10 },
        { color: '#ddeeff', position: 90 }
      ]
    }]);
  });

  it('migrates the legacy colors array to evenly spaced stops', () => {
    const [gradient] = normalizeCustomGradients([{
      type: 'linear',
      angle: 135,
      colors: ['#000000', '#111111', '#222222', '#333333']
    }]);

    expect(gradient).toEqual({
      name: 'Custom 1',
      type: 'linear',
      angle: 135,
      stops: [
        { color: '#000000', position: 0 },
        { color: '#111111', position: 33 },
        { color: '#222222', position: 67 },
        { color: '#333333', position: 100 }
      ]
    });
  });

  it('drops entries with fewer than two valid stops', () => {
    expect(normalizeCustomGradients([
      { type: 'linear', angle: 45, stops: [{ color: '#aabbcc', position: 0 }] },
      {
        type: 'radial',
        angle: 0,
        stops: [
          { color: '#aabbcc', position: 0 },
          { color: 'not-a-color', position: 100 }
        ]
      },
      { type: 'radial', angle: 0, stops: 'nope' }
    ])).toEqual([]);
  });

  it('clamps positions and the angle, and caps the stop count', () => {
    const stops = ['#000000', '#111111', '#222222', '#333333', '#444444', '#555555', '#666666']
      .map((color, index) => ({ color, position: index === 0 ? -20 : 120 + index }));
    const [gradient] = normalizeCustomGradients([{ type: 'linear', angle: 999, stops }]);

    expect(gradient?.angle).toBe(360);
    expect(gradient?.stops).toHaveLength(GRADIENT_MAX_COLORS);
    expect(gradient?.stops[0]?.position).toBe(0);
    expect(gradient?.stops.slice(-1)[0]?.position).toBe(100);
  });

  it('falls back to even positions for stops without one', () => {
    expect(normalizeCustomGradients([{
      type: 'radial',
      stops: [{ color: '#000000' }, { color: '#ffffff', position: 100 }]
    }])).toEqual([{
      name: 'Custom 1',
      type: 'radial',
      angle: 135,
      stops: [
        { color: '#000000', position: 0 },
        { color: '#ffffff', position: 100 }
      ]
    }]);
  });

  it('falls back to Custom N for missing or blank names', () => {
    const gradients = normalizeCustomGradients([
      {
        type: 'linear',
        angle: 0,
        stops: [
          { color: '#000000', position: 0 },
          { color: '#ffffff', position: 100 }
        ]
      },
      {
        name: '   ',
        type: 'radial',
        angle: 0,
        stops: [
          { color: '#000000', position: 0 },
          { color: '#ffffff', position: 100 }
        ]
      }
    ]);

    expect(gradients.map((gradient) => gradient.name)).toEqual(['Custom 1', 'Custom 2']);
  });

  it('rejects a non-array value and unknown types', () => {
    expect(normalizeCustomGradients(null)).toEqual([]);
    expect(normalizeCustomGradients([{
      type: 'conic',
      angle: 0,
      stops: [
        { color: '#000000', position: 0 },
        { color: '#ffffff', position: 100 }
      ]
    }])).toEqual([]);
  });
});

describe('next gradient position', () => {
  it('splits the largest gap', () => {
    expect(nextGradientPosition([
      { color: '#000000', position: 20 },
      { color: '#ffffff', position: 100 }
    ])).toBe(60);
  });

  it('defaults to the midpoint without a usable gap', () => {
    expect(nextGradientPosition([])).toBe(50);
    expect(nextGradientPosition([
      { color: '#000000', position: 50 },
      { color: '#ffffff', position: 50 }
    ])).toBe(50);
  });
});

describe('default gradient', () => {
  it('builds a fresh unnamed linear draft', () => {
    expect(defaultGradient()).toEqual({
      name: '',
      type: 'linear',
      angle: 135,
      stops: [
        { color: '#0a0a0a', position: 0 },
        { color: '#1a1a2e', position: 100 }
      ]
    });
  });
});
