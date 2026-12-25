import rough from 'roughjs';
import type { Drawable, Options } from 'roughjs/bin/core';
import {
  WHITEBOARD_COLORS, absolutePoints, elementBounds, sceneBounds, selectionBounds, worldToScreen,
  type Rect, type ResizeHandle, type Viewport, type WhiteboardColor,
  type WhiteboardElement, type WhiteboardFontFamily, type WhiteboardPoint
} from './whiteboard-model';

export interface WhiteboardPalette {
  canvas: string;
  grid: string;
  select: string;
  handleFill: string;
  frameLabel: string;
  frameLine: string;
  swatches: Record<WhiteboardColor, string>;
  fills: Record<WhiteboardColor, string>;
  fontHand: string;
  fontSans: string;
  fontMono: string;
}

export interface WhiteboardRenderState {
  viewport: Viewport;
  palette: WhiteboardPalette;
  selection: ReadonlySet<string>;
  draft?: WhiteboardElement | null;
  marquee?: Rect | null;
  eraser?: WhiteboardPoint | null;
  editingId?: string | null;
  imageCache: Map<string, HTMLImageElement>;
}

export interface RenderSurface {
  ctx: CanvasRenderingContext2D;
  roughCanvas: ReturnType<typeof rough.canvas>;
}

const drawableCache = new Map<string, Drawable>();
const roughCanvasCache = new WeakMap<HTMLCanvasElement, ReturnType<typeof rough.canvas>>();
const scratchCanvas = document.createElement('canvas');
const scratchContext = scratchCanvas.getContext('2d');
const paletteProbe = document.createElement('span');
const generator = rough.generator();
let themeRevision = 0;
let cachedPalette: WhiteboardPalette | null = null;

const HANDLE_SIZE = 8;
const HANDLE_HIT_SIZE = 14;
const GRID_STEP = 24;
const STICKY_PADDING = 14;
const FRAME_TITLE_FONT = 13;
const MAX_DRAWABLE_CACHE = 2000;
const ARROWHEAD_LENGTH = 14;
const ARROWHEAD_ANGLE = Math.PI / 7;

function readToken(name: string): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!raw) return '';
  if (!raw.includes('color-mix')) return raw;
  paletteProbe.style.color = `var(${name})`;
  const resolved = getComputedStyle(paletteProbe).color;
  return resolved || raw;
}

export function bumpThemeRevision(): void {
  themeRevision += 1;
  cachedPalette = null;
  drawableCache.clear();
}

