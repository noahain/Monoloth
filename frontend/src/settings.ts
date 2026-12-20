import { agentPickerChoices, defaultAgentKey, setDefaultAgent, BUILTIN_AGENTS } from './agents';
import { refreshBackground } from './background';
import { isDialogSuppressed, showConfirm } from './dialog';
import { extensionItems, extensionThemeHint, skinDisplayName } from './extensions';
import { initExtensionsUi, refreshExtensionsPanel } from './extensions-ui';
import { refreshMcpPanel } from './mcp-settings';
import {
  GRADIENT_MAX_COLORS,
  GRADIENT_MIN_COLORS,
  defaultGradient,
  gradientCss,
  nextGradientPosition,
  normalizeCustomGradients,
  type CustomGradient,
  type GradientStop
} from './gradients';
import { initAppIconPicker, loadAppIconSettings } from './app-icon';
import { createFontPicker } from './font-picker';
import { loadFontSettings } from './fonts';
import { usageReport, formatDuration, type HistorySessionLike, type UsageRange } from './history';
import { svgIcon } from './icons';
import { cancelReveal, motionMode, reducedMotion, revealElement, syncSlider } from './motion';
import { acquireOverlay, overlayViewportRect } from './overlay-lock';
import { closeDialogFusion, openDialogFusion } from './overlay-fusion';
import { syncCardIndicator, syncCardIndicators, syncNavIndicator, syncSegIndicator } from './seg';
import { openWhatsNew } from './whats-new';
import {
  ACTIONS,
  DEFAULTS,
  GROUP_ORDER,
  applyOverrides,
  captureBinding,
  conflictFor,
  effectiveBindings,
  overridesSnapshot,
  setOverride,
  type Action
} from './shortcuts';
import type { BackgroundConfig } from './tauri-bridge';
import type { ColorSetSummary, ColorValues, ThemeApi } from './theme';
import { show as showToast } from './toast';

interface AgentConfig {
  default?: string;
  custom?: Array<{ name: string; command: string }>;
  pickOnNewTab?: boolean;
  webgl?: boolean;
}

interface HistorySession {
  command?: string;
  start_time?: string;
  end_time?: string | null;
}

interface HistoryData {
  enabled?: boolean;
  retention?: string;
  sessions?: HistorySession[];
}

interface SecondaryCommand {
  command: string;
  mode: 'before' | 'parallel';
  hidden: boolean;
  enabled: boolean;
}

interface AgentEdit {
  original: string | null;
  name: string;
  command: string;
}

interface ShellOption {
  value: string;
  label: string;
}

const COLOR_KEYS: Array<keyof ColorValues> = [
  'ink', 'canvas', 'pane', 'raised', 'overlay', 'sunken',
  'accent', 'green', 'red', 'warning', 'blue'
];

let initialized = false;
let prewarmed = false;
let dialog: HTMLDialogElement | null = null;
let trigger: HTMLElement | null = null;
let closing = false;
let editingColorId: string | null = null;
let deleteTimer: number | null = null;
let colorEditorTimer = 0;
let capturingId: string | null = null;
let shortcutConflict: string | null = null;
let activeTab = 'appearance';
let secondaryCommands: SecondaryCommand[] = [];
let terminalLoaded = false;
let terminalWebgl = true;
let agentLoaded = false;
let shellValue = '';
let agentEdit: AgentEdit | null = null;
let agentWebgl = true;
let shortcutFilter = '';
let historyRange: UsageRange = 'month';
let historyData: HistoryData | null = null;
let fileIcons: 'mono' | 'color' | 'off' = 'color';
let iconSaturation = 40;
let folderIcons = true;
let externalDrop: 'copy' | 'move' = 'copy';
let sidebarScrollbarHidden = false;
let fileScrollbarHidden = false;
let terminalScrollbarHidden = false;

type KeepLoaded = 'off' | 'dynamic' | 'on';

interface WorkspaceButton {
  name: string;
  command: string;
}

interface GradientEdit {
  index: number | null;
  name: string;
  type: CustomGradient['type'];
  angle: number;
  stops: CustomGradient['stops'];
}

let workspaceSaveState = true;
let workspaceCacheLimit = 20;
let workspaceKeepLoaded: KeepLoaded = 'on';
let workspaceButtons: WorkspaceButton[] = [];
let workspaceButtonEdit: { original: string | null; name: string; command: string } | null = null;

const GRADIENTS: Array<{ label: string; value: string }> = [
  { label: 'Navy tint', value: 'linear-gradient(135deg, #0a0a0a, #1a1a2e)' },
  { label: 'Warm tint', value: 'linear-gradient(135deg, #0a0a0a, #2d1b00)' },
  { label: 'Violet tint', value: 'linear-gradient(135deg, #0a0a0a, #1a0a2e)' },
  { label: 'Teal tint', value: 'linear-gradient(135deg, #0a0a0a, #001f1f)' },
  { label: 'Copper tint', value: 'linear-gradient(135deg, #0a0a0a, #2e1a0a)' },
  { label: 'Charcoal', value: 'linear-gradient(135deg, #0a0a0a, #1a1a1a)' },
  { label: 'Midnight wave', value: 'linear-gradient(135deg, #0a0a0a 0%, #1a1a2e 50%, #0a0a0a 100%)' },
  { label: 'Radial dark', value: 'radial-gradient(ellipse at center, #1a1a2e 0%, #0a0a0a 100%)' }
];

const IMAGE_FILTER = 'Images|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp';

let bgType: BackgroundConfig['type'] = 'none';
let bgImage = '';
let bgColor = '#0a0a0a';
let bgGradient = '';
let bgTransparency = 75;
let skinPreviewPaint = '';
let bgLayer: BackgroundConfig['bgLayer'] = 'behind';
let bgAlign = false;
let customGradients: CustomGradient[] = [];
let gradientEdit: GradientEdit | null = null;

function requireElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`settings is missing ${selector}`);
  return element;
}

function requireTheme(): ThemeApi {
  if (!window.MonolithTheme) throw new Error('theme is not installed');
  return window.MonolithTheme;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function note(element: HTMLElement, message: string, error = true): void {
  element.textContent = message;
  element.hidden = !message;
  element.style.color = error ? 'var(--accent-red)' : 'var(--fg-muted)';
}
function syncAnimationSetting(): void {
  const motion = requireTheme().getState().motion;
  document.querySelectorAll<HTMLElement>('#animation-type [data-motion-type]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.motionType === motion));
  });
  syncCardIndicator(document.getElementById('animation-type'));
}

function syncSkinSelection(): void {
  const state = requireTheme().getState();
  document.querySelectorAll<HTMLElement>('#skin-list .skin-option').forEach((button) => {
    const selected = button.dataset.extensionTheme
      ? state.extension === button.dataset.extensionTheme
      : !state.extension && button.dataset.skin === state.skin;
    button.setAttribute('aria-pressed', String(selected));
  });
}

function renderSkins(): void {
  const list = requireElement<HTMLElement>('#skin-list');
  const state = requireTheme().getState();
  list.textContent = '';

  for (const skin of requireTheme().getSkins()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'skin-option';
    button.dataset.skin = skin.id;
    button.setAttribute('aria-pressed', String(!state.extension && state.skin === skin.id));

    const swatch = document.createElement('span');
    swatch.className = 'skin-option__swatch';
    swatch.dataset.swatch = skin.id;
    if (skinPreviewPaint) swatch.style.setProperty('--skin-preview-bg', skinPreviewPaint);

    const text = document.createElement('span');
    text.className = 'skin-option__text';
    const name = document.createElement('span');
    name.className = 'skin-option__name';
    name.textContent = skin.name;
    const hint = document.createElement('span');
    hint.className = 'skin-option__hint';
    hint.textContent = skin.hint;
    text.append(name, hint);

    const check = svgIcon('i-check', 'i i--sm skin-option__check');
    const head = document.createElement('span');
    head.className = 'skin-option__head';
    head.append(text, check);

    button.append(swatch, head);
    button.addEventListener('click', () => {
      requireTheme().setSkin(skin.id);
      syncSkinSelection();
      syncCardIndicator(list);
    });
    list.appendChild(button);
  }

  for (const info of extensionItems().filter((item) => item.type === 'theme' && item.enabled && !item.error)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'skin-option';
    button.dataset.extensionTheme = info.id;
    button.setAttribute('aria-pressed', String(state.extension === info.id));

    const swatch = document.createElement('span');
    swatch.className = 'skin-option__swatch skin-option__swatch--extension';
    if (skinPreviewPaint) swatch.style.setProperty('--skin-preview-bg', skinPreviewPaint);

    const text = document.createElement('span');
    text.className = 'skin-option__text';
    const name = document.createElement('span');
    name.className = 'skin-option__name';
    name.textContent = info.name;
    const hint = document.createElement('span');
    hint.className = 'skin-option__hint';
    hint.textContent = `Theme · ${extensionThemeHint(info)} · ${skinDisplayName(info.extends)}`;
    text.append(name, hint);

    const check = svgIcon('i-check', 'i i--sm skin-option__check');
    const head = document.createElement('span');
    head.className = 'skin-option__head';
    head.append(text, check);

    button.append(swatch, head);
    button.addEventListener('click', () => {
      if (!requireTheme().setExtensionTheme(info.id)) return;
      syncSkinSelection();
      syncCardIndicator(list);
    });
    list.appendChild(button);
  }

  syncCardIndicator(list, true);
}

function syncColorSelection(): void {
  const current = requireTheme().getState().color;
  document.querySelectorAll<HTMLElement>('#color-list .color-option').forEach((row) => {
    row.querySelector<HTMLElement>(':scope > .color-option__pick')?.setAttribute('aria-pressed', String(row.dataset.set === current));
  });
}

function renderColorSets(): void {
  const list = requireElement<HTMLElement>('#color-list');
  const current = requireTheme().getState().color;
  list.textContent = '';

  for (const set of requireTheme().getColorSets()) {
    const row = document.createElement('div');
    row.className = 'color-option';
    row.dataset.set = set.id;

    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'color-option__pick';
    pick.setAttribute('aria-pressed', String(current === set.id));

    const swatches = document.createElement('span');
    swatches.className = 'color-option__swatches';
    for (const color of set.swatches) {
      const swatch = document.createElement('span');
      swatch.className = 'color-option__swatch';
      swatch.style.background = color;
      swatches.appendChild(swatch);
    }

    const text = document.createElement('span');
    text.className = 'color-option__text';
    const name = document.createElement('span');
    name.className = 'color-option__name';
    name.textContent = set.name;
    const tag = document.createElement('span');
    tag.className = 'color-option__tag';
    tag.textContent = set.tag;
    text.append(name, tag);

    const check = svgIcon('i-check', 'i i--sm color-option__check');
    const head = document.createElement('span');
    head.className = 'color-option__head';
    head.append(text, check);

    pick.append(swatches, head);
    pick.addEventListener('click', () => {
      requireTheme().setColor(set.id);
      syncColorSelection();
      syncCardIndicator(list);
    });
    row.appendChild(pick);

    if (!set.builtin) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'icon-btn color-option__edit';
      edit.setAttribute('aria-label', 'Edit color set');
      edit.setAttribute('data-tip', 'Edit color set');
      edit.appendChild(svgIcon('i-pencil'));
      edit.addEventListener('click', (event) => {
        event.stopPropagation();
        openColorEditor(set);
      });
      row.appendChild(edit);
    }

    list.appendChild(row);
  }
  syncCardIndicator(list, true);
  scanTips();
}

