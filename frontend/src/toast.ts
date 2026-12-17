import { enhanceLiquidGlass } from './liquid-glass';
import { motionMode, reducedMotion } from './motion';

function toastRects(host: HTMLElement, exclude: HTMLElement): Map<HTMLElement, DOMRect> {
  const rects = new Map<HTMLElement, DOMRect>();
  host.querySelectorAll<HTMLElement>(':scope > .toast').forEach((element) => {
    if (element !== exclude && !element.classList.contains('is-leaving')) {
      rects.set(element, element.getBoundingClientRect());
    }
  });
  return rects;
}

function settleToasts(rects: Map<HTMLElement, DOMRect>): void {
  if (reducedMotion() || rects.size === 0) return;
  const moving: HTMLElement[] = [];
  for (const [element, rect] of rects) {
    if (!element.isConnected) continue;
    const delta = rect.top - element.getBoundingClientRect().top;
    if (Math.abs(delta) < 0.5) continue;
    element.style.transition = 'none';
    element.style.transform = `translate3d(0, ${delta}px, 0)`;
    moving.push(element);
  }
  if (moving.length === 0) return;
  const host = moving[0]?.parentElement;
  void host?.offsetWidth;
  const fluid = motionMode() === 'fluid';
  for (const element of moving) {
    element.style.transition = fluid ? 'transform .34s var(--spring-soft)' : '';
    element.style.transform = '';
  }
  window.setTimeout(() => {
    for (const element of moving) {
      element.style.transition = '';
      element.style.transform = '';
    }
  }, fluid ? 380 : 180);
}

export function show(message: string): void {
  const host = document.getElementById('toasts');
  if (!host) {
    console.warn('[v3] toast host missing');
    return;
  }

  const toast = document.createElement('div');
  toast.className = 'toast is-entering';
  toast.setAttribute('role', 'status');

  const text = document.createElement('span');
  text.className = 'toast__msg';
  text.textContent = message;
  toast.appendChild(text);

  const previous = toastRects(host, toast);
  host.appendChild(toast);
  const glassCleanup = enhanceLiquidGlass(toast);
  void toast.offsetWidth;
  toast.classList.remove('is-entering');
  settleToasts(previous);

  const remove = (): void => {
    if (toast.classList.contains('is-leaving') || !toast.isConnected) return;
    const siblings = toastRects(host, toast);
    if (reducedMotion()) {
      glassCleanup();
      toast.remove();
      settleToasts(siblings);
      return;
    }
    const rect = toast.getBoundingClientRect();
    toast.style.position = 'fixed';
    toast.style.left = `${rect.left}px`;
    toast.style.top = `${rect.top}px`;
    toast.style.width = `${rect.width}px`;
    toast.style.height = `${rect.height}px`;
    toast.style.margin = '0';
    void toast.offsetWidth;
    toast.classList.add('is-leaving');
    settleToasts(siblings);
    window.setTimeout(() => {
      glassCleanup();
      toast.remove();
    }, motionMode() === 'fluid' ? 260 : 220);
  };

  window.setTimeout(remove, 4500);
}
