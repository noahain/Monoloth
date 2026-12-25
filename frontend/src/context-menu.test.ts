import { describe, expect, it, vi } from 'vitest';
import { createMenuFusion, placeContextMenu } from './context-menu';

describe('context menu placement', () => {
  it('opens at the cursor when there is room', () => {
    expect(placeContextMenu(100, 100, 268, 300, 1000, 800)).toEqual({ left: 100, top: 100 });
  });

  it('flips above the cursor near the bottom', () => {
    expect(placeContextMenu(900, 700, 268, 300, 1000, 800)).toEqual({ left: 724, top: 400 });
  });

  it('keeps the menu inside the top-left edge', () => {
    expect(placeContextMenu(0, 0, 268, 300, 1000, 800)).toEqual({ left: 8, top: 8 });
  });
});

function fusionElement(): HTMLElement {
  return {
    style: { opacity: '', transition: '' },
    offsetHeight: 32,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 120, height: 32 })
  } as unknown as HTMLElement;
}

describe('menu fusion trigger visibility', () => {
  it('restores the original trigger style only after overlapping fusions release it', () => {
    vi.stubGlobal('window', {
      getComputedStyle: () => ({ borderTopLeftRadius: '10px' }),
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      setTimeout,
      clearTimeout
    });
    const menu = fusionElement();
    const content = fusionElement();
    const trigger = fusionElement();
    trigger.style.opacity = '0.8';
    trigger.style.transition = 'opacity 0.2s';
    const anchor = { left: 0, top: 0, width: 120, height: 32 };
    const first = createMenuFusion({ menu, content, trigger, anchor, menuLeft: 0, menuTop: 0 });
    const second = createMenuFusion({ menu, content, trigger, anchor, menuLeft: 0, menuTop: 0 });
    expect(trigger.style.opacity).toBe('0');
    first.cleanup();
    first.cleanup();
    expect(trigger.style.opacity).toBe('0');
    second.cleanup();
    expect(trigger.style.opacity).toBe('0.8');
    expect(trigger.style.transition).toBe('opacity 0.2s');
    vi.unstubAllGlobals();
  });
});