function setEditorColors(colors: ColorValues): void {
  for (const key of COLOR_KEYS) {
    const input = document.querySelector<HTMLInputElement>(`[data-color-key="${key}"]`);
    if (!input) continue;
    input.value = colors[key];
    const code = input.closest('.color-field')?.querySelector<HTMLElement>('.color-field__hex');
    if (code) code.textContent = colors[key];
  }
}

function collectEditorColors(): ColorValues {
  const colors = {} as ColorValues;
  for (const key of COLOR_KEYS) {
    const input = document.querySelector<HTMLInputElement>(`[data-color-key="${key}"]`);
    colors[key] = input?.value || '#000000';
  }
  return colors;
}

function updateContrast(): void {
  const colors = collectEditorColors();
  const ratio = requireTheme().contrastRatio(colors.ink, colors.canvas);
  const noteEl = requireElement<HTMLElement>('#color-note');
  if (ratio < 4.5) note(noteEl, `Text contrast is ${ratio.toFixed(1)}:1 (WCAG AA needs 4.5:1)`);
  else noteEl.hidden = true;
}

function openColorEditor(set?: ColorSetSummary): void {
  const theme = requireTheme();
  const colors = set?.colors ?? theme.readCurrentColors();
  const name = set ? `${set.name}${set.builtin ? ' copy' : ''}` : '';
  editingColorId = set?.builtin ? null : (set?.id ?? null);
  if (colorEditorTimer) {
    window.clearTimeout(colorEditorTimer);
    colorEditorTimer = 0;
  }

  requireElement<HTMLElement>('#color-editor-title').textContent = set
    ? (set.builtin ? 'Duplicate color set' : 'Edit color set')
    : 'New color set';
  requireElement<HTMLInputElement>('#color-name').value = name;
  setEditorColors(colors);
  updateContrast();

  const editor = requireElement<HTMLElement>('#color-editor');
  editor.classList.remove('is-leaving');
  editor.hidden = false;
  requireElement<HTMLElement>('#color-delete').hidden = !editingColorId;
  requireElement<HTMLElement>('#color-note').hidden = true;
  dialog?.classList.add('is-editing-colors');
  theme.previewColors(colors);
  requireElement<HTMLInputElement>('#color-name').focus();
  revealElement(editor, { x: 12, y: 0, duration: motionMode() === 'fluid' ? 340 : 160 });
}

function closeColorEditor(): void {
  const editor = requireElement<HTMLElement>('#color-editor');
  if (editor.hidden || editor.classList.contains('is-leaving')) return;
  editingColorId = null;
  if (deleteTimer) clearTimeout(deleteTimer);
  const remove = requireElement<HTMLButtonElement>('#color-delete');
  remove.textContent = 'Delete';
  remove.classList.remove('is-confirming');
  remove.hidden = true;
  requireElement<HTMLElement>('#color-note').hidden = true;
  cancelReveal(editor);
  const finish = (): void => {
    if (colorEditorTimer) {
      window.clearTimeout(colorEditorTimer);
      colorEditorTimer = 0;
    }
    editor.classList.remove('is-leaving');
    editor.hidden = true;
    dialog?.classList.remove('is-editing-colors');
    syncBackgroundRows();
  };
  if (reducedMotion()) {
    finish();
    return;
  }
  editor.classList.add('is-leaving');
  colorEditorTimer = window.setTimeout(finish, motionMode() === 'fluid' ? 220 : 150);
}

function cancelColorEditor(): void {
  const editor = requireElement<HTMLElement>('#color-editor');
  if (editor.hidden || editor.classList.contains('is-leaving')) return;
  requireTheme().cancelPreview();
  closeColorEditor();
  renderColorSets();
}

function saveColorEditor(): void {
  const result = requireTheme().saveColorSet({
    id: editingColorId ?? undefined,
    name: requireElement<HTMLInputElement>('#color-name').value,
    colors: collectEditorColors()
  });

  if (!result.ok) {
    note(requireElement<HTMLElement>('#color-note'), result.error ?? 'Could not save');
    return;
  }

  closeColorEditor();
  renderColorSets();
  document
    .querySelector<HTMLElement>(`#color-list [data-set="${requireTheme().getState().color}"]`)
    ?.scrollIntoView({ block: 'nearest' });
  showToast('Color set saved');
}

function scanTips(): void {
  if (dialog) window.MonolothTooltip?.scan(dialog);
}

function deleteColorSet(): void {
  if (!editingColorId) return;

  const button = requireElement<HTMLButtonElement>('#color-delete');
  if (!button.classList.contains('is-confirming')) {
    button.classList.add('is-confirming');
    button.textContent = 'Confirm delete';
    if (deleteTimer) clearTimeout(deleteTimer);
    deleteTimer = window.setTimeout(() => {
      button.classList.remove('is-confirming');
      button.textContent = 'Delete';
    }, 3000);
    return;
  }

  if (deleteTimer) clearTimeout(deleteTimer);
  if (requireTheme().deleteColorSet(editingColorId)) {
    closeColorEditor();
    renderColorSets();
    showToast('Color set deleted');
  }
}
function isBgType(value: string | undefined): value is BackgroundConfig['type'] {
  return value === 'none' || value === 'desktop' || value === 'image' || value === 'color' || value === 'gradient';
}

function renderGradients(): void {
  const list = requireElement<HTMLElement>('#bg-gradient');
  if (list.childElementCount > 0) return;
  for (const preset of GRADIENTS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.bgGradient = preset.value;
    button.setAttribute('aria-label', preset.label);
    button.style.backgroundImage = preset.value;
    list.appendChild(button);
  }
}

function syncBackgroundRows(): void {
  if (dialog?.classList.contains('is-editing-colors')) {
    document.querySelectorAll<HTMLElement>('.setting[id^="bg-"]').forEach((row) => {
      row.hidden = true;
    });
    return;
  }

  const hasPaint = bgType === 'desktop' || bgType === 'image' || bgType === 'color' || bgType === 'gradient';
  const canAlign = bgType === 'desktop' || bgType === 'image' || bgType === 'gradient';
  requireElement<HTMLElement>('#bg-desktop-row').toggleAttribute('hidden', bgType !== 'desktop');
  requireElement<HTMLElement>('#bg-image-row').toggleAttribute('hidden', bgType !== 'image');
  requireElement<HTMLElement>('#bg-color-row').toggleAttribute('hidden', bgType !== 'color');
  requireElement<HTMLElement>('#bg-gradient-row').toggleAttribute('hidden', bgType !== 'gradient');
  requireElement<HTMLElement>('#bg-custom-gradient-row').toggleAttribute('hidden', bgType !== 'gradient');
  requireElement<HTMLElement>('#bg-opacity-row').toggleAttribute('hidden', !hasPaint);
  requireElement<HTMLElement>('#bg-align-row').toggleAttribute('hidden', !canAlign);
  requireElement<HTMLElement>('#bg-layer-row').toggleAttribute('hidden', !hasPaint);
  requireElement<HTMLInputElement>('#bg-align').checked = bgAlign;

  document.querySelectorAll<HTMLElement>('#bg-type button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.bgType === bgType));
  });
  document.querySelectorAll<HTMLElement>('#bg-gradient button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.bgGradient === bgGradient));
  });
  document.querySelectorAll<HTMLElement>('#bg-layer button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.bgLayer === bgLayer));
  });

  syncCustomGradientSelection();
  syncSegIndicator(document.getElementById('bg-type'));
  syncSegIndicator(document.getElementById('bg-layer'));
}

function backgroundPaint(config: BackgroundConfig): string {
  if (config.type === 'desktop') {
    if (config.wallpaperUrl) return `url("${config.wallpaperUrl.replace(/"/g, '\\"')}")`;
    return config.wallpaperColor
      ? `linear-gradient(${config.wallpaperColor}, ${config.wallpaperColor})`
      : '';
  }
  if (config.type === 'image') {
    const url = config.imageUrl || config.dataUrl;
    return url ? `url("${url.replace(/"/g, '\\"')}")` : '';
  }
  if (config.type === 'color') return `linear-gradient(${config.color}, ${config.color})`;
  if (config.type === 'gradient') return config.gradient;
  return '';
}

async function refreshSkinPreviewPaint(): Promise<void> {
  if (!window.monolithApi) return;
  const config = await window.monolithApi.get_background_config().catch(() => null);
  if (!config) return;
  skinPreviewPaint = backgroundPaint(config);
  renderSkins();
}

async function loadBackground(): Promise<void> {
  const [config, rawGradients] = await Promise.all([
    window.monolithApi.get_background_config(),
    window.monolithApi.get_config('bg_custom_gradients')
  ]);
  bgType = config.type;
  bgImage = config.image;
  bgColor = config.color;
  bgGradient = config.gradient;
  bgTransparency = config.transparency;
  bgLayer = config.bgLayer;
  bgAlign = config.align;
  customGradients = normalizeCustomGradients(rawGradients);
  gradientEdit = null;

  renderGradients();
  renderCustomGradients();
  requireElement<HTMLInputElement>('#bg-color').value = bgColor;
  requireElement<HTMLElement>('#bg-color-hex').textContent = bgColor;
  const bgOpacity = requireElement<HTMLInputElement>('#bg-opacity');
  bgOpacity.value = String(bgTransparency);
  syncSlider(bgOpacity);
  requireElement<HTMLElement>('#bg-opacity-value').textContent = `${bgTransparency}%`;
  requireElement<HTMLElement>('#bg-image-path').textContent = bgImage || 'No image selected';
  syncBackgroundRows();
  void refreshSkinPreviewPaint();
}

async function persistBackground(): Promise<void> {
  try {
    await window.monolithApi.set_many_config({
      bg_type: bgType,
      bg_image: bgImage,
      bg_color: bgColor,
      bg_gradient: bgGradient,
      bg_transparency: bgTransparency,
      bg_layer: bgLayer,
      bg_align: bgAlign
    });
    refreshBackground();
    void refreshSkinPreviewPaint();
  } catch {
    showToast('Could not save background');
  }
}

async function pickBackgroundImage(): Promise<void> {
  const picked = await window.monolithApi.native_pick_file(IMAGE_FILTER);
  if (!picked.success || !picked.path) return;
  bgImage = picked.path;
  bgType = 'image';
  requireElement<HTMLElement>('#bg-image-path').textContent = bgImage;
  syncBackgroundRows();
  void persistBackground();
}

function editorNote(root: string, message: string): void {
  const noteEl = document.querySelector<HTMLElement>(`${root} .agent-choice--editing .custom-agent__note`);
  if (!noteEl) return;
  noteEl.textContent = message;
  noteEl.hidden = !message;
}

function updateGradientPreview(): void {
  const edit = gradientEdit;
  if (!edit) return;
  const preview = document.querySelector<HTMLElement>('#custom-gradient-list .gradient-editor__preview');
  if (preview) preview.style.backgroundImage = gradientCss(edit);
}

function syncCustomGradientSelection(): void {
  const list = document.getElementById('custom-gradient-list');
  if (!list) return;

  list.querySelectorAll<HTMLElement>('[data-gradient-index]').forEach((card) => {
    const gradient = customGradients[Number(card.dataset.gradientIndex)];
    const active = gradient !== undefined && bgType === 'gradient' && gradientCss(gradient) === bgGradient;
    card.classList.toggle('is-default', active);
    card.querySelector<HTMLElement>('.agent-choice__pick')?.setAttribute('aria-pressed', String(active));
  });
  syncCardIndicator(list);
}

