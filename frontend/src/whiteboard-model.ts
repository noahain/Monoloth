export type WhiteboardColor = 'ink' | 'muted' | 'accent' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'violet' | 'pink';
export type WhiteboardColorSlot = WhiteboardColor | 'none';
export type WhiteboardFillStyle = 'hachure' | 'cross-hatch' | 'solid' | 'none';
export type WhiteboardStrokeStyle = 'solid' | 'dashed' | 'dotted';
export type WhiteboardArrowhead = 'arrow' | 'triangle' | 'none';
export type WhiteboardFontFamily = 'hand' | 'sans' | 'mono';
export type WhiteboardTextAlign = 'left' | 'center' | 'right';
export type WhiteboardElementType =
  | 'rectangle'
  | 'ellipse'
  | 'diamond'
  | 'line'
  | 'arrow'
  | 'freedraw'
  | 'text'
  | 'sticky'
  | 'image'
  | 'frame';

export type WhiteboardTool = 'select' | 'rectangle' | 'ellipse' | 'diamond' | 'line' | 'arrow' | 'freedraw' | 'text' | 'sticky' | 'image' | 'eraser' | 'frame';
export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export interface WhiteboardPoint {
  x: number;
  y: number;
}

export interface WhiteboardElement {
  id: string;
  type: WhiteboardElementType;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  strokeColor: WhiteboardColorSlot;
  backgroundColor: WhiteboardColorSlot;
  fillStyle: WhiteboardFillStyle;
  strokeWidth: number;
  strokeStyle: WhiteboardStrokeStyle;
  roughness: number;
  opacity: number;
  seed: number;
  version: number;
  versionNonce: number;
  updatedAt: number;
  frameId?: string;
  points?: WhiteboardPoint[];
  arrowhead?: WhiteboardArrowhead;
  text?: string;
  fontFamily?: WhiteboardFontFamily;
  fontSize?: number;
  textAlign?: WhiteboardTextAlign;
  containerId?: string;
  assetId?: string;
  naturalWidth?: number;
  naturalHeight?: number;
  name?: string;
}

export interface WhiteboardAsset {
  id: string;
  mimeType: string;
  fileName: string;
  width: number;
  height: number;
  size: number;
  createdAt: number;
}

export interface WhiteboardAppState {
  scrollX: number;
  scrollY: number;
  zoom: number;
}

export interface WhiteboardDocument {
  version: number;
  id: string;
  name: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
  elements: WhiteboardElement[];
  assets: WhiteboardAsset[];
  appState: WhiteboardAppState;
}

export interface WhiteboardSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  elementCount: number;
}

export interface WhiteboardCommit {
  upsert: WhiteboardElement[];
  delete: string[];
  appState?: WhiteboardAppState;
}

