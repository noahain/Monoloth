import type { BackgroundConfig, MonitorInfo, TauriWindowApi } from './tauri-bridge';

let current: BackgroundConfig | null = null;
let paintImage: HTMLImageElement | null = null;
let paintUrl = '';
let alignPending = false;
let alignFrame = 0;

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

function canAlign(config: BackgroundConfig): boolean {
  return config.type === 'desktop' || config.type === 'image' || config.type === 'gradient';
}

function usesAlignment(config: BackgroundConfig): boolean {
  return config.align && canAlign(config);
}

function paintImageUrl(config: BackgroundConfig): string {
  if (config.type === 'desktop') return config.wallpaperUrl;
  if (config.type === 'image') return config.imageUrl || config.dataUrl;
  return '';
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
  const size = `${geometry.width}px ${geometry.height}px`;
  const position = `${geometry.x}px ${geometry.y}px`;
  overlay.style.backgroundSize = size;
  overlay.style.backgroundPosition = position;
  document.body.style.setProperty('--bg-size', size);
  document.body.style.setProperty('--bg-position', position);
}

function applyAlignedGeometry(monitor: MonitorInfo, position: { x: number; y: number }): void {
  if (!current || !usesAlignment(current)) return;
  const natural = current.type === 'gradient'
    ? { width: monitor.size.width, height: monitor.size.height }
    : paintImage
      ? { width: paintImage.naturalWidth, height: paintImage.naturalHeight }
      : null;
  if (!natural) return;
  applyGeometry(computeWallpaperGeometry(monitor, position, natural));
}

function paintAlignedFromScreen(): void {
  if (!current || !usesAlignment(current)) return;
  applyAlignedGeometry(
    {
      size: { width: window.screen.width, height: window.screen.height },
      position: { x: 0, y: 0 },
      scaleFactor: 1
    },
    { x: window.screenX, y: window.screenY }
  );
}

function applyAlignedPosition(): void {
  if (alignPending || !current || !usesAlignment(current)) return;
  alignPending = true;

  const tauriWindow = getTauriWindow();
  if (!tauriWindow) {
    alignPending = false;
    paintAlignedFromScreen();
    return;
  }

  Promise.all([tauriWindow.outerPosition(), getCurrentMonitor()])
    .then(([position, monitor]) => {
      if (!monitor) {
        paintAlignedFromScreen();
        return;
      }
      applyAlignedGeometry(monitor, position);
    })
    .catch(paintAlignedFromScreen)
    .finally(() => {
      alignPending = false;
    });
}

function queueAlignedPosition(): void {
  if (alignFrame) return;
  alignFrame = window.requestAnimationFrame(() => {
    alignFrame = 0;
    applyAlignedPosition();
  });
}

function loadPaintImage(url: string): void {
  if (!url) {
    paintImage = null;
    paintUrl = '';
    return;
  }
  if (paintUrl === url) return;
  paintUrl = url;
  paintImage = null;

  const image = new Image();
  image.onload = () => {
    if (paintUrl !== url) return;
    paintImage = image;
    if (current && usesAlignment(current)) queueAlignedPosition();
  };
  image.src = url;
}

function wireAlignmentTracking(): void {
  window.addEventListener('resize', queueAlignedPosition);

  const tauriWindow = getTauriWindow();
  if (!tauriWindow) return;
  void tauriWindow.onMoved(queueAlignedPosition).catch(() => {});
  if (tauriWindow.onResized) {
    void tauriWindow.onResized(queueAlignedPosition).catch(() => {});
  }
}

function abovePaint(config: BackgroundConfig): string {
  if (config.type === 'desktop') {
    return config.wallpaperUrl ? `url("${config.wallpaperUrl.replace(/"/g, '\\"')}")` : 'none';
  }
  return paint(config);
}

function applyAbove(config: BackgroundConfig): void {
  const body = document.body;
  const enabled = config.bgLayer === 'above' && config.type !== 'none';
  body.dataset.bgLayer = enabled ? 'above' : 'behind';

  if (!enabled) {
    body.style.removeProperty('--bg-paint');
    body.style.removeProperty('--bg-color');
    body.style.removeProperty('--bg-opacity');
    body.style.removeProperty('--bg-size');
    body.style.removeProperty('--bg-position');
    return;
  }

  const color = config.type === 'color'
    ? config.color
    : config.type === 'desktop' ? config.wallpaperColor : 'transparent';
  body.style.setProperty('--bg-paint', abovePaint(config));
  body.style.setProperty('--bg-color', color);
  body.style.setProperty('--bg-opacity', overlayOpacity(config));
  if (!usesAlignment(config)) {
    body.style.removeProperty('--bg-size');
    body.style.removeProperty('--bg-position');
  }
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
        loadPaintImage(config.wallpaperUrl);
      } else {
        loadPaintImage('');
      }
      overlay.style.opacity = overlayOpacity(config);
    } else if (config.type === 'color') {
      overlay.style.backgroundColor = config.color;
      overlay.style.opacity = overlayOpacity(config);
    } else if (config.type === 'image' || config.type === 'gradient') {
      overlay.style.backgroundImage = paint(config);
      overlay.style.opacity = overlayOpacity(config);
      if (config.type === 'image') {
        loadPaintImage(paintImageUrl(config));
      }
    }
  }

  if (usesAlignment(config)) {
    queueAlignedPosition();
  }
  applyAbove(config);
}

export function refreshBackground(): void {
  if (!window.monolithApi) return;
  void window.monolithApi.get_background_config().then(apply);
}

export function installBackground(): void {
  refreshBackground();
  wireAlignmentTracking();
}
