import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSessionWriter, prepareSession, sanitizeSession } from './session';

const known = new Set(['terminal', 'agent', 'file']);

function sample(): unknown {
  return {
    v: 1,
    activeWorkspace: 'w1',
    workspaces: [
      {
        id: 'w1',
        root: 'C:\\repo',
        activeGroup: 'g1',
        layout: {
          kind: 'group',
          id: 'g1',
          activeTab: 't1',
          tabs: [
            { id: 't1', type: 'terminal', cwd: 'C:\\repo', pinned: true },
            { id: 't2', type: 'nope', pinned: true },
            { id: 't3', type: 'diff', path: 'a.ts', pinned: true },
            { id: 't4', type: 'terminal', cwd: 'C:\\repo', pinned: false }
          ]
        }
      }
    ]
  };
}

describe('session schema', () => {
  it('rejects a missing or future version', () => {
    expect(sanitizeSession(null, known)).toBeNull();
    expect(sanitizeSession({ ...(sample() as object), v: 2 }, known)).toBeNull();
  });

  it('drops unknown, diff, and preview tabs while keeping the rest', () => {
    const session = sanitizeSession(sample(), known);
    const layout = session?.workspaces[0]?.layout;
    const tabs = layout?.kind === 'group' ? layout.tabs : [];

    expect(tabs.map((tab) => tab.id)).toEqual(['t1']);
    expect(tabs[0]?.pinned).toBe(true);
  });

  it('collapses a one-child split and normalizes sizes', () => {
    const session = sanitizeSession({
      v: 1,
      activeWorkspace: 'w1',
      workspaces: [{
        id: 'w1',
        root: 'C:\\repo',
        activeGroup: 'g1',
        layout: {
          kind: 'split',
          id: 's1',
          dir: 'row',
          sizes: [0.95, 0.05],
          children: [
            { kind: 'group', id: 'g1', activeTab: null, tabs: [] },
            { kind: 'split', id: 's2', dir: 'column', sizes: [1], children: [
              { kind: 'group', id: 'g2', activeTab: null, tabs: [] }
            ] }
          ]
        }
      }]
    }, known);

    const layout = session?.workspaces[0]?.layout;
    expect(layout?.kind).toBe('split');
    if (layout?.kind === 'split') {
      expect(layout.sizes).toHaveLength(2);
      expect(layout.sizes.reduce((sum, size) => sum + size, 0)).toBeCloseTo(1);
    }
  });
});

describe('session preparation', () => {
  it('drops a deleted file in a live root but preserves tabs under a missing root', async () => {
    const prepared = await prepareSession({
      v: 1,
      activeWorkspace: 'w1',
      workspaces: [
        {
          id: 'w1',
          root: 'C:\\repo',
          activeGroup: 'g1',
          layout: {
            kind: 'group',
            id: 'g1',
            activeTab: 'f1',
            tabs: [
              { id: 'f1', type: 'file', path: 'C:\\repo\\gone.ts', pinned: true },
              { id: 't1', type: 'terminal', cwd: 'C:\\repo', pinned: true }
            ]
          }
        },
        {
          id: 'w2',
          root: 'C:\\gone',
          activeGroup: 'g2',
          layout: {
            kind: 'group',
            id: 'g2',
            activeTab: 'f2',
            tabs: [
              { id: 'f2', type: 'file', path: 'C:\\gone\\a.ts', pinned: true },
              { id: 't2', type: 'terminal', cwd: 'C:\\gone', pinned: true }
            ]
          }
        }
      ]
    }, {
      pathExists: (path) => Promise.resolve(path === 'C:\\repo')
    }, known);

    expect(prepared?.workspaces[0]?.missing).toBe(false);
    const live = prepared?.workspaces[0]?.layout;
    expect(live?.kind === 'group' ? live.tabs.map((tab) => tab.id) : []).toEqual(['t1']);

    expect(prepared?.workspaces[1]?.missing).toBe(true);
    const missing = prepared?.workspaces[1]?.layout;
    expect(missing?.kind === 'group' ? missing.tabs.map((tab) => tab.id) : []).toEqual(['f2', 't2']);
  });
});

describe('session writer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes session and ui together after the debounce', async () => {
    vi.useFakeTimers();
    const save = vi.fn(() => Promise.resolve(null));
    const writer = createSessionWriter({
      workspace: { serialize: () => ({ v: 1, activeWorkspace: 'w1', workspaces: [] }) },
      sidebar: { serializeUi: () => ({ workspaces: {} }) },
      save
    });

    writer.schedule();
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);

    expect(save).toHaveBeenCalledWith('session', { v: 1, activeWorkspace: 'w1', workspaces: [] });
    expect(save).toHaveBeenCalledWith('ui', { workspaces: {} });
  });
});