function wrapSlider(input: HTMLInputElement): HTMLElement {
  const slider = document.createElement('span');
  slider.className = 'slider';
  const track = document.createElement('span');
  track.className = 'slider__track';
  track.setAttribute('aria-hidden', 'true');
  const fill = document.createElement('span');
  fill.className = 'slider__fill';
  track.appendChild(fill);
  const handle = document.createElement('span');
  handle.className = 'slider__handle';
  handle.setAttribute('aria-hidden', 'true');
  slider.append(input, track, handle);
  syncSlider(input);
  return slider;
}

function gradientStopRow(stop: GradientStop, index: number, canRemove: boolean): HTMLElement {
  const row = document.createElement('div');
  row.className = 'gradient-stop';

  const picker = document.createElement('input');
  picker.type = 'color';
  picker.value = stop.color;
  picker.setAttribute('aria-label', `Color ${index + 1}`);

  const code = document.createElement('span');
  code.className = 'gradient-stop__value';
  code.textContent = stop.color;

  picker.addEventListener('input', () => {
    if (!gradientEdit) return;
    const current = gradientEdit.stops[index];
    if (!current) return;
    current.color = picker.value;
    code.textContent = picker.value;
    updateGradientPreview();
  });

  const position = document.createElement('input');
  position.type = 'range';
  position.min = '0';
  position.max = '100';
  position.step = '1';
  position.value = String(stop.position);
  position.setAttribute('aria-label', `Color ${index + 1} position`);

  const positionValue = document.createElement('span');
  positionValue.className = 'gradient-stop__position-value';
  positionValue.textContent = `${stop.position}%`;

  position.addEventListener('input', () => {
    if (!gradientEdit) return;
    const current = gradientEdit.stops[index];
    if (!current) return;
    current.position = Number(position.value) || 0;
    positionValue.textContent = `${current.position}%`;
    updateGradientPreview();
  });

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'icon-btn gradient-stop__remove';
  remove.setAttribute('aria-label', `Remove color ${index + 1}`);
  remove.setAttribute('data-tip', 'Remove color');
  remove.textContent = '×';
  remove.disabled = !canRemove;
  remove.addEventListener('click', () => {
    if (!gradientEdit || gradientEdit.stops.length <= GRADIENT_MIN_COLORS) return;
    gradientEdit.stops.splice(index, 1);
    renderCustomGradients();
  });

  const positionSlider = wrapSlider(position);
  positionSlider.classList.add('gradient-stop__position');
  row.append(picker, code, positionSlider, positionValue, remove);
  return row;
}

function gradientEditor(): HTMLElement {
  const edit = gradientEdit;
  if (!edit) return document.createElement('div');

  const card = document.createElement('div');
  card.className = 'agent-choice agent-choice--editing';
  const form = document.createElement('div');
  form.className = 'agent-edit';

  const title = document.createElement('span');
  title.className = 'gradient-editor__title';
  title.textContent = edit.index === null
    ? 'New custom gradient'
    : `Edit ${edit.name.trim() || 'custom gradient'}`;

  const name = document.createElement('input');
  name.className = 'field gradient-editor__name';
  name.value = edit.name;
  name.placeholder = 'Name';
  name.setAttribute('aria-label', 'Gradient name');
  name.autocomplete = 'off';
  name.spellcheck = false;
  name.addEventListener('input', () => {
    if (gradientEdit) gradientEdit.name = name.value;
  });
  name.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void commitCustomGradient();
  });

  const preview = document.createElement('div');
  preview.className = 'gradient-editor__preview';
  preview.style.backgroundImage = gradientCss(edit);

  const angleRow = document.createElement('div');
  angleRow.className = 'gradient-editor__row';
  angleRow.hidden = edit.type === 'radial';
  const angleLabel = document.createElement('span');
  angleLabel.className = 'gradient-editor__label';
  angleLabel.textContent = 'Angle';
  const angleSlider = document.createElement('div');
  angleSlider.className = 'bg-slider';
  const angle = document.createElement('input');
  angle.type = 'range';
  angle.min = '0';
  angle.max = '360';
  angle.step = '1';
  angle.value = String(edit.angle);
  angle.setAttribute('aria-label', 'Gradient angle');
  const angleValue = document.createElement('span');
  angleValue.className = 'bg-slider__value';
  angleValue.textContent = `${edit.angle}°`;
  angle.addEventListener('input', () => {
    if (!gradientEdit) return;
    gradientEdit.angle = Number(angle.value) || 0;
    angleValue.textContent = `${gradientEdit.angle}°`;
    updateGradientPreview();
  });
  angleSlider.append(wrapSlider(angle), angleValue);
  angleRow.append(angleLabel, angleSlider);

  const typeControl = document.createElement('div');
  typeControl.className = 'seg gradient-editor__type';
  typeControl.setAttribute('aria-label', 'Gradient type');
  for (const value of ['linear', 'radial'] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.gradientType = value;
    button.setAttribute('aria-pressed', String(edit.type === value));
    button.textContent = value === 'linear' ? 'Linear' : 'Radial';
    typeControl.appendChild(button);
  }
  typeControl.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-gradient-type]');
    if (!button || !gradientEdit) return;
    const value = button.dataset.gradientType === 'radial' ? 'radial' : 'linear';
    gradientEdit.type = value;
    angleRow.hidden = value === 'radial';
    typeControl.querySelectorAll<HTMLElement>('button').forEach((item) => {
      item.setAttribute('aria-pressed', String(item.dataset.gradientType === value));
    });
    syncSegIndicator(typeControl);
    updateGradientPreview();
  });

  const stops = document.createElement('div');
  stops.className = 'gradient-stops';
  edit.stops.forEach((stop, index) => {
    stops.appendChild(gradientStopRow(stop, index, edit.stops.length > GRADIENT_MIN_COLORS));
  });

  const addColor = document.createElement('button');
  addColor.type = 'button';
  addColor.className = 'btn btn--quiet gradient-editor__add';
  addColor.append(svgIcon('i-plus'), Object.assign(document.createElement('span'), {
    textContent: 'Add color'
  }));
  addColor.disabled = edit.stops.length >= GRADIENT_MAX_COLORS;
  addColor.addEventListener('click', () => {
    if (!gradientEdit || gradientEdit.stops.length >= GRADIENT_MAX_COLORS) return;
    gradientEdit.stops.push({
      color: '#667eea',
      position: nextGradientPosition(gradientEdit.stops)
    });
    renderCustomGradients();
  });

  const hint = document.createElement('span');
  hint.className = 'gradient-editor__hint';
  hint.textContent = `${GRADIENT_MIN_COLORS}–${GRADIENT_MAX_COLORS} colors, positions 0–100%.`;

  const deleteIndex = edit.index;
  const actions = editorActions({
    onCancel: () => {
      gradientEdit = null;
      renderCustomGradients();
    },
    onSave: () => { void commitCustomGradient(); },
    onDelete: deleteIndex !== null
      ? () => { void deleteCustomGradient(deleteIndex); }
      : undefined
  });

  form.append(title, name, preview, typeControl, angleRow, stops, addColor, hint, actions);
  card.appendChild(form);

  window.requestAnimationFrame(() => syncSegIndicator(typeControl));
  return card;
}

function gradientCard(gradient: CustomGradient, index: number): HTMLElement {
  const card = document.createElement('div');
  card.className = 'agent-choice';
  card.dataset.gradientIndex = String(index);

  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'agent-choice__pick';
  pick.setAttribute('aria-pressed', 'false');
  pick.setAttribute('aria-label', `Apply ${gradient.name}`);

  const swatch = document.createElement('span');
  swatch.className = 'gradient-swatch';
  swatch.style.backgroundImage = gradientCss(gradient);
  swatch.setAttribute('aria-hidden', 'true');

  const text = document.createElement('span');
  text.className = 'agent-choice__text';
  const name = document.createElement('span');
  name.className = 'agent-choice__name';
  name.textContent = gradient.name;
  const meta = document.createElement('span');
  meta.className = 'agent-choice__cmd';
  meta.textContent = gradient.type === 'radial'
    ? `Radial · ${gradient.stops.length} colors`
    : `Linear ${gradient.angle}° · ${gradient.stops.length} colors`;
  text.append(name, meta);

  const check = svgIcon('i-check');
  check.classList.add('agent-choice__check');
  pick.append(swatch, text, check);
  pick.addEventListener('click', () => { void applyCustomGradient(index); });

  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'icon-btn agent-choice__action';
  edit.setAttribute('aria-label', `Edit ${gradient.name}`);
  edit.setAttribute('data-tip', 'Edit');
  edit.appendChild(svgIcon('i-pencil'));
  edit.addEventListener('click', () => {
    gradientEdit = {
      index,
      name: gradient.name,
      type: gradient.type,
      angle: gradient.angle,
      stops: gradient.stops.map((stop) => ({ ...stop }))
    };
    renderCustomGradients();
  });

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'icon-btn agent-choice__action agent-choice__remove';
  remove.setAttribute('aria-label', `Delete ${gradient.name}`);
  remove.setAttribute('data-tip', 'Delete');
  remove.textContent = '×';
  remove.addEventListener('click', () => { void deleteCustomGradient(index); });

  card.append(pick, edit, remove);
  return card;
}

function renderCustomGradients(): void {
  const list = document.getElementById('custom-gradient-list');
  if (!list) return;
  list.textContent = '';

  customGradients.forEach((gradient, index) => {
    if (gradientEdit?.index === index) {
      list.appendChild(gradientEditor());
      return;
    }
    list.appendChild(gradientCard(gradient, index));
  });

  if (gradientEdit?.index === null) list.appendChild(gradientEditor());

  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'agent-choice agent-choice--add';
  add.append(svgIcon('i-plus'), Object.assign(document.createElement('span'), {
    textContent: 'Add custom gradient'
  }));
  add.addEventListener('click', () => {
    if (gradientEdit) return;
    gradientEdit = { index: null, ...defaultGradient() };
    renderCustomGradients();
  });
  list.appendChild(add);

  if (gradientEdit) {
    window.requestAnimationFrame(() => {
      list.querySelector<HTMLInputElement>('.gradient-editor__name')?.focus();
    });
  }

  syncCustomGradientSelection();
  syncCardIndicator(list, true);
  scanTips();
}

async function applyCustomGradient(index: number): Promise<void> {
  const gradient = customGradients[index];
  if (!gradient) return;
  bgType = 'gradient';
  bgGradient = gradientCss(gradient);
  syncBackgroundRows();
  await persistBackground();
}

async function commitCustomGradient(): Promise<void> {
  const edit = gradientEdit;
  if (!edit) return;

  const name = edit.name.trim();
  if (!name) {
    editorNote('#custom-gradient-list', 'Name is required');
    return;
  }
  if (customGradients.some((gradient, index) =>
    index !== edit.index && gradient.name.toLowerCase() === name.toLowerCase())) {
    editorNote('#custom-gradient-list', 'That gradient name already exists');
    return;
  }

  edit.name = name;
  const [gradient] = normalizeCustomGradients([edit]);
  if (!gradient) {
    editorNote('#custom-gradient-list', `Add at least ${GRADIENT_MIN_COLORS} colors`);
    return;
  }

  if (edit.index === null) customGradients.push(gradient);
  else customGradients[edit.index] = gradient;

  await window.monolithApi.set_config('bg_custom_gradients', customGradients);
  gradientEdit = null;
  bgType = 'gradient';
  bgGradient = gradientCss(gradient);
  renderCustomGradients();
  syncBackgroundRows();
  await persistBackground();
}

