import { enhanceLiquidGlass } from './liquid-glass';

export function show(message: string): void {
  const host = document.getElementById('toasts');
  if (!host) {
    console.warn('[v3] toast host missing');
    return;
  }

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');

  const text = document.createElement('span');
  text.className = 'toast__msg';
  text.textContent = message;
  toast.appendChild(text);

  host.appendChild(toast);
  const glassCleanup = enhanceLiquidGlass(toast);
  window.setTimeout(() => {
    glassCleanup();
    toast.remove();
  }, 4500);
}
