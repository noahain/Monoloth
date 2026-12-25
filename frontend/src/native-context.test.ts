import { describe, expect, it } from 'vitest';
import { buildNativeContext, NATIVE_CONTEXT_EVENTS } from './native-context';

const workspaces = [
  {
    root: 'C:\\one',
    mounted: true,
    activeTabId: 't2',
    tabs: [
      { id: 't1', type: 'terminal', sessionId: 's1', title: 'Terminal', cwd: 'C:\\one' },
      { id: 't2', type: 'browser', sessionId: 'browser-t2-1', title: 'Docs' },
      { id: 't3', type: 'agent', sessionId: 's-agent', title: 'Agent', cwd: 'C:\\one' }
    ]
  },
  {
    root: 'C:\\two',
    mounted: true,
    activeTabId: 't4',
    tabs: [{ id: 't4', type: 'terminal', sessionId: 's2', title: 'Shell', cwd: 'C:\\two' }]
  },
  { root: 'C:\\three', mounted: false, activeTabId: null, tabs: [{ id: 't5', type: 'terminal', sessionId: 's3', title: 'Hidden', cwd: 'C:\\three' }] }
];

describe('buildNativeContext', () => {
  it('lists plain terminals in mounted workspaces only and excludes agent tabs', () => {
    const snapshot = buildNativeContext({
      revision: 7,
      activeRoot: 'C:\\one',
      workspaces,
      focus: { terminals: { 'C:\\one': 's1' }, browsers: { 'C:\\one': 't2' } }
    });
    expect(snapshot.revision).toBe(7);
    expect(snapshot.activeWorkspace).toBe('C:\\one');
    expect(snapshot.openWorkspaces).toEqual(['C:\\one', 'C:\\two', 'C:\\three']);
    expect(snapshot.terminals.map((entry) => entry.id)).toEqual(['s1', 's2']);
    expect(snapshot.tabs).toEqual([
      { tabId: 't1', type: 'terminal', title: 'Terminal', workspace: 'C:\\one', active: false },
      { tabId: 't2', type: 'browser', title: 'Docs', workspace: 'C:\\one', active: true },
      { tabId: 't3', type: 'agent', title: 'Agent', workspace: 'C:\\one', active: false },
      { tabId: 't4', type: 'terminal', title: 'Shell', workspace: 'C:\\two', active: false }
    ]);
    expect(snapshot.defaultTerminalId).toBe('s1');
    expect(snapshot.defaultBrowserId).toBe('browser-t2-1');
  });

  it('drops stale defaults that are no longer in the active workspace', () => {
    const snapshot = buildNativeContext({
      revision: 8,
      activeRoot: 'C:\\two',
      workspaces,
      focus: { terminals: { 'C:\\two': 'gone' }, browsers: { 'C:\\two': 't2' } }
    });
    expect(snapshot.defaultTerminalId).toBeNull();
    expect(snapshot.defaultBrowserId).toBeNull();
  });

  it('syncs on tab title changes as well as workspace and focus changes', () => {
    expect(NATIVE_CONTEXT_EVENTS).toContain('monolith:tabtitle');
    expect(NATIVE_CONTEXT_EVENTS).toContain('monolith:workspacechange');
    expect(NATIVE_CONTEXT_EVENTS).toContain('monolith:nativecontextchange');
  });
});
