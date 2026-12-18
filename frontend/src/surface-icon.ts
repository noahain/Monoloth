import { svgIcon } from './icons';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_SVG_CHARS = 100_000;
const MAX_SVG_ELEMENTS = 300;
const MAX_ATTRIBUTE_CHARS = 4096;

const SAFE_ELEMENTS = new Set([
  'svg',
  'g',
  'defs',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'mask',
  'use',
  'symbol'
]);

const SAFE_ATTRIBUTES = new Set([
  'id',
  'viewBox',
  'preserveAspectRatio',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'd',
  'points',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'opacity',
  'color',
  'transform',
  'clip-path',
  'clip-rule',
  'mask',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'clipPathUnits',
  'maskUnits',
  'maskContentUnits',
  'href'
]);

const iconCache = new Map<string, Promise<SVGSVGElement | null>>();

export function isSvgIconPath(path: string | undefined): boolean {
  return typeof path === 'string' && path.toLowerCase().endsWith('.svg');
}

function safeAttribute(name: string, value: string): { name: string; value: string } | null {
  const local = name === 'xlink:href' ? 'href' : name;
  if (!SAFE_ATTRIBUTES.has(local)) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_ATTRIBUTE_CHARS) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (local === 'href') {
    return /^#[A-Za-z_][\w:.-]*$/.test(trimmed) ? { name: 'href', value: trimmed } : null;
  }
  if (local === 'id') {
    return /^[A-Za-z_][\w:.-]*$/.test(trimmed) ? { name: 'id', value: trimmed } : null;
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('javascript:') || /expression\s*\(/i.test(trimmed)) return null;
  if (lower.includes('url(') && !/^url\(\s*(['"]?)#[A-Za-z_][\w:.-]*\1\s*\)$/.test(trimmed)) return null;
  return { name: local, value: trimmed };
}

function sanitizeElement(source: Element, state: { count: number }): Element | null {
  if (state.count >= MAX_SVG_ELEMENTS) return null;
  const tag = source.localName;
  if (!SAFE_ELEMENTS.has(tag) || source.namespaceURI !== SVG_NS) return null;
  const target = document.createElementNS(SVG_NS, tag);
  state.count += 1;
  for (const attribute of Array.from(source.attributes)) {
    const cleaned = safeAttribute(attribute.name, attribute.value);
    if (cleaned) target.setAttribute(cleaned.name, cleaned.value);
  }
  for (const child of Array.from(source.children)) {
    const safeChild = sanitizeElement(child, state);
    if (safeChild) target.appendChild(safeChild);
  }
  return target;
}

function parseSurfaceSvg(text: string): SVGSVGElement | null {
  if (!text.trim() || text.length > MAX_SVG_CHARS) return null;
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) return null;
  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = parsed.documentElement;
  if (!root || root.localName === 'parsererror' || parsed.querySelector('parsererror')) return null;
  if (root.localName !== 'svg' || root.namespaceURI !== SVG_NS) return null;
  const sanitized = sanitizeElement(root, { count: 0 });
  if (!sanitized) return null;
  sanitized.setAttribute('aria-hidden', 'true');
  sanitized.setAttribute('focusable', 'false');
  return sanitized as SVGSVGElement;
}

function loadSvgIcon(url: string): Promise<SVGSVGElement | null> {
  const cached = iconCache.get(url);
  if (cached) return cached;
  const pending = fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error('Icon request failed');
      return response.text();
    })
    .then((text) => parseSurfaceSvg(text))
    .catch(() => {
      iconCache.delete(url);
      return null;
    });
  iconCache.set(url, pending);
  return pending;
}

function mountSvg(host: HTMLElement, source: SVGSVGElement): void {
  const svg = source.cloneNode(true) as SVGSVGElement;
  const declarations = ['display:block', 'width:100%', 'height:100%'];
  if (!svg.hasAttribute('fill') && !svg.hasAttribute('stroke')) {
    declarations.push(
      'fill:none',
      'stroke:currentColor',
      'stroke-width:2',
      'stroke-linecap:round',
      'stroke-linejoin:round'
    );
  }
  const style = document.createElement('style');
  style.textContent = `svg{${declarations.join(';')}}`;
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.append(style, svg);
}

export function createSurfaceTabIcon(url: string): HTMLElement {
  const host = document.createElement('span');
  host.className = 'tab__icon tab__icon--svg';
  host.dataset.iconUrl = url;
  host.appendChild(svgIcon('i-extensions', 'i i--sm'));
  void loadSvgIcon(url).then((svg) => {
    if (!svg || host.dataset.iconUrl !== url) return;
    mountSvg(host, svg);
  });
  return host;
}