async function deleteCustomGradient(index: number): Promise<void> {
  const gradient = customGradients[index];
  if (!gradient) return;
  const wasActive = bgType === 'gradient' && gradientCss(gradient) === bgGradient;

  customGradients.splice(index, 1);
  gradientEdit = null;
  await window.monolithApi.set_config('bg_custom_gradients', customGradients);

  if (wasActive) {
    bgGradient = GRADIENTS[0]?.value ?? '';
    bgType = 'gradient';
  }

  renderCustomGradients();
  syncBackgroundRows();
  if (wasActive) await persistBackground();
}

async function resolveShell(config: Record<string, unknown>): Promise<string> {
  const configured = typeof config.shell === 'string' ? config.shell.trim() : '';
  if (configured) return configured;
  if (!navigator.userAgent.includes('Windows')) return '';
  const legacy = await window.monolithApi.get_config('panelShell');
  return typeof legacy === 'string' && legacy.trim() ? legacy.trim() : 'cmd';
}

async function loadTerminal(): Promise<void> {
  const raw = await window.monolithApi.get_config('terminal');
  const config: Record<string, unknown> = isRecord(raw) ? raw : {};
  shellValue = await resolveShell(config);
  const scrollback = typeof config.scrollback === 'number' ? config.scrollback : 5000;
  const fontSize = typeof config.fontSize === 'number' ? config.fontSize : 12;
  terminalScrollbarHidden = config.scrollbarHidden === true;
  terminalWebgl = config.webgl !== false;

  secondaryCommands = normalizeSecondary(config.secondaryCommands);
  historyRange = typeof config.historyRange === 'string' && isUsageRange(config.historyRange)
    ? config.historyRange
    : 'month';
  renderShellToggle();
  requireElement<HTMLInputElement>('#settings-scrollback').value = String(scrollback);
  requireElement<HTMLInputElement>('#settings-fontsize').value = String(fontSize);
  requireElement<HTMLInputElement>('#terminal-scrollbar-hidden').checked = terminalScrollbarHidden;
  requireElement<HTMLInputElement>('#setting-terminal-webgl').checked = terminalWebgl;
  window.__monolithTerminalSettings = { shell: shellValue, scrollback, fontSize, webgl: terminalWebgl };
  renderSecondaryCommands();
  terminalLoaded = true;
  applyScrollbarSettings();
}

function shellOptions(): ShellOption[] {
  const agent = navigator.userAgent;
  if (agent.includes('Windows')) {
    return [
      { value: 'cmd', label: 'cmd' },
      { value: 'powershell', label: 'PowerShell' }
    ];
  }
  if (/Mac|iPhone|iPad/.test(agent)) {
    return [
      { value: '', label: 'System' },
      { value: 'zsh', label: 'zsh' },
      { value: 'bash', label: 'bash' }
    ];
  }
  return [
    { value: '', label: 'System' },
    { value: 'bash', label: 'bash' },
    { value: 'zsh', label: 'zsh' },
    { value: 'sh', label: 'sh' }
  ];
}

function shellLabel(value: string): string {
  const parts = value.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? value;
}

function renderShellToggle(): void {
  const container = requireElement<HTMLElement>('#settings-shell');
  const options = shellOptions();
  const current = shellValue || (navigator.userAgent.includes('Windows') ? 'cmd' : '');
  if (!options.some((option) => option.value === current)) {
    options.push({ value: current, label: shellLabel(current) });
  }

  container.textContent = '';
  for (const option of options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.shell = option.value;
    button.setAttribute('aria-pressed', String(option.value === current));
    button.textContent = option.label;
    container.appendChild(button);
  }
  syncSegIndicator(container, true);
}

async function saveTerminal(): Promise<void> {
  if (!terminalLoaded) return;
  const shell = shellValue;
  const scrollback = Math.min(50000, Math.max(500, Number(requireElement<HTMLInputElement>('#settings-scrollback').value) || 5000));
  const fontSize = Math.min(32, Math.max(8, Number(requireElement<HTMLInputElement>('#settings-fontsize').value) || 12));
  const existing = await window.monolithApi.get_config('terminal');
  const record: Record<string, unknown> = isRecord(existing) ? existing : {};
  const config = { ...record, shell, scrollback, fontSize, secondaryCommands, historyRange, scrollbarHidden: terminalScrollbarHidden, webgl: terminalWebgl };

  await window.monolithApi.set_config('terminal', config);
  window.__monolithTerminalSettings = { shell, scrollback, fontSize, webgl: terminalWebgl };
  applyScrollbarSettings();
}

function normalizeSecondary(raw: unknown): SecondaryCommand[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const mode: SecondaryCommand['mode'] = entry.mode === 'before' ? 'before' : 'parallel';
    return [{
      command: typeof entry.command === 'string' ? entry.command : '',
      mode,
      hidden: entry.hidden === true || entry.mode === 'hidden',
      enabled: entry.enabled !== false
    }];
  });
}

async function saveSecondaryCommands(): Promise<void> {
  if (!terminalLoaded) return;
  const existing = await window.monolithApi.get_config('terminal');
  const record: Record<string, unknown> = isRecord(existing) ? existing : {};
  await window.monolithApi.set_config('terminal', { ...record, secondaryCommands });
}

function renderSecondaryCommands(): void {
  const list = requireElement<HTMLElement>('#secondary-list');
  list.textContent = '';
  if (secondaryCommands.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'custom-agent__empty';
    empty.textContent = 'No secondary commands.';
    list.appendChild(empty);
    scanTips();
    return;
  }

  for (const entry of secondaryCommands) {
    const row = document.createElement('div');
    row.className = 'secondary-row';

    const head = document.createElement('div');
    head.className = 'secondary-row__head';

    const command = document.createElement('input');
    command.className = 'field';
    command.value = entry.command;
    command.placeholder = 'Command to run…';
    command.setAttribute('aria-label', 'Secondary command');
    command.autocomplete = 'off';
    command.spellcheck = false;
    command.addEventListener('change', () => {
      entry.command = command.value.trim();
      void saveSecondaryCommands();
    });

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-btn secondary-row__remove';
    remove.setAttribute('aria-label', 'Remove secondary command');
    remove.setAttribute('data-tip', 'Remove command');
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      secondaryCommands = secondaryCommands.filter((item) => item !== entry);
      renderSecondaryCommands();
      void saveSecondaryCommands();
    });
    head.append(command, remove);

    const meta = document.createElement('div');
    meta.className = 'secondary-row__meta';

    const mode = document.createElement('div');
    mode.className = 'seg';
    mode.setAttribute('aria-label', 'Run mode');
    for (const value of ['before', 'parallel'] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.mode = value;
      button.setAttribute('aria-pressed', String(entry.mode === value));
      button.textContent = value === 'before' ? 'Before' : 'Parallel';
      mode.appendChild(button);
    }

    const hiddenWrap = document.createElement('span');
    hiddenWrap.className = 'secondary-row__hidden';
    const hiddenText = document.createElement('span');
    hiddenText.textContent = 'Hidden';
    const hiddenHint = document.createElement('button');
    hiddenHint.type = 'button';
    hiddenHint.className = 'hint-mark';
    hiddenHint.setAttribute('data-tip', 'On runs headless; off opens a console window.');
    hiddenHint.setAttribute('aria-label', 'About the Hidden option');
    hiddenHint.textContent = '?';
    const hiddenSwitch = document.createElement('label');
    hiddenSwitch.className = 'switch';
    const hidden = document.createElement('input');
    hidden.type = 'checkbox';
    hidden.checked = entry.hidden;
    hidden.disabled = entry.mode === 'before';
    hidden.setAttribute('aria-label', 'Run hidden');
    const track = document.createElement('span');
    track.className = 'switch__track';
    const thumb = document.createElement('span');
    thumb.className = 'switch__thumb';
    thumb.setAttribute('aria-hidden', 'true');
    hiddenSwitch.append(hidden, track, thumb);
    hiddenWrap.append(hiddenText, hiddenHint, hiddenSwitch);
    hiddenWrap.classList.toggle('is-disabled', entry.mode === 'before');

    mode.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('[data-mode]');
      if (!button) return;
      entry.mode = button.dataset.mode === 'before' ? 'before' : 'parallel';
      mode.querySelectorAll<HTMLElement>('button').forEach((item) => {
        item.setAttribute('aria-pressed', String(item.dataset.mode === entry.mode));
      });
      hidden.disabled = entry.mode === 'before';
      hiddenWrap.classList.toggle('is-disabled', entry.mode === 'before');
      syncSegIndicator(mode);
      void saveSecondaryCommands();
    });
    hidden.addEventListener('change', () => {
      entry.hidden = hidden.checked;
      void saveSecondaryCommands();
    });

    meta.append(mode, hiddenWrap);
    row.append(head, meta);
    list.appendChild(row);
    window.requestAnimationFrame(() => syncSegIndicator(mode));
  }
  scanTips();
}

function addSecondaryCommand(): void {
  if (!terminalLoaded) return;
  secondaryCommands.push({ command: '', mode: 'before', hidden: false, enabled: true });
  renderSecondaryCommands();
  const inputs = requireElement<HTMLElement>('#secondary-list').querySelectorAll<HTMLInputElement>('input.field');
  inputs[inputs.length - 1]?.focus();
}

async function loadAgent(): Promise<void> {
  const raw = await window.monolithApi.get_config('agent');
  const config: AgentConfig = isRecord(raw) ? (raw as AgentConfig) : {};
  const agents = Array.isArray(config.custom)
    ? config.custom.filter((entry): entry is { name: string; command: string } =>
        isRecord(entry)
        && typeof entry.name === 'string'
        && entry.name.trim().length > 0
        && typeof entry.command === 'string'
        && entry.command.trim().length > 0)
    : [];

  const pickOnNewTab = config.pickOnNewTab !== false;
  agentWebgl = config.webgl !== false;
  requireElement<HTMLInputElement>('#setting-agent-picker').checked = pickOnNewTab;
  requireElement<HTMLInputElement>('#setting-agent-webgl').checked = agentWebgl;
  window.__monolithAgentSettings = {
    default: config.default ?? 'opencode',
    custom: agents,
    pickOnNewTab,
    webgl: agentWebgl
  };
  renderAgentChoices();
  agentLoaded = true;
}

function agentCard(
  choice: { id: string; label: string; command: string; icon: string; mark: boolean },
  current: string,
  editable: boolean
): HTMLElement {
  const card = document.createElement('div');
  card.className = 'agent-choice' + (choice.id === current ? ' is-default' : '');
  card.dataset.agent = choice.id;

  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'agent-choice__pick';
  pick.setAttribute('aria-pressed', String(choice.id === current));
  pick.setAttribute('aria-label', `Use ${choice.label} as default`);

  const text = document.createElement('span');
  text.className = 'agent-choice__text';
  const name = document.createElement('span');
  name.className = 'agent-choice__name';
  name.textContent = choice.label;
  const command = document.createElement('span');
  command.className = 'agent-choice__cmd';
  command.textContent = choice.command;
  text.append(name, command);

  const check = svgIcon('i-check');
  check.classList.add('agent-choice__check');
  pick.append(svgIcon(choice.icon, choice.mark ? 'i i--sm i--mark' : 'i i--sm'), text, check);
  pick.addEventListener('click', () => {
    void setDefaultAgent(choice.id);
    syncAgentSelection();
    syncCardIndicator(requireElement<HTMLElement>('#agent-choices'));
  });
  card.appendChild(pick);

  if (editable) {
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'icon-btn agent-choice__action';
    edit.setAttribute('aria-label', `Edit ${choice.label}`);
    edit.setAttribute('data-tip', 'Edit');
    edit.appendChild(svgIcon('i-pencil'));
    edit.addEventListener('click', () => {
      agentEdit = { original: choice.id, name: choice.label, command: choice.command };
      renderAgentChoices();
    });

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-btn agent-choice__action agent-choice__remove';
    remove.setAttribute('aria-label', `Delete ${choice.label}`);
    remove.setAttribute('data-tip', 'Delete');
    remove.textContent = '×';
    remove.addEventListener('click', () => { void deleteAgent(choice.id); });

    card.append(edit, remove);
  }

  return card;
}

