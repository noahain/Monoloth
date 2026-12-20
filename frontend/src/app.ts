import './tauri-bridge';
import { installBackground } from './background';
import { closeContextMenu, createMenuFusion, installContextMenu } from './context-menu';
import { installBrowser } from './browser';
import { installDiff } from './diff';
import { installEditor } from './editor';
import { initMcpPanel } from './mcp-settings';
import { installNativeContextSync } from './native-context';
import { installExtensionSurfaces } from './extension-surface';
import { extensionThemes, initExtensions } from './extensions';
import { installLiquidGlassDialogs } from './liquid-glass';
import { installCardDrag, installNavDrag, installSegDrag, installSliderDrag, installSwitchDrag } from './motion';
import { migrateTheme } from './migrate';
import { palette } from './palette';
import { startSession } from './session';
import { bootstrapSettings, settings } from './settings';
import { shell } from './shell';
import { loadOverrides, matches } from './shortcuts';
import { sidebar } from './sidebar';
import { installTasks } from './tasks';
import { installTerminal } from './terminal';
import { installTheme } from './theme';
import { isWhatsNewOpen, prepareWhatsNew, showPreparedWhatsNew } from './whats-new';
import { workspace } from './workspace';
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
  installBrowser();
  installExtensionSurfaces();
  await loadOverrides();
  shell.init(savedWidth);

  const savedSession = ready ? await window.monolithApi.get_config('session') : null;
  const savedUi = ready ? await window.monolithApi.get_config('ui') : null;

  await bootstrapSettings();
  await workspace.init(savedSession);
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
