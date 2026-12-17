export interface DisplacementOptions {
  radius: number;
  amount: number;
  refractionHeight: number;
  depthEffect?: number;
}

export interface LiquidGlassOptions {
  amount?: number;
  blur?: number;
  refractionHeight?: number;
  depthEffect?: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAP_SCALE = 0.5;
const DEFAULT_AMOUNT = 24;
const DEFAULT_BLUR = 4;
const DEFAULT_FROSTED_BLUR = 24;
const DEFAULT_REFRACTION_HEIGHT = 24;
const MAP_CACHE_LIMIT = 16;
const mapCache = new Map<string, string>();

export function sdRoundedRect(
  x: number,
  y: number,
  halfW: number,
  halfH: number,
  radius: number
): number {
  const cx = Math.abs(x) - (halfW - radius);
  const cy = Math.abs(y) - (halfH - radius);
  const outside = Math.hypot(Math.max(cx, 0), Math.max(cy, 0)) - radius;
  const inside = Math.min(Math.max(cx, cy), 0);
  return outside + inside;
}

export function gradSdRoundedRect(
  x: number,
  y: number,
  halfW: number,
  halfH: number,
  radius: number
): readonly [number, number] {
  const cx = Math.abs(x) - (halfW - radius);
  const cy = Math.abs(y) - (halfH - radius);
  const sx = x === 0 ? 1 : Math.sign(x);
  const sy = y === 0 ? 1 : Math.sign(y);
  if (cx >= 0 || cy >= 0) {
    const gx = Math.max(cx, 0);
    const gy = Math.max(cy, 0);
    const len = Math.hypot(gx, gy) || 1;
    return [sx * (gx / len), sy * (gy / len)];
  }
  const gradX = cx >= cy ? 1 : 0;
  return [sx * gradX, sy * (1 - gradX)];
}

export function circleMap(x: number): number {
  const c = Math.max(-1, Math.min(1, x));
  return 1 - Math.sqrt(1 - c * c);
}

export function buildDisplacementPixels(
  width: number,
  height: number,
  options: DisplacementOptions
): Uint8ClampedArray<ArrayBuffer> {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const data = new Uint8ClampedArray(new ArrayBuffer(w * h * 4));
  const halfW = w / 2;
  const halfH = h / 2;
  const radius = Math.min(options.radius, Math.min(halfW, halfH));
  const gradRadius = Math.min(radius * 1.5, Math.min(halfW, halfH));
  const depthEffect = options.depthEffect ?? 1;
  const amount = options.amount;
  const refractionHeight = Math.min(
    Math.max(options.refractionHeight, 0),
    Math.min(halfW, halfH)
  );
  const encode = (shift: number): number => Math.max(
    0,
    Math.min(255, Math.round(128 + 127 * (amount ? shift / amount : 0)))
  );

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const cx = x - halfW;
      const cy = y - halfH;
      let shiftX = 0;
      let shiftY = 0;
      const sd = sdRoundedRect(cx, cy, halfW, halfH, radius);
      if (sd < 0 && refractionHeight > 0 && -sd < refractionHeight) {
        const profile = circleMap(1 - -sd / refractionHeight);
        const [rawGx, rawGy] = gradSdRoundedRect(cx, cy, halfW, halfH, gradRadius);
        const len = Math.hypot(cx, cy) || 1;
        const gx = rawGx + depthEffect * (cx / len);
        const gy = rawGy + depthEffect * (cy / len);
        const glen = Math.hypot(gx, gy) || 1;
        const d = profile * amount;
        shiftX = -d * (gx / glen);
        shiftY = -d * (gy / glen);
      }
      const index = (y * w + x) * 4;
      data[index] = encode(shiftX);
      data[index + 1] = encode(shiftY);
      data[index + 2] = 128;
      data[index + 3] = 255;
    }
  }
  return data;
}