interface EntityEdit {
  original: string | null;
  name: string;
  command: string;
}

interface EditorActionOptions {
  onCancel: () => void;
  onSave: () => void;
  onDelete?: () => void;
}

function editorActions(options: EditorActionOptions): HTMLElement {
  const actions = document.createElement('div');
  actions.className = 'agent-edit__actions';
  const noteEl = document.createElement('span');
  noteEl.className = 'custom-agent__note';
  noteEl.hidden = true;

  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'btn';
  cancel.textContent = 'Cancel';
  cancel.addEventListener('click', options.onCancel);

  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'btn btn--primary';
  save.textContent = 'Save';
  save.addEventListener('click', options.onSave);

  actions.append(noteEl, cancel, save);
  if (options.onDelete) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn--danger';
    remove.textContent = 'Delete';
    remove.addEventListener('click', options.onDelete);
    actions.insertBefore(remove, cancel);
  }
  return actions;
}

interface EntityEditorOptions {
  edit: EntityEdit | null;
  nameLabel: string;
  commandLabel: string;
  onCancel: () => void;
  onSave: (name: string, command: string) => void;
  onDelete?: (original: string) => void;
}

function entityEditor(options: EntityEditorOptions): HTMLElement {
  const card = document.createElement('div');
  card.className = 'agent-choice agent-choice--editing';
  const form = document.createElement('div');
  form.className = 'agent-edit';

  const row = document.createElement('div');
  row.className = 'agent-edit__row';

  const name = document.createElement('input');
  name.className = 'field';
  name.value = options.edit?.name ?? '';
  name.placeholder = 'Name';
  name.setAttribute('aria-label', options.nameLabel);
  name.autocomplete = 'off';
  name.spellcheck = false;

  const command = document.createElement('input');
  command.className = 'field';
  command.value = options.edit?.command ?? '';
  command.placeholder = 'Command';
  command.setAttribute('aria-label', options.commandLabel);
  command.autocomplete = 'off';
  command.spellcheck = false;

  row.append(name, command);

  const submit = (): void => options.onSave(name.value, command.value);
  const enter = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    submit();
  };
  name.addEventListener('input', () => {
    if (options.edit) options.edit.name = name.value;
  });
  command.addEventListener('input', () => {
    if (options.edit) options.edit.command = command.value;
  });
  name.addEventListener('keydown', enter);
  command.addEventListener('keydown', enter);

  const original = options.edit?.original ?? null;
  const actions = editorActions({
    onCancel: options.onCancel,
    onSave: submit,
    onDelete: original && options.onDelete ? () => options.onDelete?.(original) : undefined
  });

  form.append(row, actions);
  card.appendChild(form);
  return card;
}

function agentEditor(): HTMLElement {
  return entityEditor({
    edit: agentEdit,
    nameLabel: 'Agent name',
    commandLabel: 'Agent command',
    onCancel: () => {
      agentEdit = null;
      renderAgentChoices();
    },
    onSave: (name, command) => { void commitAgentEdit(name, command); },
    onDelete: (original) => { void deleteAgent(original); }
  });
}

function syncAgentSelection(): void {
  const current = defaultAgentKey();
  document.querySelectorAll<HTMLElement>('#agent-choices > .agent-choice[data-agent]').forEach((card) => {
    const active = card.dataset.agent === current;
    card.classList.toggle('is-default', active);
    card.querySelector<HTMLElement>(':scope > .agent-choice__pick')?.setAttribute('aria-pressed', String(active));
  });
}

function renderAgentChoices(): void {
  const list = requireElement<HTMLElement>('#agent-choices');
  list.textContent = '';
  const current = defaultAgentKey();
  const custom = window.__monolithAgentSettings?.custom ?? [];
  const choices = agentPickerChoices();

  for (const choice of choices) {
    if (agentEdit?.original === choice.id) {
      list.appendChild(agentEditor());
      continue;
    }
    const editable = custom.some((entry) => entry.name === choice.id);
    list.appendChild(agentCard(choice, current, editable));
  }

  if (agentEdit?.original === null) list.appendChild(agentEditor());

  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'agent-choice agent-choice--add';
  add.append(svgIcon('i-plus'), Object.assign(document.createElement('span'), {
    textContent: 'Add custom agent'
  }));
  add.addEventListener('click', () => {
    if (agentEdit) return;
    agentEdit = { original: null, name: '', command: '' };
    renderAgentChoices();
  });
  list.appendChild(add);

  if (agentEdit) {
    window.requestAnimationFrame(() => {
      list.querySelector<HTMLInputElement>('.agent-choice--editing .field')?.focus();
    });
  }
  syncCardIndicator(list, true);
  scanTips();
}

async function saveAgents(
  custom: Array<{ name: string; command: string }>,
  defaultKey = defaultAgentKey()
): Promise<void> {
  const next = {
    default: defaultKey,
    custom,
    pickOnNewTab: requireElement<HTMLInputElement>('#setting-agent-picker').checked,
    webgl: agentWebgl
  };
  await window.monolithApi.set_config('agent', next);
  window.__monolithAgentSettings = next;
  window.dispatchEvent(new CustomEvent('monolith:agentschange'));
}

async function deleteAgent(name: string): Promise<void> {
  const custom = (window.__monolithAgentSettings?.custom ?? []).filter((entry) => entry.name !== name);
  await saveAgents(custom, defaultAgentKey() === name ? 'opencode' : defaultAgentKey());
  agentEdit = null;
  await loadAgent();
}

async function commitAgentEdit(nameValue: string, commandValue: string): Promise<void> {
  const edit = agentEdit;
  if (!edit) return;

  const name = nameValue.trim();
  const command = commandValue.trim();
  if (!name || !command) {
    editorNote('#agent-choices', 'Name and command are required');
    return;
  }

  const custom = window.__monolithAgentSettings?.custom ?? [];
  if (BUILTIN_AGENTS.some((choice) => choice.id.toLowerCase() === name.toLowerCase())) {
    editorNote('#agent-choices', 'That name is reserved for a built-in agent');
    return;
  }
  if (custom.some((entry) => entry.name.toLowerCase() === name.toLowerCase() && entry.name !== edit.original)) {
    editorNote('#agent-choices', 'That agent name already exists');
    return;
  }

  const next = edit.original
    ? custom.map((entry) => entry.name === edit.original ? { name, command } : entry)
    : [...custom, { name, command }];
  const nextDefault = edit.original && defaultAgentKey() === edit.original && name !== edit.original
    ? name
    : defaultAgentKey();

  await saveAgents(next, nextDefault);
  agentEdit = null;
  await loadAgent();
}

async function saveAgent(): Promise<void> {
  if (!agentLoaded) return;
  const next = {
    default: defaultAgentKey(),
    custom: window.__monolithAgentSettings?.custom ?? [],
    pickOnNewTab: requireElement<HTMLInputElement>('#setting-agent-picker').checked,
    webgl: agentWebgl
  };
  await window.monolithApi.set_config('agent', next);
  window.__monolithAgentSettings = next;
}
function isFileIconStyle(value: unknown): value is 'mono' | 'color' | 'off' {
  return value === 'mono' || value === 'color' || value === 'off';
}

function clampSaturation(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

function applyScrollbarSettings(): void {
  const root = document.documentElement;
  root.classList.toggle('hide-sidebar-scrollbar', sidebarScrollbarHidden);
  root.classList.toggle('hide-file-scrollbar', fileScrollbarHidden);
  root.classList.toggle('hide-terminal-scrollbar', terminalScrollbarHidden);
}

function syncScrollbarSettings(): void {
  requireElement<HTMLInputElement>('#sidebar-scrollbar-hidden').checked = sidebarScrollbarHidden;
  requireElement<HTMLInputElement>('#file-scrollbar-hidden').checked = fileScrollbarHidden;
}

function syncFileIcons(): void {
  document.querySelectorAll<HTMLElement>('#file-icons button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.fileIcons === fileIcons));
  });
  requireElement<HTMLElement>('#file-icon-saturation-row').toggleAttribute('hidden', fileIcons !== 'color');
  const saturation = requireElement<HTMLInputElement>('#file-icon-saturation');
  saturation.value = String(iconSaturation);
  syncSlider(saturation);
  requireElement<HTMLElement>('#file-icon-saturation-value').textContent = `${iconSaturation}%`;
  requireElement<HTMLInputElement>('#folder-icons').checked = folderIcons;
  document.querySelectorAll<HTMLElement>('#external-drop button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.externalDrop === externalDrop));
  });
  syncSegIndicator(document.getElementById('file-icons'));
  syncSegIndicator(document.getElementById('external-drop'));
}

async function loadSidebar(): Promise<void> {
  const raw = await window.monolithApi.get_config('sidebar');
  const config: Record<string, unknown> = isRecord(raw) ? raw : {};
  fileIcons = isFileIconStyle(config.fileIcons) ? config.fileIcons : 'color';
  iconSaturation = typeof config.iconSaturation === 'number' ? clampSaturation(config.iconSaturation) : 40;
  folderIcons = config.folderIcons !== false;
  externalDrop = config.externalDrop === 'move' ? 'move' : 'copy';
  sidebarScrollbarHidden = config.scrollbarHidden === true;
  fileScrollbarHidden = config.fileScrollbarHidden === true;
  window.__monolithSidebarSettings = { fileIcons, iconSaturation, folderIcons, externalDrop };
  document.documentElement.style.setProperty('--file-icon-saturation', String(iconSaturation / 100));
  syncFileIcons();
  syncScrollbarSettings();
  applyScrollbarSettings();
}

async function saveSidebar(): Promise<void> {
  const raw = await window.monolithApi.get_config('sidebar');
  const config: Record<string, unknown> = isRecord(raw) ? raw : {};
  await window.monolithApi.set_config('sidebar', {
    ...config,
    fileIcons,
    iconSaturation,
    folderIcons,
    externalDrop,
    scrollbarHidden: sidebarScrollbarHidden,
    fileScrollbarHidden
  });
  window.__monolithSidebarSettings = { fileIcons, iconSaturation, folderIcons, externalDrop };
  applyScrollbarSettings();
  window.dispatchEvent(new CustomEvent('monolith:sidebarchange'));
}

function isKeepLoaded(value: unknown): value is KeepLoaded {
  return value === 'off' || value === 'dynamic' || value === 'on';
}

function clampCacheLimit(value: number): number {
  return Math.min(50, Math.max(1, Math.round(value)));
}

function normalizeWorkspaceButtons(raw: unknown): WorkspaceButton[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    const command = typeof entry.command === 'string' ? entry.command.trim() : '';
    return name && command ? [{ name, command }] : [];
  });
}

function syncWorkspaceSettings(): void {
  requireElement<HTMLInputElement>('#workspace-save-state').checked = workspaceSaveState;
  requireElement<HTMLInputElement>('#workspace-cache-limit').value = String(workspaceCacheLimit);
  document.querySelectorAll<HTMLElement>('#workspace-load button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.keepLoaded === workspaceKeepLoaded));
  });
  syncSegIndicator(document.getElementById('workspace-load'));
}

