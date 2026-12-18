import { describe, expect, it } from 'vitest';
import { installExtensionSurfaces } from './extension-surface';
import { surfaces } from './surfaces';
import {
  closeGroupNode,
  dropEmptyGroup,
  flattenSplits,
  groups,
  insertTabIntoSplit,
  moveTabTo,
  normalizeSizes,
  removeTab,
  restore,
  serialize,
  splitGroup,
  splitGroupWithTab,
  type GroupNode,
  type LayoutNode,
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

  it('drops a split group once it has no tabs', () => {
    const layout = splitGroup(group('g1', [tab('t1')]), 'g1', 'row', false);
    const created = groups(layout)[1];
    expect(created).toBeDefined();
    if (!created) return;
    created.tabs = [];
    created.activeTab = null;

    const next = dropEmptyGroup(layout, created.id);
    expect(next).not.toBeNull();
    if (!next) return;
    expect(groups(next)).toHaveLength(1);
    expect(groups(next)[0]?.id).toBe('g1');
  });

  it('keeps a group that still has tabs', () => {
    const layout = splitGroup(group('g1', [tab('t1')]), 'g1', 'row', false);

    expect(dropEmptyGroup(layout, 'g1')).toBeNull();
  });

  it('keeps the last group open even when it has no tabs', () => {
    expect(dropEmptyGroup(group('g1'), 'g1')).toBeNull();
  });

  it('drops empty panes when restoring a split', () => {
    const restored = restore({
      kind: 'split',
      id: 's1',
      dir: 'row',
      sizes: [0.5, 0.5],
      children: [
        { kind: 'group', id: 'g1', activeTab: 't1', tabs: [{ id: 't1', type: 'terminal', pinned: true }] },
        { kind: 'group', id: 'g2', activeTab: null, tabs: [] }
      ]
    }, (entry) => ({ ...entry, pinned: true, surface: null }));

    expect(restored.kind).toBe('group');
    expect(groups(restored).map((group) => group.id)).toEqual(['g1']);
  });

  it('round-trips a two-group split through serialize and restore', () => {
    const layout = splitGroup(group('g1', [tab('t1')]), 'g1', 'row', false);
    const created = groups(layout)[1];
    created?.tabs.push(tab('t2'));
    if (created) created.activeTab = 't2';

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

  it('serializes extension tabs with their extension id and title', () => {
    installExtensionSurfaces();
    const layout = group('g1', [{
      id: 't1',
      type: 'extension',
      extensionId: 'demo.field-notes',
      title: 'Field Notes',
      pinned: true
    }]);
    const payload = serialize(layout);

    expect(payload.kind === 'group' ? payload.tabs[0] : null).toMatchObject({
      id: 't1',
      type: 'extension',
      extensionId: 'demo.field-notes',
      title: 'Field Notes',
      pinned: true
    });
  });

  it('restores extension tabs even when the pack is no longer available', () => {
    installExtensionSurfaces();
    const restored = restore({
      kind: 'group',
      id: 'g1',
      activeTab: 't1',
      tabs: [{
        id: 't1',
        type: 'extension',
        extensionId: 'demo.removed',
        title: 'Old Notes',
        pinned: true
      }]
    }, (entry) => ({ ...entry, pinned: true, surface: null }));
    const tab = groups(restored)[0]?.tabs[0];

    expect(tab).toMatchObject({ type: 'extension', extensionId: 'demo.removed', title: 'Old Notes' });
    expect(surfaces.get('extension')?.title(tab ?? { id: 't1', type: 'extension' })).toBe('Old Notes');
  });

  it('reorders tabs within a group', () => {
    const layout = group('g1', [tab('t1'), tab('t2'), tab('t3')]);

    expect(moveTabTo(layout, 'g1', 'g1', 't1', 2)).toBe(true);
    expect(layout.tabs.map((entry) => entry.id)).toEqual(['t2', 't3', 't1']);
  });

  it('moves a tab backwards within its group', () => {
    const layout = group('g1', [tab('t1'), tab('t2'), tab('t3')]);

    moveTabTo(layout, 'g1', 'g1', 't3', 0);
    expect(layout.tabs.map((entry) => entry.id)).toEqual(['t3', 't1', 't2']);
  });

  it('keeps a tab at its own slot when dropped there', () => {
    const layout = group('g1', [tab('t1'), tab('t2'), tab('t3')]);

    moveTabTo(layout, 'g1', 'g1', 't1', 0);
    expect(layout.tabs.map((entry) => entry.id)).toEqual(['t1', 't2', 't3']);
    expect(layout.activeTab).toBe('t1');
  });

  it('inserts a tab at the shown slot in another group', () => {
    const layout = splitGroup(group('g1', [tab('t1'), tab('t2')]), 'g1', 'row', false);
    const target = groups(layout)[1];
    expect(target).toBeDefined();
    if (!target) return;
    target.tabs.push(tab('t3'));

    expect(moveTabTo(layout, 'g1', target.id, 't1', 1)).toBe(true);
    expect(groups(layout)[0]?.tabs.map((entry) => entry.id)).toEqual(['t2']);
    expect(target.tabs.map((entry) => entry.id)).toEqual(['t3', 't1']);
    expect(target.activeTab).toBe('t1');
  });

  it('splits a tab out before or after the drop target', () => {
    const before = splitGroupWithTab(group('g1', [tab('t1'), tab('t2')]), 'g1', 'row', true, 't2');
    expect(groups(before).map((entry) => entry.tabs.map((item) => item.id)))
      .toEqual([['t2'], ['t1']]);

    const after = splitGroupWithTab(group('g1', [tab('t1'), tab('t2')]), 'g1', 'row', false, 't2');
    expect(groups(after).map((entry) => entry.tabs.map((item) => item.id)))
      .toEqual([['t1'], ['t2']]);
    expect(after.kind === 'split' ? after.dir : null).toBe('row');
  });

  it('keeps a lone tab in its own group instead of splitting it out', () => {
    const layout = group('g1', [tab('t1')]);

    expect(splitGroupWithTab(layout, 'g1', 'row', true, 't1')).toBe(layout);
  });

  it('takes the tab out of its old group when it splits another', () => {
    const layout = splitGroup(group('g1', [tab('t1'), tab('t2')]), 'g1', 'row', false);
    const target = groups(layout)[1];
    if (!target) return;
    target.tabs.push(tab('t3'));

    const next = splitGroupWithTab(layout, target.id, 'column', false, 't2');
    const all = groups(next);
    expect(all).toHaveLength(3);
    expect(all[0]?.tabs.map((entry) => entry.id)).toEqual(['t1']);
    expect(all[1]?.tabs.map((entry) => entry.id)).toEqual(['t3']);
    expect(all[2]?.tabs.map((entry) => entry.id)).toEqual(['t2']);
  });

  it('inserts a dragged tab at the sash and equalises the split', () => {
    const layout = splitGroup(group('g1', [tab('t1'), tab('t2')]), 'g1', 'row', false);
    const right = groups(layout)[1];
    if (!right || layout.kind !== 'split') return;
    right.tabs.push(tab('t3'));

    const next = insertTabIntoSplit(layout, layout.id, 0, 't2');
    const all = groups(next);
    expect(all.map((entry) => entry.tabs.map((item) => item.id)))
      .toEqual([['t1'], ['t2'], ['t3']]);
    if (next.kind !== 'split') return;
    expect(next.sizes).toHaveLength(3);
    for (const size of next.sizes) expect(size).toBeCloseTo(1 / 3);
  });

  it('equalises only the panes beside the sash and keeps the rest', () => {
    const layout: LayoutNode = {
      kind: 'split',
      id: 's1',
      dir: 'row',
      sizes: [0.2, 0.3, 0.5],
      children: [
        group('g1', [tab('t1'), tab('t2')]),
        group('g2', [tab('t3')]),
        group('g3', [tab('t4')])
      ]
    };

    const next = insertTabIntoSplit(layout, 's1', 1, 't2');
    if (next.kind !== 'split') return;

    expect(next.children.map((child) => (child.kind === 'group' ? child.tabs.map((entry) => entry.id) : [])))
      .toEqual([['t1'], ['t3'], ['t2'], ['t4']]);
    expect(next.sizes[0]).toBeCloseTo(0.2);
    expect(next.sizes[1]).toBeCloseTo(0.8 / 3);
    expect(next.sizes[2]).toBeCloseTo(0.8 / 3);
    expect(next.sizes[3]).toBeCloseTo(0.8 / 3);
    expect(next.sizes.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1);
  });

  it('keeps the leading shares when the tab lands on the first sash', () => {
    const layout: LayoutNode = {
      kind: 'split',
      id: 's1',
      dir: 'row',
      sizes: [0.1, 0.2, 0.3, 0.4],
      children: [
        group('g1', [tab('t1')]),
        group('g2', [tab('t2'), tab('t3')]),
        group('g3', [tab('t4')]),
        group('g4', [tab('t5')])
      ]
    };

    const next = insertTabIntoSplit(layout, 's1', 0, 't3');
    if (next.kind !== 'split') return;

    expect(next.children.map((child) => (child.kind === 'group' ? child.tabs.map((entry) => entry.id) : [])))
      .toEqual([['t1'], ['t3'], ['t2'], ['t4'], ['t5']]);
    expect(next.sizes.map((size) => Number(size.toFixed(3)))).toEqual([0.1, 0.1, 0.1, 0.3, 0.4]);
  });

  it('flattens a row inside a row and keeps the shares', () => {
    const nested = {
      kind: 'split' as const,
      id: 's1',
      dir: 'row' as const,
      sizes: [0.5, 0.5],
      children: [
        {
          kind: 'split' as const,
          id: 's2',
          dir: 'row' as const,
          sizes: [0.25, 0.75],
          children: [group('g1', [tab('t1')]), group('g2', [tab('t2')])]
        },
        group('g3', [tab('t3')])
      ]
    };

    const flat = flattenSplits(nested);
    expect(flat.kind).toBe('split');
    if (flat.kind !== 'split') return;
    expect(flat.children.map((child) => child.id)).toEqual(['g1', 'g2', 'g3']);
    expect(flat.sizes.map((size) => Number(size.toFixed(3)))).toEqual([0.125, 0.375, 0.5]);
  });

  it('joins the parent row when a tab is dropped on a matching edge', () => {
    const layout = splitGroup(group('g1', [tab('t1'), tab('t2')]), 'g1', 'row', false);
    const target = groups(layout)[1];
    if (!target || layout.kind !== 'split') return;
    target.tabs.push(tab('t3'));

    const next = splitGroupWithTab(layout, target.id, 'row', false, 't2');
    expect(next.kind).toBe('split');
    if (next.kind !== 'split') return;
    expect(next.children.every((child) => child.kind === 'group')).toBe(true);
    expect(next.sizes.map((size) => Number(size.toFixed(3)))).toEqual([0.5, 0.25, 0.25]);
    expect(groups(next)[2]?.tabs.map((entry) => entry.id)).toEqual(['t2']);
  });

  it('splits into the parent row instead of nesting a second row', () => {
    const layout = splitGroup(group('g1', [tab('t1'), tab('t2')]), 'g1', 'row', false);

    const next = splitGroup(layout, 'g1', 'row', true);
    expect(next.kind).toBe('split');
    if (next.kind !== 'split') return;
    expect(next.children.every((child) => child.kind === 'group')).toBe(true);
    expect(next.sizes.map((size) => Number(size.toFixed(3)))).toEqual([0.25, 0.25, 0.5]);
  });
});
