import { describe, expect, it } from 'vitest';
import {
  DirtyTracker, UndoStack, DEFAULT_STYLE, applyStyle, bringForward, bringToFront, bumpElement, createElement,
  createElementFromDrag, createUndoEntry, deleteElements, duplicateElements, elementBounds, elementsInRect,
  hitTestElement, hitTestScene, moveElements, normalizeDocument, pasteElements, rectContainsRect, resizeElements,
  screenToWorld, selectionBounds, sendBackward, sendToBack, syncFrameMembership, worldToScreen, zoomAtPoint,
  type WhiteboardElement, type WhiteboardStyle, type Viewport
} from './whiteboard-model';

const style: WhiteboardStyle = { ...DEFAULT_STYLE };

function rect(id: string, x: number, y: number, width = 100, height = 60): WhiteboardElement {
  return createElement('rectangle', x, y, width, height, style, { id });
}

function frame(id: string, x: number, y: number, width = 400, height = 300): WhiteboardElement {
  return createElement('frame', x, y, width, height, style, { id, name: 'Frame 1' });
}

describe('viewport transforms', () => {
  it('roundtrips screen and world points', () => {
    const viewport: Viewport = { scrollX: 120, scrollY: -40, zoom: 1.5, width: 800, height: 600 };
    const world = screenToWorld({ x: 300, y: 220 }, viewport);
    const screen = worldToScreen(world, viewport);
    expect(screen.x).toBeCloseTo(300);
    expect(screen.y).toBeCloseTo(220);
  });

  it('keeps the world point under the cursor fixed while zooming', () => {
    const viewport: Viewport = { scrollX: 50, scrollY: 80, zoom: 1, width: 800, height: 600 };
    const before = screenToWorld({ x: 400, y: 300 }, viewport);
    const next = zoomAtPoint(viewport, 400, 300, 2);
    const after = screenToWorld({ x: 400, y: 300 }, next);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(next.zoom).toBe(2);
  });

  it('clamps zoom to supported range', () => {
    const viewport: Viewport = { scrollX: 0, scrollY: 0, zoom: 1, width: 800, height: 600 };
    expect(zoomAtPoint(viewport, 0, 0, 100).zoom).toBe(8);
    expect(zoomAtPoint(viewport, 0, 0, 0.001).zoom).toBe(0.1);
  });
});

describe('element creation and bounds', () => {
  it('creates type-specific defaults', () => {
    const sticky = createElement('sticky', 10, 20, 180, 120, style);
    expect(sticky.fillStyle).toBe('solid');
    expect(sticky.backgroundColor).toBe('yellow');
    expect(sticky.text).toBe('');
    const arrow = createElement('arrow', 0, 0, 80, 40, style);
    expect(arrow.points).toEqual([{ x: 0, y: 0 }, { x: 80, y: 40 }]);
    expect(arrow.arrowhead).toBe('arrow');
    const text = createElement('text', 5, 6, 50, 25, style);
    expect(text.fontFamily).toBe('sans');
    expect(text.fontSize).toBe(20);
  });

  it('normalizes drag bounds regardless of direction', () => {
    const shape = createElementFromDrag('rectangle', { x: 100, y: 80 }, { x: 20, y: 10 }, style);
    expect(elementBounds(shape)).toEqual({ x: 20, y: 10, width: 80, height: 70 });
  });

  it('constrains square drags', () => {
    const shape = createElementFromDrag('ellipse', { x: 0, y: 0 }, { x: 120, y: 40 }, style, { constrain: true });
    expect(shape.width).toBe(120);
    expect(shape.height).toBe(120);
  });

});

