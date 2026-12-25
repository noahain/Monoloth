import './tauri-bridge';
import { defaultAgentCommand } from './agents';
import { installBackground } from './background';
import { closeContextMenu, createMenuFusion, installContextMenu } from './context-menu';
import { installBrowser } from './browser';
import { installDiff } from './diff';
import { installEditor } from './editor';
import { EVENTS } from './events';
import { initMcpPanel } from './mcp-settings';
import { installNativeContextSync } from './native-context';
import { installExtensionSurfaces } from './extension-surface';
import { extensionThemes, initExtensions } from './extensions';
import { installLiquidGlassDialogs } from './liquid-glass';
import { installCardDrag, installNavDrag, installSegDrag, installSliderDrag, installSwitchDrag } from './motion';
import { migrateTheme } from './migrate';
import { palette } from './palette';
import { pathKey } from './paths';
import { startSession } from './session';
import { bootstrapSettings, settings } from './settings';
import { shell } from './shell';
import { loadOverrides, matches } from './shortcuts';
import { sidebar } from './sidebar';
import { installTasks } from './tasks';
import { installWhiteboard } from './whiteboard';
import { installTerminal } from './terminal';
import { installTheme } from './theme';
import { isWhatsNewOpen, prepareWhatsNew, showPreparedWhatsNew } from './whats-new';
import { sameRoot, workspace } from './workspace';
import { scheduleAnimationWarmup } from './warmup';
import type { WindowsPtyInfo } from './tauri-bridge';

const BRIDGE_TIMEOUT_MS = 5000;

declare global {
  interface Window {
    __monolithWindowsPty?: WindowsPtyInfo;
  }
}

function waitForBridge(timeoutMs: number): Promise<boolean> {
  const started = Date.now();

  return new Promise((resolve) => {
    const poll = (): void => {
      if (window.monolithApi) {
        resolve(true);
        return;
      }
      if (Date.now() - started > timeoutMs) {
        resolve(false);
        return;
      }
      window.setTimeout(poll, 25);
    };
    poll();
  });
}

function readTheme(ready: boolean): Promise<unknown> {
  if (!ready) return Promise.resolve(null);
  return window.monolithApi.get_config('theme').catch(() => null);
}

