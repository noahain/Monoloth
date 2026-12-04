import { describe, expect, it } from 'vitest';
import { fitScale, formatZoom, nextZoomLevel, zoomScale } from './media-zoom';

describe('media fit scale', () => {
  it('scales large media down to the pane', () => {
    expect(fitScale(4000, 2000, 1000, 800)).toBe(0.25);
  });

  it('never upscales small media', () => {
    expect(fitScale(100, 100, 1000, 800)).toBe(1);
  });
});

describe('media zoom stepping', () => {
  it('steps up from Fit to the next actual-size level', () => {
    expect(nextZoomLevel(null, 42, 1)).toBe(50);
    expect(nextZoomLevel(null, 100, 1)).toBe(125);
  });

  it('steps down from Fit to the previous level', () => {
    expect(nextZoomLevel(null, 42, -1)).toBe(25);
    expect(nextZoomLevel(null, 8, -1)).toBeNull();
  });

  it('steps through actual-size levels', () => {
    expect(nextZoomLevel(200, 42, 1)).toBe(300);
    expect(nextZoomLevel(200, 42, -1)).toBe(150);
    expect(nextZoomLevel(400, 42, 1)).toBeNull();
    expect(nextZoomLevel(10, 42, -1)).toBeNull();
  });

  it('formats Fit and percentages', () => {
    expect(formatZoom(null)).toBe('Fit');
    expect(formatZoom(150)).toBe('150%');
    expect(zoomScale(null, 0.42)).toBe(0.42);
    expect(zoomScale(200, 0.42)).toBe(2);
  });
});