describe('hit testing and selection', () => {
  it('returns the topmost element under the pointer', () => {
    const bottom = rect('a', 0, 0, 100, 100);
    const top = rect('b', 40, 40, 100, 100);
    expect(hitTestScene([bottom, top], { x: 60, y: 60 })?.id).toBe('b');
    expect(hitTestScene([bottom, top], { x: 10, y: 10 })?.id).toBe('a');
    expect(hitTestScene([bottom, top], { x: 300, y: 300 })).toBeNull();
  });

  it('hit tests ellipses, diamonds, and lines with tolerance', () => {
    const ellipse = createElement('ellipse', 0, 0, 100, 60, style);
    expect(hitTestElement(ellipse, { x: 50, y: 30 })).toBe(true);
    expect(hitTestElement(ellipse, { x: 2, y: 2 })).toBe(false);
    const diamond = createElement('diamond', 0, 0, 100, 100, style);
    expect(hitTestElement(diamond, { x: 50, y: 50 })).toBe(true);
    expect(hitTestElement(diamond, { x: 5, y: 5 })).toBe(false);
    const line = createElement('line', 0, 0, 100, 0, style, { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] });
    expect(hitTestElement(line, { x: 50, y: 5 })).toBe(true);
    expect(hitTestElement(line, { x: 50, y: 30 })).toBe(false);
  });

  it('selects frames only by title bar or border', () => {
    const boardFrame = frame('f1', 100, 100, 400, 300);
    expect(hitTestElement(boardFrame, { x: 300, y: 250 })).toBe(false);
    expect(hitTestElement(boardFrame, { x: 120, y: 95 })).toBe(true);
    expect(hitTestElement(boardFrame, { x: 100, y: 200 })).toBe(true);
  });

  it('selects only frames fully contained in a marquee', () => {
    const boardFrame = frame('f1', 0, 0, 400, 300);
    const shape = rect('a', 20, 20, 50, 50);
    const outside = rect('b', 500, 20, 50, 50);
    expect(elementsInRect([boardFrame, shape, outside], { x: 10, y: 10, width: 40, height: 40 }).map((element) => element.id)).toEqual(['a']);
    const all = { x: -10, y: -10, width: 500, height: 400 };
    expect(rectContainsRect(all, elementBounds(boardFrame))).toBe(true);
    expect(elementsInRect([boardFrame, shape, outside], all).map((element) => element.id)).toEqual(['f1', 'a']);
  });

  it('computes union bounds for a selection', () => {
    const first = rect('a', 0, 0, 50, 50);
    const second = rect('b', 100, 80, 20, 30);
    expect(selectionBounds([first, second], ['a', 'b'])).toEqual({ x: 0, y: 0, width: 120, height: 110 });
  });
});

describe('resizing and moving', () => {
  it('resizes with the opposite edge anchored and clamps to minimum size', () => {
    const shape = rect('a', 100, 100, 100, 80);
    const grown = resizeElements([shape], ['a'], 'se', { x: 260, y: 220 })[0]!;
    expect(elementBounds(grown)).toEqual({ x: 100, y: 100, width: 160, height: 120 });
    expect(grown.version).toBe(shape.version + 1);
    const clamped = resizeElements([shape], ['a'], 'nw', { x: 500, y: 500 })[0]!;
    expect(clamped.width).toBe(2);
    expect(clamped.height).toBe(2);
  });

  it('keeps aspect ratio for images', () => {
    const image = createElement('image', 0, 0, 200, 100, style, { assetId: 'as1', naturalWidth: 200, naturalHeight: 100 });
    const resized = resizeElements([image], [image.id], 'se', { x: 400, y: 110 }, { keepAspect: true })[0]!;
    expect(resized.width).toBe(400);
    expect(resized.height).toBe(200);
  });

  it('scales line points and multi-selection proportionally', () => {
    const line = createElement('line', 0, 0, 100, 50, style, { points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] });
    const resized = resizeElements([line], [line.id], 'se', { x: 200, y: 100 })[0]!;
    expect(resized.points).toEqual([{ x: 0, y: 0 }, { x: 200, y: 100 }]);
    const first = rect('a', 0, 0, 50, 50);
    const second = rect('b', 50, 50, 50, 50);
    const scaled = resizeElements([first, second], ['a', 'b'], 'se', { x: 200, y: 200 });
    expect(elementBounds(scaled[0]!)).toEqual({ x: 0, y: 0, width: 100, height: 100 });
    expect(elementBounds(scaled[1]!)).toEqual({ x: 100, y: 100, width: 100, height: 100 });
  });

  it('moves frame children with the frame', () => {
    const boardFrame = frame('f1', 0, 0, 400, 300);
    const inside = rect('inside', 50, 50, 50, 50);
    const outside = rect('outside', 500, 500, 50, 50);
    const synced = syncFrameMembership([boardFrame, inside, outside]);
    expect(synced[1]!.frameId).toBe('f1');
    expect(synced[2]!.frameId).toBeUndefined();
    const moved = moveElements(synced, ['f1'], 100, 50);
    expect(moved.find((element) => element.id === 'f1')!.x).toBe(100);
    expect(moved.find((element) => element.id === 'inside')!.x).toBe(150);
    expect(moved.find((element) => element.id === 'outside')!.x).toBe(500);
  });

  it('keeps children when deleting a frame and clears membership', () => {
    const synced = syncFrameMembership([frame('f1', 0, 0, 400, 300), rect('inside', 50, 50, 50, 50)]);
    const remaining = deleteElements(synced, ['f1']);
    expect(remaining.map((element) => element.id)).toEqual(['inside']);
    expect(remaining[0]!.frameId).toBeUndefined();
  });
});

