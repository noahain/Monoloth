import type { BackgroundConfig, MonitorInfo, TauriWindowApi } from './tauri-bridge';

let current: BackgroundConfig | null = null;
let wallpaperImage: HTMLImageElement | null = null;
let wallpaperUrl = '';
let wallpaperPending = false;
let wallpaperFrame = 0;

export interface WallpaperGeometry {
  width: number;
  height: number;
  x: number;
  y: number;
}

export function computeWallpaperGeometry(
  monitor: MonitorInfo,
  windowPosition: { x: number; y: number },
  natural: { width: number; height: number }
): WallpaperGeometry {
  const rawScale = monitor.scaleFactor ?? 1;
  const scaleFactor = rawScale > 0 ? rawScale : 1;
  const monitorWidth = monitor.size.width / scaleFactor;
  const monitorHeight = monitor.size.height / scaleFactor;
  const offsetX = (windowPosition.x - monitor.position.x) / scaleFactor;
  const offsetY = (windowPosition.y - monitor.position.y) / scaleFactor;

  if (natural.width <= 0 || natural.height <= 0) {
    return { width: monitorWidth, height: monitorHeight, x: offsetX === 0 ? 0 : -offsetX, y: offsetY === 0 ? 0 : -offsetY };
  }

  const cover = Math.max(monitorWidth / natural.width, monitorHeight / natural.height);
  const width = natural.width * cover;
  const height = natural.height * cover;
  const x = -offsetX - (width - monitorWidth) / 2;
  const y = -offsetY - (height - monitorHeight) / 2;

  return {
    width,
    height,
    x: x === 0 ? 0 : x,
    y: y === 0 ? 0 : y
  };
}

function paint(config: BackgroundConfig): string {
  if (config.type === 'image' && config.imageUrl) return `url("${config.imageUrl.replace(/"/g, '\\"')}")`;
  if (config.type === 'gradient' && config.gradient) return config.gradient;
  return 'none';
}

function getTauriWindow(): TauriWindowApi | null {
  const tauriWindow = window.__TAURI__?.window;
  if (!tauriWindow?.getCurrentWindow) return null;
  return tauriWindow.getCurrentWindow();
}

function getCurrentMonitor(): Promise<MonitorInfo | null> {
  const monitor = window.__TAURI__?.window?.currentMonitor;
  if (!monitor) return Promise.resolve(null);
  return monitor().catch(() => null);
}

function overlayOpacity(config: BackgroundConfig): string {
  return String(Math.min(100, Math.max(0, config.transparency)) / 100);
}

function applyGeometry(geometry: WallpaperGeometry): void {
  const overlay = document.getElementById('bg-overlay');
  if (!overlay) return;
  overlay.style.backgroundSize = `${geometry.width}px ${geometry.height}px`;
  overlay.style.backgroundPosition = `${geometry.x}px ${geometry.y}px`;
}

function paintWallpaperFromScreen(): void {
  if (!wallpaperImage) return;
  applyGeometry(
    computeWallpaperGeometry(
      {
        size: { width: window.screen.width, height: window.screen.height },
        position: { x: 0, y: 0 },
        scaleFactor: 1
      },
      { x: window.screenX, y: window.screenY },
      { width: wallpaperImage.naturalWidth, height: wallpaperImage.naturalHeight }
    )
  );
}

function applyWallpaperPosition(): void {
  if (wallpaperPending || current?.type !== 'desktop') return;
  wallpaperPending = true;

  const tauriWindow = getTauriWindow();
  if (!tauriWindow) {
    wallpaperPending = false;
    paintWallpaperFromScreen();
    return;
  }

  Promise.all([tauriWindow.outerPosition(), getCurrentMonitor()])
    .then(([position, monitor]) => {
      if (!monitor) {
        paintWallpaperFromScreen();
        return;
      }
      if (!current || current.type !== 'desktop' || !wallpaperImage) return;
      applyGeometry(
        computeWallpaperGeometry(monitor, position, {
          width: wallpaperImage.naturalWidth,
          height: wallpaperImage.naturalHeight
        })
      );
    })
    .catch(paintWallpaperFromScreen)
    .finally(() => {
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

function loadWallpaperImage(url: string): void {
  if (!url) {
    wallpaperImage = null;
    wallpaperUrl = '';
    return;
  }
  if (wallpaperUrl === url) return;
  wallpaperUrl = url;

  const image = new Image();
  image.onload = () => {
    if (current?.type !== 'desktop' || wallpaperUrl !== url) return;
    wallpaperImage = image;
    queueWallpaperPosition();
  };
  image.src = url;
}

function wireWallpaperTracking(): void {
  window.addEventListener('resize', queueWallpaperPosition);

  const tauriWindow = getTauriWindow();
  if (!tauriWindow) return;
  void tauriWindow.onMoved(queueWallpaperPosition).catch(() => {});
  if (tauriWindow.onResized) {
    void tauriWindow.onResized(queueWallpaperPosition).catch(() => {});
  }
}

function applyAbove(config: BackgroundConfig): void {
  document.querySelectorAll<HTMLElement>('.group__host.has-bg-above').forEach((host) => {
    host.classList.remove('has-bg-above');
    host.style.removeProperty('--bg-paint');
    host.style.removeProperty('--bg-color');
    host.style.removeProperty('--bg-opacity');
  });

  if (config.bgLayer !== 'above' || config.type === 'none' || config.type === 'desktop') return;

  const host = document.querySelector<HTMLElement>(
    '.workspace-host:not([hidden]) .group.is-active .group__host'
  );
  if (!host) return;

  host.classList.add('has-bg-above');
  host.style.setProperty('--bg-paint', paint(config));
  host.style.setProperty('--bg-color', config.type === 'color' ? config.color : 'transparent');
  host.style.setProperty('--bg-opacity', overlayOpacity(config));
}

function apply(config: BackgroundConfig): void {
  current = config;
  document.body.dataset.bg = config.type;

  const overlay = document.getElementById('bg-overlay');
  if (overlay) {
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.backgroundImage = 'none';
    overlay.style.backgroundColor = 'transparent';
    overlay.style.backgroundSize = 'cover';
    overlay.style.backgroundPosition = 'center';
    overlay.style.opacity = '0';

    if (config.type === 'desktop') {
      overlay.style.backgroundColor = config.wallpaperColor || '#1b1a19';
      if (config.wallpaperUrl) {
        overlay.style.backgroundImage = `url("${config.wallpaperUrl.replace(/"/g, '\\"')}")`;
        loadWallpaperImage(config.wallpaperUrl);
        queueWallpaperPosition();
      }
      overlay.style.opacity = overlayOpacity(config);
    } else if (config.type === 'color') {
      overlay.style.backgroundColor = config.color;
      overlay.style.opacity = overlayOpacity(config);
    } else if (config.type === 'image' || config.type === 'gradient') {
      overlay.style.backgroundImage = paint(config);
      overlay.style.opacity = overlayOpacity(config);
    }
  }

  applyAbove(config);
}

export function refreshBackground(): void {
  if (!window.monolithApi) return;
  void window.monolithApi.get_background_config().then(apply);
}

export function installBackground(): void {
  refreshBackground();
  wireWallpaperTracking();
  for (const type of ['monolith:workspaceactivate', 'monolith:workspacechange']) {
    window.addEventListener(type, () => {
      if (current) applyAbove(current);
    });
  }
}
