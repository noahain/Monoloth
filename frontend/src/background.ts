import type { BackgroundConfig } from './tauri-bridge';

let current: BackgroundConfig | null = null;

function paint(config: BackgroundConfig): string {
  if (config.type === 'image' && config.imageUrl) return `url("${config.imageUrl.replace(/"/g, '\\"')}")`;
  if (config.type === 'gradient' && config.gradient) return config.gradient;
  return 'none';
}

function applyAbove(config: BackgroundConfig): void {
  document.querySelectorAll<HTMLElement>('.group__host.has-bg-above').forEach((host) => {
    host.classList.remove('has-bg-above');
    host.style.removeProperty('--bg-paint');
    host.style.removeProperty('--bg-color');
    host.style.removeProperty('--bg-opacity');
  });

  if (config.bgLayer !== 'above' || config.type === 'none') return;

  const host = document.querySelector<HTMLElement>(
    '.workspace-host:not([hidden]) .group.is-active .group__host'
  );
  if (!host) return;

  host.classList.add('has-bg-above');
  host.style.setProperty('--bg-paint', paint(config));
  host.style.setProperty('--bg-color', config.type === 'color' ? config.color : 'transparent');
  host.style.setProperty('--bg-opacity', String(Math.min(100, Math.max(0, config.transparency)) / 100));
}

function apply(config: BackgroundConfig): void {
  current = config;
  const overlay = document.getElementById('bg-overlay');
  if (overlay) {
    const opacity = Math.min(100, Math.max(0, config.transparency)) / 100;
    overlay.setAttribute('aria-hidden', 'true');
    if (config.type === 'none') {
      overlay.style.background = 'none';
      overlay.style.opacity = '0';
    } else if (config.type === 'color') {
      overlay.style.background = config.color;
      overlay.style.opacity = String(opacity);
    } else if (config.type === 'gradient') {
      overlay.style.background = config.gradient;
      overlay.style.opacity = String(opacity);
    } else {
      overlay.style.background = paint(config);
      overlay.style.opacity = String(opacity);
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
  for (const type of ['monolith:workspaceactivate', 'monolith:workspacechange']) {
    window.addEventListener(type, () => {
      if (current) applyAbove(current);
    });
  }
}