export function observeTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(() => {
    bumpThemeRevision();
    onChange();
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-skin', 'data-colors', 'data-motion', 'style', 'class'] });
  return () => observer.disconnect();
}

export function resolvePalette(): WhiteboardPalette {
  if (cachedPalette) return cachedPalette;
  paletteProbe.style.display = 'none';
  if (!paletteProbe.isConnected) document.body.appendChild(paletteProbe);
  const swatches = {} as Record<WhiteboardColor, string>;
  const fills = {} as Record<WhiteboardColor, string>;
  for (const color of WHITEBOARD_COLORS) {
    swatches[color] = readToken(`--wb-${color}`) || 'CanvasText';
    fills[color] = readToken(`--wb-fill-${color}`) || 'transparent';
  }
  cachedPalette = {
    canvas: readToken('--wb-canvas') || 'Canvas',
    grid: readToken('--wb-grid') || 'transparent',
    select: readToken('--wb-select') || 'Highlight',
    handleFill: readToken('--wb-handle-fill') || 'Canvas',
    frameLabel: readToken('--wb-frame-label') || 'CanvasText',
    frameLine: readToken('--wb-frame-line') || 'GrayText',
    swatches,
    fills,
    fontHand: getComputedStyle(document.documentElement).getPropertyValue('--wb-font-hand').trim() || 'cursive',
    fontSans: getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim() || 'sans-serif',
    fontMono: getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace'
  };
  return cachedPalette;
}

export function fontStack(family: WhiteboardFontFamily | undefined, palette: WhiteboardPalette): string {
  if (family === 'hand') return palette.fontHand;
  if (family === 'mono') return palette.fontMono;
  return palette.fontSans;
}

export interface TextLayout {
  lines: string[];
  width: number;
  height: number;
  lineHeight: number;
}

export function layoutText(
  text: string,
  fontSize: number,
  fontFamily: WhiteboardFontFamily | undefined,
  palette: WhiteboardPalette,
  maxWidth: number | null
): TextLayout {
  const ctx = scratchContext;
  const lineHeight = fontSize * 1.25;
  if (!ctx) {
    const lines = text.split('\n');
    return { lines, width: maxWidth ?? 0, height: lines.length * lineHeight, lineHeight };
  }
  ctx.font = `${fontSize}px ${fontStack(fontFamily, palette)}`;
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (maxWidth === null || !Number.isFinite(maxWidth)) {
      lines.push(paragraph);
      continue;
    }
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (current && ctx.measureText(candidate).width > maxWidth && ctx.measureText(word).width <= maxWidth) {
        lines.push(current);
        current = word;
      } else if (!current && ctx.measureText(word).width > maxWidth) {
        let chunk = '';
        for (const char of word) {
          if (chunk && ctx.measureText(chunk + char).width > maxWidth) {
            lines.push(chunk);
            chunk = char;
          } else {
            chunk += char;
          }
        }
        current = chunk;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }
  const safeLines = lines.length > 0 ? lines : [''];
  const width = Math.max(0, ...safeLines.map((line) => ctx.measureText(line).width));
  return { lines: safeLines, width, height: safeLines.length * lineHeight, lineHeight };
}

export function paletteColor(slot: WhiteboardElement['strokeColor'], palette: WhiteboardPalette): string {
  if (slot === 'none') return 'transparent';
  return palette.swatches[slot] ?? palette.swatches.ink;
}

export function fillColor(slot: WhiteboardElement['backgroundColor'], palette: WhiteboardPalette): string {
  if (slot === 'none') return 'transparent';
  return palette.fills[slot] ?? palette.fills.ink;
}

function dashArray(element: WhiteboardElement): number[] | undefined {
  if (element.strokeStyle === 'dashed') return [element.strokeWidth * 4, element.strokeWidth * 4];
  if (element.strokeStyle === 'dotted') return [element.strokeWidth, element.strokeWidth * 2];
  return undefined;
}

export function roughOptions(element: WhiteboardElement, palette: WhiteboardPalette): Options {
  const stroke = paletteColor(element.strokeColor, palette);
  const fill = element.fillStyle === 'none' || element.backgroundColor === 'none' ? undefined : fillColor(element.backgroundColor, palette);
  return {
    roughness: element.roughness,
    bowing: 0.5 + element.roughness * 0.5,
    stroke: stroke === 'transparent' ? 'none' : stroke,
    strokeWidth: element.strokeWidth,
    fill: fill && fill !== 'transparent' ? fill : undefined,
    fillStyle: element.fillStyle === 'cross-hatch' ? 'cross-hatch' : element.fillStyle === 'solid' ? 'solid' : 'hachure',
    fillWeight: Math.max(1, element.strokeWidth / 2),
    hachureGap: Math.max(4, element.strokeWidth * 4),
    seed: element.seed,
    strokeLineDash: dashArray(element),
    disableMultiStroke: element.roughness === 0
  };
}

function cachedDrawable(element: WhiteboardElement, build: () => Drawable): Drawable {
  const key = `${themeRevision}:${element.id}:${element.version}:${element.versionNonce}`;
  const cached = drawableCache.get(key);
  if (cached) return cached;
  const drawable = build();
  if (drawableCache.size > MAX_DRAWABLE_CACHE) {
    const first = drawableCache.keys().next().value;
    if (first) drawableCache.delete(first);
  }
  drawableCache.set(key, drawable);
  return drawable;
}

function drawRoughShape(surface: RenderSurface, element: WhiteboardElement, palette: WhiteboardPalette, shape: 'rectangle' | 'ellipse' | 'diamond'): void {
  const bounds = elementBounds(element);
  const options = roughOptions(element, palette);
  const drawable = cachedDrawable(element, () => {
    if (shape === 'rectangle') return generator.rectangle(bounds.x, bounds.y, bounds.width, bounds.height, options);
    if (shape === 'ellipse') return generator.ellipse(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, bounds.width, bounds.height, options);
    return generator.polygon(
      [
        [bounds.x + bounds.width / 2, bounds.y],
        [bounds.x + bounds.width, bounds.y + bounds.height / 2],
        [bounds.x + bounds.width / 2, bounds.y + bounds.height],
        [bounds.x, bounds.y + bounds.height / 2]
      ],
      options
    );
  });
  surface.roughCanvas.draw(drawable);
}

function drawArrowhead(ctx: CanvasRenderingContext2D, element: WhiteboardElement, palette: WhiteboardPalette, tip: WhiteboardPoint, previous: WhiteboardPoint): void {
  if (element.type !== 'arrow' || element.arrowhead === 'none') return;
  const color = paletteColor(element.strokeColor, palette);
  if (color === 'transparent') return;
  const angle = Math.atan2(tip.y - previous.y, tip.x - previous.x);
  const length = ARROWHEAD_LENGTH + element.strokeWidth * 2;
  const left = { x: tip.x - length * Math.cos(angle - ARROWHEAD_ANGLE), y: tip.y - length * Math.sin(angle - ARROWHEAD_ANGLE) };
  const right = { x: tip.x - length * Math.cos(angle + ARROWHEAD_ANGLE), y: tip.y - length * Math.sin(angle + ARROWHEAD_ANGLE) };
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = element.strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  if (element.arrowhead === 'triangle') {
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(left.x, left.y);
    ctx.lineTo(right.x, right.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(left.x, left.y);
    ctx.lineTo(tip.x, tip.y);
    ctx.lineTo(right.x, right.y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawLineElement(surface: RenderSurface, element: WhiteboardElement, palette: WhiteboardPalette): void {
  const points = absolutePoints(element);
  if (points.length < 2) return;
  const options = roughOptions(element, palette);
  const drawable = cachedDrawable(element, () => generator.linearPath(points.map((point) => [point.x, point.y]), options));
  surface.roughCanvas.draw(drawable);
  const tip = points[points.length - 1]!;
  const previous = points[points.length - 2]!;
  drawArrowhead(surface.ctx, element, palette, tip, previous);
}

export function freedrawPath(ctx: CanvasRenderingContext2D, points: WhiteboardPoint[]): void {
  if (points.length === 0) return;
  ctx.beginPath();
  if (points.length === 1) {
    ctx.moveTo(points[0]!.x, points[0]!.y);
    ctx.lineTo(points[0]!.x + 0.1, points[0]!.y + 0.1);
    return;
  }
  ctx.moveTo(points[0]!.x, points[0]!.y);
  for (let index = 1; index < points.length - 1; index += 1) {
    const current = points[index]!;
    const next = points[index + 1]!;
    const midX = (current.x + next.x) / 2;
    const midY = (current.y + next.y) / 2;
    ctx.quadraticCurveTo(current.x, current.y, midX, midY);
  }
  const last = points[points.length - 1]!;
  ctx.lineTo(last.x, last.y);
}

function drawFreedraw(surface: RenderSurface, element: WhiteboardElement, palette: WhiteboardPalette): void {
  const ctx = surface.ctx;
  const color = paletteColor(element.strokeColor, palette);
  if (color === 'transparent') return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = element.strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(dashArray(element) ?? []);
  freedrawPath(ctx, absolutePoints(element));
  ctx.stroke();
  ctx.restore();
}

function drawTextBlock(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  width: number | null,
  fontSize: number,
  fontFamily: WhiteboardFontFamily | undefined,
  align: 'left' | 'center' | 'right',
  color: string,
  palette: WhiteboardPalette
): TextLayout {
  ctx.font = `${fontSize}px ${fontStack(fontFamily, palette)}`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'alphabetic';
  const layout = layoutText(text, fontSize, fontFamily, palette, width);
  const anchorX = align === 'center' ? x + (width ?? layout.width) / 2 : align === 'right' ? x + (width ?? layout.width) : x;
  ctx.textAlign = align === 'center' ? 'center' : align === 'right' ? 'right' : 'left';
  layout.lines.forEach((line, index) => {
    ctx.fillText(line, anchorX, y + fontSize * 0.92 + index * layout.lineHeight);
  });
  return layout;
}

function drawTextElement(surface: RenderSurface, element: WhiteboardElement, palette: WhiteboardPalette): void {
  const bounds = elementBounds(element);
  const fontSize = element.fontSize ?? 20;
  const color = paletteColor(element.strokeColor, palette);
  drawTextBlock(
    surface.ctx,
    element.text ?? '',
    bounds.x,
    bounds.y,
    element.width,
    fontSize,
    element.fontFamily,
    element.textAlign ?? 'left',
    color,
    palette
  );
}

function drawStickyElement(surface: RenderSurface, element: WhiteboardElement, palette: WhiteboardPalette): void {
  const ctx = surface.ctx;
  const bounds = elementBounds(element);
  const radius = Math.min(12, bounds.width / 6, bounds.height / 6);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(bounds.x + radius, bounds.y);
  ctx.lineTo(bounds.x + bounds.width - radius, bounds.y);
  ctx.quadraticCurveTo(bounds.x + bounds.width, bounds.y, bounds.x + bounds.width, bounds.y + radius);
  ctx.lineTo(bounds.x + bounds.width, bounds.y + bounds.height - radius);
  ctx.quadraticCurveTo(bounds.x + bounds.width, bounds.y + bounds.height, bounds.x + bounds.width - radius, bounds.y + bounds.height);
  ctx.lineTo(bounds.x + radius, bounds.y + bounds.height);
  ctx.quadraticCurveTo(bounds.x, bounds.y + bounds.height, bounds.x, bounds.y + bounds.height - radius);
  ctx.lineTo(bounds.x, bounds.y + radius);
  ctx.quadraticCurveTo(bounds.x, bounds.y, bounds.x + radius, bounds.y);
  ctx.closePath();
  ctx.fillStyle = element.backgroundColor === 'none' ? palette.fills.yellow : fillColor(element.backgroundColor, palette);
  ctx.fill();
  ctx.strokeStyle = paletteColor(element.strokeColor, palette);
  ctx.lineWidth = Math.max(1, element.strokeWidth * 0.75);
  ctx.globalAlpha *= 0.35;
  ctx.stroke();
  ctx.restore();
  const textColor = paletteColor(element.strokeColor, palette);
  drawTextBlock(
    ctx,
    element.text ?? '',
    bounds.x + STICKY_PADDING,
    bounds.y + STICKY_PADDING,
    Math.max(1, bounds.width - STICKY_PADDING * 2),
    element.fontSize ?? 20,
    element.fontFamily,
    element.textAlign ?? 'left',
    textColor,
    palette
  );
}

function drawImageElement(surface: RenderSurface, element: WhiteboardElement, state: WhiteboardRenderState): void {
  const bounds = elementBounds(element);
  const image = element.assetId ? state.imageCache.get(element.assetId) : undefined;
  if (image && image.complete && image.naturalWidth > 0) {
    surface.ctx.drawImage(image, bounds.x, bounds.y, bounds.width, bounds.height);
    return;
  }
  const ctx = surface.ctx;
  ctx.save();
  ctx.fillStyle = fillColor('muted', state.palette);
  ctx.strokeStyle = state.palette.grid;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);
  ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
  ctx.restore();
}

function drawFrameElement(surface: RenderSurface, element: WhiteboardElement, palette: WhiteboardPalette): void {
  const ctx = surface.ctx;
  const bounds = elementBounds(element);
  ctx.save();
  ctx.strokeStyle = palette.frameLine;
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(bounds.x, bounds.y, bounds.width, bounds.height);
  ctx.setLineDash([]);
  ctx.fillStyle = palette.frameLabel;
  ctx.font = `${FRAME_TITLE_FONT}px ${palette.fontSans}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(element.name ?? 'Frame', bounds.x + 2, bounds.y - 8);
  ctx.restore();
}

function drawElement(surface: RenderSurface, element: WhiteboardElement, palette: WhiteboardPalette, state: WhiteboardRenderState): void {
  const ctx = surface.ctx;
  if (state.editingId === element.id && (element.type === 'text' || element.type === 'sticky')) {
    if (element.type === 'sticky') {
      ctx.save();
      ctx.globalAlpha *= element.opacity / 100;
      drawStickyElement({ ...surface, ctx }, { ...element, text: '' }, palette);
      ctx.restore();
    }
    return;
  }
  ctx.save();
  ctx.globalAlpha *= element.opacity / 100;
  switch (element.type) {
    case 'rectangle':
      drawRoughShape(surface, element, palette, 'rectangle');
      break;
    case 'ellipse':
      drawRoughShape(surface, element, palette, 'ellipse');
      break;
    case 'diamond':
      drawRoughShape(surface, element, palette, 'diamond');
      break;
    case 'line':
    case 'arrow':
      drawLineElement(surface, element, palette);
      break;
    case 'freedraw':
      drawFreedraw(surface, element, palette);
      break;
    case 'text':
      drawTextElement(surface, element, palette);
      break;
    case 'sticky':
      drawStickyElement(surface, element, palette);
      break;
    case 'image':
      drawImageElement(surface, element, state);
      break;
    case 'frame':
      drawFrameElement(surface, element, palette);
      break;
  }
  ctx.restore();
}

export function handlePositions(bounds: Rect, viewport: Viewport): Array<{ handle: ResizeHandle; x: number; y: number }> {
  const topLeft = worldToScreen({ x: bounds.x, y: bounds.y }, viewport);
  const bottomRight = worldToScreen({ x: bounds.x + bounds.width, y: bounds.y + bounds.height }, viewport);
  const midX = (topLeft.x + bottomRight.x) / 2;
  const midY = (topLeft.y + bottomRight.y) / 2;
  return [
    { handle: 'nw', x: topLeft.x, y: topLeft.y },
    { handle: 'n', x: midX, y: topLeft.y },
    { handle: 'ne', x: bottomRight.x, y: topLeft.y },
    { handle: 'e', x: bottomRight.x, y: midY },
    { handle: 'se', x: bottomRight.x, y: bottomRight.y },
    { handle: 's', x: midX, y: bottomRight.y },
    { handle: 'sw', x: topLeft.x, y: bottomRight.y },
    { handle: 'w', x: topLeft.x, y: midY }
  ];
}

export function hitResizeHandle(bounds: Rect, viewport: Viewport, screenPoint: WhiteboardPoint): ResizeHandle | null {
  const positions = handlePositions(bounds, viewport);
  for (const entry of positions) {
    if (Math.abs(screenPoint.x - entry.x) <= HANDLE_HIT_SIZE / 2 && Math.abs(screenPoint.y - entry.y) <= HANDLE_HIT_SIZE / 2) {
      return entry.handle;
    }
  }
  return null;
}

function drawSelectionOverlay(
  ctx: CanvasRenderingContext2D,
  elements: WhiteboardElement[],
  state: WhiteboardRenderState
): void {
  if (state.selection.size === 0) return;
  const bounds = selectionBounds(elements, state.selection);
  if (!bounds) return;
  const topLeft = worldToScreen({ x: bounds.x, y: bounds.y }, state.viewport);
  const bottomRight = worldToScreen({ x: bounds.x + bounds.width, y: bounds.y + bounds.height }, state.viewport);
  ctx.save();
  ctx.strokeStyle = state.palette.select;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([]);
  ctx.strokeRect(topLeft.x, topLeft.y, bottomRight.x - topLeft.x, bottomRight.y - topLeft.y);
  const single = state.selection.size === 1;
  if (single) {
    for (const position of handlePositions(bounds, state.viewport)) {
      ctx.fillStyle = state.palette.handleFill;
      ctx.strokeStyle = state.palette.select;
      ctx.lineWidth = 1.5;
      ctx.fillRect(position.x - HANDLE_SIZE / 2, position.y - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE);
      ctx.strokeRect(position.x - HANDLE_SIZE / 2, position.y - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE);
    }
  }
  ctx.restore();
}

function drawGrid(ctx: CanvasRenderingContext2D, state: WhiteboardRenderState): void {
  const { viewport, palette } = state;
  let step = GRID_STEP;
  while ((viewport.width / viewport.zoom) / step > 160 || (viewport.height / viewport.zoom) / step > 120) step *= 2;
  const startX = Math.floor(viewport.scrollX / step) * step;
  const startY = Math.floor(viewport.scrollY / step) * step;
  const endX = viewport.scrollX + viewport.width / viewport.zoom;
  const endY = viewport.scrollY + viewport.height / viewport.zoom;
  const radius = Math.max(0.75, 1 / viewport.zoom);
  ctx.save();
  ctx.fillStyle = palette.grid;
  ctx.beginPath();
  for (let x = startX; x <= endX; x += step) {
    for (let y = startY; y <= endY; y += step) {
      ctx.moveTo(x + radius, y);
      ctx.arc(x, y, radius, 0, Math.PI * 2);
    }
  }
  ctx.fill();
  ctx.restore();
}

function renderSurfaceFor(canvas: HTMLCanvasElement): RenderSurface | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  let roughCanvas = roughCanvasCache.get(canvas);
  if (!roughCanvas) {
    roughCanvas = rough.canvas(canvas);
    roughCanvasCache.set(canvas, roughCanvas);
  }
  return { ctx, roughCanvas };
}

function paintElements(surface: RenderSurface, elements: WhiteboardElement[], palette: WhiteboardPalette, state: WhiteboardRenderState): void {
  const frames = elements.filter((element) => element.type === 'frame');
  const others = elements.filter((element) => element.type !== 'frame');
  for (const element of [...frames, ...others]) {
    drawElement(surface, element, palette, state);
  }
  if (state.draft) drawElement(surface, state.draft, palette, state);
}

export function renderScene(canvas: HTMLCanvasElement, elements: WhiteboardElement[], state: WhiteboardRenderState): void {
  const surface = renderSurfaceFor(canvas);
  if (!surface) return;
  const { ctx } = surface;
  const { viewport, palette } = state;
  const dpr = viewport.width > 0 ? canvas.width / viewport.width : 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = palette.canvas;
  ctx.fillRect(0, 0, viewport.width, viewport.height);
  ctx.save();
  ctx.translate(-viewport.scrollX * viewport.zoom, -viewport.scrollY * viewport.zoom);
  ctx.scale(viewport.zoom, viewport.zoom);
  drawGrid(ctx, state);
  paintElements(surface, elements, palette, state);
  ctx.restore();
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawSelectionOverlay(ctx, elements, state);
  if (state.marquee) {
    const start = worldToScreen({ x: state.marquee.x, y: state.marquee.y }, viewport);
    ctx.strokeStyle = palette.select;
    ctx.fillStyle = palette.grid;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.fillRect(start.x, start.y, state.marquee.width * viewport.zoom, state.marquee.height * viewport.zoom);
    ctx.strokeRect(start.x, start.y, state.marquee.width * viewport.zoom, state.marquee.height * viewport.zoom);
  }
  if (state.eraser) {
    const screen = worldToScreen(state.eraser, viewport);
    ctx.strokeStyle = palette.select;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(screen.x, screen.y, 12, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

export function renderElementPreview(
  canvas: HTMLCanvasElement,
  elements: WhiteboardElement[],
  bounds: Rect,
  scale: number,
  palette: WhiteboardPalette,
  imageCache: Map<string, HTMLImageElement>
): void {
  const surface = renderSurfaceFor(canvas);
  if (!surface) return;
  const { ctx } = surface;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = palette.canvas;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, -bounds.x * scale, -bounds.y * scale);
  const dummyViewport: Viewport = { scrollX: 0, scrollY: 0, zoom: 1, width: canvas.width / scale, height: canvas.height / scale };
  paintElements(surface, elements, palette, { viewport: dummyViewport, palette, selection: new Set(), imageCache });
}

export function exportSize(elements: WhiteboardElement[], padding: number, scale: number): { bounds: Rect; width: number; height: number } | null {
  const raw = elements.length > 0 ? sceneBounds(elements) : null;
  if (!raw) return null;
  const bounds = { x: raw.x - padding, y: raw.y - padding, width: raw.width + padding * 2, height: raw.height + padding * 2 };
  return { bounds, width: Math.max(1, Math.ceil(bounds.width * scale)), height: Math.max(1, Math.ceil(bounds.height * scale)) };
}

export function loadImageAsset(assetId: string, dataUrl: string, cache: Map<string, HTMLImageElement>): Promise<void> {
  const existing = cache.get(assetId);
  if (existing && existing.complete && existing.naturalWidth > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      cache.set(assetId, image);
      resolve();
    };
    image.onerror = () => reject(new Error('Could not load image'));
    image.src = dataUrl;
  });
}