export interface WhiteboardStyle {
  strokeColor: WhiteboardColorSlot;
  backgroundColor: WhiteboardColorSlot;
  fillStyle: WhiteboardFillStyle;
  strokeWidth: number;
  strokeStyle: WhiteboardStrokeStyle;
  roughness: number;
  opacity: number;
  fontFamily: WhiteboardFontFamily;
  fontSize: number;
  textAlign: WhiteboardTextAlign;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Viewport {
  scrollX: number;
  scrollY: number;
  zoom: number;
  width: number;
  height: number;
}

export const WHITEBOARD_COLORS: ReadonlyArray<WhiteboardColor> = ['ink', 'muted', 'accent', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'pink'];
export const WHITEBOARD_COLOR_SLOTS: ReadonlyArray<WhiteboardColorSlot> = [...WHITEBOARD_COLORS, 'none'];
export const WHITEBOARD_STROKE_WIDTHS: ReadonlyArray<number> = [1, 2, 4];
export const WHITEBOARD_FONT_SIZES: ReadonlyArray<number> = [16, 20, 28, 36];
export const WHITEBOARD_FILL_STYLES: ReadonlyArray<WhiteboardFillStyle> = ['hachure', 'cross-hatch', 'solid', 'none'];
export const WHITEBOARD_STROKE_STYLES: ReadonlyArray<WhiteboardStrokeStyle> = ['solid', 'dashed', 'dotted'];
export const WHITEBOARD_ARROWHEADS: ReadonlyArray<WhiteboardArrowhead> = ['arrow', 'triangle', 'none'];
export const WHITEBOARD_FONT_FAMILIES: ReadonlyArray<WhiteboardFontFamily> = ['hand', 'sans', 'mono'];
export const WHITEBOARD_TEXT_ALIGNS: ReadonlyArray<WhiteboardTextAlign> = ['left', 'center', 'right'];
export const WHITEBOARD_ELEMENT_TYPES: ReadonlyArray<WhiteboardElementType> = [
  'rectangle', 'ellipse', 'diamond', 'line', 'arrow', 'freedraw', 'text', 'sticky', 'image', 'frame'
];

export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 8;
export const UNDO_LIMIT = 100;
export const EXPORT_PADDING = 24;
export const MIN_ELEMENT_SIZE = 2;
export const SELECTION_TOLERANCE = 8;

export const DEFAULT_STYLE: WhiteboardStyle = {
  strokeColor: 'ink',
  backgroundColor: 'none',
  fillStyle: 'hachure',
  strokeWidth: 2,
  strokeStyle: 'solid',
  roughness: 1,
  opacity: 100,
  fontFamily: 'sans',
  fontSize: 20,
  textAlign: 'left'
};

function randomHex(length: number): string {
  let result = '';
  for (let index = 0; index < length; index += 1) {
    result += Math.floor(Math.random() * 16).toString(16);
  }
  return result;
}

export function newElementId(): string {
  return `el${randomHex(8)}`;
}

export function newVersionNonce(): number {
  return Math.floor(Math.random() * 0xffffffff) >>> 0;
}

export function newSeed(): number {
  return Math.max(1, Math.floor(Math.random() * 0xffffffff) >>> 0);
}

export function isWhiteboardColorSlot(value: unknown): value is WhiteboardColorSlot {
  return typeof value === 'string' && (WHITEBOARD_COLOR_SLOTS as ReadonlyArray<string>).includes(value);
}

export function isElementType(value: unknown): value is WhiteboardElementType {
  return typeof value === 'string' && (WHITEBOARD_ELEMENT_TYPES as ReadonlyArray<string>).includes(value);
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

export function sanitizeBoardName(raw: string): string {
  const trimmed = raw.trim().slice(0, 120);
  return trimmed || 'Untitled board';
}

export function createElement(
  type: WhiteboardElementType,
  x: number,
  y: number,
  width: number,
  height: number,
  style: WhiteboardStyle = DEFAULT_STYLE,
  extra: Partial<WhiteboardElement> = {}
): WhiteboardElement {
  const now = Date.now();
  const base: WhiteboardElement = {
    id: newElementId(),
    type,
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: style.strokeColor,
    backgroundColor: type === 'sticky' ? (style.backgroundColor === 'none' ? 'yellow' : style.backgroundColor) : style.backgroundColor,
    fillStyle: type === 'sticky' ? 'solid' : style.fillStyle,
    strokeWidth: style.strokeWidth,
    strokeStyle: style.strokeStyle,
    roughness: style.roughness,
    opacity: style.opacity,
    seed: newSeed(),
    version: 1,
    versionNonce: newVersionNonce(),
    updatedAt: now
  };
  if (type === 'text' || type === 'sticky') {
    base.text = '';
    base.fontFamily = style.fontFamily;
    base.fontSize = style.fontSize;
    base.textAlign = style.textAlign;
  }
  if (type === 'line' || type === 'arrow') {
    base.points = [{ x: 0, y: 0 }, { x: width, y: height }];
    base.arrowhead = type === 'arrow' ? 'arrow' : 'none';
  }
  if (type === 'freedraw') {
    base.points = [{ x: 0, y: 0 }];
  }
  if (type === 'frame') {
    base.name = 'Frame';
  }
  return { ...base, ...extra, id: extra.id ?? base.id };
}

export function rectFromPoints(start: WhiteboardPoint, end: WhiteboardPoint): Rect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y)
  };
}

export function createElementFromDrag(
  type: WhiteboardElementType,
  start: WhiteboardPoint,
  end: WhiteboardPoint,
  style: WhiteboardStyle = DEFAULT_STYLE,
  options: { constrain?: boolean; keepAspect?: boolean } = {}
): WhiteboardElement {
  let target = end;
  if (options.constrain && (type === 'rectangle' || type === 'ellipse' || type === 'diamond')) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const size = Math.max(Math.abs(dx), Math.abs(dy));
    target = { x: start.x + Math.sign(dx || 1) * size, y: start.y + Math.sign(dy || 1) * size };
  }
  let rect = rectFromPoints(start, target);
  if (options.keepAspect) {
    const size = Math.max(rect.width, rect.height);
    rect = {
      x: start.x <= target.x ? start.x : start.x - size,
      y: start.y <= target.y ? start.y : start.y - size,
      width: size,
      height: size
    };
  }
  if (type === 'frame') {
    return createElement(type, rect.x, rect.y, Math.max(rect.width, 1), Math.max(rect.height, 1), style, { name: `Frame` });
  }
  if (type === 'sticky') {
    const width = Math.max(rect.width, 120);
    const height = Math.max(rect.height, 100);
    return createElement(type, rect.x, rect.y, width, height, style);
  }
  return createElement(type, rect.x, rect.y, Math.max(rect.width, 1), Math.max(rect.height, 1), style);
}

