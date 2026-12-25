import rough from 'roughjs';
import type { Options } from 'roughjs/bin/core';
import {
  EXPORT_PADDING, absolutePoints, elementBounds, sceneBounds,
  type WhiteboardColor, type WhiteboardElement, type WhiteboardFontFamily, type WhiteboardPoint
} from './whiteboard-model';

export interface SvgPalette {
  canvas: string;
  swatches: Record<WhiteboardColor, string>;
  fills: Record<WhiteboardColor, string>;
  fontHand: string;
  fontSans: string;
  fontMono: string;
  frameLabel: string;
  frameLine: string;
}

export interface SvgAssetData {
  mimeType: string;
  dataBase64: string;
}

export interface SvgExportOptions {
  palette: SvgPalette;
  assets?: Map<string, SvgAssetData>;
  padding?: number;
}

const SVG_PADDING = EXPORT_PADDING;

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function sanitizeFileName(raw: string, extension: string): string {
  const cleaned = raw
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .slice(0, 80)
    .trim();
  const base = cleaned || 'Untitled board';
  const suffix = extension.startsWith('.') ? extension : `.${extension}`;
  return base.toLowerCase().endsWith(suffix.toLowerCase()) ? base : `${base}${suffix}`;
}

export function exportTargets(elements: WhiteboardElement[], selectedIds: Iterable<string>): WhiteboardElement[] {
  const selected = new Set(selectedIds);
  if (selected.size === 0) return elements;
  const picked = elements.filter((element) => selected.has(element.id));
  return picked.length > 0 ? picked : elements;
}

export function imageFitSize(width: number, height: number, maxSide = 480): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height, 1));
  return { width: Math.max(1, width * scale), height: Math.max(1, height * scale) };
}

function fontStack(family: WhiteboardFontFamily | undefined, palette: SvgPalette): string {
  if (family === 'hand') return palette.fontHand;
  if (family === 'mono') return palette.fontMono;
  return palette.fontSans;
}

function colorOf(slot: WhiteboardElement['strokeColor'], palette: SvgPalette): string {
  return slot === 'none' ? 'transparent' : palette.swatches[slot] ?? palette.swatches.ink;
}

function backgroundColorOf(slot: WhiteboardElement['backgroundColor'], palette: SvgPalette): string {
  return slot === 'none' ? 'transparent' : palette.fills[slot] ?? palette.fills.ink;
}

function strokeDashArray(element: WhiteboardElement): string | undefined {
  if (element.strokeStyle === 'dashed') return `${element.strokeWidth * 4} ${element.strokeWidth * 4}`;
  if (element.strokeStyle === 'dotted') return `${element.strokeWidth} ${element.strokeWidth * 2}`;
  return undefined;
}

function svgRoughOptions(element: WhiteboardElement, palette: SvgPalette): Options {
  const stroke = colorOf(element.strokeColor, palette);
  const fill = element.fillStyle === 'none' || element.backgroundColor === 'none' ? undefined : backgroundColorOf(element.backgroundColor, palette);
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
    strokeLineDash: element.strokeStyle === 'dashed' ? [element.strokeWidth * 4, element.strokeWidth * 4] : element.strokeStyle === 'dotted' ? [element.strokeWidth, element.strokeWidth * 2] : undefined,
    disableMultiStroke: element.roughness === 0
  };
}

function roughPathsToSvg(drawable: ReturnType<ReturnType<typeof rough.generator>['rectangle']>): string {
  const generator = rough.generator();
  const paths = generator.toPaths(drawable);
  return paths
    .map((path) => {
      const attributes = [
        `d="${escapeXml(path.d)}"`,
        `stroke="${path.stroke === 'none' ? 'none' : escapeXml(path.stroke)}"`,
        `stroke-width="${path.strokeWidth}"`,
        `fill="${path.fill ? escapeXml(path.fill) : 'none'}"`,
        'stroke-linecap="round"',
        'stroke-linejoin="round"'
      ];
      return `<path ${attributes.join(' ')} />`;
    })
    .join('');
}

function svgShape(element: WhiteboardElement, palette: SvgPalette, shape: 'rectangle' | 'ellipse' | 'diamond'): string {
  const bounds = elementBounds(element);
  const generator = rough.generator();
  const options = svgRoughOptions(element, palette);
  const drawable = shape === 'rectangle'
    ? generator.rectangle(bounds.x, bounds.y, bounds.width, bounds.height, options)
    : shape === 'ellipse'
      ? generator.ellipse(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, bounds.width, bounds.height, options)
      : generator.polygon(
        [
          [bounds.x + bounds.width / 2, bounds.y],
          [bounds.x + bounds.width, bounds.y + bounds.height / 2],
          [bounds.x + bounds.width / 2, bounds.y + bounds.height],
          [bounds.x, bounds.y + bounds.height / 2]
        ],
        options
      );
  return `<g opacity="${element.opacity / 100}">${roughPathsToSvg(drawable)}</g>`;
}

