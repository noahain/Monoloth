export const ZOOM_LEVELS = [10, 25, 50, 75, 100, 125, 150, 200, 300, 400] as const;

export function fitScale(
  naturalWidth: number,
  naturalHeight: number,
  frameWidth: number,
  frameHeight: number
): number {
  if (naturalWidth <= 0 || naturalHeight <= 0 || frameWidth <= 0 || frameHeight <= 0) {
    return 1;
  }
  return Math.min(frameWidth / naturalWidth, frameHeight / naturalHeight, 1);
}

export function nextZoomLevel(
  currentPercent: number | null,
  fitPercent: number,
  direction: 1 | -1
): number | null {
  const base = currentPercent ?? fitPercent;
  if (direction > 0) {
    return ZOOM_LEVELS.find((level) => level > base) ?? null;
  }
  const lower = ZOOM_LEVELS.filter((level) => level < base);
  return lower[lower.length - 1] ?? null;
}

export function zoomScale(percent: number | null, fit: number): number {
  return percent === null ? fit : percent / 100;
}

export function formatZoom(percent: number | null): string {
  return percent === null ? 'Fit' : `${percent}%`;
}