describe('z-order and styles', () => {
  it('keeps frames behind other elements while reordering', () => {
    const elements = [frame('f1', 0, 0, 400, 300), rect('a', 0, 0), rect('b', 20, 20), rect('c', 40, 40)];
    expect(bringToFront(elements, ['a']).map((element) => element.id)).toEqual(['f1', 'b', 'c', 'a']);
    expect(sendToBack(elements, ['c']).map((element) => element.id)).toEqual(['f1', 'c', 'a', 'b']);
    expect(bringForward(elements, ['a']).map((element) => element.id)).toEqual(['f1', 'b', 'a', 'c']);
    expect(sendBackward(elements, ['c']).map((element) => element.id)).toEqual(['f1', 'a', 'c', 'b']);
  });

  it('applies style patches only to selected elements and bumps versions', () => {
    const first = rect('a', 0, 0);
    const second = rect('b', 10, 10);
    const styled = applyStyle([first, second], ['a'], { strokeColor: 'red', strokeWidth: 4 });
    expect(styled[0]!.strokeColor).toBe('red');
    expect(styled[0]!.strokeWidth).toBe(4);
    expect(styled[0]!.version).toBe(first.version + 1);
    expect(styled[1]).toEqual(second);
  });
});

describe('undo, duplicate, and clipboard', () => {
  it('creates scoped undo entries and replays undo/redo', () => {
    const first = rect('a', 0, 0);
    const second = rect('b', 100, 100);
    const movedFirst = bumpElement(first, { x: 40 });
    const entry = createUndoEntry([first, second], [movedFirst, second], ['a']);
    expect(createUndoEntry([first], [first], ['a'])).toBeNull();
    const stack = new UndoStack();
    stack.push(entry);
    const undone = stack.undo([movedFirst, second]);
    expect(undone.find((element) => element.id === 'a')!.x).toBe(0);
    expect(undone.find((element) => element.id === 'b')!.x).toBe(100);
    const redone = stack.redo(undone);
    expect(redone.find((element) => element.id === 'a')!.x).toBe(40);
  });

  it('duplicates elements with new ids and offset while preserving frame links', () => {
    const synced = syncFrameMembership([frame('f1', 0, 0, 400, 300), rect('inside', 50, 50, 50, 50)]);
    const duplicated = duplicateElements(synced, ['f1'], 20);
    expect(duplicated.copies).toHaveLength(2);
    const copyFrame = duplicated.copies.find((element) => element.type === 'frame')!;
    const copyChild = duplicated.copies.find((element) => element.type === 'rectangle')!;
    expect(copyFrame.id).not.toBe('f1');
    expect(copyFrame.x).toBe(20);
    expect(copyChild.frameId).toBe(copyFrame.id);
    expect(duplicated.elements).toHaveLength(4);
  });

  it('pastes clipboard elements as fresh copies', () => {
    const source = [rect('a', 0, 0)];
    const pasted = pasteElements(source, source, 24);
    expect(pasted.copies).toHaveLength(1);
    expect(pasted.copies[0]!.id).not.toBe('a');
    expect(pasted.copies[0]!.x).toBe(24);
  });
});

describe('dirty tracker and document normalization', () => {
  it('collects upserts, deletes, and view state into one commit', () => {
    const tracker = new DirtyTracker();
    const shape = rect('a', 0, 0);
    tracker.markUpsert(shape);
    tracker.markDelete('a');
    tracker.markUpsert(shape);
    tracker.markView({ scrollX: 10, scrollY: 20, zoom: 1.5 });
    expect(tracker.hasElementChanges()).toBe(true);
    const commit = tracker.take();
    expect(commit).toEqual({ upsert: [shape], delete: [], appState: { scrollX: 10, scrollY: 20, zoom: 1.5 } });
    expect(tracker.take()).toBeNull();
  });

  it('restores failed commits without discarding newer dirty entries', () => {
    const tracker = new DirtyTracker();
    const original = rect('a', 0, 0);
    const newer = bumpElement(original, { x: 99 });
    const failed = { upsert: [original], delete: [] };
    tracker.markUpsert(newer);
    tracker.restore(failed);
    const commit = tracker.take()!;
    expect(commit.upsert[0]!.x).toBe(99);
  });

  it('normalizes malformed documents and elements with safe defaults', () => {
    const document = normalizeDocument({
      id: 'wb1',
      name: 'Plan',
      elements: [null, { type: 'bogus' }, { type: 'rectangle', x: 5, y: 6, width: -100, height: 40, strokeColor: 'neon', strokeWidth: 99 }],
      assets: [{ id: 'as1', width: 10, height: 20 }],
      appState: { zoom: 100 }
    });
    expect(document.elements).toHaveLength(1);
    const element = document.elements[0]!;
    expect(element.x).toBe(-95);
    expect(element.width).toBe(100);
    expect(element.strokeColor).toBe('ink');
    expect(element.strokeWidth).toBe(4);
    expect(document.assets[0]!.mimeType).toBe('image/png');
    expect(document.appState.zoom).toBe(8);
    expect(document.name).toBe('Plan');
  });
});
