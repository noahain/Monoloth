import { describe, expect, it } from 'vitest';
import { moved, reorderWithinGroup } from './workspace';

describe('moved', () => {
  it('moves an item forward using after-removal indexing', () => {
    expect(moved(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('moves an item backward', () => {
    expect(moved(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('keeps the order when the target is the current index', () => {
    expect(moved(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'b', 'c']);
  });

  it('clamps the target into range', () => {
    expect(moved(['a', 'b', 'c'], 0, 99)).toEqual(['b', 'c', 'a']);
    expect(moved(['a', 'b', 'c'], 2, -5)).toEqual(['c', 'a', 'b']);
  });

  it('returns an unchanged copy for an out-of-range source', () => {
    const items = ['a', 'b'];
    const result = moved(items, 9, 0);
    expect(result).toEqual(['a', 'b']);
    expect(result).not.toBe(items);
  });

  it('does not mutate the input', () => {
    const items = ['a', 'b', 'c'];
    moved(items, 0, 2);
    expect(items).toEqual(['a', 'b', 'c']);
  });
});

describe('reorderWithinGroup', () => {
  const items = [
    { id: 'p1', pinned: true },
    { id: 'p2', pinned: true },
    { id: 'u1', pinned: false },
    { id: 'u2', pinned: false }
  ];

  it('reorders pinned workspaces only inside the pinned block', () => {
    expect(reorderWithinGroup(items, 0, 3).map((item) => item.id))
      .toEqual(['p2', 'p1', 'u1', 'u2']);
    expect(reorderWithinGroup(items, 1, 0).map((item) => item.id))
      .toEqual(['p2', 'p1', 'u1', 'u2']);
  });

  it('reorders unpinned workspaces only inside the unpinned block', () => {
    expect(reorderWithinGroup(items, 3, 0).map((item) => item.id))
      .toEqual(['p1', 'p2', 'u2', 'u1']);
    expect(reorderWithinGroup(items, 2, 3).map((item) => item.id))
      .toEqual(['p1', 'p2', 'u2', 'u1']);
  });
});
