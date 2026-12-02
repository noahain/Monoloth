export type GradientType = 'linear' | 'radial';

export interface GradientStop {
  color: string;
  position: number;
}

export interface CustomGradient {
  name: string;
  type: GradientType;
  angle: number;
  stops: GradientStop[];
}

export const GRADIENT_MIN_COLORS = 2;
export const GRADIENT_MAX_COLORS = 6;

const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
const DEFAULT_ANGLE = 135;

function clampAngle(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_ANGLE;
  return Math.min(360, Math.max(0, Math.round(value)));
}

function clampPosition(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(100, Math.max(0, Math.round(value)));
}

function evenPosition(index: number, count: number): number {
  if (count <= 1) return 0;
  return Math.round((index / (count - 1)) * 100);
}

function readStop(raw: unknown, fallback: number): GradientStop | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const color = typeof record.color === 'string' && COLOR_PATTERN.test(record.color)
    ? record.color.toLowerCase()
    : null;
  if (!color) return null;
  return { color, position: clampPosition(record.position, fallback) };
}

function readStops(record: Record<string, unknown>): GradientStop[] {
  if (Array.isArray(record.stops)) {
    const raw = record.stops.slice(0, GRADIENT_MAX_COLORS);
    const stops = raw.flatMap((entry, index) => {
      const stop = readStop(entry, evenPosition(index, raw.length));
      return stop ? [stop] : [];
    });
    return stops.sort((first, second) => first.position - second.position);
  }

  if (Array.isArray(record.colors)) {
    const colors = record.colors
      .filter((color): color is string => typeof color === 'string' && COLOR_PATTERN.test(color))
      .map((color) => color.toLowerCase())
      .slice(0, GRADIENT_MAX_COLORS);
    return colors.map((color, index) => ({
      color,
      position: evenPosition(index, colors.length)
    }));
  }

  return [];
}

export function normalizeCustomGradients(raw: unknown): CustomGradient[] {
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const record = entry as Record<string, unknown>;
    const type = record.type;
    if (type !== 'linear' && type !== 'radial') return [];

    const stops = readStops(record);
    if (stops.length < GRADIENT_MIN_COLORS) return [];

    const name = typeof record.name === 'string' && record.name.trim()
      ? record.name.trim()
      : `Custom ${index + 1}`;

    return [{ name, type, angle: clampAngle(record.angle), stops }];
  });
}

export function gradientCss(gradient: CustomGradient): string {
  const stops = [...gradient.stops]
    .sort((first, second) => first.position - second.position)
    .map((stop) => `${stop.color} ${stop.position}%`)
    .join(', ');

  return gradient.type === 'radial'
    ? `radial-gradient(ellipse at center, ${stops})`
    : `linear-gradient(${gradient.angle}deg, ${stops})`;
}

export function nextGradientPosition(stops: GradientStop[]): number {
  if (stops.length < 2) return 50;

  const sorted = [...stops].sort((first, second) => first.position - second.position);
  let bestGap = -1;
  let best = 50;

  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const current = sorted[index];
    if (!previous || !current) continue;
    const gap = current.position - previous.position;
    if (gap > bestGap) {
      bestGap = gap;
      best = Math.round(previous.position + gap / 2);
    }
  }

  return bestGap > 0 ? best : 50;
}

export function defaultGradient(): CustomGradient {
  return {
    name: '',
    type: 'linear',
    angle: DEFAULT_ANGLE,
    stops: [
      { color: '#0a0a0a', position: 0 },
      { color: '#1a1a2e', position: 100 }
    ]
  };
}
