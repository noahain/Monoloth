import { describe, expect, it } from 'vitest';
import { moved } from './workspace';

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