export function constrainAngle(start: WhiteboardPoint, end: WhiteboardPoint, steps = 24): WhiteboardPoint {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return end;
  const step = (Math.PI * 2) / steps;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  return { x: start.x + Math.cos(angle) * length, y: start.y + Math.sin(angle) * length };
}

export function absolutePoints(element: WhiteboardElement): WhiteboardPoint[] {
  return (element.points ?? []).map((point) => ({ x: element.x + point.x, y: element.y + point.y }));
}

export function normalizeLineElement(element: WhiteboardElement, points: WhiteboardPoint[]): WhiteboardElement {
  if (points.length === 0) return element;
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return {
    ...element,
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
    points: points.map((point) => ({ x: point.x - minX, y: point.y - minY }))
  };
}

export function screenToWorld(point: WhiteboardPoint, viewport: Viewport): WhiteboardPoint {
  return {
    x: viewport.scrollX + point.x / viewport.zoom,
    y: viewport.scrollY + point.y / viewport.zoom
  };
}

export function worldToScreen(point: WhiteboardPoint, viewport: Viewport): WhiteboardPoint {
  return {
    x: (point.x - viewport.scrollX) * viewport.zoom,
    y: (point.y - viewport.scrollY) * viewport.zoom
  };
}

export function zoomAtPoint(viewport: Viewport, screenX: number, screenY: number, nextZoom: number): Viewport {
  const zoom = clampNumber(nextZoom, ZOOM_MIN, ZOOM_MAX);
  const world = screenToWorld({ x: screenX, y: screenY }, viewport);
  return {
    ...viewport,
    zoom,
    scrollX: world.x - screenX / zoom,
    scrollY: world.y - screenY / zoom
  };
}

export function normalizeRect(rect: Rect): Rect {
  const x = rect.width < 0 ? rect.x + rect.width : rect.x;
  const y = rect.height < 0 ? rect.y + rect.height : rect.y;
  return { x, y, width: Math.abs(rect.width), height: Math.abs(rect.height) };
}

export function elementBounds(element: WhiteboardElement): Rect {
  return normalizeRect({ x: element.x, y: element.y, width: element.width, height: element.height });
}