function displacementMapUri(
  cssWidth: number,
  cssHeight: number,
  radius: number,
  amount: number,
  refractionHeight: number,
  depthEffect: number
): string {
  const mapW = Math.max(1, Math.round(cssWidth * MAP_SCALE));
  const mapH = Math.max(1, Math.round(cssHeight * MAP_SCALE));
  const pixels = buildDisplacementPixels(mapW, mapH, {
    radius: radius * MAP_SCALE,
    amount: amount * MAP_SCALE,
    refractionHeight: refractionHeight * MAP_SCALE,
    depthEffect
  });
  const canvas = document.createElement('canvas');
  canvas.width = mapW;
  canvas.height = mapH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.putImageData(new ImageData(pixels, mapW, mapH), 0, 0);
  return canvas.toDataURL();
}

function cachedDisplacementMapUri(
  cssWidth: number,
  cssHeight: number,
  radius: number,
  amount: number,
  refractionHeight: number,
  depthEffect: number
): string {
  const key = [cssWidth, cssHeight, radius, amount, refractionHeight, depthEffect]
    .map((value) => Math.round(value * 100) / 100)
    .join('|');
  const cached = mapCache.get(key);
  if (cached !== undefined) {
    mapCache.delete(key);
    mapCache.set(key, cached);
    return cached;
  }
  const uri = displacementMapUri(
    cssWidth,
    cssHeight,
    radius,
    amount,
    refractionHeight,
    depthEffect
  );
  if (!uri) return uri;
  mapCache.set(key, uri);
  while (mapCache.size > MAP_CACHE_LIMIT) {
    const oldest = mapCache.keys().next().value;
    if (oldest === undefined) break;
    mapCache.delete(oldest);
  }
  return uri;
}

let filterCounter = 0;
let svgHost: SVGSVGElement | null = null;
let svgDefs: SVGDefsElement | null = null;

function ensureSvgHost(): SVGSVGElement | null {
  if (svgHost?.isConnected && svgDefs) return svgHost;
  const host = document.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
  host.setAttribute('width', '0');
  host.setAttribute('height', '0');
  host.setAttribute('aria-hidden', 'true');
  host.style.position = 'absolute';
  const defs = document.createElementNS(SVG_NS, 'defs') as SVGDefsElement;
  host.appendChild(defs);
  document.body.appendChild(host);
  svgHost = host;
  svgDefs = defs;
  return host;
}

function radiusOf(el: HTMLElement, width: number, height: number): number {
  const raw = window.getComputedStyle(el).getPropertyValue('border-top-left-radius').trim();
  if (raw.includes('%')) return Math.min(width, height) / 2;
  const parsed = Number.parseFloat(raw);
  if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  return Math.min(22, Math.min(width, height) / 2);
}