async function loadWorkspaceSettings(): Promise<void> {
  const raw = await window.monolithApi.get_config('workspace');
  const config: Record<string, unknown> = isRecord(raw) ? raw : {};
  workspaceSaveState = config.saveState !== false;
  workspaceCacheLimit = typeof config.cacheLimit === 'number' && Number.isFinite(config.cacheLimit)
    ? clampCacheLimit(config.cacheLimit)
    : 20;
  workspaceKeepLoaded = isKeepLoaded(config.keepLoaded) ? config.keepLoaded : 'on';
  workspaceButtons = normalizeWorkspaceButtons(config.customButtons);
  window.__monolithWorkspaceSettings = {
    saveState: workspaceSaveState,
    cacheLimit: workspaceCacheLimit,
    keepLoaded: workspaceKeepLoaded,
    customButtons: workspaceButtons.map((button) => ({ ...button }))
  };
  workspaceButtonEdit = null;
  syncWorkspaceSettings();
  renderWorkspaceButtons();
}

async function saveWorkspaceSettings(): Promise<void> {
  const raw = await window.monolithApi.get_config('workspace');
  const config: Record<string, unknown> = isRecord(raw) ? raw : {};
  const customButtons = workspaceButtons.map((button) => ({ ...button }));
  await window.monolithApi.set_config('workspace', {
    ...config,
    saveState: workspaceSaveState,
    cacheLimit: workspaceCacheLimit,
    keepLoaded: workspaceKeepLoaded,
    customButtons
  });
  const previous = window.__monolithWorkspaceSettings;
  window.__monolithWorkspaceSettings = {
    saveState: workspaceSaveState,
    cacheLimit: workspaceCacheLimit,
    keepLoaded: workspaceKeepLoaded,
    customButtons
  };
  const keepLoadedChanged = previous?.keepLoaded !== workspaceKeepLoaded;
  const cacheLimitChanged = previous?.cacheLimit !== workspaceCacheLimit;
  const saveStateChanged = previous?.saveState !== workspaceSaveState;
  if (saveStateChanged || keepLoadedChanged || cacheLimitChanged) {
    window.dispatchEvent(new CustomEvent('monolith:workspacesettings', {
      detail: { keepLoadedChanged, cacheLimitChanged }
    }));
  }
  if (saveStateChanged) {
    window.dispatchEvent(new CustomEvent('monolith:workspacechange'));
  }
}

function workspaceButtonCard(button: WorkspaceButton): HTMLElement {
  const card = document.createElement('div');
  card.className = 'agent-choice';

  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'agent-choice__pick';
  pick.setAttribute('aria-label', `Edit ${button.name}`);

  const text = document.createElement('span');
  text.className = 'agent-choice__text';
  const name = document.createElement('span');
  name.className = 'agent-choice__name';
  name.textContent = button.name;
  const command = document.createElement('span');
  command.className = 'agent-choice__cmd';
  command.textContent = button.command;
  text.append(name, command);

  pick.append(svgIcon('i-command'), text);
  pick.addEventListener('click', () => {
    workspaceButtonEdit = { original: button.name, name: button.name, command: button.command };
    renderWorkspaceButtons();
  });
  card.appendChild(pick);

  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'icon-btn agent-choice__action';
  edit.setAttribute('aria-label', `Edit ${button.name}`);
  edit.setAttribute('data-tip', 'Edit');
  edit.appendChild(svgIcon('i-pencil'));
  edit.addEventListener('click', () => {
    workspaceButtonEdit = { original: button.name, name: button.name, command: button.command };
    renderWorkspaceButtons();
  });

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'icon-btn agent-choice__action agent-choice__remove';
  remove.setAttribute('aria-label', `Delete ${button.name}`);
  remove.setAttribute('data-tip', 'Delete');
  remove.textContent = '×';
  remove.addEventListener('click', () => { void deleteWorkspaceButton(button.name); });

  card.append(edit, remove);
  return card;
}

function workspaceButtonEditor(): HTMLElement {
  return entityEditor({
    edit: workspaceButtonEdit,
    nameLabel: 'Button name',
    commandLabel: 'Button command',
    onCancel: () => {
      workspaceButtonEdit = null;
      renderWorkspaceButtons();
    },
    onSave: (name, command) => { void commitWorkspaceButton(name, command); },
    onDelete: (original) => { void deleteWorkspaceButton(original); }
  });
}

function renderWorkspaceButtons(): void {
  const list = document.getElementById('workspace-buttons');
  if (!list) return;
  list.textContent = '';

  for (const button of workspaceButtons) {
    if (workspaceButtonEdit?.original === button.name) {
      list.appendChild(workspaceButtonEditor());
      continue;
    }
    list.appendChild(workspaceButtonCard(button));
  }

  if (workspaceButtonEdit?.original === null) list.appendChild(workspaceButtonEditor());

  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'agent-choice agent-choice--add';
  add.append(svgIcon('i-plus'), Object.assign(document.createElement('span'), {
    textContent: 'Add custom button'
  }));
  add.addEventListener('click', () => {
    if (workspaceButtonEdit) return;
    workspaceButtonEdit = { original: null, name: '', command: '' };
    renderWorkspaceButtons();
  });
  list.appendChild(add);

  if (workspaceButtonEdit) {
    window.requestAnimationFrame(() => {
      list.querySelector<HTMLInputElement>('.agent-choice--editing .field')?.focus();
    });
  }
  scanTips();
}

async function commitWorkspaceButton(nameValue: string, commandValue: string): Promise<void> {
  const edit = workspaceButtonEdit;
  if (!edit) return;

  const name = nameValue.trim();
  const command = commandValue.trim();
  if (!name || !command) {
    editorNote('#workspace-buttons', 'Name and command are required');
    return;
  }
  if (workspaceButtons.some((button) =>
    button.name.toLowerCase() === name.toLowerCase() && button.name !== edit.original)) {
    editorNote('#workspace-buttons', 'That button name already exists');
    return;
  }

  workspaceButtons = edit.original
    ? workspaceButtons.map((button) => button.name === edit.original ? { name, command } : button)
    : [...workspaceButtons, { name, command }];
  workspaceButtonEdit = null;
  renderWorkspaceButtons();
  await saveWorkspaceSettings();
}

async function deleteWorkspaceButton(name: string): Promise<void> {
  workspaceButtons = workspaceButtons.filter((button) => button.name !== name);
  workspaceButtonEdit = null;
  renderWorkspaceButtons();
  await saveWorkspaceSettings();
}

function kbd(bindingText: string): HTMLElement {
  const wrap = document.createElement('span');
  for (const token of bindingText.split('+').filter(Boolean)) {
    const chip = document.createElement('span');
    chip.className = 'kbd';
    chip.textContent = token;
    wrap.appendChild(chip);
  }
  return wrap;
}

function shortcutRow(action: Action & { effective: string }): HTMLElement {
  const custom = action.effective !== DEFAULTS[action.id];
  const row = document.createElement('div');
  row.className = 'shortcut-row' + (custom ? ' is-custom' : '');
  row.dataset.action = action.id;
  row.dataset.search = `${action.label} ${DEFAULTS[action.id] ?? ''} ${action.effective}`.toLowerCase();
  if (capturingId === action.id) row.classList.add('is-capturing');
  if (shortcutConflict === action.id) row.classList.add('is-conflict');

  const text = document.createElement('div');
  text.className = 'shortcut-row__text';
  const label = document.createElement('span');
  label.className = 'shortcut-row__label';
  label.textContent = action.label;
  text.appendChild(label);
  if (custom) {
    const fallback = document.createElement('span');
    fallback.className = 'shortcut-row__default';
    fallback.textContent = `Default ${DEFAULTS[action.id] ?? ''}`;
    text.appendChild(fallback);
  }

  const binding = document.createElement('button');
  binding.type = 'button';
  binding.className = 'shortcut-row__binding';
  binding.setAttribute('aria-label', `Change ${action.label}`);
  binding.setAttribute('data-tip', 'Change shortcut');
  if (capturingId === action.id) {
    binding.classList.add('is-capturing');
    binding.textContent = 'Press keys…';
  } else {
    binding.appendChild(kbd(action.effective));
  }
  binding.addEventListener('click', () => beginCapture(action.id, action.label));

  row.appendChild(text);

  if (custom) {
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'icon-btn shortcut-row__reset';
    reset.setAttribute('aria-label', `Reset ${action.label} to default`);
    reset.setAttribute('data-tip', 'Reset to default');
    reset.appendChild(svgIcon('i-refresh'));
    reset.addEventListener('click', () => { void resetShortcut(action.id); });
    row.appendChild(reset);
  }

  row.appendChild(binding);

  return row;
}

function renderShortcuts(): void {
  const list = requireElement<HTMLElement>('#shortcuts-list');
  list.textContent = '';
  const bindings = effectiveBindings();

  for (const group of GROUP_ORDER) {
    const actions = bindings.filter((action) => action.group === group);
    if (actions.length === 0) continue;

    const section = document.createElement('div');
    section.className = 'shortcut-group';
    section.dataset.group = group;
    const title = document.createElement('span');
    title.className = 'shortcut-group__title';
    title.textContent = group;
    section.appendChild(title);
    for (const action of actions) section.appendChild(shortcutRow(action));
    list.appendChild(section);
  }

  applyShortcutFilter();
  scanTips();
}

function applyShortcutFilter(): void {
  const list = document.getElementById('shortcuts-list');
  if (!list) return;

  list.querySelectorAll<HTMLElement>('.shortcut-row').forEach((row) => {
    const search = row.dataset.search ?? '';
    row.hidden = Boolean(shortcutFilter) && !search.includes(shortcutFilter);
  });
  list.querySelectorAll<HTMLElement>('.shortcut-group').forEach((group) => {
    group.hidden = !group.querySelector('.shortcut-row:not([hidden])');
  });
  const empty = document.getElementById('shortcut-empty');
  if (empty) empty.hidden = list.querySelector('.shortcut-row:not([hidden])') !== null;
}

function beginCapture(id: string, label: string): void {
  if (capturingId) endCapture();
  capturingId = id;
  shortcutConflict = null;
  renderShortcuts();
  const noteEl = requireElement<HTMLElement>('#shortcut-note');
  note(noteEl, `Press keys for “${label}”. Esc cancels · Backspace restores the default.`, false);
  document.addEventListener('keydown', onCapture, true);
  window.requestAnimationFrame(() => {
    document
      .querySelector<HTMLElement>(`.shortcut-row[data-action="${id}"] .shortcut-row__binding`)
      ?.focus();
  });
}

function endCapture(): void {
  document.removeEventListener('keydown', onCapture, true);
  capturingId = null;
  shortcutConflict = null;
  renderShortcuts();
  requireElement<HTMLElement>('#shortcut-note').hidden = true;
}

function onCapture(event: KeyboardEvent): void {
  if (!capturingId) return;
  if ((event.target as HTMLElement).id === 'shortcut-filter') {
    endCapture();
    return;
  }
  event.preventDefault();
  event.stopPropagation();

  if (event.key === 'Escape') {
    endCapture();
    return;
  }

  const id = capturingId;
  if (event.key === 'Backspace' || event.key === 'Delete') {
    setOverride(id, null);
    void saveOverrides();
    endCapture();
    note(requireElement<HTMLElement>('#shortcut-note'), 'Restored the default binding', false);
    return;
  }

  const keys = captureBinding(event);
  if (!keys) return;

  if (!(event.ctrlKey || event.altKey || event.metaKey) && !/^F\d{1,2}$/.test(event.key)) {
    note(
      requireElement<HTMLElement>('#shortcut-note'),
      'Hold Ctrl, Alt, or Cmd (or use a function key)'
    );
    return;
  }

  const conflict = conflictFor(keys, id);
  if (conflict) {
    const action = ACTIONS.find((entry) => entry.id === conflict);
    shortcutConflict = conflict;
    renderShortcuts();
    note(
      requireElement<HTMLElement>('#shortcut-note'),
      `Already used by ${action?.label ?? conflict}`
    );
    window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`.shortcut-row[data-action="${id}"] .shortcut-row__binding`)
        ?.focus();
    });
    return;
  }

  setOverride(id, keys);
  void saveOverrides();
  endCapture();
  note(requireElement<HTMLElement>('#shortcut-note'), `Binding set to ${keys}`, false);
}

