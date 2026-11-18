import './tauri-bridge';
import { installTheme, type ThemeApi } from './theme';
import { shell } from './shell';
import { installBackground } from './background';
import { installDiff } from './diff';
import { installEditor } from './editor';
import { applyUiFlags, startSession } from './session';
import { sidebar } from './sidebar';
import { loadOverrides } from './shortcuts';
import { installTerminal } from './terminal';
import { workspace } from './workspace';
import type { MonitorInfo, TauriWindowApi, WindowsPtyInfo } from './tauri-bridge';

const BRIDGE_TIMEOUT_MS = 5000;

let wallpaper: HTMLImageElement | null = null;
let wallpaperFrame = 0;
let wallpaperPending = false;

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

function fillSelect(
  select: HTMLSelectElement,
  items: Array<{ id: string; name: string }>,
  active: string
): void {
  select.textContent = '';
  for (const item of items) {
    const option = document.createElement('option');
    option.value = item.id;
    option.textContent = item.name;
    select.appendChild(option);
  }
  select.value = active;
}

function wireDevbar(theme: ThemeApi): void {
  const skinSelect = document.getElementById('skin-switch');
  const colorSelect = document.getElementById('color-switch');
  if (!(skinSelect instanceof HTMLSelectElement) || !(colorSelect instanceof HTMLSelectElement)) return;

  const state = theme.getState();
  fillSelect(skinSelect, theme.getSkins(), state.skin);
  fillSelect(colorSelect, theme.getColorSets(), state.color);

  skinSelect.addEventListener('change', () => {
    theme.setSkin(skinSelect.value);
  });

  colorSelect.addEventListener('change', () => {
    theme.setColor(colorSelect.value);
  });
}

function wireReturnShortcut(): void {
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey && event.shiftKey && event.altKey && (event.key === 'b' || event.key === 'B')) {
      event.preventDefault();
      window.location.href = 'v2.html';
    }
  });
}

function getTauriWindow(): TauriWindowApi | null {
  const tauriWindow = window.__TAURI__?.window;
  if (!tauriWindow?.getCurrentWindow) return null;
  return tauriWindow.getCurrentWindow();
}

function paintWallpaper(
  monitorWidth: number,
  monitorHeight: number,
  offsetX: number,
  offsetY: number
): void {
  const layer = document.getElementById('desktop-illusion');
  if (!layer || !wallpaper) return;

  const scale = Math.max(
    monitorWidth / wallpaper.naturalWidth,
    monitorHeight / wallpaper.naturalHeight
  );
  const backgroundWidth = wallpaper.naturalWidth * scale;
  const backgroundHeight = wallpaper.naturalHeight * scale;
  const cropX = (backgroundWidth - monitorWidth) / 2;
  const cropY = (backgroundHeight - monitorHeight) / 2;

  layer.style.backgroundSize = `${backgroundWidth}px ${backgroundHeight}px`;
  layer.style.backgroundPosition = `${-offsetX - cropX}px ${-offsetY - cropY}px`;
}

function paintWallpaperFromScreen(): void {
  paintWallpaper(window.screen.width, window.screen.height, window.screenX, window.screenY);
}

function getCurrentMonitor(): Promise<MonitorInfo | null> {
  const monitor = window.__TAURI__?.window?.currentMonitor;
  if (!monitor) return Promise.resolve(null);
  return monitor().catch(() => null);
}

function applyWallpaperPosition(): void {
  if (wallpaperPending) return;
  wallpaperPending = true;

  const current = getTauriWindow();
  if (!current) {
    wallpaperPending = false;
    paintWallpaperFromScreen();
    return;
  }

  Promise.all([current.outerPosition(), getCurrentMonitor()])
    .then(([position, monitor]) => {
      if (!monitor) {
        paintWallpaperFromScreen();
        return;
      }
      const scaleFactor = monitor.scaleFactor || 1;
      paintWallpaper(
        monitor.size.width / scaleFactor,
        monitor.size.height / scaleFactor,
        (position.x - monitor.position.x) / scaleFactor,
        (position.y - monitor.position.y) / scaleFactor
      );
    })
    .catch(paintWallpaperFromScreen)
    .then(() => {
      wallpaperPending = false;
    });
}

function queueWallpaperPosition(): void {
  if (wallpaperFrame) return;
  wallpaperFrame = window.requestAnimationFrame(() => {
    wallpaperFrame = 0;
    applyWallpaperPosition();
  });
}

function loadDesktopWallpaper(): void {
  const layer = document.getElementById('desktop-illusion');
  if (!layer) return;

  void window.monolithApi.get_desktop_wallpaper()
    .then((result) => {
      if (!result) return;
      if (result.color) layer.style.backgroundColor = result.color;

      const dataUrl = result.dataUrl;
      if (!dataUrl) return;

      const image = new Image();
      image.onload = () => {
        wallpaper = image;
        layer.style.backgroundImage = `url("${dataUrl}")`;
        applyWallpaperPosition();
      };
      image.src = dataUrl;
    })
    .catch(() => {});
}

function wireWallpaperTracking(): void {
  window.addEventListener('resize', queueWallpaperPosition);

  const current = getTauriWindow();
  if (!current?.onMoved) return;

  void current.onMoved(queueWallpaperPosition).catch(() => {});
  if (current.onResized) {
    void current.onResized(queueWallpaperPosition).catch(() => {});
  }
}

async function boot(): Promise<void> {
  const ready = await waitForBridge(BRIDGE_TIMEOUT_MS);
  if (!ready) console.error('[v3] monolithApi bridge unavailable');

  const saved = await readTheme(ready);
  const theme = installTheme();
  theme.init(saved);

  const ptyInfo = ready ? await window.monolithApi.get_windows_pty_info() : null;
  if (ptyInfo) window.__monolithWindowsPty = ptyInfo;

  installTerminal();
  installEditor();
  installDiff();
  await loadOverrides();
  shell.init();

  const savedSession = ready ? await window.monolithApi.get_config('session') : null;
  const savedUi = ready ? await window.monolithApi.get_config('ui') : null;

  await workspace.init(savedSession);
  sidebar.applyUi(savedUi);
  sidebar.init();
  applyUiFlags(savedUi);
  startSession({ workspace, sidebar });
  shell.setCloseGuard(() => workspace.canCloseAll());
  installBackground();

  document.addEventListener('keydown', (event) => {
    if (workspace.activeGroups()?.handleKeydown(event)) return;
    if (sidebar.handleKeydown(event)) return;
    if (workspace.handleKeydown(event)) return;
  });

  loadDesktopWallpaper();
  wireWallpaperTracking();
  wireDevbar(theme);
  wireReturnShortcut();
}

void boot();
