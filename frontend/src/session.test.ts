import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createSessionWriter,
  limitPreparedWorkspaces,
  prepareSession,
  sanitizeSession,
  type PreparedWorkspace
} from './session';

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

  it('keeps extension tabs with their extension id and clamps the title', () => {
    const session = sanitizeSession({
      v: 1,
      activeWorkspace: 'w1',
      workspaces: [{
        id: 'w1',
        root: 'C:\\repo',
        activeGroup: 'g1',
        layout: {
          kind: 'group',
          id: 'g1',
          activeTab: 't1',
          tabs: [
            {
              id: 't1',
              type: 'extension',
              extensionId: 'demo.field-notes',
              title: 'x'.repeat(120),
              pinned: true
            },
            { id: 't2', type: 'extension', title: 'Missing id', pinned: true }
          ]
        }
      }]
    }, new Set([...known, 'extension']));
    const layout = session?.workspaces[0]?.layout;
    const tabs = layout?.kind === 'group' ? layout.tabs : [];

    expect(tabs).toEqual([{
      id: 't1',
      type: 'extension',
      extensionId: 'demo.field-notes',
      title: 'x'.repeat(80),
      pinned: true
    }]);
  });

  it('keeps browser tabs and drops invalid url and width preset fields', () => {
    const session = sanitizeSession({
      v: 1,
      activeWorkspace: 'w1',
      workspaces: [{
        id: 'w1',
        root: 'C:\\repo',
        activeGroup: 'g1',
        layout: {
          kind: 'group',
          id: 'g1',
          activeTab: 't1',
          tabs: [
            { id: 't1', type: 'browser', url: 'https://example.com/app', widthPreset: 'm', pinned: true },
            { id: 't2', type: 'browser', url: 'javascript:alert(1)', widthPreset: 'huge', pinned: true },
            { id: 't3', type: 'browser', url: 'http://localhost:3000', pinned: true }
          ]
        }
      }]
    }, new Set([...known, 'browser']));
    const layout = session?.workspaces[0]?.layout;
    const tabs = layout?.kind === 'group' ? layout.tabs : [];

    expect(tabs).toEqual([
      { id: 't1', type: 'browser', url: 'https://example.com/app', widthPreset: 'm', pinned: true },
      { id: 't2', type: 'browser', pinned: true },
      { id: 't3', type: 'browser', url: 'http://localhost:3000', pinned: true }
    ]);
  });

  it('keeps tasks tabs when the tasks surface is registered', () => {
    const session = sanitizeSession({
      v: 1,
      activeWorkspace: 'w1',
      workspaces: [{
        id: 'w1',
        root: 'C:\\repo',
        activeGroup: 'g1',
        layout: {
          kind: 'group',
          id: 'g1',
          activeTab: 't1',
          tabs: [
            { id: 't1', type: 'tasks', pinned: true },
            { id: 't2', type: 'tasks', title: 'ignored title', pinned: true },
            { id: 't3', type: 'tasks', pinned: false }
          ]
        }
      }]
    }, new Set([...known, 'tasks']));
    const layout = session?.workspaces[0]?.layout;
    const tabs = layout?.kind === 'group' ? layout.tabs : [];

    expect(tabs).toEqual([
      { id: 't1', type: 'tasks', pinned: true },
      { id: 't2', type: 'tasks', pinned: true }
    ]);
  });

  it('keeps whiteboard tabs with valid board ids and drops invalid ones', () => {
    const session = sanitizeSession({
      v: 1,
      activeWorkspace: 'w1',
      workspaces: [{
        id: 'w1',
        root: 'C:\\repo',
        activeGroup: 'g1',
        layout: {
          kind: 'group',
          id: 'g1',
          activeTab: 't1',
          tabs: [
            { id: 't1', type: 'whiteboard', boardId: 'wb1234abcd', title: '  Sketch  ', root: 'C:\\repo', pinned: true },
            { id: 't2', type: 'whiteboard', title: 'missing id', pinned: true },
            { id: 't3', type: 'whiteboard', boardId: '../escape', pinned: true },
            { id: 't4', type: 'whiteboard', boardId: 'wb2', title: 'x'.repeat(200), pinned: true }
          ]
        }
      }]
    }, new Set([...known, 'whiteboard']));
    const layout = session?.workspaces[0]?.layout;
    const tabs = layout?.kind === 'group' ? layout.tabs : [];

    expect(tabs).toEqual([
      { id: 't1', type: 'whiteboard', boardId: 'wb1234abcd', title: 'Sketch', root: 'C:\\repo', pinned: true },
      { id: 't4', type: 'whiteboard', boardId: 'wb2', title: 'x'.repeat(120), pinned: true }
    ]);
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

describe('workspace cache limit', () => {
  const workspace = (id: string): PreparedWorkspace => ({
    id,
    root: `C:\\${id}`,
    activeGroup: 'g1',
    layout: { kind: 'group', id: 'g1', activeTab: null, tabs: [] },
    missing: false
  });

  it('keeps the active workspace and the most recent others', () => {
    const workspaces = ['w1', 'w2', 'w3', 'w4', 'w5'].map(workspace);
    expect(limitPreparedWorkspaces(workspaces, 'w2', 3).map((entry) => entry.id))
      .toEqual(['w2', 'w4', 'w5']);
  });

  it('keeps the most recent when the active is already among them', () => {
    const workspaces = ['w1', 'w2', 'w3', 'w4', 'w5'].map(workspace);
    expect(limitPreparedWorkspaces(workspaces, 'w5', 3).map((entry) => entry.id))
      .toEqual(['w3', 'w4', 'w5']);
  });

  it('keeps pinned workspaces even when they sit at the top of the list', () => {
    const workspaces = ['w1', 'w2', 'w3', 'w4', 'w5'].map(workspace);
    workspaces[0] = { ...workspaces[0]!, pinned: true };
    expect(limitPreparedWorkspaces(workspaces, 'w5', 3).map((entry) => entry.id))
      .toEqual(['w1', 'w4', 'w5']);
  });

  it('leaves a list that fits untouched', () => {
    const workspaces = ['w1', 'w2'].map(workspace);
    expect(limitPreparedWorkspaces(workspaces, 'w1', 10)).toHaveLength(2);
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