async function saveOverrides(): Promise<void> {
  await window.monolithApi.set_config('shortcut_overrides', overridesSnapshot());
}

async function resetShortcut(id: string): Promise<void> {
  endCapture();
  setOverride(id, null);
  await saveOverrides();
  renderShortcuts();
  note(requireElement<HTMLElement>('#shortcut-note'), 'Restored the default binding', false);
}

async function resetShortcuts(): Promise<void> {
  endCapture();
  if (!isDialogSuppressed('confirmResetShortcuts')
    && !(await showConfirm(
      'Reset shortcuts',
      'Restore every shortcut to its default?',
      { prefKey: 'confirmResetShortcuts' }
    ))) return;
  applyOverrides({});
  await window.monolithApi.set_config('shortcut_overrides', {});
  renderShortcuts();
  note(requireElement<HTMLElement>('#shortcut-note'), 'All shortcuts reset', false);
}

function renderHistory(data: HistoryData): void {
  const enabled = data.enabled !== false;
  document.querySelectorAll<HTMLElement>('#history-toggle button').forEach((button) => {
    button.setAttribute('aria-pressed', String((button.dataset.enabled === 'true') === enabled));
  });

  const retention = data.retention ?? '30d';
  document.querySelectorAll<HTMLElement>('#history-retention button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.retention === retention));
  });

  syncSegIndicator(document.getElementById('history-toggle'));
  syncSegIndicator(document.getElementById('history-retention'));
  document.querySelectorAll<HTMLElement>('#history-range button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.range === historyRange));
  });
  syncSegIndicator(document.getElementById('history-range'));

  const chart = requireElement<HTMLElement>('#history-chart');
  const legend = requireElement<HTMLElement>('#history-legend');
  const total = requireElement<HTMLElement>('#history-total');
  chart.textContent = '';
  legend.textContent = '';

  const sessions = Array.isArray(data.sessions) ? data.sessions : [];
  const report = usageReport(sessions as HistorySessionLike[], historyRange);
  total.textContent = formatDuration(report.minutes);

  requireElement<HTMLElement>('#history-period').textContent = report.period;

  const first = report.buckets[0];
  const last = report.buckets[report.buckets.length - 1];
  requireElement<HTMLElement>('#history-start').textContent = first?.label ?? '';
  requireElement<HTMLElement>('#history-end').textContent = last?.label ?? '';
  chart.setAttribute(
    'aria-label',
    `${formatDuration(report.minutes)} tracked across ${report.period}`
  );

  if (report.minutes <= 0) {
    const empty = document.createElement('div');
    empty.className = 'custom-agent__empty';
    empty.textContent = 'No history data yet. Start a session to begin tracking.';
    legend.appendChild(empty);
    scanTips();
    return;
  }

  const peak = Math.max(...report.buckets.map((bucket) => bucket.minutes), 1);
  for (const bucket of report.buckets) {
    const column = document.createElement('div');
    column.className = 'usage__col';
    column.setAttribute('data-tip', `${bucket.label} · ${formatDuration(bucket.minutes)}`);
    for (const segment of bucket.segments) {
      const index = Math.max(0, report.tools.findIndex((entry) => entry.tool === segment.tool));
      const bar = document.createElement('span');
      bar.className = `usage__seg usage__tone--${index}`;
      bar.style.height = `${(segment.minutes / peak) * 100}%`;
      column.appendChild(bar);
    }
    chart.appendChild(column);
  }

  for (const [index, tool] of report.tools.entries()) {
    const row = document.createElement('div');
    row.className = 'usage__tool';
    const swatch = document.createElement('span');
    swatch.className = `usage__swatch usage__tone--${index}`;
    const name = document.createElement('span');
    name.className = 'usage__tool-name';
    name.textContent = tool.tool;
    const value = document.createElement('span');
    value.className = 'usage__tool-value';
    value.textContent = formatDuration(tool.minutes);
    row.append(swatch, name, value);
    legend.appendChild(row);
  }
  scanTips();
}

async function loadHistory(): Promise<void> {
  const result = await window.monolithApi.get_history_data();
  if (!result.success || !isRecord(result.data)) return;
  historyData = result.data as HistoryData;
  renderHistory(historyData);
}

function isUsageRange(value: string | undefined): value is UsageRange {
  return value === 'week'
    || value === 'month'
    || value === 'quarter'
    || value === 'year'
    || value === 'lifetime';
}

async function setHistoryEnabled(enabled: boolean): Promise<void> {
  await window.monolithApi.set_history_enabled(enabled);
  await loadHistory();
}

async function setHistoryRetention(retention: string): Promise<void> {
  await window.monolithApi.set_history_retention(retention);
  await loadHistory();
}

async function clearHistory(): Promise<void> {
  if (!isDialogSuppressed('confirmClearHistory')
    && !(await showConfirm(
      'Clear history',
      'Delete all history data? This cannot be undone.',
      { destructive: true, prefKey: 'confirmClearHistory' }
    ))) return;
  await window.monolithApi.clear_history();
  await loadHistory();
}

async function loadAbout(): Promise<void> {
  const version = await window.monolithApi.get_current_version();
  requireElement<HTMLElement>('#settings-version').textContent = `Version ${version}`;
}

function checkForUpdates(): void {
  window.MonolothUpdater?.checkFromFooter();
}

function syncDialogPrefs(): void {
  const prefs = window.__monolithGuardPrefs ?? {};
  document.querySelectorAll<HTMLInputElement>('[data-dialog-pref]').forEach((input) => {
    const key = input.dataset.dialogPref;
    if (key) input.checked = prefs[key] !== false;
  });
}

async function saveDialogPrefs(): Promise<void> {
  const prefs = window.__monolithGuardPrefs ?? {};
  const record: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(prefs)) {
    if (typeof value === 'boolean') record[key] = value;
  }
  document.querySelectorAll<HTMLInputElement>('[data-dialog-pref]').forEach((input) => {
    const key = input.dataset.dialogPref;
    if (!key) return;
    prefs[key] = input.checked;
    record[key] = input.checked;
  });
  window.__monolithGuardPrefs = prefs;
  await window.monolithApi.set_config('confirm_dialog_prefs', record);
}

const TAB_INDICATORS: Record<string, () => void> = {
  terminal: () => syncSegIndicator(document.getElementById('settings-shell'), true),
  agent: () => {
    document.querySelectorAll<HTMLElement>('#secondary-list .seg').forEach((seg) => {
      syncSegIndicator(seg, true);
    });
  },
  appearance: () => {
    syncSegIndicator(document.getElementById('bg-type'));
    syncSegIndicator(document.getElementById('bg-layer'));
  },
  sidebar: () => {
    syncSegIndicator(document.getElementById('file-icons'), true);
    syncSegIndicator(document.getElementById('external-drop'), true);
  },
  workspace: () => syncSegIndicator(document.getElementById('workspace-load'), true)
};

function showTab(tab: string): void {
  if (capturingId && tab !== 'shortcuts') endCapture();
  const wasOpen = dialog?.open === true;
  const previous = activeTab;
  activeTab = tab;
  document.querySelectorAll<HTMLElement>('[data-settings-tab]').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.settingsTab === tab);
  });
  document.querySelectorAll<HTMLElement>('[data-settings-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.settingsPanel !== tab;
  });
  syncNavIndicator(document.getElementById('settings-nav'));
  syncCardIndicators(true);

  if (tab === 'history') {
    void loadHistory();
    requestAnimationFrame(() => syncSegIndicator(document.getElementById('history-range'), true));
  }
  if (tab === 'about') void loadAbout();
  if (tab === 'dialogs') syncDialogPrefs();
  if (tab === 'extensions') void refreshExtensionsPanel();
  if (tab === 'mcp') void refreshMcpPanel();

  if (wasOpen && previous !== tab) {
    const panel = document.querySelector<HTMLElement>(`[data-settings-panel="${tab}"]`);
    if (panel) {
      const rows = [...panel.children].filter(
        (child): child is HTMLElement =>
          child instanceof HTMLElement && !child.hidden && child.id !== 'color-editor'
      );
      const fluid = motionMode() === 'fluid';
      if (rows.length > 0) {
        rows.forEach((row, index) => {
          revealElement(row, {
            y: 5,
            delay: fluid ? Math.min(index * 22, 132) : 0,
            duration: fluid ? 300 : 150
          });
        });
      } else {
        revealElement(panel, { y: 5, duration: fluid ? 300 : 150 });
      }
    }
  }

  const indicators = TAB_INDICATORS[tab];
  if (indicators) requestAnimationFrame(indicators);
}

export async function prewarmSettings(): Promise<void> {
  if (!window.monolithApi || prewarmed) return;
  init();
  if (!dialog || dialog.open) return;
  try {
    showTab(activeTab);
    requireTheme();
    renderSkins();
    renderColorSets();
    scanTips();
    renderShortcuts();
    const loaded = await Promise.allSettled([
      loadBackground(),
      loadTerminal(),
      loadAgent(),
      loadSidebar(),
      loadWorkspaceSettings()
    ]);
    if (loaded.some((result) => result.status === 'rejected')) return;
  } catch {
    return;
  }
  if (!dialog.open) prewarmed = true;
}

export async function bootstrapSettings(): Promise<void> {
  if (!window.monolithApi) return;

  const prefs = await window.monolithApi.get_config('confirm_dialog_prefs');
  const record: Record<string, unknown> = isRecord(prefs) ? prefs : {};
  const saved: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === 'boolean') saved[key] = value;
  }
  window.__monolithGuardPrefs = {
    ...saved,
    confirmDirtyClose: record.confirmDirtyClose !== false,
    confirmAgentClose: record.confirmAgentClose !== false
  };

  await Promise.all([
    loadTerminal(),
    loadAgent(),
    loadSidebar(),
    loadWorkspaceSettings(),
    loadFontSettings(),
    loadAppIconSettings()
  ]);
}