function svgLine(element: WhiteboardElement, palette: SvgPalette): string {
  const points = absolutePoints(element);
  if (points.length < 2) return '';
  const options = svgRoughOptions(element, palette);
  const generator = rough.generator();
  const drawable = generator.linearPath(points.map((point) => [point.x, point.y]), options);
  let content = `<g opacity="${element.opacity / 100}">${roughPathsToSvg(drawable)}</g>`;
  if (element.type === 'arrow' && element.arrowhead !== 'none') {
    const tip = points[points.length - 1]!;
    const previous = points[points.length - 2]!;
    const color = colorOf(element.strokeColor, palette);
    if (color !== 'transparent') {
      const angle = Math.atan2(tip.y - previous.y, tip.x - previous.x);
      const length = 14 + element.strokeWidth * 2;
      const spread = Math.PI / 7;
      const left = { x: tip.x - length * Math.cos(angle - spread), y: tip.y - length * Math.sin(angle - spread) };
      const right = { x: tip.x - length * Math.cos(angle + spread), y: tip.y - length * Math.sin(angle + spread) };
      if (element.arrowhead === 'triangle') {
        content += `<polygon points="${tip.x},${tip.y} ${left.x},${left.y} ${right.x},${right.y}" fill="${escapeXml(color)}" stroke="${escapeXml(color)}" stroke-width="${element.strokeWidth}" opacity="${element.opacity / 100}" />`;
      } else {
        content += `<polyline points="${left.x},${left.y} ${tip.x},${tip.y} ${right.x},${right.y}" fill="none" stroke="${escapeXml(color)}" stroke-width="${element.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" opacity="${element.opacity / 100}" />`;
      }
    }
  }
  return content;
}

function freedrawPathData(points: WhiteboardPoint[]): string {
  if (points.length === 0) return '';
  const first = points[0]!;
  if (points.length === 1) return `M ${first.x} ${first.y} L ${first.x + 0.1} ${first.y + 0.1}`;
  let data = `M ${first.x} ${first.y}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const current = points[index]!;
    const next = points[index + 1]!;
    data += ` Q ${current.x} ${current.y} ${(current.x + next.x) / 2} ${(current.y + next.y) / 2}`;
  }
  const last = points[points.length - 1]!;
  data += ` L ${last.x} ${last.y}`;
  return data;
}

function svgFreedraw(element: WhiteboardElement, palette: SvgPalette): string {
  const color = colorOf(element.strokeColor, palette);
  if (color === 'transparent') return '';
  const dash = strokeDashArray(element);
  const dashAttr = dash ? ` stroke-dasharray="${dash}"` : '';
  return `<path d="${escapeXml(freedrawPathData(absolutePoints(element)))}" fill="none" stroke="${escapeXml(color)}" stroke-width="${element.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${dashAttr} opacity="${element.opacity / 100}" />`;
}