async function boot(): Promise<void> {
  const ready = await waitForBridge(BRIDGE_TIMEOUT_MS);
  if (!ready) console.error('[v3] monolithApi bridge unavailable');

  const [saved, savedWidth] = await Promise.all([
    readTheme(ready),
    ready ? window.monolithApi.get_config('sidebar_width') : Promise.resolve(null)
  ]);
  await initExtensions();
  const migrated = await migrateTheme(saved);
  const theme = installTheme();
  theme.setExtensionThemes(extensionThemes());
  theme.init(migrated);
  installContextMenu();
  installLiquidGlassDialogs();
  installSwitchDrag();
  installSliderDrag();
  installSegDrag();
  installNavDrag();
  installCardDrag();

  const ptyInfo = ready ? await window.monolithApi.get_windows_pty_info() : null;
  if (ptyInfo) window.__monolithWindowsPty = ptyInfo;

  installTerminal();
  installEditor();
  installDiff();
  installTasks();
  installWhiteboard();
  installBrowser();
  installExtensionSurfaces();
  await loadOverrides();
  shell.init(savedWidth);

  const savedSession = ready ? await window.monolithApi.get_config('session') : null;
  const savedUi = ready ? await window.monolithApi.get_config('ui') : null;

  await bootstrapSettings();
  await workspace.init(savedSession);
  window.addEventListener(EVENTS.tabOpenWindow, (event) => {
    const detail = (event as CustomEvent<{
      workspace?: string;
      type?: string;
      path?: string;
      boardId?: string;
      url?: string;
      extensionId?: string;
    }>).detail;
    if (!detail?.workspace || !detail.type) return;
    const entry = workspace.list().find((item) => sameRoot(item.root, detail.workspace!));
    if (!entry) return;
    if (workspace.active()?.id !== entry.id) workspace.activate(entry.id);
    const groups = workspace.activeGroups();
    if (!groups) return;
    const existing = groups.tabs().find((tab) => {
      if (detail.type === 'whiteboard') return tab.type === 'whiteboard' && tab.boardId === detail.boardId;
      if (detail.type === 'diff' || detail.type === 'file') return tab.type === detail.type && pathKey(tab.path ?? '') === pathKey(detail.path ?? '');
      if (detail.type === 'extension') return tab.type === 'extension' && tab.extensionId === detail.extensionId;
      return false;
    });
    if (existing) {
      groups.focusTab(existing.id);
      return;
    }
    const root = entry.root;
    switch (detail.type) {
      case 'terminal':
        groups.openTab(groups.activeGroupId(), { type: 'terminal', cwd: root });
        break;
      case 'agent':
        groups.openTab(groups.activeGroupId(), { type: 'agent', agent: defaultAgentCommand(), cwd: root });
        break;
      case 'browser':
        groups.openTab(groups.activeGroupId(), { type: 'browser', root, url: detail.url });
        break;
      case 'tasks':
        groups.openTab(groups.activeGroupId(), { type: 'tasks', root });
        break;
      case 'whiteboard':
        groups.openTab(groups.activeGroupId(), { type: 'whiteboard', boardId: detail.boardId, root, cwd: '' });
        break;
      case 'diff':
        groups.openTab(groups.activeGroupId(), { type: 'diff', path: detail.path, root, pinned: false });
        break;
      case 'file':
        groups.openTab(groups.activeGroupId(), { type: 'file', path: detail.path, root, pinned: false });
        break;
      case 'extension':
        groups.openTab(groups.activeGroupId(), { type: 'extension', extensionId: detail.extensionId, root, cwd: '' });
        break;
    }
  });
  window.addEventListener(EVENTS.tabCloseWindow, (event) => {
    const detail = (event as CustomEvent<{ workspace?: string; tabId?: string }>).detail;
    if (!detail?.workspace || !detail.tabId) return;
    const entry = workspace.list().find((item) => sameRoot(item.root, detail.workspace!));
    if (entry?.groups) void entry.groups.closeTabById(detail.tabId);
  });
  sidebar.applyUi(savedUi);
  sidebar.init();
  startSession({ workspace, sidebar });
  installNativeContextSync();
  shell.setCloseGuard(() => workspace.canCloseAll());
  installBackground();

  palette.init();
  settings.init();
  initMcpPanel();
  window.MonolothMenuFusion = createMenuFusion;
  window.MonolothTooltip?.init();
  document.getElementById('btn-palette')?.addEventListener('click', () => palette.open());
  document.getElementById('btn-settings')?.addEventListener('click', () => settings.open());
  window.MonolothUpdater?.init();
  window.requestAnimationFrame(() => {
    void (async () => {
      let showWhatsNew = false;
      try {
        showWhatsNew = await prepareWhatsNew();
      } catch (error: unknown) {
        console.error(error);
      }
      try {
        await scheduleAnimationWarmup();
      } catch (error: unknown) {
        console.error(error);
      }
      if (showWhatsNew) showPreparedWhatsNew();
    })();
  });

  document.addEventListener('keydown', (event) => {
    if (isWhatsNewOpen()) return;
    if (palette.isOpen()) {
      palette.handleKeydown(event);
      return;
    }
    if (settings.isOpen()) return;

    if (matches(event, 'palette')) {
      event.preventDefault();
      closeContextMenu(false);
      palette.open();
      return;
    }
    if (matches(event, 'settings')) {
      event.preventDefault();
      closeContextMenu(false);
      settings.open();
      return;
    }

    if (workspace.activeGroups()?.handleKeydown(event)) return;
    if (sidebar.handleKeydown(event)) return;
    if (workspace.handleKeydown(event)) return;
  });
}

void boot();
