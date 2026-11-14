import { describe, expect, it } from 'vitest';
import {
  closeGroupNode,
  groups,
  normalizeSizes,
  removeTab,
  restore,
  serialize,
  splitGroup,
  type GroupNode,
  type Tab
} from './groups';

function tab(id: string): Tab {
  return { id, type: 'terminal', pinned: true };
}

function group(id: string, tabs: Tab[] = []): GroupNode {
  return { kind: 'group', id, activeTab: tabs[0]?.id ?? null, tabs };
}

describe('layout helpers', () => {
  it('normalizes sizes to fractions that sum to one', () => {
    expect(normalizeSizes([0.9, 0.9])).toEqual([0.5, 0.5]);

    const clamped = normalizeSizes([0.05, 0.95]);
    expect(clamped[0]).toBeCloseTo(0.1);
    expect(clamped[1]).toBeCloseTo(0.9);
    expect(clamped.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1);
  });

  it('splits a group and moves the active tab', () => {
    const layout = group('g1', [tab('t1'), tab('t2')]);
    layout.activeTab = 't2';

    const next = splitGroup(layout, 'g1', 'row', true);
    expect(next.kind).toBe('split');

    const all = groups(next);
    expect(all).toHaveLength(2);
    expect(all[0]?.tabs.map((entry) => entry.id)).toEqual(['t1']);
    expect(all[1]?.tabs.map((entry) => entry.id)).toEqual(['t2']);
    expect(new Set(all.map((entry) => entry.id)).size).toBe(all.length);
  });

  it('activates the next tab when the first tab is removed', () => {
    const layout = group('g1', [tab('t1'), tab('t2')]);
    layout.activeTab = 't1';

    removeTab(layout, 't1');
    expect(layout.activeTab).toBe('t2');
  });

  it('activates the previous tab when the active tab is removed', () => {
    const layout = group('g1', [tab('t1'), tab('t2'), tab('t3')]);
    layout.activeTab = 't2';

    removeTab(layout, 't2');
    expect(layout.activeTab).toBe('t1');
    expect(layout.tabs.map((entry) => entry.id)).toEqual(['t1', 't3']);
  });

  it('returns tabs to a neighbour when a group closes', () => {
    const layout = splitGroup(group('g1', [tab('t1')]), 'g1', 'row', false);
    const all = groups(layout);
    const created = all[1];
    expect(created).toBeDefined();
    created?.tabs.push(tab('t2'));
    if (!created) return;

    const next = closeGroupNode(layout, created.id);
    expect(groups(next)).toHaveLength(1);
    expect(groups(next)[0]?.tabs.map((entry) => entry.id)).toEqual(['t1', 't2']);
    expect(new Set(groups(next).map((entry) => entry.id)).size).toBe(groups(next).length);
  });

  it('round-trips a two-group split through serialize and restore', () => {
    const layout = splitGroup(group('g1', [tab('t1')]), 'g1', 'row', false);
    const restored = restore(serialize(layout), (entry) => ({
      ...entry,
      pinned: true,
      surface: null
    }));

    expect(groups(restored)).toHaveLength(2);
    expect(serialize(restored).kind).toBe('split');
  });

  it('never serializes a preview tab', () => {
    const layout = group('g1', [tab('t1'), { ...tab('t2'), pinned: false }]);
    const payload = serialize(layout);
    const ids = payload.kind === 'group' ? payload.tabs.map((entry) => entry.id) : [];

    expect(ids).toEqual(['t1']);
  });
});