function approximateLines(text: string, fontSize: number, maxWidth: number | null): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (maxWidth === null) {
      lines.push(paragraph);
      continue;
    }
    const maxChars = Math.max(1, Math.floor(maxWidth / (fontSize * 0.55)));
    if (paragraph.length <= maxChars) {
      lines.push(paragraph);
      continue;
    }
    let current = '';
    for (const word of paragraph.split(/\s+/)) {
      if (!current) {
        current = word.slice(0, maxChars);
        let rest = word.slice(maxChars);
        while (rest.length > maxChars) {
          lines.push(current);
          current = rest.slice(0, maxChars);
          rest = rest.slice(maxChars);
        }
        current = rest || current;
        continue;
      }
      if ((current + ' ' + word).length <= maxChars) {
        current += ` ${word}`;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}

function svgTextLines(
  lines: string[],
  x: number,
  firstBaseline: number,
  fontSize: number,
  lineHeight: number,
  align: 'left' | 'center' | 'right',
  color: string,
  fontFamily: string,
  opacity: number
): string {
  const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
  const tspans = lines
    .map((line, index) => `<tspan x="${x}" y="${firstBaseline + index * lineHeight}">${escapeXml(line)}</tspan>`)
    .join('');
  return `<text font-family="${escapeXml(fontFamily)}" font-size="${fontSize}" fill="${escapeXml(color)}" text-anchor="${anchor}" opacity="${opacity}">${tspans}</text>`;
}

function svgText(element: WhiteboardElement, palette: SvgPalette): string {
  const bounds = elementBounds(element);
  const fontSize = element.fontSize ?? 20;
  const align = element.textAlign ?? 'left';
  const color = colorOf(element.strokeColor, palette);
  const lineHeight = fontSize * 1.25;
  const lines = (element.text ?? '').split('\n');
  const anchorX = align === 'center' ? bounds.x + bounds.width / 2 : align === 'right' ? bounds.x + bounds.width : bounds.x;
  return svgTextLines(lines, anchorX, bounds.y + fontSize * 0.92, fontSize, lineHeight, align, color, fontStack(element.fontFamily, palette), element.opacity / 100);
}

function svgSticky(element: WhiteboardElement, palette: SvgPalette): string {
  const bounds = elementBounds(element);
  const radius = Math.min(12, bounds.width / 6, bounds.height / 6);
  const fill = element.backgroundColor === 'none' ? palette.fills.yellow : backgroundColorOf(element.backgroundColor, palette);
  const fontSize = element.fontSize ?? 20;
  const padding = 14;
  const lineHeight = fontSize * 1.25;
  const lines = approximateLines(element.text ?? '', fontSize, Math.max(1, bounds.width - padding * 2));
  const align = element.textAlign ?? 'left';
  const anchorX = align === 'center' ? bounds.x + bounds.width / 2 : align === 'right' ? bounds.x + bounds.width - padding : bounds.x + padding;
  const text = svgTextLines(lines, anchorX, bounds.y + padding + fontSize * 0.92, fontSize, lineHeight, align, colorOf(element.strokeColor, palette), fontStack(element.fontFamily, palette), element.opacity / 100);
  return `<g opacity="${element.opacity / 100}"><rect x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" rx="${radius}" fill="${escapeXml(fill)}" stroke="${escapeXml(colorOf(element.strokeColor, palette))}" stroke-opacity="0.35" stroke-width="${Math.max(1, element.strokeWidth * 0.75)}" />${text}</g>`;
}

function svgImage(element: WhiteboardElement, options: SvgExportOptions): string {
  const bounds = elementBounds(element);
  const data = element.assetId ? options.assets?.get(element.assetId) : undefined;
  if (!data) {
    return `<rect x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" fill="${escapeXml(options.palette.fills.muted)}" opacity="${element.opacity / 100}" />`;
  }
  return `<image x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" preserveAspectRatio="none" opacity="${element.opacity / 100}" href="data:${data.mimeType};base64,${data.dataBase64}" />`;
}

function svgFrame(element: WhiteboardElement, palette: SvgPalette): string {
  const bounds = elementBounds(element);
  return `<g opacity="${element.opacity / 100}"><rect x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" fill="none" stroke="${escapeXml(palette.frameLine)}" stroke-width="1" stroke-dasharray="6 4" /><text x="${bounds.x + 2}" y="${bounds.y - 8}" font-family="${escapeXml(palette.fontSans)}" font-size="13" fill="${escapeXml(palette.frameLabel)}">${escapeXml(element.name ?? 'Frame')}</text></g>`;
}

function svgElement(element: WhiteboardElement, options: SvgExportOptions): string {
  switch (element.type) {
    case 'rectangle':
      return svgShape(element, options.palette, 'rectangle');
    case 'ellipse':
      return svgShape(element, options.palette, 'ellipse');
    case 'diamond':
      return svgShape(element, options.palette, 'diamond');
    case 'line':
    case 'arrow':
      return svgLine(element, options.palette);
    case 'freedraw':
      return svgFreedraw(element, options.palette);
    case 'text':
      return svgText(element, options.palette);
    case 'sticky':
      return svgSticky(element, options.palette);
    case 'image':
      return svgImage(element, options);
    case 'frame':
      return svgFrame(element, options.palette);
  }
}

export function buildSvg(elements: WhiteboardElement[], options: SvgExportOptions): string | null {
  const bounds = elements.length > 0 ? sceneBounds(elements) : null;
  if (!bounds) return null;
  const padding = options.padding ?? SVG_PADDING;
  const x = bounds.x - padding;
  const y = bounds.y - padding;
  const width = Math.max(1, Math.ceil(bounds.width + padding * 2));
  const height = Math.max(1, Math.ceil(bounds.height + padding * 2));
  const frames = elements.filter((element) => element.type === 'frame');
  const others = elements.filter((element) => element.type !== 'frame');
  const body = [...frames, ...others].map((element) => svgElement(element, options)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}"><rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${escapeXml(options.palette.canvas)}" />${body}</svg>`;
}