export function unionBounds(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const rect of rects) {
    const normalized = normalizeRect(rect);
    minX = Math.min(minX, normalized.x);
    minY = Math.min(minY, normalized.y);
    maxX = Math.max(maxX, normalized.x + normalized.width);
    maxY = Math.max(maxY, normalized.y + normalized.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function inflateRect(rect: Rect, padding: number): Rect {
  return {
    x: rect.x - padding,
    y: rect.y - padding,
    width: rect.width + padding * 2,
    height: rect.height + padding * 2
  };
}

export function sceneBounds(elements: WhiteboardElement[]): Rect | null {
  return unionBounds(elements.map(elementBounds));
}

export function pointInRect(point: WhiteboardPoint, rect: Rect): boolean {
  const normalized = normalizeRect(rect);
  return point.x >= normalized.x && point.x <= normalized.x + normalized.width && point.y >= normalized.y && point.y <= normalized.y + normalized.height;
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  const left = normalizeRect(a);
  const right = normalizeRect(b);
  return left.x <= right.x + right.width && left.x + left.width >= right.x && left.y <= right.y + right.height && left.y + left.height >= right.y;
}

export function rectContainsRect(outer: Rect, inner: Rect): boolean {
  const big = normalizeRect(outer);
  const small = normalizeRect(inner);
  return small.x >= big.x && small.y >= big.y && small.x + small.width <= big.x + big.width && small.y + small.height <= big.y + big.height;
}

function distanceToSegment(point: WhiteboardPoint, start: WhiteboardPoint, end: WhiteboardPoint): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

export function hitTestElement(element: WhiteboardElement, point: WhiteboardPoint, tolerance = SELECTION_TOLERANCE): boolean {
  const bounds = elementBounds(element);
  const pad = tolerance;
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  switch (element.type) {
    case 'frame': {
      const titleHeight = 24;
      const border = Math.max(6, tolerance);
      const titleBox: Rect = { x: bounds.x, y: bounds.y - titleHeight, width: Math.min(bounds.width, Math.max(80, (element.name ?? 'Frame').length * 9 + 24)), height: titleHeight };
      const onTitle = pointInRect(point, inflateRect(titleBox, pad));
      const onBorder = point.x >= bounds.x - border && point.x <= bounds.x + bounds.width + border && point.y >= bounds.y - border && point.y <= bounds.y + bounds.height + border
        && !(point.x > bounds.x + border && point.x < bounds.x + bounds.width - border && point.y > bounds.y + border && point.y < bounds.y + bounds.height - border);
      return onTitle || onBorder;
    }
    case 'ellipse': {
      const rx = bounds.width / 2 + pad;
      const ry = bounds.height / 2 + pad;
      if (rx <= 0 || ry <= 0) return false;
      const dx = (point.x - cx) / rx;
      const dy = (point.y - cy) / ry;
      return dx * dx + dy * dy <= 1;
    }
    case 'diamond': {
      const rx = bounds.width / 2 + pad;
      const ry = bounds.height / 2 + pad;
      if (rx <= 0 || ry <= 0) return false;
      return Math.abs((point.x - cx) / rx) + Math.abs((point.y - cy) / ry) <= 1;
    }
    case 'line':
    case 'arrow':
    case 'freedraw': {
      const points = absolutePoints(element);
      const widthTolerance = Math.max(pad, element.strokeWidth * 2);
      if (points.length === 1) return Math.hypot(point.x - points[0]!.x, point.y - points[0]!.y) <= widthTolerance;
      for (let index = 0; index < points.length - 1; index += 1) {
        if (distanceToSegment(point, points[index]!, points[index + 1]!) <= widthTolerance) return true;
      }
      return false;
    }
    default:
      return pointInRect(point, inflateRect(bounds, pad));
  }
}

export function hitTestScene(elements: WhiteboardElement[], point: WhiteboardPoint, tolerance = SELECTION_TOLERANCE): WhiteboardElement | null {
  for (let index = elements.length - 1; index >= 0; index -= 1) {
    const element = elements[index]!;
    if (element.type === 'frame') continue;
    if (hitTestElement(element, point, tolerance)) return element;
  }
  for (let index = elements.length - 1; index >= 0; index -= 1) {
    const element = elements[index]!;
    if (element.type !== 'frame') continue;
    if (hitTestElement(element, point, tolerance)) return element;
  }
  return null;
}

export function elementsInRect(elements: WhiteboardElement[], marquee: Rect): WhiteboardElement[] {
  const rect = normalizeRect(marquee);
  return elements.filter((element) => {
    const bounds = elementBounds(element);
    return element.type === 'frame' ? rectContainsRect(rect, bounds) : rectsIntersect(bounds, rect);
  });
}

export function selectionBounds(elements: WhiteboardElement[], ids: Iterable<string>): Rect | null {
  const idSet = new Set(ids);
  return unionBounds(elements.filter((element) => idSet.has(element.id)).map(elementBounds));
}

export function bumpElement(element: WhiteboardElement, patch: Partial<WhiteboardElement>): WhiteboardElement {
  return {
    ...element,
    ...patch,
    version: element.version + 1,
    versionNonce: newVersionNonce(),
    updatedAt: Date.now()
  };
}

function scalePoints(element: WhiteboardElement, oldWidth: number, oldHeight: number, newWidth: number, newHeight: number): WhiteboardPoint[] | undefined {
  if (!element.points) return undefined;
  const scaleX = oldWidth === 0 ? 1 : newWidth / oldWidth;
  const scaleY = oldHeight === 0 ? 1 : newHeight / oldHeight;
  return element.points.map((point) => ({ x: point.x * scaleX, y: point.y * scaleY }));
}

function resizeRectForHandle(rect: Rect, handle: ResizeHandle, pointer: WhiteboardPoint, minSize: number, keepAspect: boolean): Rect {
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  const horizontal = handle.includes('w') ? 'w' : handle.includes('e') ? 'e' : null;
  const vertical = handle.includes('n') ? 'n' : handle.includes('s') ? 's' : null;
  let left = rect.x;
  let top = rect.y;
  let width = rect.width;
  let height = rect.height;
  if (horizontal === 'w') {
    left = Math.min(pointer.x, right - minSize);
    width = right - left;
  } else if (horizontal === 'e') {
    width = Math.max(minSize, pointer.x - rect.x);
  }
  if (vertical === 'n') {
    top = Math.min(pointer.y, bottom - minSize);
    height = bottom - top;
  } else if (vertical === 's') {
    height = Math.max(minSize, pointer.y - rect.y);
  }
  if (keepAspect && rect.width > 0 && rect.height > 0) {
    const aspect = rect.width / rect.height;
    const both = horizontal !== null && vertical !== null;
    if (both) {
      if (width / aspect >= height) height = width / aspect;
      else width = height * aspect;
    } else if (horizontal !== null) {
      height = width / aspect;
    } else {
      width = height * aspect;
    }
    if (horizontal === 'w') left = right - width;
    if (vertical === 'n') top = bottom - height;
  }
  return { x: left, y: top, width: Math.max(minSize, width), height: Math.max(minSize, height) };
}

export function resizeElements(
  elements: WhiteboardElement[],
  ids: Iterable<string>,
  handle: ResizeHandle,
  pointer: WhiteboardPoint,
  options: { keepAspect?: boolean; minSize?: number } = {}
): WhiteboardElement[] {
  const idSet = new Set(ids);
  const selected = elements.filter((element) => idSet.has(element.id));
  if (selected.length === 0) return elements;
  const original = unionBounds(selected.map(elementBounds));
  if (!original) return elements;
  const minSize = options.minSize ?? MIN_ELEMENT_SIZE;
  const keepAspect = options.keepAspect ?? false;
  const next = resizeRectForHandle(original, handle, pointer, minSize, keepAspect);
  if (selected.length === 1) {
    const element = selected[0]!;
    const bounds = elementBounds(element);
    const points = scalePoints(element, bounds.width, bounds.height, next.width, next.height);
    return syncFrameMembership(elements.map((entry) => {
      if (entry.id !== element.id) return entry;
      return bumpElement(entry, {
        x: next.x,
        y: next.y,
        width: next.width,
        height: next.height,
        ...(points ? { points } : {})
      });
    }));
  }
  const scaleX = original.width === 0 ? 1 : next.width / original.width;
  const scaleY = original.height === 0 ? 1 : next.height / original.height;
  return syncFrameMembership(elements.map((entry) => {
    if (!idSet.has(entry.id)) return entry;
    const bounds = elementBounds(entry);
    const width = Math.max(minSize, bounds.width * scaleX);
    const height = Math.max(minSize, bounds.height * scaleY);
    const x = next.x + (bounds.x - original.x) * scaleX;
    const y = next.y + (bounds.y - original.y) * scaleY;
    const points = scalePoints(entry, bounds.width, bounds.height, width, height);
    return bumpElement(entry, { x, y, width, height, ...(points ? { points } : {}) });
  }));
}

export function frameContainsPoint(frame: WhiteboardElement, point: WhiteboardPoint): boolean {
  return pointInRect(point, elementBounds(frame));
}

export function syncFrameMembership(elements: WhiteboardElement[]): WhiteboardElement[] {
  const frames = elements.filter((element) => element.type === 'frame');
  return elements.map((element) => {
    if (element.type === 'frame') {
      const { frameId: _ignored, ...frame } = element;
      return frame as WhiteboardElement;
    }
    const bounds = elementBounds(element);
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const container = [...frames].reverse().find((frame) => frameContainsPoint(frame, center));
    if (container) return { ...element, frameId: container.id };
    if (!element.frameId) return element;
    const { frameId: _removed, ...rest } = element;
    return rest as WhiteboardElement;
  });
}

export function moveElements(elements: WhiteboardElement[], ids: Iterable<string>, dx: number, dy: number): WhiteboardElement[] {
  if (dx === 0 && dy === 0) return elements;
  const idSet = new Set(ids);
  const synced = syncFrameMembership(elements);
  const selectedFrames = new Set(synced.filter((element) => idSet.has(element.id) && element.type === 'frame').map((element) => element.id));
  const movedIds = new Set<string>(idSet);
  for (const element of synced) {
    if (element.type !== 'frame' && element.frameId && selectedFrames.has(element.frameId)) movedIds.add(element.id);
  }
  const moved = synced.map((element) => {
    if (!movedIds.has(element.id)) return element;
    return bumpElement(element, { x: element.x + dx, y: element.y + dy });
  });
  return syncFrameMembership(moved);
}

export function deleteElements(elements: WhiteboardElement[], ids: Iterable<string>): WhiteboardElement[] {
  const idSet = new Set(ids);
  const frames = new Set(elements.filter((element) => idSet.has(element.id) && element.type === 'frame').map((element) => element.id));
  return elements
    .filter((element) => !idSet.has(element.id))
    .map((element) => {
      if (!element.frameId || !frames.has(element.frameId)) return element;
      const { frameId: _removed, ...rest } = element;
      return rest as WhiteboardElement;
    });
}

function reorderNonFrames(elements: WhiteboardElement[], reorder: (nonFrames: WhiteboardElement[]) => WhiteboardElement[]): WhiteboardElement[] {
  const frames = elements.filter((element) => element.type === 'frame');
  const nonFrames = elements.filter((element) => element.type !== 'frame');
  return [...frames, ...reorder(nonFrames)];
}

export function bringToFront(elements: WhiteboardElement[], ids: Iterable<string>): WhiteboardElement[] {
  const idSet = new Set(ids);
  return reorderNonFrames(elements, (nonFrames) => [...nonFrames.filter((element) => !idSet.has(element.id)), ...nonFrames.filter((element) => idSet.has(element.id))]);
}

export function sendToBack(elements: WhiteboardElement[], ids: Iterable<string>): WhiteboardElement[] {
  const idSet = new Set(ids);
  return reorderNonFrames(elements, (nonFrames) => [...nonFrames.filter((element) => idSet.has(element.id)), ...nonFrames.filter((element) => !idSet.has(element.id))]);
}

export function bringForward(elements: WhiteboardElement[], ids: Iterable<string>): WhiteboardElement[] {
  const idSet = new Set(ids);
  return reorderNonFrames(elements, (nonFrames) => {
    const next = [...nonFrames];
    for (let index = next.length - 2; index >= 0; index -= 1) {
      if (idSet.has(next[index]!.id) && !idSet.has(next[index + 1]!.id)) {
        const current = next[index]!;
        next[index] = next[index + 1]!;
        next[index + 1] = current;
      }
    }
    return next;
  });
}

export function sendBackward(elements: WhiteboardElement[], ids: Iterable<string>): WhiteboardElement[] {
  const idSet = new Set(ids);
  return reorderNonFrames(elements, (nonFrames) => {
    const next = [...nonFrames];
    for (let index = 1; index < next.length; index += 1) {
      if (idSet.has(next[index]!.id) && !idSet.has(next[index - 1]!.id)) {
        const current = next[index]!;
        next[index] = next[index - 1]!;
        next[index - 1] = current;
      }
    }
    return next;
  });
}

export function applyStyle(elements: WhiteboardElement[], ids: Iterable<string>, patch: Partial<WhiteboardStyle>): WhiteboardElement[] {
  const idSet = new Set(ids);
  return elements.map((element) => (idSet.has(element.id) ? bumpElement(element, patch as Partial<WhiteboardElement>) : element));
}

function regenerateElements(elements: WhiteboardElement[], offsetX: number, offsetY: number): { copies: WhiteboardElement[]; idMap: Map<string, string> } {
  const idMap = new Map<string, string>();
  const existing = new Set(elements.map((element) => element.id));
  for (const element of elements) {
    let id = newElementId();
    while (existing.has(id) || idMap.has(element.id) && [...idMap.values()].includes(id)) id = newElementId();
    idMap.set(element.id, id);
  }
  const now = Date.now();
  const copies = elements.map((element) => {
    const nextId = idMap.get(element.id) ?? newElementId();
    const nextFrame = element.frameId ? idMap.get(element.frameId) ?? element.frameId : undefined;
    return {
      ...element,
      id: nextId,
      x: element.x + offsetX,
      y: element.y + offsetY,
      seed: newSeed(),
      version: element.version + 1,
      versionNonce: newVersionNonce(),
      updatedAt: now,
      ...(nextFrame ? { frameId: nextFrame } : {})
    };
  });
  return { copies, idMap };
}

export function duplicateElements(elements: WhiteboardElement[], ids: Iterable<string>, offset = 16): { elements: WhiteboardElement[]; copies: WhiteboardElement[] } {
  const idSet = new Set(ids);
  const selectedFrames = elements.filter((element) => idSet.has(element.id) && element.type === 'frame').map((element) => element.id);
  const expanded = elements.filter((element) => idSet.has(element.id) || (element.frameId !== undefined && selectedFrames.includes(element.frameId)));
  if (expanded.length === 0) return { elements, copies: [] };
  const { copies } = regenerateElements(expanded, offset, offset);
  return { elements: [...elements, ...copies], copies };
}

export function pasteElements(elements: WhiteboardElement[], clipboard: WhiteboardElement[], offset = 16): { elements: WhiteboardElement[]; copies: WhiteboardElement[] } {
  if (clipboard.length === 0) return { elements, copies: [] };
  const { copies } = regenerateElements(clipboard, offset, offset);
  return { elements: [...elements, ...copies], copies };
}

export interface UndoEntry {
  before: Record<string, WhiteboardElement | null>;
  after: Record<string, WhiteboardElement | null>;
}

function elementFingerprint(element: WhiteboardElement | null): string {
  if (!element) return 'null';
  return JSON.stringify(element);
}

export function createUndoEntry(before: WhiteboardElement[], after: WhiteboardElement[], ids?: Iterable<string>): UndoEntry | null {
  const candidateIds = ids ? new Set(ids) : new Set([...before.map((element) => element.id), ...after.map((element) => element.id)]);
  const beforeMap = new Map(before.map((element) => [element.id, element]));
  const afterMap = new Map(after.map((element) => [element.id, element]));
  const entry: UndoEntry = { before: {}, after: {} };
  let changed = false;
  for (const id of candidateIds) {
    const previous = beforeMap.get(id) ?? null;
    const next = afterMap.get(id) ?? null;
    if (elementFingerprint(previous) === elementFingerprint(next)) continue;
    changed = true;
    entry.before[id] = previous;
    entry.after[id] = next;
  }
  return changed ? entry : null;
}

export function applyElementChanges(elements: WhiteboardElement[], changes: Record<string, WhiteboardElement | null>): WhiteboardElement[] {
  const result = [...elements];
  for (const [id, element] of Object.entries(changes)) {
    const index = result.findIndex((entry) => entry.id === id);
    if (!element) {
      if (index >= 0) result.splice(index, 1);
      continue;
    }
    if (index >= 0) result[index] = element;
    else result.push(element);
  }
  return result;
}

export class UndoStack {
  private undoEntries: UndoEntry[] = [];
  private redoEntries: UndoEntry[] = [];

  push(entry: UndoEntry | null): void {
    if (!entry) return;
    this.undoEntries.push(entry);
    if (this.undoEntries.length > UNDO_LIMIT) this.undoEntries.shift();
    this.redoEntries = [];
  }

  undo(elements: WhiteboardElement[]): WhiteboardElement[] {
    const entry = this.undoEntries.pop();
    if (!entry) return elements;
    this.redoEntries.push(entry);
    return applyElementChanges(elements, entry.before);
  }

  redo(elements: WhiteboardElement[]): WhiteboardElement[] {
    const entry = this.redoEntries.pop();
    if (!entry) return elements;
    this.undoEntries.push(entry);
    return applyElementChanges(elements, entry.after);
  }

  canUndo(): boolean {
    return this.undoEntries.length > 0;
  }

  canRedo(): boolean {
    return this.redoEntries.length > 0;
  }

  clear(): void {
    this.undoEntries = [];
    this.redoEntries = [];
  }
}

export class DirtyTracker {
  private upserts = new Map<string, WhiteboardElement>();
  private deletes = new Set<string>();
  private view: WhiteboardAppState | null = null;

  markUpsert(element: WhiteboardElement): void {
    this.deletes.delete(element.id);
    this.upserts.set(element.id, element);
  }

  markDelete(id: string): void {
    this.upserts.delete(id);
    this.deletes.add(id);
  }

  markUpserts(elements: WhiteboardElement[]): void {
    for (const element of elements) this.markUpsert(element);
  }

  markDeletes(ids: Iterable<string>): void {
    for (const id of ids) this.markDelete(id);
  }

  markView(appState: WhiteboardAppState): void {
    this.view = { ...appState };
  }

  hasElementChanges(): boolean {
    return this.upserts.size > 0 || this.deletes.size > 0;
  }

  hasAny(): boolean {
    return this.hasElementChanges() || this.view !== null;
  }

  get dirtyIds(): Set<string> {
    return new Set([...this.upserts.keys(), ...this.deletes]);
  }

  get pendingUpserts(): WhiteboardElement[] {
    return [...this.upserts.values()];
  }

  get pendingDeletes(): string[] {
    return [...this.deletes];
  }

  hasPendingView(): boolean {
    return this.view !== null;
  }

  take(): WhiteboardCommit | null {
    if (!this.hasAny()) return null;
    const commit: WhiteboardCommit = {
      upsert: [...this.upserts.values()],
      delete: [...this.deletes]
    };
    if (this.view) commit.appState = this.view;
    this.upserts.clear();
    this.deletes.clear();
    this.view = null;
    return commit;
  }

  restore(commit: WhiteboardCommit): void {
    for (const id of commit.delete) {
      if (!this.upserts.has(id) && !this.deletes.has(id)) this.deletes.add(id);
    }
    for (const element of commit.upsert) {
      if (!this.deletes.has(element.id) && !this.upserts.has(element.id)) this.upserts.set(element.id, element);
    }
    if (commit.appState && !this.view) this.view = commit.appState;
  }
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringOr<T extends string>(value: unknown, allowed: ReadonlyArray<T>, fallback: T): T {
  return typeof value === 'string' && (allowed as ReadonlyArray<string>).includes(value) ? (value as T) : fallback;
}

export function normalizeElement(raw: unknown): WhiteboardElement | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (!isElementType(value.type)) return null;
  const width = Math.abs(finiteOr(value.width, 100));
  const height = Math.abs(finiteOr(value.height, 60));
  const rawX = finiteOr(value.x, 0);
  const rawY = finiteOr(value.y, 0);
  const element: WhiteboardElement = {
    id: typeof value.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value.id) ? value.id : newElementId(),
    type: value.type,
    x: finiteOr(value.width, 1) < 0 ? rawX - width : rawX,
    y: finiteOr(value.height, 1) < 0 ? rawY - height : rawY,
    width: Math.max(1, width),
    height: Math.max(1, height),
    angle: 0,
    strokeColor: isWhiteboardColorSlot(value.strokeColor) ? value.strokeColor : 'ink',
    backgroundColor: isWhiteboardColorSlot(value.backgroundColor) ? value.backgroundColor : 'none',
    fillStyle: stringOr(value.fillStyle, WHITEBOARD_FILL_STYLES, 'hachure'),
    strokeWidth: clampNumber(finiteOr(value.strokeWidth, 2), 1, 4),
    strokeStyle: stringOr(value.strokeStyle, WHITEBOARD_STROKE_STYLES, 'solid'),
    roughness: clampNumber(finiteOr(value.roughness, 1), 0, 2),
    opacity: clampNumber(finiteOr(value.opacity, 100), 0, 100),
    seed: Math.max(1, Math.floor(finiteOr(value.seed, newSeed()))),
    version: Math.max(1, Math.floor(finiteOr(value.version, 1))),
    versionNonce: Math.floor(finiteOr(value.versionNonce, newVersionNonce())),
    updatedAt: finiteOr(value.updatedAt, Date.now())
  };
  if (typeof value.frameId === 'string') element.frameId = value.frameId;
  if (Array.isArray(value.points)) {
    element.points = value.points
      .filter((point): point is Record<string, unknown> => Boolean(point) && typeof point === 'object')
      .map((point) => ({ x: finiteOr(point.x, 0), y: finiteOr(point.y, 0) }));
  }
  if (value.arrowhead === 'arrow' || value.arrowhead === 'triangle' || value.arrowhead === 'none') element.arrowhead = value.arrowhead;
  if (typeof value.text === 'string') element.text = value.text;
  if (value.fontFamily === 'hand' || value.fontFamily === 'sans' || value.fontFamily === 'mono') element.fontFamily = value.fontFamily;
  if (typeof value.fontSize === 'number' && Number.isFinite(value.fontSize)) element.fontSize = clampNumber(value.fontSize, 8, 200);
  if (value.textAlign === 'left' || value.textAlign === 'center' || value.textAlign === 'right') element.textAlign = value.textAlign;
  if (typeof value.containerId === 'string') element.containerId = value.containerId;
  if (typeof value.assetId === 'string') element.assetId = value.assetId;
  if (typeof value.naturalWidth === 'number' && Number.isFinite(value.naturalWidth)) element.naturalWidth = value.naturalWidth;
  if (typeof value.naturalHeight === 'number' && Number.isFinite(value.naturalHeight)) element.naturalHeight = value.naturalHeight;
  if (typeof value.name === 'string') element.name = value.name;
  if (element.type === 'line' && !element.arrowhead) element.arrowhead = 'none';
  if (element.type === 'arrow' && !element.arrowhead) element.arrowhead = 'arrow';
  if ((element.type === 'text' || element.type === 'sticky') && element.text === undefined) element.text = '';
  if (element.type === 'frame' && !element.name) element.name = 'Frame';
  return element;
}

export function normalizeAsset(raw: unknown): WhiteboardAsset | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.id !== 'string' || !value.id) return null;
  return {
    id: value.id,
    mimeType: typeof value.mimeType === 'string' ? value.mimeType : 'image/png',
    fileName: typeof value.fileName === 'string' ? value.fileName : 'image',
    width: Math.max(1, finiteOr(value.width, 1)),
    height: Math.max(1, finiteOr(value.height, 1)),
    size: Math.max(0, finiteOr(value.size, 0)),
    createdAt: finiteOr(value.createdAt, Date.now())
  };
}

export function normalizeAppState(raw: unknown): WhiteboardAppState {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    scrollX: finiteOr(value.scrollX, 0),
    scrollY: finiteOr(value.scrollY, 0),
    zoom: clampNumber(finiteOr(value.zoom, 1), ZOOM_MIN, ZOOM_MAX)
  };
}

export function normalizeDocument(raw: unknown): WhiteboardDocument {
  const value = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const elements = Array.isArray(value.elements)
    ? value.elements.map(normalizeElement).filter((element): element is WhiteboardElement => element !== null)
    : [];
  const assets = Array.isArray(value.assets)
    ? value.assets.map(normalizeAsset).filter((asset): asset is WhiteboardAsset => asset !== null)
    : [];
  return {
    version: 1,
    id: typeof value.id === 'string' ? value.id : '',
    name: typeof value.name === 'string' ? value.name : 'Untitled board',
    revision: Math.max(0, Math.floor(finiteOr(value.revision, 0))),
    createdAt: finiteOr(value.createdAt, Date.now()),
    updatedAt: finiteOr(value.updatedAt, Date.now()),
    elements,
    assets,
    appState: normalizeAppState(value.appState)
  };
}