export function enhanceLiquidGlass(
  el: HTMLElement,
  options: LiquidGlassOptions = {}
): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};

  const amount = options.amount ?? DEFAULT_AMOUNT;
  const requestedBlur = options.blur;
  const depthEffect = options.depthEffect ?? 1;
  const filterId = `monolith-lg-${++filterCounter}`;
  const reduced = window.matchMedia?.('(prefers-reduced-transparency: reduce)');
  const contrast = window.matchMedia?.('(prefers-contrast: more)');

  let filterEl: SVGFilterElement | null = null;
  let imageEl: SVGFEImageElement | null = null;
  let width = 0;
  let height = 0;
  let applied = false;
  let cleaned = false;
  let frame = 0;

  function glassActive(): boolean {
    const skin = document.documentElement.dataset.skin;
    return (skin === 'glass' || skin === 'frosted')
      && !reduced?.matches
      && !contrast?.matches;
  }

  function clearStyle(): void {
    if (!applied) return;
    applied = false;
    el.style.removeProperty('backdrop-filter');
    el.style.removeProperty('-webkit-backdrop-filter');
  }

  function refresh(force = false): void {
    if (cleaned) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    if (w < 2 || h < 2 || !glassActive()) {
      clearStyle();
      return;
    }
    if (!force && w === width && h === height && applied) return;
    width = w;
    height = h;

    const host = ensureSvgHost();
    const defs = svgDefs;
    if (!host || !defs) {
      clearStyle();
      return;
    }

    const radius = radiusOf(el, w, h);
    const refractionHeight = Math.min(
      options.refractionHeight ?? DEFAULT_REFRACTION_HEIGHT,
      Math.min(w, h) / 2
    );
    const uri = cachedDisplacementMapUri(w, h, radius, amount, refractionHeight, depthEffect);
    if (!uri) {
      clearStyle();
      return;
    }

    if (!filterEl) {
      filterEl = document.createElementNS(SVG_NS, 'filter') as SVGFilterElement;
      imageEl = document.createElementNS(SVG_NS, 'feImage') as SVGFEImageElement;
      const displacement = document.createElementNS(
        SVG_NS,
        'feDisplacementMap'
      ) as SVGFEDisplacementMapElement;
      displacement.setAttribute('in', 'SourceGraphic');
      displacement.setAttribute('in2', 'map');
      displacement.setAttribute('scale', String(amount * 2));
      displacement.setAttribute('xChannelSelector', 'R');
      displacement.setAttribute('yChannelSelector', 'G');
      filterEl.append(imageEl, displacement);
      defs.appendChild(filterEl);
    }
    filterEl.setAttribute('id', filterId);
    filterEl.setAttribute('filterUnits', 'userSpaceOnUse');
    filterEl.setAttribute('x', '0');
    filterEl.setAttribute('y', '0');
    filterEl.setAttribute('width', String(w));
    filterEl.setAttribute('height', String(h));
    filterEl.setAttribute('color-interpolation-filters', 'sRGB');
    imageEl?.setAttribute('x', '0');
    imageEl?.setAttribute('y', '0');
    imageEl?.setAttribute('width', String(w));
    imageEl?.setAttribute('height', String(h));
    imageEl?.setAttribute('preserveAspectRatio', 'none');
    imageEl?.setAttribute('href', uri);
    imageEl?.setAttribute('result', 'map');

    const skin = document.documentElement.dataset.skin;
    const blur = requestedBlur ?? (skin === 'frosted' ? DEFAULT_FROSTED_BLUR : DEFAULT_BLUR);
    const value = `saturate(170%) blur(${blur}px) brightness(1.04) url(#${filterId})`;
    el.style.setProperty('backdrop-filter', value);
    el.style.setProperty('-webkit-backdrop-filter', value);
    applied = true;
  }

  function onEnvironmentChange(): void {
    if (glassActive()) refresh(true);
    else clearStyle();
  }

  const observer = typeof ResizeObserver === 'undefined'
    ? null
    : new ResizeObserver(() => {
        if (frame) return;
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          refresh();
        });
      });
  observer?.observe(el);
  reduced?.addEventListener?.('change', onEnvironmentChange);
  contrast?.addEventListener?.('change', onEnvironmentChange);
  window.addEventListener('monolith:themechange', onEnvironmentChange);
  refresh(true);

  return () => {
    if (cleaned) return;
    cleaned = true;
    observer?.disconnect();
    if (frame) window.cancelAnimationFrame(frame);
    reduced?.removeEventListener?.('change', onEnvironmentChange);
    contrast?.removeEventListener?.('change', onEnvironmentChange);
    window.removeEventListener('monolith:themechange', onEnvironmentChange);
    filterEl?.remove();
    clearStyle();
  };
}

let dialogsInstalled = false;

export function installLiquidGlassDialogs(): void {
  if (dialogsInstalled) return;
  dialogsInstalled = true;
  for (const el of document.querySelectorAll<HTMLElement>('dialog.modal, dialog.palette')) {
    enhanceLiquidGlass(el);
  }
}
