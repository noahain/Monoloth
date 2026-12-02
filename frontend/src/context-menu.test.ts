import { describe, expect, it } from 'vitest';
import { placeContextMenu } from './context-menu';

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
