import { surfaces } from './surfaces';
import type { NativeContextSnapshot, TabContext, TerminalContext } from './tauri-bridge';
import { workspace } from './workspace';

export interface NativeContextTab {
  id: string;
  type: string;
  sessionId?: string;
  title?: string;
  cwd?: string;
}

export interface NativeContextWorkspace {
  root: string;
  mounted: boolean;
  activeTabId: string | null;
  tabs: NativeContextTab[];
}

export interface NativeContextFocus {
  terminals: Record<string, string>;
  browsers: Record<string, string>;
}

export interface NativeContextInput {
  revision: number;
  activeRoot: string;
  workspaces: NativeContextWorkspace[];
  focus: NativeContextFocus;
}

export function buildNativeContext(input: NativeContextInput): NativeContextSnapshot {
  const terminals: TerminalContext[] = [];
  const tabs: TabContext[] = [];
  for (const entry of input.workspaces) {
    if (!entry.mounted) continue;
    for (const tab of entry.tabs) {
      tabs.push({
        tabId: tab.id,
        type: tab.type,
        title: tab.title?.trim() || tab.type,
        workspace: entry.root,
        active: entry.root === input.activeRoot && tab.id === entry.activeTabId
      });
      if (tab.type !== 'terminal' || !tab.sessionId) continue;
      terminals.push({
        id: tab.sessionId,
        tabId: tab.id,
        title: tab.title ?? 'Terminal',
        cwd: tab.cwd || entry.root,
        workspace: entry.root
      });
    }
  }
  const active = input.workspaces.find((entry) => entry.root === input.activeRoot);
  const activeTerminalIds = new Set(
    terminals.filter((entry) => entry.workspace === input.activeRoot).map((entry) => entry.id)
  );
  const recentTerminal = input.focus.terminals[input.activeRoot];
  const recentBrowser = input.focus.browsers[input.activeRoot];
  const browserTab = active?.tabs.find((tab) => tab.id === recentBrowser && tab.type === 'browser');
  return {
    revision: input.revision,
    activeWorkspace: input.activeRoot || null,
    openWorkspaces: input.workspaces.map((entry) => entry.root),
    defaultTerminalId: recentTerminal && activeTerminalIds.has(recentTerminal) ? recentTerminal : null,
    defaultBrowserId: browserTab ? browserTab.sessionId ?? browserTab.id : null,
    terminals,
    tabs
  };
}

export const NATIVE_CONTEXT_EVENTS = [
  'monolith:workspacechange',
  'monolith:uichange',
  'monolith:tabtitle',
  'monolith:nativecontextchange'
] as const;

let installed = false;
let revision = 0;
const focus: NativeContextFocus = { terminals: {}, browsers: {} };

function syncNow(): void {
  if (!window.monolithApi) return;
  const active = workspace.active();
  const activeRoot = active?.root ?? '';
  const entries: NativeContextWorkspace[] = workspace.list().map((entry) => {
    const tabs = entry.groups?.tabs() ?? [];
    return {
      root: entry.root,
      mounted: entry.mounted,
      activeTabId: entry.groups?.activeTabId() ?? null,
      tabs: tabs.map((tab) => ({
        id: tab.id,
        type: tab.type,
        sessionId: tab.sessionId,
        title: tab.title?.trim() || surfaces.get(tab.type)?.title(tab) || tab.type,
        cwd: tab.cwd
      }))
    };
  });
  const activeEntry = entries.find((entry) => entry.root === activeRoot);
  const activeTab = activeEntry?.tabs.find((tab) => tab.id === activeEntry.activeTabId);
  if (activeEntry) {
    if (activeTab?.type === 'terminal' && activeTab.sessionId) {
      focus.terminals[activeRoot] = activeTab.sessionId;
    }
    if (activeTab?.type === 'browser') {
      focus.browsers[activeRoot] = activeTab.id;
    }
  }
  revision += 1;
  const snapshot = buildNativeContext({ revision, activeRoot, workspaces: entries, focus });
  void window.monolithApi.sync_native_state(snapshot).catch(() => {});
}

export function installNativeContextSync(): void {
  if (installed) return;
  installed = true;
  for (const eventName of NATIVE_CONTEXT_EVENTS) {
    window.addEventListener(eventName, syncNow);
  }
  syncNow();
}
