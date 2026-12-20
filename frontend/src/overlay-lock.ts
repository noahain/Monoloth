type RectLike = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'> & { width: number; height: number };
type OverlayRect = () => DOMRect | null;

const holders = new Map<symbol, OverlayRect | null>();

function emit(): void {
  window.dispatchEvent(new CustomEvent('monolith:overlaychange', { detail: { open: holders.size > 0 } }));
}

export function acquireOverlay(getRect?: OverlayRect): () => void {
  const id = Symbol('overlay');
  holders.set(id, getRect ?? null);
  emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (!holders.delete(id)) return;
    emit();
  };
}

export function isOverlayOpen(): boolean {
  return holders.size > 0;
}

export function overlayViewportRect(): DOMRect {
  return {
    left: 0,
    top: 0,
    right: window.innerWidth,
    bottom: window.innerHeight,
    width: window.innerWidth,
    height: window.innerHeight
  } as DOMRect;
}

export function overlayFullyCoversRect(rect: RectLike): boolean {
  for (const getRect of holders.values()) {
    if (!getRect) return true;
    const other = getRect();
    if (!other || other.width <= 0 || other.height <= 0) continue;
    if (
      other.left <= rect.left
      && other.top <= rect.top
      && other.right >= rect.right
      && other.bottom >= rect.bottom
    ) {
      return true;
    }
  }
  return false;
}

export function overlayCoversRect(rect: RectLike): boolean {
  for (const getRect of holders.values()) {
    if (!getRect) return true;
    const other = getRect();
    if (!other || other.width <= 0 || other.height <= 0) continue;
    if (
      other.left < rect.right
      && other.right > rect.left
      && other.top < rect.bottom
      && other.bottom > rect.top
    ) {
      return true;
    }
  }
  return false;
}
