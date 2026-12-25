import { closeContextMenu, showContextMenu, showMenuAt, type ContextMenuItem } from './context-menu';
import { showConfirm, showPrompt } from './dialog';
import { EVENTS } from './events';
import { svgIcon } from './icons';
import { enhanceLiquidGlass } from './liquid-glass';
import { cancelReveal, motionMode, readEasing, revealElement, runAnim, syncSlider } from './motion';
import { syncSegIndicator } from './seg';
import { show as showToast } from './toast';
import { surfaces, type SurfaceInstance, type SurfaceTab } from './surfaces';
import type { WhiteboardChangeEvent } from './tauri-bridge';
import {
  DEFAULT_STYLE, DirtyTracker, EXPORT_PADDING, MIN_ELEMENT_SIZE, UndoStack, WHITEBOARD_ARROWHEADS, WHITEBOARD_COLORS,
  WHITEBOARD_COLOR_SLOTS, WHITEBOARD_FILL_STYLES, WHITEBOARD_FONT_FAMILIES, WHITEBOARD_FONT_SIZES, WHITEBOARD_STROKE_STYLES,
  WHITEBOARD_STROKE_WIDTHS, WHITEBOARD_TEXT_ALIGNS, applyStyle, bringForward, bringToFront, bumpElement, constrainAngle,
  createElement, createElementFromDrag, createUndoEntry, deleteElements, duplicateElements, elementBounds, elementsInRect,
  hitTestScene, moveElements, normalizeDocument, normalizeLineElement, pasteElements, rectFromPoints, resizeElements,
  sanitizeBoardName, sceneBounds, screenToWorld, sendBackward, sendToBack, worldToScreen, zoomAtPoint,
  type Rect, type ResizeHandle, type Viewport, type WhiteboardAppState, type WhiteboardArrowhead, type WhiteboardAsset, type WhiteboardDocument,
  type WhiteboardElement, type WhiteboardElementType, type WhiteboardStyle, type WhiteboardSummary, type WhiteboardTool
} from './whiteboard-model';
import {
  bumpThemeRevision, exportSize, fontStack, hitResizeHandle, layoutText, loadImageAsset, observeTheme, renderElementPreview,
  renderScene, resolvePalette
} from './whiteboard-render';
import {
  buildSvg, exportTargets, imageFitSize, sanitizeFileName, type SvgAssetData
} from './whiteboard-io';

type Gesture =
  | { kind: 'pan'; startScreen: { x: number; y: number }; startScrollX: number; startScrollY: number }
  | { kind: 'move'; startWorld: { x: number; y: number }; before: WhiteboardElement[]; ids: string[]; moved: boolean }
  | { kind: 'resize'; handle: ResizeHandle; before: WhiteboardElement[]; ids: string[]; keepAspect: boolean }
  | { kind: 'marquee'; startWorld: { x: number; y: number }; base: Set<string> }
  | { kind: 'draw'; startWorld: { x: number; y: number }; tool: WhiteboardElementType; moved: boolean }
  | { kind: 'pen'; points: Array<{ x: number; y: number }> }
  | { kind: 'erase'; before: WhiteboardElement[]; deleted: Set<string>; changed: Set<string> };

interface EditingState {
  id: string;
  isNew: boolean;
  element: WhiteboardElement;
  before: WhiteboardElement[];
}

interface ToolDefinition {
  tool: WhiteboardTool;
  icon: string;
  label: string;
  key: string;
}

const TOOL_DEFINITIONS: ReadonlyArray<ToolDefinition> = [
  { tool: 'select', icon: 'i-wb-select', label: 'Select', key: 'V' },
  { tool: 'rectangle', icon: 'i-wb-rect', label: 'Rectangle', key: 'R' },
  { tool: 'ellipse', icon: 'i-wb-ellipse', label: 'Ellipse', key: 'O' },
  { tool: 'diamond', icon: 'i-wb-diamond', label: 'Diamond', key: 'D' },
  { tool: 'line', icon: 'i-wb-line', label: 'Line', key: 'L' },
  { tool: 'arrow', icon: 'i-wb-arrow', label: 'Arrow', key: 'A' },
  { tool: 'freedraw', icon: 'i-pencil', label: 'Pen', key: 'P' },
  { tool: 'text', icon: 'i-text-select', label: 'Text', key: 'T' },
  { tool: 'sticky', icon: 'i-wb-sticky', label: 'Sticky note', key: 'N' },
  { tool: 'image', icon: 'i-wb-image', label: 'Image', key: 'I' },
  { tool: 'eraser', icon: 'i-eraser', label: 'Eraser', key: 'E' },
  { tool: 'frame', icon: 'i-wb-frame', label: 'Frame', key: 'F' }
];

const IMAGE_EXTENSION = /\.(png|jpe?g|webp|gif)$/i;
const STICKY_PADDING = 14;
const TEXT_LINE_HEIGHT = 1.25;
const STYLE_PANEL_EXIT_DURATION = 160;
const closeGuards = new Map<string, () => Promise<boolean>>();

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function iconButton(icon: string, label: string, className = 'icon-btn'): HTMLButtonElement {
  const button = make('button', className);
  button.type = 'button';
  button.setAttribute('data-tip', label);
  button.setAttribute('aria-label', label);
  button.appendChild(svgIcon(icon, 'i i--sm'));
  return button;
}

function sameWorkspace(left: string, right: string): boolean {
  const normalize = (value: string): string => value.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return normalize(left) === normalize(right);
}

function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]') !== null;
}

function measureTextElement(element: WhiteboardElement): { width: number; height: number } {
  const palette = resolvePalette();
  const fontSize = element.fontSize ?? 20;
  const layout = layoutText(element.text ?? '', fontSize, element.fontFamily, palette, null);
  return { width: Math.max(20, Math.ceil(layout.width + 4)), height: Math.max(fontSize, Math.ceil(layout.height)) };
}

function measureStickyHeight(element: WhiteboardElement): number {
  const palette = resolvePalette();
  const fontSize = element.fontSize ?? 20;
  const layout = layoutText(element.text ?? '', fontSize, element.fontFamily, palette, Math.max(1, element.width - STICKY_PADDING * 2));
  return Math.max(80, Math.ceil(layout.height + STICKY_PADDING * 2));
}

