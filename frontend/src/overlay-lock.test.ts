import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acquireOverlay, isOverlayOpen, overlayCoversRect, overlayFullyCoversRect } from './overlay-lock';

let events: boolean[] = [];
const originalWindow = globalThis.window;

beforeEach(() => {
  events = [];
  (globalThis as { window?: unknown }).window = {
    dispatchEvent: (event: Event) => {
      events.push(Boolean((event as CustomEvent<{ open: boolean }>).detail?.open));
      return true;
    }
  };
});

afterEach(() => {
  (globalThis as { window?: unknown }).window = originalWindow;
  while (isOverlayOpen()) acquireOverlay()();
});

describe('overlay lock', () => {
  it('stays open until every holder releases', () => {
    const releaseFirst = acquireOverlay();
    const releaseSecond = acquireOverlay();
    expect(isOverlayOpen()).toBe(true);
    releaseFirst();
    expect(isOverlayOpen()).toBe(true);
    releaseSecond();
    expect(isOverlayOpen()).toBe(false);
    expect(events).toEqual([true, true, true, false]);
  });

  it('only covers rects that overlap rect-bound overlays', () => {
    const rect = { left: 100, top: 100, right: 300, bottom: 300, width: 200, height: 200 } as DOMRect;
    const releaseMenu = acquireOverlay(() => ({
      left: 400, top: 0, right: 600, bottom: 500, width: 200, height: 500
    }) as DOMRect);
    expect(overlayCoversRect(rect)).toBe(false);
    releaseMenu();
    const releaseFull = acquireOverlay();
    expect(overlayCoversRect(rect)).toBe(true);
    releaseFull();
    const releaseOverlapping = acquireOverlay(() => ({
      left: 250, top: 250, right: 450, bottom: 450, width: 200, height: 200
    }) as DOMRect);
    expect(overlayCoversRect(rect)).toBe(true);
    releaseOverlapping();
  });

  it('distinguishes partial overlaps from overlays covering the whole rect', () => {
    const rect = { left: 100, top: 100, right: 300, bottom: 300, width: 200, height: 200 } as DOMRect;
    const releaseMenu = acquireOverlay(() => ({
      left: 250, top: 250, right: 450, bottom: 450, width: 200, height: 200
    }) as DOMRect);
    expect(overlayCoversRect(rect)).toBe(true);
    expect(overlayFullyCoversRect(rect)).toBe(false);
    releaseMenu();
    const releaseDialog = acquireOverlay(() => ({
      left: 0, top: 0, right: 1280, bottom: 800, width: 1280, height: 800
    }) as DOMRect);
    expect(overlayFullyCoversRect(rect)).toBe(true);
    releaseDialog();
  });

  it('treats repeated release of one token as a no-op', () => {
    const release = acquireOverlay();
    release();
    release();
    expect(isOverlayOpen()).toBe(false);
    expect(events).toEqual([true, false]);
  });
});