function init(): void {
  if (initialized) return;
  initialized = true;
  const shell = requireElement<HTMLDialogElement>('#settings-dialog');
  dialog = shell;
  dialog?.addEventListener('close', () => {
    overlayRelease?.();
    overlayRelease = null;
  });

  document.getElementById('settings-nav')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-settings-tab]');
    if (button?.dataset.settingsTab) showTab(button.dataset.settingsTab);
  });
  document.querySelectorAll<HTMLElement>('[data-close-settings]').forEach((button) => {
    button.addEventListener('click', () => close());
  });

  window.addEventListener('monolith:extensionschange', () => {
    if (dialog?.open) renderSkins();
  });

  initExtensionsUi();
  createFontPicker(requireElement<HTMLButtonElement>('#app-font-picker'), 'app');
  createFontPicker(requireElement<HTMLButtonElement>('#agent-font-picker'), 'agent');
  createFontPicker(requireElement<HTMLButtonElement>('#terminal-font-picker'), 'terminal');
  initAppIconPicker();

  document.getElementById('color-new')?.addEventListener('click', () => openColorEditor());
  document.getElementById('color-back')?.addEventListener('click', cancelColorEditor);
  document.getElementById('color-cancel')?.addEventListener('click', cancelColorEditor);
  document.getElementById('color-save')?.addEventListener('click', saveColorEditor);
  document.getElementById('color-delete')?.addEventListener('click', deleteColorSet);

  document.querySelectorAll<HTMLInputElement>('[data-color-key]').forEach((input) => {
    input.addEventListener('input', () => {
      const code = input.closest('.color-field')?.querySelector<HTMLElement>('.color-field__hex');
      if (code) code.textContent = input.value;
      requireTheme().previewColors(collectEditorColors());
      updateContrast();
    });
  });

  requireElement<HTMLInputElement>('#color-name').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      saveColorEditor();
    }
  });

  syncAnimationSetting();
  document.getElementById('animation-type')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-motion-type]');
    if (!button?.dataset.motionType) return;
    if (requireTheme().setMotion(button.dataset.motionType)) syncAnimationSetting();
  });

  document.getElementById('bg-type')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-bg-type]');
    if (!button || !isBgType(button.dataset.bgType)) return;
    bgType = button.dataset.bgType;
    if (bgType === 'desktop') {
      bgTransparency = 100;
      const bgOpacity = requireElement<HTMLInputElement>('#bg-opacity');
      bgOpacity.value = '100';
      syncSlider(bgOpacity);
      requireElement<HTMLElement>('#bg-opacity-value').textContent = '100%';
    }
    if (bgType === 'gradient' && !bgGradient) {
      bgGradient = GRADIENTS[0]?.value ?? '';
    }
    syncBackgroundRows();
    void persistBackground();
  });

  document.getElementById('bg-pick')?.addEventListener('click', () => { void pickBackgroundImage(); });
  document.getElementById('bg-clear')?.addEventListener('click', () => {
    bgImage = '';
    bgType = 'none';
    syncBackgroundRows();
    void persistBackground();
  });

  const bgColorInput = requireElement<HTMLInputElement>('#bg-color');
  bgColorInput.addEventListener('input', () => {
    bgColor = bgColorInput.value;
    requireElement<HTMLElement>('#bg-color-hex').textContent = bgColor;
  });
  bgColorInput.addEventListener('change', () => { void persistBackground(); });

  document.getElementById('bg-gradient')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-bg-gradient]');
    const value = button?.dataset.bgGradient;
    if (!value) return;
    bgGradient = value;
    bgType = 'gradient';
    syncBackgroundRows();
    void persistBackground();
  });

  const bgOpacityInput = requireElement<HTMLInputElement>('#bg-opacity');
  bgOpacityInput.addEventListener('input', () => {
    requireElement<HTMLElement>('#bg-opacity-value').textContent = `${bgOpacityInput.value}%`;
  });
  bgOpacityInput.addEventListener('change', () => {
    bgTransparency = Number(bgOpacityInput.value);
    void persistBackground();
  });

  requireElement<HTMLInputElement>('#bg-align').addEventListener('change', (event) => {
    bgAlign = (event.target as HTMLInputElement).checked;
    void persistBackground();
  });

  document.getElementById('bg-layer')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-bg-layer]');
    const layer = button?.dataset.bgLayer;
    if (layer !== 'behind' && layer !== 'above') return;
    bgLayer = layer;
    syncBackgroundRows();
    void persistBackground();
  });

  for (const id of ['#settings-scrollback', '#settings-fontsize']) {
    document.querySelector(id)?.addEventListener('change', () => { void saveTerminal(); });
  }

  requireElement<HTMLInputElement>('#terminal-scrollbar-hidden').addEventListener('change', (event) => {
    terminalScrollbarHidden = (event.target as HTMLInputElement).checked;
    applyScrollbarSettings();
    void saveTerminal();
  });

  requireElement<HTMLInputElement>('#setting-terminal-webgl').addEventListener('change', (event) => {
    terminalWebgl = (event.target as HTMLInputElement).checked;
    void saveTerminal();
  });

  document.getElementById('settings-shell')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-shell]');
    if (!button) return;
    shellValue = button.dataset.shell ?? '';
    renderShellToggle();
    void saveTerminal();
  });

  requireElement<HTMLInputElement>('#setting-agent-picker').addEventListener('change', () => { void saveAgent(); });
  requireElement<HTMLInputElement>('#setting-agent-webgl').addEventListener('change', (event) => {
    agentWebgl = (event.target as HTMLInputElement).checked;
    void saveAgent();
  });
  document.getElementById('file-icons')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-file-icons]');
    if (!isFileIconStyle(button?.dataset.fileIcons)) return;
    fileIcons = button.dataset.fileIcons;
    syncFileIcons();
    void saveSidebar();
  });
  document.getElementById('external-drop')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-external-drop]');
    const mode = button?.dataset.externalDrop;
    if (mode !== 'copy' && mode !== 'move') return;
    externalDrop = mode;
    syncFileIcons();
    void saveSidebar();
  });

  const saturation = requireElement<HTMLInputElement>('#file-icon-saturation');
  saturation.addEventListener('input', () => {
    iconSaturation = clampSaturation(Number(saturation.value) || 0);
    requireElement<HTMLElement>('#file-icon-saturation-value').textContent = `${iconSaturation}%`;
    document.documentElement.style.setProperty('--file-icon-saturation', String(iconSaturation / 100));
  });
  saturation.addEventListener('change', () => { void saveSidebar(); });

  requireElement<HTMLInputElement>('#folder-icons').addEventListener('change', (event) => {
    folderIcons = (event.target as HTMLInputElement).checked;
    void saveSidebar();
  });

  requireElement<HTMLInputElement>('#sidebar-scrollbar-hidden').addEventListener('change', (event) => {
    sidebarScrollbarHidden = (event.target as HTMLInputElement).checked;
    applyScrollbarSettings();
    void saveSidebar();
  });

  requireElement<HTMLInputElement>('#file-scrollbar-hidden').addEventListener('change', (event) => {
    fileScrollbarHidden = (event.target as HTMLInputElement).checked;
    applyScrollbarSettings();
    void saveSidebar();
  });

  requireElement<HTMLInputElement>('#workspace-save-state').addEventListener('change', (event) => {
    workspaceSaveState = (event.target as HTMLInputElement).checked;
    void saveWorkspaceSettings();
  });

  const cacheLimit = requireElement<HTMLInputElement>('#workspace-cache-limit');
  cacheLimit.addEventListener('change', () => {
    workspaceCacheLimit = clampCacheLimit(Number(cacheLimit.value) || 20);
    cacheLimit.value = String(workspaceCacheLimit);
    void saveWorkspaceSettings();
  });

  document.getElementById('workspace-load')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-keep-loaded]');
    if (!isKeepLoaded(button?.dataset.keepLoaded)) return;
    workspaceKeepLoaded = button.dataset.keepLoaded;
    syncWorkspaceSettings();
    void saveWorkspaceSettings();
  });

  document.getElementById('secondary-command-add')?.addEventListener('click', addSecondaryCommand);
  document.getElementById('shortcuts-reset')?.addEventListener('click', () => { void resetShortcuts(); });
  requireElement<HTMLInputElement>('#shortcut-filter').addEventListener('input', (event) => {
    shortcutFilter = (event.target as HTMLInputElement).value.trim().toLowerCase();
    applyShortcutFilter();
  });
  requireElement<HTMLInputElement>('#shortcut-filter').addEventListener('focus', () => {
    if (capturingId) endCapture();
  });

  window.addEventListener('monolith:agentschange', () => {
    if (!dialog?.open || agentEdit) return;
    syncAgentSelection();
    syncCardIndicator(document.getElementById('agent-choices'));
  });

  document.querySelectorAll<HTMLElement>('#history-toggle button').forEach((button) => {
    button.addEventListener('click', () => { void setHistoryEnabled(button.dataset.enabled === 'true'); });
  });
  document.querySelectorAll<HTMLElement>('#history-retention button').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.retention) void setHistoryRetention(button.dataset.retention);
    });
  });
  document.querySelectorAll<HTMLElement>('#history-range button').forEach((button) => {
    button.addEventListener('click', () => {
      if (!isUsageRange(button.dataset.range)) return;
      historyRange = button.dataset.range;
      document.querySelectorAll<HTMLElement>('#history-range button').forEach((item) => {
        item.setAttribute('aria-pressed', String(item.dataset.range === historyRange));
      });
      syncSegIndicator(document.getElementById('history-range'));
      void saveTerminal();
      if (historyData) renderHistory(historyData);
      else void loadHistory();
    });
  });
  document.getElementById('history-clear')?.addEventListener('click', () => { void clearHistory(); });
  document.getElementById('check-update-btn')?.addEventListener('click', checkForUpdates);
  document.getElementById('open-changelog-btn')?.addEventListener('click', () => { void openWhatsNew(); });

  document.querySelectorAll<HTMLInputElement>('[data-dialog-pref]').forEach((input) => {
    input.addEventListener('change', () => {
      void saveDialogPrefs().catch(() => showToast('Could not save dialog settings'));
    });
  });
  window.addEventListener('monolith:dialogprefschange', () => {
    if (dialog?.open && activeTab === 'dialogs') syncDialogPrefs();
  });

  shell.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });

  shell.addEventListener('close', () => {
    closing = false;
    if (!requireElement<HTMLElement>('#color-editor').hidden) cancelColorEditor();
    agentEdit = null;
    workspaceButtonEdit = null;
    gradientEdit = null;
    endCapture();
    trigger?.focus();
  });
}

let overlayRelease: (() => void) | null = null;

function open(): void {
  init();
  if (dialog?.open) return;
  const restore = prewarmed;
  prewarmed = false;
  closing = false;
  trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  showTab(activeTab);

  requireTheme();
  if (restore) {
    syncSkinSelection();
    syncColorSelection();
    syncAgentSelection();
    syncDialogPrefs();
  } else {
    renderSkins();
    renderColorSets();
    scanTips();
    void loadBackground();
    void loadTerminal();
    void loadAgent();
    void loadSidebar();
    void loadWorkspaceSettings();
    renderShortcuts();
  }

  dialog?.showModal();
  if (dialog?.open) {
    overlayRelease = acquireOverlay(() => dialog?.open ? overlayViewportRect() : null);
  }
  if (dialog) {
    const triggerBox = trigger?.getBoundingClientRect();
    const anchor = trigger && triggerBox && triggerBox.width > 0
      && triggerBox.width <= 160 && triggerBox.height <= 80
      ? trigger
      : document.getElementById('btn-settings');
    openDialogFusion(dialog, anchor);
  }
  window.requestAnimationFrame(() => {
    syncNavIndicator(document.getElementById('settings-nav'), true);
    syncCardIndicators(true);
    if (activeTab === 'terminal') {
      syncSegIndicator(document.getElementById('settings-shell'), true);
    }
    if (activeTab === 'agent') {
      document.querySelectorAll<HTMLElement>('#secondary-list .seg').forEach((seg) => {
        syncSegIndicator(seg, true);
      });
    }
    if (activeTab === 'history') {
      syncSegIndicator(document.getElementById('history-range'), true);
    }
  });
}

function openAt(tab: string): void {
  if (dialog?.open) {
    showTab(tab);
    return;
  }
  activeTab = tab;
  open();
}

function close(): void {
  if (!dialog?.open || closing) return;
  closing = true;
  if (closeDialogFusion(dialog, () => { dialog?.close(); })) return;
  closing = false;
  dialog.close();
}

export const settings = {
  init,
  open,
  openAt,
  close,
  isOpen: () => Boolean(dialog?.open)
};
