import { describe, expect, it } from 'vitest';
import { computeWallpaperGeometry } from './background';

describe('computeWallpaperGeometry', () => {
  it('fills a monitor with a same-aspect wallpaper at the window origin', () => {
    expect(
      computeWallpaperGeometry(
        { size: { width: 1920, height: 1080 }, position: { x: 0, y: 0 }, scaleFactor: 1 },
        { x: 0, y: 0 },
        { width: 1920, height: 1080 }
      )
    ).toEqual({ width: 1920, height: 1080, x: 0, y: 0 });
  });

  it('offsets the wallpaper by the window position inside the monitor', () => {
    expect(
      computeWallpaperGeometry(
        { size: { width: 1920, height: 1080 }, position: { x: 0, y: 0 }, scaleFactor: 1 },
        { x: 100, y: 50 },
        { width: 1920, height: 1080 }
      )
    ).toEqual({ width: 1920, height: 1080, x: -100, y: -50 });
  });

  it('centre-crops a portrait wallpaper to cover the monitor', () => {
    expect(
      computeWallpaperGeometry(
        { size: { width: 1920, height: 1080 }, position: { x: 0, y: 0 }, scaleFactor: 1 },
        { x: 0, y: 0 },
        { width: 1000, height: 1000 }
      )
    ).toEqual({ width: 1920, height: 1920, x: 0, y: -420 });
  });

  it('converts physical monitor and window coordinates to CSS pixels', () => {
    expect(
      computeWallpaperGeometry(
        { size: { width: 3840, height: 2160 }, position: { x: 0, y: 0 }, scaleFactor: 2 },
        { x: 200, y: 100 },
        { width: 1920, height: 1080 }
      )
    ).toEqual({ width: 1920, height: 1080, x: -100, y: -50 });
  });

  it('accounts for a monitor that does not start at the virtual origin', () => {
    expect(
      computeWallpaperGeometry(
        { size: { width: 1920, height: 1080 }, position: { x: 1920, y: 0 }, scaleFactor: 1 },
        { x: 2020, y: 50 },
        { width: 1920, height: 1080 }
      )
    ).toEqual({ width: 1920, height: 1080, x: -100, y: -50 });
  });

  it('falls back to the monitor box when the wallpaper has no size', () => {
    expect(
      computeWallpaperGeometry(
        { size: { width: 1920, height: 1080 }, position: { x: 0, y: 0 }, scaleFactor: 1 },
        { x: 100, y: 50 },
        { width: 0, height: 0 }
      )
    ).toEqual({ width: 1920, height: 1080, x: -100, y: -50 });
  });
});