function formatUpdated(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function nextFrameName(elements: WhiteboardElement[]): string {
  const names = new Set(elements.filter((element) => element.type === 'frame').map((element) => element.name ?? ''));
  let number = 1;
  while (names.has(`Frame ${number}`)) number += 1;
  return `Frame ${number}`;
}

function create(tab: SurfaceTab, host: HTMLElement): SurfaceInstance {
  const workspaceRoot = tab.root ?? '';
  const root = make('div', 'surface whiteboard');
  root.dataset.surface = 'whiteboard';
  host.appendChild(root);

  const canvasWrap = make('div', 'whiteboard__canvas-wrap');
  const canvas = make('canvas', 'whiteboard__canvas');
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Whiteboard canvas');
  const textEditor = make('textarea', 'whiteboard__text-editor');
  textEditor.hidden = true;
  textEditor.spellcheck = false;
  canvasWrap.append(canvas, textEditor);

  const topbar = make('div', 'whiteboard__top');
  const topLeft = make('div', 'whiteboard__group');
  const boardsButton = make('button', 'btn btn--quiet whiteboard__boards-btn');
  boardsButton.type = 'button';
  boardsButton.setAttribute('data-tip', 'Workspace boards');
  boardsButton.setAttribute('aria-label', 'Boards');
  boardsButton.setAttribute('aria-haspopup', 'dialog');
  boardsButton.setAttribute('aria-expanded', 'false');
  boardsButton.append(svgIcon('i-folder', 'i i--sm'), make('span', '', 'Boards'));
  const nameInput = make('input', 'whiteboard__name');
  nameInput.type = 'text';
  nameInput.maxLength = 120;
  nameInput.setAttribute('aria-label', 'Board name');
  nameInput.placeholder = 'Untitled board';
  const undoButton = iconButton('i-wb-undo', 'Undo');
  undoButton.disabled = true;
  const redoButton = iconButton('i-wb-redo', 'Redo');
  redoButton.disabled = true;
  topLeft.append(boardsButton, nameInput, undoButton, redoButton);

  const topRight = make('div', 'whiteboard__group');
  const exportButton = make('button', 'btn btn--quiet', 'Export');
  exportButton.type = 'button';
  exportButton.setAttribute('data-tip', 'Export board or selection');
  exportButton.setAttribute('aria-haspopup', 'menu');
  exportButton.setAttribute('aria-expanded', 'false');
  const zoomOutButton = iconButton('i-wb-zoom-out', 'Zoom out');
  const zoomLabel = make('button', 'btn btn--quiet whiteboard__zoom-label', '100%');
  zoomLabel.type = 'button';
  zoomLabel.setAttribute('data-tip', 'Reset zoom to 100%');
  const zoomInButton = iconButton('i-wb-zoom-in', 'Zoom in');
  const fitButton = iconButton('i-wb-fit', 'Zoom to fit');
  topRight.append(exportButton, zoomOutButton, zoomLabel, zoomInButton, fitButton);
  topbar.append(topLeft, topRight);

  const toolsStrip = make('div', 'seg whiteboard__tools');
  toolsStrip.setAttribute('aria-label', 'Tools');
  const toolButtons = new Map<WhiteboardTool, HTMLButtonElement>();
  for (const definition of TOOL_DEFINITIONS) {
    const button = iconButton(definition.icon, `${definition.label} (${definition.key})`, 'icon-btn whiteboard__tool');
    button.dataset.tool = definition.tool;
    button.addEventListener('click', () => {
      if (definition.tool === 'image') {
        selectTool('image');
        void pickImage();
        return;
      }
      selectTool(definition.tool);
    });
    toolButtons.set(definition.tool, button);
    toolsStrip.appendChild(button);
  }

  const stylePanel = make('div', 'whiteboard__style');
  stylePanel.hidden = true;
  const styleStrokeRow = make('div', 'whiteboard__style-row');
  styleStrokeRow.append(make('span', 'whiteboard__style-label', 'Stroke'));
  const strokeSwatches = make('div', 'whiteboard__swatches');
  for (const color of WHITEBOARD_COLORS) {
    const button = make('button', 'whiteboard__swatch');
    button.type = 'button';
    button.dataset.strokeColor = color;
    button.setAttribute('data-tip', color[0]!.toUpperCase() + color.slice(1));
    button.setAttribute('aria-label', `Stroke ${color}`);
    button.setAttribute('aria-pressed', 'false');
    button.style.backgroundColor = `var(--wb-${color})`;
    button.addEventListener('click', () => changeStyle({ strokeColor: color }));
    strokeSwatches.appendChild(button);
  }
  styleStrokeRow.appendChild(strokeSwatches);

  const styleBackgroundRow = make('div', 'whiteboard__style-row');
  styleBackgroundRow.append(make('span', 'whiteboard__style-label', 'Fill'));
  const backgroundSwatches = make('div', 'whiteboard__swatches');
  for (const color of WHITEBOARD_COLOR_SLOTS) {
    const button = make('button', 'whiteboard__swatch');
    button.type = 'button';
    button.dataset.backgroundColor = color;
    button.setAttribute('data-tip', color === 'none' ? 'No fill' : color[0]!.toUpperCase() + color.slice(1));
    button.setAttribute('aria-label', `Background ${color}`);
    button.setAttribute('aria-pressed', 'false');
    if (color === 'none') button.classList.add('whiteboard__swatch--none');
    else button.style.backgroundColor = `var(--wb-fill-${color})`;
    button.addEventListener('click', () => changeStyle({ backgroundColor: color }));
    backgroundSwatches.appendChild(button);
  }
  styleBackgroundRow.appendChild(backgroundSwatches);

  const styleOptionsRow = make('div', 'whiteboard__style-row');
  const fillGroup = make('div', 'whiteboard__option-group');
  fillGroup.append(make('span', 'whiteboard__style-label', 'Fill style'));
  const fillButtons = make('div', 'seg whiteboard__seg');
  fillButtons.setAttribute('aria-label', 'Fill style');
  for (const fillStyle of WHITEBOARD_FILL_STYLES) {
    const button = make('button', '', fillStyle === 'cross-hatch' ? 'Cross' : fillStyle[0]!.toUpperCase() + fillStyle.slice(1));
    button.type = 'button';
    button.dataset.fillStyle = fillStyle;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => changeStyle({ fillStyle }));
    fillButtons.appendChild(button);
  }
  fillGroup.appendChild(fillButtons);
  const roughnessGroup = make('div', 'whiteboard__option-group');
  roughnessGroup.append(make('span', 'whiteboard__style-label', 'Sloppiness'));
  const roughnessButtons = make('div', 'seg whiteboard__seg');
  roughnessButtons.setAttribute('aria-label', 'Sloppiness');
  for (const [value, label] of [[0, 'Architect'], [1, 'Artist'], [2, 'Cartoonist']] as const) {
    const button = make('button', '', label);
    button.type = 'button';
    button.dataset.roughness = String(value);
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => changeStyle({ roughness: value }));
    roughnessButtons.appendChild(button);
  }
  roughnessGroup.appendChild(roughnessButtons);
  styleOptionsRow.append(fillGroup, roughnessGroup);

  const styleStrokeRow2 = make('div', 'whiteboard__style-row');
  const strokeWidthGroup = make('div', 'whiteboard__option-group');
  strokeWidthGroup.append(make('span', 'whiteboard__style-label', 'Width'));
  const strokeWidthButtons = make('div', 'seg whiteboard__seg');
  strokeWidthButtons.setAttribute('aria-label', 'Stroke width');
  for (const width of WHITEBOARD_STROKE_WIDTHS) {
    const button = make('button', '', width === 1 ? 'Thin' : width === 2 ? 'Bold' : 'Extra');
    button.type = 'button';
    button.dataset.strokeWidth = String(width);
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => changeStyle({ strokeWidth: width }));
    strokeWidthButtons.appendChild(button);
  }
  strokeWidthGroup.appendChild(strokeWidthButtons);
  const strokeStyleGroup = make('div', 'whiteboard__option-group');
  strokeStyleGroup.append(make('span', 'whiteboard__style-label', 'Border'));
  const strokeStyleButtons = make('div', 'seg whiteboard__seg');
  strokeStyleButtons.setAttribute('aria-label', 'Stroke style');
  for (const strokeStyle of WHITEBOARD_STROKE_STYLES) {
    const button = make('button', '', strokeStyle[0]!.toUpperCase() + strokeStyle.slice(1));
    button.type = 'button';
    button.dataset.strokeStyle = strokeStyle;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => changeStyle({ strokeStyle }));
    strokeStyleButtons.appendChild(button);
  }
  strokeStyleGroup.appendChild(strokeStyleButtons);
  styleStrokeRow2.append(strokeWidthGroup, strokeStyleGroup);

  const styleArrowRow = make('div', 'whiteboard__style-row whiteboard__style-row--arrow');
  styleArrowRow.append(make('span', 'whiteboard__style-label', 'Arrowhead'));
  const arrowheadButtons = make('div', 'seg whiteboard__seg');
  arrowheadButtons.setAttribute('aria-label', 'Arrowhead');
  for (const arrowhead of WHITEBOARD_ARROWHEADS) {
    const button = make('button', '', arrowhead[0]!.toUpperCase() + arrowhead.slice(1));
    button.type = 'button';
    button.dataset.arrowhead = arrowhead;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => changeArrowhead(arrowhead));
    arrowheadButtons.appendChild(button);
  }
  styleArrowRow.appendChild(arrowheadButtons);

  const styleTextRow = make('div', 'whiteboard__style-row whiteboard__style-row--text');
  const fontGroup = make('div', 'whiteboard__option-group');
  fontGroup.append(make('span', 'whiteboard__style-label', 'Font'));
  const fontButtons = make('div', 'seg whiteboard__seg');
  fontButtons.setAttribute('aria-label', 'Font family');
  for (const family of WHITEBOARD_FONT_FAMILIES) {
    const button = make('button', '', family === 'hand' ? 'Hand' : family[0]!.toUpperCase() + family.slice(1));
    button.type = 'button';
    button.dataset.fontFamily = family;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => changeStyle({ fontFamily: family }));
    fontButtons.appendChild(button);
  }
  fontGroup.appendChild(fontButtons);
  const fontSizeGroup = make('div', 'whiteboard__option-group');
  fontSizeGroup.append(make('span', 'whiteboard__style-label', 'Size'));
  const fontSizeButtons = make('div', 'seg whiteboard__seg');
  fontSizeButtons.setAttribute('aria-label', 'Font size');
  for (const size of WHITEBOARD_FONT_SIZES) {
    const button = make('button', '', size === 16 ? 'S' : size === 20 ? 'M' : size === 28 ? 'L' : 'XL');
    button.type = 'button';
    button.dataset.fontSize = String(size);
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => changeStyle({ fontSize: size }));
    fontSizeButtons.appendChild(button);
  }
  fontSizeGroup.appendChild(fontSizeButtons);
  const alignGroup = make('div', 'whiteboard__option-group');
  alignGroup.append(make('span', 'whiteboard__style-label', 'Align'));
  const alignButtons = make('div', 'seg whiteboard__seg');
  alignButtons.setAttribute('aria-label', 'Text alignment');
  for (const align of WHITEBOARD_TEXT_ALIGNS) {
    const button = make('button', '', align[0]!.toUpperCase() + align.slice(1));
    button.type = 'button';
    button.dataset.textAlign = align;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => changeStyle({ textAlign: align }));
    alignButtons.appendChild(button);
  }
  alignGroup.appendChild(alignButtons);
  styleTextRow.append(fontGroup, fontSizeGroup, alignGroup);

  const styleActionRow = make('div', 'whiteboard__style-row whiteboard__style-row--actions');
  const opacityGroup = make('div', 'whiteboard__option-group');
  opacityGroup.append(make('span', 'whiteboard__style-label', 'Opacity'));
  const opacitySlider = make('div', 'slider whiteboard__opacity');
  const opacityInput = make('input', '');
  opacityInput.type = 'range';
  opacityInput.min = '0';
  opacityInput.max = '100';
  opacityInput.step = '5';
  opacityInput.value = '100';
  opacityInput.setAttribute('aria-label', 'Opacity');
  opacityInput.addEventListener('change', () => changeStyle({ opacity: Number(opacityInput.value) }));
  const opacityTrack = make('span', 'slider__track');
  opacityTrack.setAttribute('aria-hidden', 'true');
  opacityTrack.appendChild(make('span', 'slider__fill'));
  const opacityHandle = make('span', 'slider__handle');
  opacityHandle.setAttribute('aria-hidden', 'true');
  opacitySlider.append(opacityInput, opacityTrack, opacityHandle);
  opacityGroup.appendChild(opacitySlider);
  const actions = make('div', 'whiteboard__actions');
  const sendBackButton = make('button', 'btn btn--quiet', 'Back');
  const sendBackwardButton = make('button', 'btn btn--quiet', 'Backward');
  const bringForwardButton = make('button', 'btn btn--quiet', 'Forward');
  const bringFrontButton = make('button', 'btn btn--quiet', 'Front');
  const duplicateButton = make('button', 'btn btn--quiet', 'Duplicate');
  const deleteButton = make('button', 'btn btn--quiet whiteboard__danger', 'Delete');
  for (const button of [sendBackButton, sendBackwardButton, bringForwardButton, bringFrontButton, duplicateButton, deleteButton]) button.type = 'button';
  sendBackButton.addEventListener('click', () => layerAction((elements, ids) => sendToBack(elements, ids)));
  sendBackwardButton.addEventListener('click', () => layerAction((elements, ids) => sendBackward(elements, ids)));
  bringForwardButton.addEventListener('click', () => layerAction((elements, ids) => bringForward(elements, ids)));
  bringFrontButton.addEventListener('click', () => layerAction((elements, ids) => bringToFront(elements, ids)));
  duplicateButton.addEventListener('click', duplicateSelection);
  deleteButton.addEventListener('click', deleteSelection);
  actions.append(sendBackButton, sendBackwardButton, bringForwardButton, bringFrontButton, duplicateButton, deleteButton);
  styleActionRow.append(opacityGroup, actions);

  stylePanel.append(styleStrokeRow, styleBackgroundRow, styleOptionsRow, styleStrokeRow2, styleArrowRow, styleTextRow, styleActionRow);

  const segControls: HTMLElement[] = [
    fillButtons, roughnessButtons, strokeWidthButtons, strokeStyleButtons, arrowheadButtons, fontButtons, fontSizeButtons, alignButtons
  ];

  const missingPanel = make('div', 'whiteboard__missing');
  missingPanel.hidden = true;
  const missingTitle = make('h2', 'whiteboard__missing-title', 'Whiteboard not found');
  const missingText = make('p', 'whiteboard__missing-text', 'This board may have been deleted or is unavailable.');
  const missingActions = make('div', 'whiteboard__missing-actions');
  const missingNewButton = make('button', 'btn btn--primary', 'New board');
  const missingBoardsButton = make('button', 'btn', 'Open boards');
  missingNewButton.type = 'button';
  missingBoardsButton.type = 'button';
  missingNewButton.addEventListener('click', () => void createBoard());
  missingBoardsButton.addEventListener('click', () => void openBoardsMenu());
  missingActions.append(missingNewButton, missingBoardsButton);
  missingPanel.append(missingTitle, missingText, missingActions);

  root.append(canvasWrap, topbar, toolsStrip, stylePanel, missingPanel);
  const glassCleanups = [topLeft, topRight, toolsStrip, stylePanel].map((element) => enhanceLiquidGlass(element));
  window.MonolothTooltip?.scan(root);

  let disposed = false;
  let doc: WhiteboardDocument | null = null;
  let boardMissing = false;
  let tool: WhiteboardTool = 'select';
  let style: WhiteboardStyle = { ...DEFAULT_STYLE };
  let defaultArrowhead: WhiteboardArrowhead = 'arrow';
  let selection = new Set<string>();
  let clipboard: WhiteboardElement[] = [];
  let undoStack = new UndoStack();
  let dirty = new DirtyTracker();
  let gesture: Gesture | null = null;
  let draft: WhiteboardElement | null = null;
  let marquee: Rect | null = null;
  let eraserWorld: { x: number; y: number } | null = null;
  let linePoints: Array<{ x: number; y: number }> | null = null;
  let lineHover: { x: number; y: number } | null = null;
  let editing: EditingState | null = null;
  let pendingRemoteRevision = 0;
  let dirtyTimer = 0;
  let viewTimer = 0;
  let saving: Promise<boolean> | null = null;
  let saveQueued = false;
  let rafId = 0;
  let spacePressed = false;
  let boardsMenuOpen = false;
  let exportMenuOpen = false;
  let boardsList: WhiteboardSummary[] = [];
  let boardsRequestId = 0;
  let toolsIndicatorReady = false;
  let styleHideAnim: Animation | null = null;
  const imageCache = new Map<string, HTMLImageElement>();
  const loadingAssets = new Set<string>();
  const viewport: Viewport = { scrollX: 0, scrollY: 0, zoom: 1, width: 0, height: 0 };

  function api() {
    return window.monolithApi;
  }

  function appState(): WhiteboardAppState {
    return { scrollX: viewport.scrollX, scrollY: viewport.scrollY, zoom: viewport.zoom };
  }

  function setTabTitle(name: string): void {
    if (tab.title === name) return;
    tab.title = name;
    window.dispatchEvent(new CustomEvent('monolith:tabtitle', { detail: { tab } }));
  }

  function persistSession(): void {
    window.dispatchEvent(new CustomEvent('monolith:uichange'));
  }

  function setMissing(missing: boolean): void {
    boardMissing = missing;
    root.classList.toggle('is-missing', missing);
    missingPanel.hidden = !missing;
    topbar.hidden = missing;
    toolsStrip.hidden = missing;
    if (missing) {
      if (styleHideAnim) {
        styleHideAnim.cancel();
        styleHideAnim = null;
      }
      cancelReveal(stylePanel);
      stylePanel.hidden = true;
      if (boardsMenuOpen || exportMenuOpen) closeContextMenu(false);
      boardsMenuOpen = false;
      exportMenuOpen = false;
      boardsButton.setAttribute('aria-expanded', 'false');
      exportButton.setAttribute('aria-expanded', 'false');
      clearCanvas();
    }
  }

  function clearCanvas(): void {
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function showMissingState(message: string): void {
    clearPendingTimers();
    pendingRemoteRevision = 0;
    if (editing) {
      editing = null;
      textEditor.hidden = true;
      textEditor.value = '';
    }
    gesture = null;
    draft = null;
    marquee = null;
    linePoints = null;
    lineHover = null;
    doc = null;
    selection = new Set();
    dirty = new DirtyTracker();
    missingText.textContent = message;
    setMissing(true);
    revealElement(missingPanel, { y: 4, scale: 0.985 });
  }

  function previewElement(): WhiteboardElement | null {
    if (draft) return draft;
    if ((tool === 'line' || tool === 'arrow') && linePoints && linePoints.length > 0) {
      const hover = lineHover ?? linePoints[linePoints.length - 1]!;
      const base = createElement(tool, 0, 0, 1, 1, style, tool === 'arrow' ? { arrowhead: defaultArrowhead } : {});
      return normalizeLineElement(base, [...linePoints, hover]);
    }
    return null;
  }

  function draw(): void {
    if (!doc || boardMissing) {
      clearCanvas();
      return;
    }
    renderScene(canvas, doc.elements, {
      viewport,
      palette: resolvePalette(),
      selection,
      draft: previewElement(),
      marquee,
      eraser: tool === 'eraser' ? eraserWorld : null,
      editingId: editing?.id ?? null,
      imageCache
    });
  }

  function requestRender(): void {
    if (disposed || rafId) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = 0;
      draw();
    });
  }

  function resizeCanvas(): void {
    const rect = canvasWrap.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    const dpr = window.devicePixelRatio || 1;
    viewport.width = width;
    viewport.height = height;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    requestRender();
  }

  function updateHistoryButtons(): void {
    undoButton.disabled = !undoStack.canUndo();
    redoButton.disabled = !undoStack.canRedo();
  }

  function syncZoomLabel(): void {
    zoomLabel.textContent = `${Math.round(viewport.zoom * 100)}%`;
  }

  function scheduleSave(delay = 500): void {
    if (disposed || !doc || boardMissing) return;
    if (gesture || editing) return;
    if (dirtyTimer) window.clearTimeout(dirtyTimer);
    dirtyTimer = window.setTimeout(() => {
      dirtyTimer = 0;
      void flushSave();
    }, delay);
  }

  function markViewDirty(): void {
    if (!doc) return;
    dirty.markView(appState());
    if (disposed || gesture || editing) return;
    if (viewTimer) window.clearTimeout(viewTimer);
    viewTimer = window.setTimeout(() => {
      viewTimer = 0;
      void flushSave();
    }, 800);
  }

  function pruneSelection(): void {
    if (!doc) {
      selection = new Set();
      return;
    }
    const ids = new Set(doc.elements.map((element) => element.id));
    for (const id of [...selection]) {
      if (!ids.has(id)) selection.delete(id);
    }
  }

  function setElements(next: WhiteboardElement[], options: { markDirty?: boolean; schedule?: boolean } = {}): void {
    if (!doc) return;
    const markDirty = options.markDirty ?? true;
    const schedule = options.schedule ?? true;
    const previous = new Map(doc.elements.map((element) => [element.id, element]));
    const nextIds = new Set(next.map((element) => element.id));
    if (markDirty) {
      for (const element of next) {
        if (previous.get(element.id) !== element) dirty.markUpsert(element);
      }
      for (const element of doc.elements) {
        if (!nextIds.has(element.id)) dirty.markDelete(element.id);
      }
    }
    doc.elements = next;
    pruneSelection();
    requestRender();
    if (markDirty && schedule) scheduleSave();
  }

  function adoptServerBoard(raw: WhiteboardDocument): void {
    if (!doc) return;
    const server = normalizeDocument(raw);
    if (server.id !== doc.id) return;
    const merged = new Map(server.elements.map((element) => [element.id, element]));
    for (const id of dirty.pendingDeletes) merged.delete(id);
    for (const element of dirty.pendingUpserts) merged.set(element.id, element);
    const previousName = doc.name;
    doc.name = server.name;
    doc.revision = server.revision;
    doc.updatedAt = server.updatedAt;
    doc.createdAt = server.createdAt;
    doc.assets = server.assets;
    doc.elements = [...merged.values()];
    if (!dirty.hasPendingView()) {
      doc.appState = server.appState;
    } else {
      doc.appState = appState();
    }
    pruneSelection();
    if (previousName !== doc.name || nameInput.value !== doc.name) {
      nameInput.value = doc.name;
      setTabTitle(doc.name);
    }
    preloadAssets(doc);
    updateHistoryButtons();
    syncZoomLabel();
    refreshStylePanel();
    requestRender();
  }

  async function flushSave(): Promise<boolean> {
    if (!doc || boardMissing) return true;
    if (gesture || editing) return false;
    if (dirtyTimer) {
      window.clearTimeout(dirtyTimer);
      dirtyTimer = 0;
    }
    if (viewTimer) {
      window.clearTimeout(viewTimer);
      viewTimer = 0;
    }
    if (saving) {
      saveQueued = true;
      return saving;
    }
    const commit = dirty.take();
    if (!commit) return true;
    const boardId = doc.id;
    const promise = (async () => {
      let result: { success: boolean; error?: string; board?: WhiteboardDocument };
      try {
        result = await api().commit_whiteboard(workspaceRoot, boardId, commit);
      } catch (error: unknown) {
        result = { success: false, error: String(error) };
      }
      if (disposed) return Boolean(result.success);
      if (!result.success) {
        dirty.restore(commit);
        showToast(result.error ?? 'Could not save whiteboard');
        return false;
      }
      if (doc && doc.id === boardId && result.board) {
        if (result.board.revision < doc.revision) {
          void handleRemoteRefresh(doc.revision);
        } else {
          adoptServerBoard(result.board);
        }
      }
      return true;
    })();
    saving = promise;
    const ok = await promise;
    if (saving === promise) saving = null;
    if (saveQueued) {
      saveQueued = false;
      if (dirty.hasAny()) return flushSave();
    }
    return ok;
  }

  async function handleRemoteRefresh(expectedRevision: number): Promise<void> {
    if (!doc || disposed) return;
    const boardId = doc.id;
    let result;
    try {
      result = await api().get_whiteboard(workspaceRoot, boardId);
    } catch {
      return;
    }
    if (disposed || !doc || doc.id !== boardId) return;
    if (!result.success) {
      if (/not found/i.test(result.error ?? '')) showMissingState('This board may have been deleted or is unavailable.');
      return;
    }
    const board = normalizeDocument(result.board);
    if (board.revision <= (doc?.revision ?? 0)) return;
    if (board.revision < expectedRevision) return;
    if (gesture || editing) {
      pendingRemoteRevision = Math.max(pendingRemoteRevision, board.revision);
      return;
    }
    pendingRemoteRevision = 0;
    adoptServerBoard(board);
  }

  function processPendingRemote(): void {
    if (pendingRemoteRevision > 0 && !gesture && !editing) {
      const revision = pendingRemoteRevision;
      pendingRemoteRevision = 0;
      void handleRemoteRefresh(revision);
    }
  }

  function onRemoteChange(event: Event): void {
    if (disposed || !doc) return;
    const detail = (event as CustomEvent<WhiteboardChangeEvent>).detail;
    if (!detail || !sameWorkspace(detail.workspace, workspaceRoot) || detail.boardId !== doc.id) return;
    if (detail.deleted) {
      if (doc?.id === detail.boardId) {
        showMissingState('This board was deleted.');
      }
      return;
    }
    if (detail.source === 'ui' && saving) return;
    if (detail.revision <= doc.revision) return;
    if (gesture || editing) {
      pendingRemoteRevision = Math.max(pendingRemoteRevision, detail.revision);
      return;
    }
    void handleRemoteRefresh(detail.revision);
  }

  function ensureAssetLoaded(assetId: string): void {
    if (loadingAssets.has(assetId)) return;
    const existing = imageCache.get(assetId);
    if (existing && existing.complete && existing.naturalWidth > 0) return;
    if (!doc) return;
    loadingAssets.add(assetId);
    const boardId = doc.id;
    void api().read_whiteboard_asset(workspaceRoot, boardId, assetId)
      .then((result) => {
        loadingAssets.delete(assetId);
        if (disposed || !result.success) return;
        const dataUrl = `data:${result.data.mimeType};base64,${result.data.dataBase64}`;
        return loadImageAsset(assetId, dataUrl, imageCache)
          .then(() => {
            if (!disposed && doc?.id === boardId) requestRender();
          })
          .catch(() => undefined);
      })
      .catch(() => {
        loadingAssets.delete(assetId);
      });
  }

  function preloadAssets(document: WhiteboardDocument): void {
    for (const asset of document.assets) ensureAssetLoaded(asset.id);
  }

  function currentPanelState(): WhiteboardStyle {
    if (doc && selection.size > 0) {
      const first = doc.elements.find((element) => selection.has(element.id));
      if (first) {
        return {
          strokeColor: first.strokeColor,
          backgroundColor: first.backgroundColor,
          fillStyle: first.fillStyle,
          strokeWidth: first.strokeWidth,
          strokeStyle: first.strokeStyle,
          roughness: first.roughness,
          opacity: first.opacity,
          fontFamily: first.fontFamily ?? style.fontFamily,
          fontSize: first.fontSize ?? style.fontSize,
          textAlign: first.textAlign ?? style.textAlign
        };
      }
    }
    return style;
  }

  function revealStylePanel(): void {
    if (styleHideAnim) {
      styleHideAnim.cancel();
      styleHideAnim = null;
    }
    stylePanel.hidden = false;
    revealElement(stylePanel, { x: 10, y: 0, scale: 0.985 });
  }

  function hideStylePanel(): void {
    if (stylePanel.hidden || styleHideAnim) return;
    cancelReveal(stylePanel);
    if (motionMode() !== 'fluid' || typeof stylePanel.animate !== 'function') {
      stylePanel.hidden = true;
      return;
    }
    const animation = runAnim(
      stylePanel,
      [
        { opacity: '1', transform: 'none' },
        { opacity: '0', transform: 'translate3d(10px, 0, 0) scale(0.985)' }
      ],
      { duration: STYLE_PANEL_EXIT_DURATION, easing: readEasing('--spring-close', 'cubic-bezier(0.32, 0.72, 0, 1)') }
    );
    if (!animation) {
      stylePanel.hidden = true;
      return;
    }
    styleHideAnim = animation;
    animation.onfinish = () => {
      if (styleHideAnim === animation) {
        styleHideAnim = null;
        stylePanel.hidden = true;
      }
    };
    animation.oncancel = () => {
      if (styleHideAnim === animation) styleHideAnim = null;
    };
  }

  function refreshStylePanel(): void {
    if (!doc || boardMissing) return;
    const state = currentPanelState();
    const setActive = (selector: string, attribute: string, value: string): void => {
      stylePanel.querySelectorAll<HTMLButtonElement>(selector).forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset[attribute] === value));
      });
    };
    setActive('[data-stroke-color]', 'strokeColor', state.strokeColor);
    setActive('[data-background-color]', 'backgroundColor', state.backgroundColor);
    setActive('[data-fill-style]', 'fillStyle', state.fillStyle);
    setActive('[data-roughness]', 'roughness', String(state.roughness));
    setActive('[data-stroke-width]', 'strokeWidth', String(state.strokeWidth));
    setActive('[data-stroke-style]', 'strokeStyle', state.strokeStyle);
    setActive('[data-font-family]', 'fontFamily', state.fontFamily);
    setActive('[data-font-size]', 'fontSize', String(state.fontSize));
    setActive('[data-text-align]', 'textAlign', state.textAlign);
    opacityInput.value = String(state.opacity);
    syncSlider(opacityInput);
    const selected = doc.elements.filter((element) => selection.has(element.id));
    const hasText = tool === 'text' || tool === 'sticky' || selected.some((element) => element.type === 'text' || element.type === 'sticky');
    const hasArrow = tool === 'arrow' || selected.some((element) => element.type === 'arrow');
    const selectedArrow = selected.find((element) => element.type === 'arrow');
    const arrowhead = selectedArrow?.arrowhead ?? defaultArrowhead;
    setActive('[data-arrowhead]', 'arrowhead', arrowhead);
    const textWasHidden = styleTextRow.hidden;
    const arrowWasHidden = styleArrowRow.hidden;
    styleTextRow.hidden = !hasText;
    styleArrowRow.hidden = !hasArrow;
    const hasSelection = selection.size > 0;
    const hasLayeredSelection = hasSelection && selected.some((element) => element.type !== 'frame');
    for (const button of [sendBackButton, sendBackwardButton, bringForwardButton, bringFrontButton]) button.disabled = !hasLayeredSelection;
    duplicateButton.disabled = !hasSelection;
    deleteButton.disabled = !hasSelection;
    const shouldShow = !boardMissing && !(tool === 'select' && selection.size === 0);
    const panelWasHidden = stylePanel.hidden !== false || styleHideAnim !== null;
    if (!shouldShow) {
      hideStylePanel();
      return;
    }
    if (panelWasHidden) revealStylePanel();
    else stylePanel.hidden = false;
    if (hasText && textWasHidden) revealElement(styleTextRow, { y: 4, scale: 0.99 });
    if (hasArrow && arrowWasHidden) revealElement(styleArrowRow, { y: 4, scale: 0.99 });
    for (const control of segControls) syncSegIndicator(control, panelWasHidden);
  }

  function changeArrowhead(value: WhiteboardArrowhead): void {
    defaultArrowhead = value;
    if (doc && selection.size > 0) {
      const ids = doc.elements
        .filter((element) => selection.has(element.id) && element.type === 'arrow' && element.arrowhead !== value)
        .map((element) => element.id);
      if (ids.length > 0) {
        const before = doc.elements;
        const idSet = new Set(ids);
        const next = doc.elements.map((element) => (idSet.has(element.id) ? bumpElement(element, { arrowhead: value }) : element));
        setElements(next, { markDirty: true, schedule: false });
        undoStack.push(createUndoEntry(before, doc.elements, ids));
        updateHistoryButtons();
        scheduleSave();
      }
    }
    refreshStylePanel();
    requestRender();
  }

  function syncToolButtons(): void {
    toolButtons.forEach((button, toolId) => {
      button.setAttribute('aria-pressed', String(toolId === tool));
    });
    syncSegIndicator(toolsStrip, !toolsIndicatorReady);
    toolsIndicatorReady = true;
  }

  function selectTool(next: WhiteboardTool): void {
    if (editing) commitEditor();
    if (linePoints) cancelLine();
    tool = next;
    if (next === 'sticky') {
      if (style.backgroundColor === 'none') style = { ...style, backgroundColor: 'yellow', fillStyle: 'solid' };
    }
    if (next === 'select') eraserWorld = null;
    syncToolButtons();
    refreshStylePanel();
    canvas.dataset.tool = tool;
    requestRender();
  }

  function changeStyle(patch: Partial<WhiteboardStyle>): void {
    style = { ...style, ...patch };
    if (doc && selection.size > 0) {
      const selected = doc.elements.filter((element) => selection.has(element.id));
      const needsApply = selected.some((element) => Object.entries(patch).some(([key, value]) => (element as unknown as Record<string, unknown>)[key] !== value));
      if (needsApply) {
        const before = doc.elements;
        const next = applyStyle(doc.elements, selection, patch);
        setElements(next, { markDirty: true, schedule: false });
        undoStack.push(createUndoEntry(before, doc.elements, selection));
        updateHistoryButtons();
        scheduleSave();
      }
    }
    refreshStylePanel();
    requestRender();
  }

  function layerAction(action: (elements: WhiteboardElement[], ids: Set<string>) => WhiteboardElement[]): void {
    if (!doc || selection.size === 0) return;
    const before = doc.elements;
    const next = action(doc.elements, selection);
    if (next === before) return;
    setElements(next, { markDirty: true, schedule: false });
    undoStack.push(createUndoEntry(before, doc.elements));
    updateHistoryButtons();
    scheduleSave();
  }

  function pushUndo(before: WhiteboardElement[], ids?: Iterable<string>): void {
    if (!doc) return;
    undoStack.push(createUndoEntry(before, doc.elements, ids));
    updateHistoryButtons();
  }

  function applyHistory(next: WhiteboardElement[]): void {
    if (!doc) return;
    const current = doc.elements;
    const currentMap = new Map(current.map((element) => [element.id, element]));
    const nextMap = new Map(next.map((element) => [element.id, element]));
    for (const element of next) {
      if (currentMap.get(element.id) !== element) dirty.markUpsert(element);
    }
    for (const element of current) {
      if (!nextMap.has(element.id)) dirty.markDelete(element.id);
    }
    doc.elements = next;
    pruneSelection();
    updateHistoryButtons();
    refreshStylePanel();
    requestRender();
    scheduleSave();
  }

  function undo(): void {
    if (!doc) return;
    if (editing) commitEditor();
    applyHistory(undoStack.undo(doc.elements));
  }

  function redo(): void {
    if (!doc) return;
    if (editing) commitEditor();
    applyHistory(undoStack.redo(doc.elements));
  }

  function selectedElements(): WhiteboardElement[] {
    if (!doc) return [];
    return doc.elements.filter((element) => selection.has(element.id));
  }

  function deleteSelection(): void {
    if (!doc || selection.size === 0) return;
    const before = doc.elements;
    const ids = [...selection];
    setElements(deleteElements(doc.elements, ids), { markDirty: true, schedule: false });
    selection.clear();
    pushUndo(before, ids);
    scheduleSave();
    refreshStylePanel();
    requestRender();
  }

  function duplicateSelection(): void {
    if (!doc || selection.size === 0) return;
    const before = doc.elements;
    const result = duplicateElements(doc.elements, selection, 16);
    if (result.copies.length === 0) return;
    setElements(result.elements, { markDirty: true, schedule: false });
    selection = new Set(result.copies.map((element) => element.id));
    pushUndo(before);
    scheduleSave();
    refreshStylePanel();
    requestRender();
  }

  function copySelection(cut: boolean): void {
    if (!doc || selection.size === 0) return;
    clipboard = selectedElements().map((element) => ({ ...element }));
    if (cut) deleteSelection();
  }

  function pasteClipboard(): void {
    if (!doc || clipboard.length === 0) return;
    const before = doc.elements;
    const result = pasteElements(doc.elements, clipboard, 16);
    if (result.copies.length === 0) return;
    setElements(result.elements, { markDirty: true, schedule: false });
    selection = new Set(result.copies.map((element) => element.id));
    pushUndo(before);
    scheduleSave();
    refreshStylePanel();
    requestRender();
  }

  function nudgeSelection(dx: number, dy: number): void {
    if (!doc || selection.size === 0) return;
    const before = doc.elements;
    const next = moveElements(doc.elements, selection, dx, dy);
    setElements(next, { markDirty: true, schedule: false });
    pushUndo(before);
    scheduleSave();
  }

  function cancelLine(): void {
    linePoints = null;
    lineHover = null;
    requestRender();
  }

  function finishLine(): void {
    if (!linePoints || linePoints.length < 2 || !doc) {
      cancelLine();
      return;
    }
    const points = [...linePoints];
    const before = doc.elements;
    const base = createElement(tool === 'arrow' ? 'arrow' : 'line', 0, 0, 1, 1, style, tool === 'arrow' ? { arrowhead: defaultArrowhead } : {});
    const element = normalizeLineElement(base, points);
    element.version = 1;
    setElements([...doc.elements, element], { markDirty: true, schedule: false });
    selection = new Set([element.id]);
    pushUndo(before);
    cancelLine();
    scheduleSave();
    refreshStylePanel();
  }

  function handleLineClick(world: { x: number; y: number }, shiftKey: boolean, detail: number): void {
    const raw = tool;
    if (raw !== 'line' && raw !== 'arrow') return;
    const point = shiftKey && linePoints && linePoints.length > 0 ? constrainAngle(linePoints[linePoints.length - 1]!, world) : world;
    if (!linePoints) {
      linePoints = [point];
      lineHover = point;
      requestRender();
      return;
    }
    if (detail >= 2) {
      finishLine();
      return;
    }
    linePoints = [...linePoints, point];
    lineHover = point;
    requestRender();
  }

  function openEditorFor(element: WhiteboardElement, isNew: boolean, before: WhiteboardElement[]): void {
    if (editing) commitEditor();
    const fontSize = element.fontSize ?? 20;
    editing = { id: element.id, isNew, element: { ...element }, before };
    const position = worldToScreen({ x: element.x, y: element.y }, viewport);
    const palette = resolvePalette();
    const screenFont = Math.max(8, fontSize * viewport.zoom);
    textEditor.hidden = false;
    textEditor.value = element.text ?? '';
    textEditor.style.left = `${position.x}px`;
    textEditor.style.top = `${position.y}px`;
    textEditor.style.fontSize = `${screenFont}px`;
    textEditor.style.fontFamily = fontStack(element.fontFamily, palette);
    if (element.type === 'sticky') {
      textEditor.style.width = `${Math.max(80, (element.width - STICKY_PADDING * 2) * viewport.zoom)}px`;
      textEditor.style.height = `${Math.max(40, (element.height - STICKY_PADDING * 2) * viewport.zoom)}px`;
    } else {
      const measured = layoutText(element.text ?? '', fontSize, element.fontFamily, palette, null);
      textEditor.style.width = `${Math.max(120, (measured.width + 24) * viewport.zoom)}px`;
      textEditor.style.height = `${Math.max(screenFont * TEXT_LINE_HEIGHT, (element.height + 4) * viewport.zoom)}px`;
    }
    requestRender();
    textEditor.focus();
    const length = textEditor.value.length;
    textEditor.setSelectionRange(length, length);
  }

  function cancelEditor(): void {
    if (!editing) return;
    editing = null;
    textEditor.hidden = true;
    textEditor.value = '';
    requestRender();
    processPendingRemote();
  }

  function commitEditor(): void {
    if (!editing || !doc) return;
    const state = editing;
    const text = textEditor.value;
    editing = null;
    textEditor.hidden = true;
    const fontSize = state.element.fontSize ?? 20;
    if (state.isNew) {
      if (text.trim() === '') {
        requestRender();
        processPendingRemote();
        return;
      }
      let element: WhiteboardElement = { ...state.element, text };
      if (element.type === 'text') {
        const measured = measureTextElement(element);
        element = { ...element, width: measured.width, height: measured.height };
      } else if (element.type === 'sticky') {
        element = { ...element, height: Math.max(element.height, measureStickyHeight(element)) };
      }
      setElements([...doc.elements, element], { markDirty: true, schedule: false });
      selection = new Set([element.id]);
      pushUndo(state.before);
      scheduleSave();
      refreshStylePanel();
      requestRender();
      processPendingRemote();
      return;
    }
    const existing = doc.elements.find((element) => element.id === state.id);
    if (!existing) {
      requestRender();
      processPendingRemote();
      return;
    }
    if (text === (existing.text ?? '')) {
      requestRender();
      processPendingRemote();
      return;
    }
    if (text.trim() === '' && existing.type === 'text') {
      setElements(deleteElements(doc.elements, [existing.id]), { markDirty: true, schedule: false });
      selection.delete(existing.id);
      pushUndo(state.before, [existing.id]);
      scheduleSave();
      refreshStylePanel();
      requestRender();
      processPendingRemote();
      return;
    }
    let nextElement = bumpElement(existing, { text });
    if (existing.type === 'text') {
      const measured = measureTextElement(nextElement);
      nextElement = { ...nextElement, width: Math.max(measured.width, fontSize), height: measured.height };
    } else {
      nextElement = { ...nextElement, height: Math.max(existing.height, measureStickyHeight(nextElement)) };
    }
    const next = doc.elements.map((element) => (element.id === existing.id ? nextElement : element));
    setElements(next, { markDirty: true, schedule: false });
    pushUndo(state.before, [existing.id]);
    scheduleSave();
    refreshStylePanel();
    requestRender();
    processPendingRemote();
  }

  function renameFrame(element: WhiteboardElement): void {
    if (!doc) return;
    void showPrompt('Rename frame', element.name ?? 'Frame', element.name ?? 'Frame').then((value) => {
      if (value === null || !doc) return;
      const name = sanitizeBoardName(value);
      if (name === element.name) return;
      const before = doc.elements;
      const next = doc.elements.map((entry) => (entry.id === element.id ? bumpElement(entry, { name }) : entry));
      setElements(next, { markDirty: true, schedule: false });
      pushUndo(before, [element.id]);
      scheduleSave();
    });
  }

  function openExportMenu(event: MouseEvent): void {
    if (exportMenuOpen) {
      closeContextMenu(true);
      return;
    }
    const rect = exportButton.getBoundingClientRect();
    exportMenuOpen = true;
    exportButton.setAttribute('aria-expanded', 'true');
    showContextMenu(
      event,
      [[
        { label: 'Export PNG', icon: 'i-save', run: () => void exportBoard('png') },
        { label: 'Export SVG', icon: 'i-save', run: () => void exportBoard('svg') },
        { label: 'Copy image', icon: 'i-wb-image', run: () => void exportBoard('copy') }
      ]],
      {
        trigger: exportButton,
        anchorRect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        fuseAnchor: true,
        onClose: () => {
          exportMenuOpen = false;
          exportButton.setAttribute('aria-expanded', 'false');
        }
      }
    );
    exportButton.setAttribute('aria-expanded', 'true');
  }

  async function openBoardsMenu(): Promise<void> {
    if (boardsMenuOpen) {
      closeContextMenu(true);
      return;
    }
    if (editing) commitEditor();
    const requestId = ++boardsRequestId;
    let result;
    try {
      result = await api().whiteboards_list(workspaceRoot);
    } catch {
      return;
    }
    if (disposed || requestId !== boardsRequestId || !result.success) return;
    boardsList = result.boards;
    if (boardsMenuOpen) return;
    showBoardsMenu();
  }

  function showBoardsMenu(): void {
    const rect = boardsButton.getBoundingClientRect();
    const boardItems: ContextMenuItem[] = boardsList.map((summary) => ({
      label: summary.name,
      key: `board:${summary.id}`,
      icon: 'i-whiteboard',
      current: doc?.id === summary.id,
      shortcut: `${summary.elementCount} item${summary.elementCount === 1 ? '' : 's'} / ${formatUpdated(summary.updatedAt)}`,
      run: () => {
        void openBoard(summary.id);
      },
      onContextMenu: (event) => showBoardItemMenu(event, summary)
    }));
    const groups: ContextMenuItem[][] = [[{ label: 'New board', icon: 'i-plus', run: () => void createBoard() }]];
    if (boardItems.length > 0) groups.push(boardItems);
    const footer = make('div', 'ws-menu__path trunc', boardItems.length > 0
      ? 'Right-click a board to rename, duplicate, or delete.'
      : 'No boards yet. Create one to start drawing.');
    boardsMenuOpen = true;
    boardsButton.setAttribute('aria-expanded', 'true');
    showMenuAt(rect.left, rect.bottom + 4, groups, {
      footerElement: footer,
      className: 'context-menu whiteboard-menus',
      trigger: boardsButton,
      fuseAnchor: true,
      anchorRect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      onClose: () => {
        boardsMenuOpen = false;
        boardsButton.setAttribute('aria-expanded', 'false');
      }
    });
  }

  function showBoardItemMenu(event: MouseEvent, summary: WhiteboardSummary): void {
    showContextMenu(
      event,
      [[
        {
          label: 'Open',
          icon: 'i-whiteboard',
          disabled: doc?.id === summary.id,
          run: () => {
            void openBoard(summary.id);
          }
        },
        {
          label: 'Rename...',
          icon: 'i-pencil',
          run: () => {
            void renameBoardFromList(summary);
          }
        },
        {
          label: 'Duplicate',
          icon: 'i-copy',
          run: () => {
            void duplicateBoardFromList(summary);
          }
        },
        {
          label: 'Delete',
          icon: 'i-x',
          danger: true,
          run: () => {
            void deleteBoardFromList(summary);
          }
        }
      ]],
      { stacked: true, trigger: boardsButton }
    );
  }

  async function renameBoardFromList(summary: WhiteboardSummary): Promise<void> {
    const value = await showPrompt('Rename whiteboard', summary.name, summary.name);
    if (value === null) return;
    const name = sanitizeBoardName(value);
    if (name === summary.name) return;
    const result = await api().rename_whiteboard(workspaceRoot, summary.id, name);
    if (!result.success) {
      showToast(result.error ?? 'Could not rename whiteboard');
      return;
    }
    if (doc?.id === summary.id) {
      doc.name = result.summary.name;
      doc.revision = result.summary.revision;
      doc.updatedAt = result.summary.updatedAt;
      nameInput.value = doc.name;
      setTabTitle(doc.name);
    }
  }

  async function duplicateBoardFromList(summary: WhiteboardSummary): Promise<void> {
    const result = await api().duplicate_whiteboard(workspaceRoot, summary.id);
    if (!result.success) {
      showToast(result.error ?? 'Could not duplicate whiteboard');
    }
  }

  async function deleteBoardFromList(summary: WhiteboardSummary): Promise<void> {
    if (!(await showConfirm('Delete whiteboard', `Delete "${summary.name}" and its stored images? This cannot be undone.`, {
      destructive: true,
      prefKey: 'confirmDeleteWhiteboard'
    }))) return;
    const wasCurrent = doc?.id === summary.id;
    const result = await api().delete_whiteboard(workspaceRoot, summary.id);
    if (!result.success) {
      showToast(result.error ?? 'Could not delete whiteboard');
      return;
    }
    if (wasCurrent) {
      showMissingState('This board was deleted.');
    }
  }

  async function renameActiveBoard(raw: string): Promise<void> {
    if (!doc) return;
    const name = sanitizeBoardName(raw);
    if (name === doc.name) {
      nameInput.value = doc.name;
      return;
    }
    const boardId = doc.id;
    const result = await api().rename_whiteboard(workspaceRoot, boardId, name);
    if (disposed) return;
    if (!result.success) {
      nameInput.value = doc?.name ?? '';
      showToast(result.error ?? 'Could not rename whiteboard');
      return;
    }
    if (doc && doc.id === boardId) {
      doc.name = result.summary.name;
      doc.revision = result.summary.revision;
      doc.updatedAt = result.summary.updatedAt;
      nameInput.value = doc.name;
      setTabTitle(doc.name);
    }
  }

  function clearPendingTimers(): void {
    if (dirtyTimer) {
      window.clearTimeout(dirtyTimer);
      dirtyTimer = 0;
    }
    if (viewTimer) {
      window.clearTimeout(viewTimer);
      viewTimer = 0;
    }
  }

  function resetForBoard(document: WhiteboardDocument): void {
    clearPendingTimers();
    cancelEditor();
    doc = normalizeDocument(document);
    selection = new Set();
    clipboard = [];
    undoStack = new UndoStack();
    dirty = new DirtyTracker();
    gesture = null;
    draft = null;
    marquee = null;
    linePoints = null;
    lineHover = null;
    eraserWorld = null;
    pendingRemoteRevision = 0;
    boardMissing = false;
    const state = doc.appState;
    viewport.scrollX = state.scrollX;
    viewport.scrollY = state.scrollY;
    viewport.zoom = state.zoom;
    tab.boardId = doc.id;
    if (tab.root !== workspaceRoot) tab.root = workspaceRoot;
    nameInput.value = doc.name;
    setTabTitle(doc.name);
    setMissing(false);
    syncToolButtons();
    syncZoomLabel();
    updateHistoryButtons();
    refreshStylePanel();
    preloadAssets(doc);
    persistSession();
    resizeCanvas();
    requestRender();
  }

  async function flushBeforeSwitch(): Promise<boolean> {
    if (editing) commitEditor();
    if (saving) await saving;
    if (dirty.hasAny()) return flushSave();
    return true;
  }

  async function openBoard(boardId: string): Promise<void> {
    const ready = await flushBeforeSwitch();
    if (disposed || !ready) return;
    let result;
    try {
      result = await api().get_whiteboard(workspaceRoot, boardId);
    } catch (error: unknown) {
      showMissingState(String(error));
      return;
    }
    if (disposed) return;
    if (!result.success) {
      showMissingState(/not found/i.test(result.error ?? '')
        ? 'This board may have been deleted or is unavailable.'
        : result.error ?? 'This board could not be loaded.');
      return;
    }
    resetForBoard(result.board);
  }

  async function createBoard(): Promise<void> {
    const ready = await flushBeforeSwitch();
    if (disposed || !ready) return;
    let result;
    try {
      result = await api().create_whiteboard(workspaceRoot, undefined);
    } catch (error: unknown) {
      showToast(String(error));
      return;
    }
    if (disposed) return;
    if (!result.success) {
      showToast(result.error ?? 'Could not create whiteboard');
      return;
    }
    resetForBoard(result.board);
  }

  async function placeImportedImage(
    request: (boardId: string) => Promise<{ success: boolean; error?: string; board?: WhiteboardDocument; asset?: WhiteboardAsset }>,
    worldPoint?: { x: number; y: number },
    offsetIndex = 0
  ): Promise<boolean> {
    if (!doc || boardMissing) return false;
    const boardId = doc.id;
    let result;
    try {
      result = await request(boardId);
    } catch (error: unknown) {
      showToast(String(error));
      return false;
    }
    if (disposed) return false;
    if (!result.success || !result.board || !result.asset) {
      showToast(result.error ?? 'Could not add image');
      return false;
    }
    if (!doc || doc.id !== boardId) return false;
    adoptServerBoard(result.board);
    const asset = result.asset;
    ensureAssetLoaded(asset.id);
    const size = imageFitSize(asset.width, asset.height, 480);
    const center = worldPoint ?? screenToWorld({ x: viewport.width / 2, y: viewport.height / 2 }, viewport);
    const before = doc.elements;
    const element = createElement('image', center.x - size.width / 2 + offsetIndex * 24, center.y - size.height / 2 + offsetIndex * 24, size.width, size.height, style, {
      assetId: asset.id,
      naturalWidth: asset.width,
      naturalHeight: asset.height
    });
    setElements([...doc.elements, element], { markDirty: true, schedule: false });
    selection = new Set([element.id]);
    pushUndo(before);
    scheduleSave();
    refreshStylePanel();
    requestRender();
    return true;
  }

  async function insertImageBase64(fileName: string, dataBase64: string, worldPoint?: { x: number; y: number }, offsetIndex = 0): Promise<void> {
    await placeImportedImage((boardId) => api().import_whiteboard_asset(workspaceRoot, boardId, fileName, dataBase64), worldPoint, offsetIndex);
  }

  async function insertImagePath(sourcePath: string, worldPoint?: { x: number; y: number }, offsetIndex = 0): Promise<boolean> {
    return placeImportedImage((boardId) => api().import_whiteboard_asset_from_path(workspaceRoot, boardId, sourcePath), worldPoint, offsetIndex);
  }
  async function pickImage(worldPoint?: { x: number; y: number }): Promise<void> {
    const picked = await api().native_pick_file('Images|*.png;*.jpg;*.jpeg;*.webp;*.gif');
    if (!picked.success || !picked.path) return;
    await insertImagePath(picked.path, worldPoint);
    selectTool('select');
  }

  async function pasteFromClipboard(): Promise<void> {
    if (!doc || boardMissing || editing) return;
    let result;
    try {
      result = await api().read_clipboard_image();
    } catch (error: unknown) {
      showToast(String(error));
      return;
    }
    if (!result.success || !result.image) return;
    await insertImageBase64('pasted-image.png', result.image.dataBase64);
  }

  function onDrop(event: Event): void {
    if (!doc || boardMissing) return;
    const detail = (event as CustomEvent<{ x: number; y: number; paths: string[] }>).detail;
    if (!detail || !Array.isArray(detail.paths) || detail.paths.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    if (detail.x < rect.left || detail.x > rect.right || detail.y < rect.top || detail.y > rect.bottom) return;
    const paths = detail.paths.filter((path) => typeof path === 'string' && IMAGE_EXTENSION.test(path));
    if (paths.length !== detail.paths.length) return;
    event.preventDefault();
    const world = screenToWorld({ x: detail.x - rect.left, y: detail.y - rect.top }, viewport);
    void paths.reduce<Promise<void>>((chain, path, index) => chain.then(async () => {
      await insertImagePath(path, world, index);
    }), Promise.resolve());
  }

  async function ensureAssetImages(elements: WhiteboardElement[]): Promise<void> {
    if (!doc) return;
    const assetIds = [...new Set(elements.filter((element) => element.type === 'image' && element.assetId).map((element) => element.assetId!))];
    await Promise.all(assetIds.map(async (assetId) => {
      const cached = imageCache.get(assetId);
      if (cached && cached.complete && cached.naturalWidth > 0) return;
      try {
        const result = await api().read_whiteboard_asset(workspaceRoot, doc!.id, assetId);
        if (!result.success) return;
        const dataUrl = `data:${result.data.mimeType};base64,${result.data.dataBase64}`;
        await loadImageAsset(assetId, dataUrl, imageCache);
      } catch {
        return;
      }
    }));
  }

  async function saveExport(defaultName: string, filter: string, dataBase64: string): Promise<void> {
    const picked = await api().pick_save_path(defaultName, filter);
    if (!picked.success) {
      if (picked.error) showToast(picked.error);
      return;
    }
    const result = await api().write_export_file(picked.path, dataBase64);
    if (!result.success) {
      showToast(result.error ?? 'Could not save export');
      return;
    }
    showToast(`Exported ${defaultName}`);
  }

  async function exportBoard(kind: 'png' | 'svg' | 'copy'): Promise<void> {
    if (!doc || boardMissing) return;
    if (editing) commitEditor();
    if (gesture) return;
    await flushSave();
    if (!doc) return;
    const targets = exportTargets(doc.elements, selection);
    if (targets.length === 0) {
      showToast('Nothing to export yet');
      return;
    }
    const boardName = doc.name;
    await ensureAssetImages(targets);
    const palette = resolvePalette();
    if (kind === 'svg') {
      const assets = new Map<string, SvgAssetData>();
      for (const element of targets) {
        if (element.type !== 'image' || !element.assetId || assets.has(element.assetId)) continue;
        try {
          const result = await api().read_whiteboard_asset(workspaceRoot, doc!.id, element.assetId);
          if (result.success) assets.set(element.assetId, { mimeType: result.data.mimeType, dataBase64: result.data.dataBase64 });
        } catch {
          continue;
        }
      }
      const svg = buildSvg(targets, { palette, assets });
      if (!svg) {
        showToast('Nothing to export yet');
        return;
      }
      await saveExport(sanitizeFileName(boardName, 'svg'), 'SVG|*.svg', btoa(unescape(encodeURIComponent(svg))));
      return;
    }
    const size = exportSize(targets, EXPORT_PADDING, 2);
    if (!size) {
      showToast('Nothing to export yet');
      return;
    }
    const offscreen = document.createElement('canvas');
    offscreen.width = size.width;
    offscreen.height = size.height;
    renderElementPreview(offscreen, targets, size.bounds, 2, palette, imageCache);
    const dataUrl = offscreen.toDataURL('image/png');
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    if (kind === 'copy') {
      const result = await api().write_clipboard_image(base64);
      showToast(result.success ? 'Copied image' : result.error ?? 'Could not copy image');
      return;
    }
    await saveExport(sanitizeFileName(boardName, 'png'), 'PNG|*.png', base64);
  }

  function onWheel(event: WheelEvent): void {
    if (!doc || boardMissing) return;
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      const rect = canvas.getBoundingClientRect();
      const factor = Math.exp(-event.deltaY * 0.0015);
      const next = zoomAtPoint(viewport, event.clientX - rect.left, event.clientY - rect.top, viewport.zoom * factor);
      viewport.zoom = next.zoom;
      viewport.scrollX = next.scrollX;
      viewport.scrollY = next.scrollY;
    } else if (event.shiftKey) {
      viewport.scrollX += (event.deltaY + event.deltaX) / viewport.zoom;
    } else {
      viewport.scrollX += event.deltaX / viewport.zoom;
      viewport.scrollY += event.deltaY / viewport.zoom;
    }
    syncZoomLabel();
    markViewDirty();
    requestRender();
  }

  function canvasPoint(event: PointerEvent | MouseEvent): { screen: { x: number; y: number }; world: { x: number; y: number } } {
    const rect = canvas.getBoundingClientRect();
    const screen = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    return { screen, world: screenToWorld(screen, viewport) };
  }

  function onPointerDown(event: PointerEvent): void {
    if (!doc || boardMissing) return;
    if (event.button === 2) return;
    if (editing && event.target !== textEditor) commitEditor();
    if (event.button === 1 || spacePressed) {
      event.preventDefault();
      const point = canvasPoint(event);
      gesture = { kind: 'pan', startScreen: point.screen, startScrollX: viewport.scrollX, startScrollY: viewport.scrollY };
      canvas.setPointerCapture(event.pointerId);
      canvas.classList.add('is-panning');
      return;
    }
    if (event.button !== 0) return;
    canvas.focus();
    const point = canvasPoint(event);
    const world = point.world;
    event.preventDefault();
    if (tool === 'select') {
      if (selection.size === 1) {
        const bounds = elementsBoundsForSelection();
        if (bounds) {
          const handle = hitResizeHandle(bounds, viewport, point.screen);
          if (handle) {
            const selected = selectedElements();
            gesture = {
              kind: 'resize',
              handle,
              before: doc.elements,
              ids: [...selection],
              keepAspect: selected.length === 1 && selected[0]!.type === 'image'
            };
            canvas.setPointerCapture(event.pointerId);
            return;
          }
        }
      }
      const hit = hitTestScene(doc.elements, world);
      if (hit) {
        if (event.shiftKey) {
          if (selection.has(hit.id)) selection.delete(hit.id);
          else selection.add(hit.id);
          requestRender();
          refreshStylePanel();
          return;
        }
        if (!selection.has(hit.id)) selection = new Set([hit.id]);
        gesture = { kind: 'move', startWorld: world, before: doc.elements, ids: [...selection], moved: false };
        canvas.setPointerCapture(event.pointerId);
        requestRender();
        refreshStylePanel();
        return;
      }
      if (!event.shiftKey) selection = new Set();
      gesture = { kind: 'marquee', startWorld: world, base: new Set(selection) };
      marquee = { x: world.x, y: world.y, width: 0, height: 0 };
      canvas.setPointerCapture(event.pointerId);
      requestRender();
      refreshStylePanel();
      return;
    }
    if (tool === 'rectangle' || tool === 'ellipse' || tool === 'diamond' || tool === 'sticky' || tool === 'frame') {
      gesture = { kind: 'draw', startWorld: world, tool, moved: false };
      const created = createElementFromDrag(tool, world, world, style);
      draft = { ...created, width: Math.max(created.width, 1), height: Math.max(created.height, 1) };
      canvas.setPointerCapture(event.pointerId);
      requestRender();
      return;
    }
    if (tool === 'line' || tool === 'arrow') {
      handleLineClick(world, event.shiftKey, event.detail);
      return;
    }
    if (tool === 'freedraw') {
      gesture = { kind: 'pen', points: [world] };
      const base = createElement('freedraw', 0, 0, 1, 1, style);
      draft = normalizeLineElement(base, [world]);
      canvas.setPointerCapture(event.pointerId);
      requestRender();
      return;
    }
    if (tool === 'text') {
      const base = createElement('text', world.x, world.y, 80, (style.fontSize) * TEXT_LINE_HEIGHT, style);
      openEditorFor(base, true, doc.elements);
      return;
    }
    if (tool === 'eraser') {
      eraserWorld = world;
      gesture = { kind: 'erase', before: doc.elements, deleted: new Set(), changed: new Set() };
      eraseAt(world);
      canvas.setPointerCapture(event.pointerId);
      requestRender();
      return;
    }
    if (tool === 'image') {
      void pickImage(world);
    }
  }

  function elementsBoundsForSelection(): Rect | null {
    if (!doc || selection.size === 0) return null;
    return sceneBounds(selectedElements());
  }

  function eraseAt(world: { x: number; y: number }): void {
    if (!doc || !gesture || gesture.kind !== 'erase') return;
    const hit = hitTestScene(doc.elements, world);
    if (!hit || gesture.deleted.has(hit.id)) return;
    gesture.deleted.add(hit.id);
    const next = deleteElements(doc.elements, [hit.id]);
    for (const element of next) {
      const previous = gesture.before.find((entry) => entry.id === element.id);
      if (previous !== element) gesture.changed.add(element.id);
    }
    setElements(next, { markDirty: true, schedule: false });
    requestRender();
  }

  function updateDraftDrag(world: { x: number; y: number }, shiftKey: boolean): void {
    if (!gesture || gesture.kind !== 'draw') return;
    if (!draft) return;
    const type = gesture.tool;
    const created = createElementFromDrag(type, gesture.startWorld, world, style, { constrain: shiftKey });
    if (type === 'frame') {
      created.name = draft.name ?? 'Frame';
    }
    if (type === 'sticky') {
      created.width = Math.max(created.width, 60);
      created.height = Math.max(created.height, 60);
    }
    draft = created;
    requestRender();
  }

  function onPointerMove(event: PointerEvent): void {
    if (!doc || boardMissing) return;
    const point = canvasPoint(event);
    const world = point.world;
    if (tool === 'eraser' && !gesture) {
      eraserWorld = world;
      requestRender();
    }
    if (tool === 'line' || tool === 'arrow') {
      if (linePoints && linePoints.length > 0) {
        const last = linePoints[linePoints.length - 1]!;
        lineHover = event.shiftKey ? constrainAngle(last, world) : world;
        requestRender();
      }
    }
    if (!gesture) return;
    if (gesture.kind === 'pan') {
      viewport.scrollX = gesture.startScrollX - (point.screen.x - gesture.startScreen.x) / viewport.zoom;
      viewport.scrollY = gesture.startScrollY - (point.screen.y - gesture.startScreen.y) / viewport.zoom;
      markViewDirty();
      requestRender();
      return;
    }
    if (gesture.kind === 'move') {
      const dx = world.x - gesture.startWorld.x;
      const dy = world.y - gesture.startWorld.y;
      if (!gesture.moved && Math.hypot(dx, dy) * viewport.zoom < 2) return;
      gesture.moved = true;
      const next = moveElements(gesture.before, gesture.ids, dx, dy);
      setElements(next, { markDirty: true, schedule: false });
      requestRender();
      return;
    }
    if (gesture.kind === 'resize') {
      const next = resizeElements(gesture.before, gesture.ids, gesture.handle, world, { keepAspect: gesture.keepAspect });
      setElements(next, { markDirty: true, schedule: false });
      requestRender();
      return;
    }
    if (gesture.kind === 'marquee') {
      marquee = rectFromPoints(gesture.startWorld, world);
      const hits = elementsInRect(doc.elements, marquee).map((element) => element.id);
      selection = new Set([...gesture.base, ...hits]);
      requestRender();
      return;
    }
    if (gesture.kind === 'draw') {
      gesture.moved = true;
      updateDraftDrag(world, event.shiftKey);
      return;
    }
    if (gesture.kind === 'pen') {
      const last = gesture.points[gesture.points.length - 1]!;
      if (Math.hypot(world.x - last.x, world.y - last.y) * viewport.zoom < 1.5) return;
      gesture.points = [...gesture.points, world];
      const base = createElement('freedraw', 0, 0, 1, 1, style);
      draft = normalizeLineElement(base, gesture.points);
      requestRender();
      return;
    }
    if (gesture.kind === 'erase') {
      eraserWorld = world;
      eraseAt(world);
      requestRender();
    }
  }

  function finishGesture(cancelled = false): void {
    if (!gesture || !doc) return;
    const active = gesture;
    gesture = null;
    marquee = null;
    eraserWorld = tool === 'eraser' ? eraserWorld : null;
    if (active.kind === 'pan') {
      canvas.classList.remove('is-panning');
      markViewDirty();
      requestRender();
      return;
    }
    if (active.kind === 'move' || active.kind === 'resize') {
      if (cancelled) {
        setElements(active.before, { markDirty: true, schedule: false });
        requestRender();
        processPendingRemote();
        return;
      }
      if (active.kind === 'move' && !active.moved) {
        updateHistoryButtons();
        requestRender();
        processPendingRemote();
        return;
      }
      pushUndo(active.before);
      scheduleSave();
      refreshStylePanel();
      requestRender();
      processPendingRemote();
      return;
    }
    if (active.kind === 'marquee') {
      refreshStylePanel();
      requestRender();
      processPendingRemote();
      return;
    }
    if (active.kind === 'draw') {
      const created = draft;
      draft = null;
      if (cancelled || !created) {
        requestRender();
        processPendingRemote();
        return;
      }
      const tiny = created.width < MIN_ELEMENT_SIZE && created.height < MIN_ELEMENT_SIZE;
      if (!active.moved && active.tool !== 'sticky' && active.tool !== 'frame') {
        requestRender();
        processPendingRemote();
        return;
      }
      let element = created;
      if (active.tool === 'sticky') {
        element = active.moved
          ? { ...created, width: Math.max(created.width, 60), height: Math.max(created.height, 60) }
          : createElement('sticky', active.startWorld.x, active.startWorld.y, 180, 120, style);
      } else if (active.tool === 'frame') {
        const frameElement = active.moved && !tiny
          ? created
          : createElement('frame', active.startWorld.x, active.startWorld.y, 480, 320, style);
        element = { ...frameElement, name: nextFrameName(doc.elements) };
      } else if (tiny) {
        requestRender();
        processPendingRemote();
        return;
      }
      const before = doc.elements;
      setElements([...doc.elements, element], { markDirty: true, schedule: false });
      selection = new Set([element.id]);
      pushUndo(before);
      scheduleSave();
      refreshStylePanel();
      requestRender();
      if (active.tool === 'sticky') {
        openEditorFor(element, false, doc.elements);
      }
      processPendingRemote();
      return;
    }
    if (active.kind === 'pen') {
      const created = draft;
      draft = null;
      if (cancelled || !created) {
        requestRender();
        processPendingRemote();
        return;
      }
      const before = doc.elements;
      setElements([...doc.elements, created], { markDirty: true, schedule: false });
      selection = new Set([created.id]);
      pushUndo(before);
      scheduleSave();
      refreshStylePanel();
      requestRender();
      processPendingRemote();
      return;
    }
    if (active.kind === 'erase') {
      if (active.deleted.size > 0) {
        if (cancelled) {
          setElements(active.before, { markDirty: true, schedule: false });
          requestRender();
          processPendingRemote();
          return;
        }
        pushUndo(active.before, [...active.deleted, ...active.changed]);
        scheduleSave();
      }
      refreshStylePanel();
      requestRender();
      processPendingRemote();
    }
  }

  function onPointerUp(event: PointerEvent): void {
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    finishGesture(false);
  }

  function onPointerCancel(event: PointerEvent): void {
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    finishGesture(true);
  }

  function onDoubleClick(event: MouseEvent): void {
    if (!doc || boardMissing) return;
    if (tool === 'line' || tool === 'arrow') {
      finishLine();
      return;
    }
    if (tool !== 'select') return;
    const point = canvasPoint(event);
    const hit = hitTestScene(doc.elements, point.world);
    if (!hit) return;
    if (hit.type === 'text' || hit.type === 'sticky') {
      openEditorFor(hit, false, doc.elements);
      return;
    }
    if (hit.type === 'frame') {
      const bounds = elementBounds(hit);
      if (point.world.y <= bounds.y + 26) renameFrame(hit);
    }
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (disposed) return;
    if (event.key === 'Escape' && editing) {
      event.preventDefault();
      commitEditor();
      return;
    }
    if (isTypingTarget(event.target)) return;
    const focusedInSurface = document.activeElement === canvas || root.contains(document.activeElement);
    if (!focusedInSurface || !root.isConnected || root.getClientRects().length === 0) return;
    if (event.key === ' ' && !event.repeat) {
      spacePressed = true;
      canvas.classList.add('is-space');
      event.preventDefault();
      return;
    }
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && key === 'y') {
      event.preventDefault();
      redo();
      return;
    }
    if (mod && key === 'd') {
      event.preventDefault();
      duplicateSelection();
      return;
    }
    if (mod && key === 'a') {
      event.preventDefault();
      if (doc) selection = new Set(doc.elements.map((element) => element.id));
      refreshStylePanel();
      requestRender();
      return;
    }
    if (mod && key === 'c') {
      event.preventDefault();
      copySelection(false);
      return;
    }
    if (mod && key === 'x') {
      event.preventDefault();
      copySelection(true);
      return;
    }
    if (mod && key === 'v') {
      event.preventDefault();
      void pasteFromClipboard();
      return;
    }
    if (mod) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      deleteSelection();
      return;
    }
    if (event.key === 'Enter') {
      if (linePoints) {
        event.preventDefault();
        finishLine();
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (linePoints) cancelLine();
      else if (tool !== 'select') selectTool('select');
      else {
        selection = new Set();
        refreshStylePanel();
        requestRender();
      }
      return;
    }
    if (event.key.startsWith('Arrow')) {
      if (selection.size === 0) return;
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      if (event.key === 'ArrowLeft') nudgeSelection(-step, 0);
      else if (event.key === 'ArrowRight') nudgeSelection(step, 0);
      else if (event.key === 'ArrowUp') nudgeSelection(0, -step);
      else if (event.key === 'ArrowDown') nudgeSelection(0, step);
      return;
    }
    const toolByKey = TOOL_DEFINITIONS.find((definition) => definition.key.toLowerCase() === key);
    if (toolByKey) {
      event.preventDefault();
      if (toolByKey.tool === 'image') {
        selectTool('image');
        void pickImage();
      } else {
        selectTool(toolByKey.tool);
      }
    }
  }

  function onKeyUp(event: KeyboardEvent): void {
    if (event.key === ' ') {
      spacePressed = false;
      canvas.classList.remove('is-space');
    }
  }

  function onWindowBlur(): void {
    spacePressed = false;
    canvas.classList.remove('is-space');
    if (editing) commitEditor();
    void flushSave();
  }

  function onTextInput(): void {
    if (!editing) return;
    const palette = resolvePalette();
    const element = editing.element;
    const lines = layoutText(textEditor.value, element.fontSize ?? 20, element.fontFamily, palette, element.type === 'sticky' ? Math.max(1, element.width - STICKY_PADDING * 2) : null);
    if (element.type !== 'sticky') {
      textEditor.style.width = `${Math.max(120, (lines.width + 24) * viewport.zoom)}px`;
      textEditor.style.height = `${Math.max((element.fontSize ?? 20) * TEXT_LINE_HEIGHT, (lines.height + 4) * viewport.zoom)}px`;
    }
  }

  function onTextKeyDown(event: KeyboardEvent): void {
    if (!editing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      commitEditor();
      canvas.focus();
      return;
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      event.stopPropagation();
      commitEditor();
      canvas.focus();
    }
  }

  boardsButton.addEventListener('click', () => {
    void openBoardsMenu();
  });
  nameInput.addEventListener('change', () => void renameActiveBoard(nameInput.value));
  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      nameInput.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      nameInput.value = doc?.name ?? '';
      nameInput.blur();
    }
  });
  undoButton.addEventListener('click', undo);
  redoButton.addEventListener('click', redo);
  exportButton.addEventListener('click', (event) => {
    event.stopPropagation();
    openExportMenu(event);
  });
  zoomOutButton.addEventListener('click', () => {
    const next = zoomAtPoint(viewport, viewport.width / 2, viewport.height / 2, viewport.zoom / 1.2);
    viewport.zoom = next.zoom;
    viewport.scrollX = next.scrollX;
    viewport.scrollY = next.scrollY;
    syncZoomLabel();
    markViewDirty();
    requestRender();
  });
  zoomInButton.addEventListener('click', () => {
    const next = zoomAtPoint(viewport, viewport.width / 2, viewport.height / 2, viewport.zoom * 1.2);
    viewport.zoom = next.zoom;
    viewport.scrollX = next.scrollX;
    viewport.scrollY = next.scrollY;
    syncZoomLabel();
    markViewDirty();
    requestRender();
  });
  zoomLabel.addEventListener('click', () => {
    const next = zoomAtPoint(viewport, viewport.width / 2, viewport.height / 2, 1);
    viewport.zoom = next.zoom;
    viewport.scrollX = next.scrollX;
    viewport.scrollY = next.scrollY;
    syncZoomLabel();
    markViewDirty();
    requestRender();
  });
  fitButton.addEventListener('click', () => {
    if (!doc) return;
    const bounds = sceneBounds(doc.elements);
    if (!bounds) {
      viewport.scrollX = 0;
      viewport.scrollY = 0;
      viewport.zoom = 1;
    } else {
      const padding = 64;
      const availableWidth = Math.max(100, viewport.width - padding * 2);
      const availableHeight = Math.max(100, viewport.height - padding * 2);
      const zoom = Math.min(1, availableWidth / Math.max(1, bounds.width), availableHeight / Math.max(1, bounds.height));
      viewport.zoom = Math.min(8, Math.max(0.1, zoom));
      viewport.scrollX = bounds.x + bounds.width / 2 - viewport.width / (2 * viewport.zoom);
      viewport.scrollY = bounds.y + bounds.height / 2 - viewport.height / (2 * viewport.zoom);
    }
    syncZoomLabel();
    markViewDirty();
    requestRender();
  });

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);
  canvas.addEventListener('pointerleave', () => {
    if (!gesture && eraserWorld) {
      eraserWorld = null;
      requestRender();
    }
  });
  canvas.addEventListener('dblclick', onDoubleClick);
  canvas.addEventListener('contextmenu', (event) => {
    if (!doc || boardMissing) return;
    event.preventDefault();
    showContextMenu(event, [
      [
        {
          label: 'Select all',
          icon: 'i-text-select',
          run: () => {
            if (!doc) return;
            selection = new Set(doc.elements.map((element) => element.id));
            refreshStylePanel();
            requestRender();
          }
        },
        {
          label: 'Copy',
          icon: 'i-copy',
          disabled: selection.size === 0,
          run: () => copySelection(false)
        },
        {
          label: 'Paste',
          icon: 'i-clipboard',
          disabled: clipboard.length === 0,
          run: pasteClipboard
        },
        {
          label: 'Delete',
          icon: 'i-x',
          danger: true,
          disabled: selection.size === 0,
          run: deleteSelection
        }
      ],
      [
        { label: 'Export PNG', icon: 'i-save', run: () => void exportBoard('png') },
        { label: 'Export SVG', icon: 'i-save', run: () => void exportBoard('svg') },
        { label: 'Copy image', icon: 'i-file-image', run: () => void exportBoard('copy') }
      ],
      [
        { label: 'Zoom to fit', icon: 'i-wb-fit', run: () => fitButton.click() },
        { label: 'Boards', icon: 'i-folder', run: () => void openBoardsMenu() }
      ]
    ]);
  });
  canvas.addEventListener('wheel', onWheel, { passive: false });
  textEditor.addEventListener('input', onTextInput);
  textEditor.addEventListener('keydown', onTextKeyDown);
  textEditor.addEventListener('blur', () => {
    if (editing) commitEditor();
  });
  textEditor.addEventListener('pointerdown', (event) => event.stopPropagation());

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener(EVENTS.whiteboardsChangeWindow, onRemoteChange);
  window.addEventListener(EVENTS.whiteboardDropWindow, onDrop);
  const stopThemeObserver = observeTheme(() => requestRender());
  const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => resizeCanvas());
  resizeObserver?.observe(canvasWrap);

  syncToolButtons();
  refreshStylePanel();
  setMissing(false);
  resizeCanvas();
  draw();
  bumpThemeRevision();
  if (tab.boardId) void openBoard(tab.boardId);
  else void createBoard();

  closeGuards.set(tab.id, async () => {
    if (editing) commitEditor();
    const ok = await flushSave();
    if (!ok) {
      showToast('Could not save whiteboard changes. Retry before closing.');
      return false;
    }
    return true;
  });

  const surface: SurfaceInstance = {
    node: root,
    focus(): void {
      canvas.focus();
    },
    fit(): void {
      resizeCanvas();
    },
    isDirty(): boolean {
      return dirty.hasAny() || saving !== null;
    },
    async save(): Promise<boolean> {
      if (editing) commitEditor();
      return flushSave();
    },
    dispose(): void {
      if (disposed) return;
      if (editing) commitEditor();
      if (dirty.hasAny()) void flushSave();
      disposed = true;
      closeGuards.delete(tab.id);
      clearPendingTimers();
      if (styleHideAnim) {
        styleHideAnim.cancel();
        styleHideAnim = null;
      }
      cancelReveal(stylePanel);
      if (rafId) window.cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      stopThemeObserver();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener(EVENTS.whiteboardsChangeWindow, onRemoteChange);
      window.removeEventListener(EVENTS.whiteboardDropWindow, onDrop);
      for (const cleanup of glassCleanups) cleanup();
      root.remove();
      window.MonolothTooltip?.scan(document.body);
    }
  };

  return surface;
}

export function installWhiteboard(): void {
  surfaces.register('whiteboard', {
    icon: 'i-whiteboard',
    title: (tab) => tab.title ?? 'Whiteboard',
    create,
    canClose: (tab) => closeGuards.get(tab.id)?.() ?? Promise.resolve(true),
    serialize: (tab) => ({
      type: 'whiteboard',
      boardId: tab.boardId ?? '',
      root: tab.root ?? '',
      title: tab.title ?? 'Whiteboard'
    })
  });
}
