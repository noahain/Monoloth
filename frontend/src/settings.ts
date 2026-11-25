import { refreshBackground } from './background';
import { showConfirm } from './dialog';
import { syncSegIndicator } from './seg';
import {
  ACTIONS,
  applyOverrides,
  captureBinding,
  conflictFor,
  effectiveBindings,
  overridesSnapshot,
  setOverride
} from './shortcuts';
import type { BackgroundConfig } from './tauri-bridge';
import type { ColorSetSummary, ColorValues, ThemeApi } from './theme';
import { show as showToast } from './toast';
import { workspace } from './workspace';

interface AgentConfig {
  default?: string;
  custom?: Array<{ name: string; command: string }>;
  pickOnNewTab?: boolean;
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

const COLOR_KEYS: Array<keyof ColorValues> = [
  'ink', 'canvas', 'pane', 'raised', 'overlay', 'sunken',
  'accent', 'green', 'red', 'warning', 'blue'
];

let initialized = false;
let dialog: HTMLDialogElement | null = null;
let trigger: HTMLElement | null = null;
let editingColorId: string | null = null;
let deleteTimer: number | null = null;
let capturingId: string | null = null;
let captureRow: HTMLElement | null = null;
let activeTab = 'appearance';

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
let bgLayer: BackgroundConfig['bgLayer'] = 'behind';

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
function renderSkins(): void {
  const list = requireElement<HTMLElement>('#skin-list');
  const current = requireTheme().getState().skin;
  list.textContent = '';

  for (const skin of requireTheme().getSkins()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'skin-option';
    button.setAttribute('aria-pressed', String(current === skin.id));

    const swatch = document.createElement('span');
    swatch.className = 'skin-option__swatch';
    swatch.dataset.swatch = skin.id;

    const text = document.createElement('span');
    text.className = 'skin-option__text';
    const name = document.createElement('span');
    name.className = 'skin-option__name';
    name.textContent = skin.name;
    const hint = document.createElement('span');
    hint.className = 'skin-option__hint';
    hint.textContent = skin.hint;
    text.append(name, hint);

    const check = document.createElement('svg');
    check.setAttribute('class', 'i i--sm skin-option__check');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-check');
    check.appendChild(use);

    button.append(swatch, text, check);
    button.addEventListener('click', () => {
      requireTheme().setSkin(skin.id);
      renderSkins();
    });
    list.appendChild(button);
  }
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

    const check = document.createElement('svg');
    check.setAttribute('class', 'i i--sm color-option__check');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-check');
    check.appendChild(use);

    pick.append(swatches, text, check);
    pick.addEventListener('click', () => {
      requireTheme().setColor(set.id);
      renderColorSets();
    });
    row.appendChild(pick);

    if (!set.builtin) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'icon-btn color-option__edit';
      edit.setAttribute('aria-label', 'Edit color set');
      edit.setAttribute('data-tip', 'Edit color set');
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('class', 'i i--sm');
      const iconUse = document.createElementNS('http://www.w3.org/2000/svg', 'use');
      iconUse.setAttribute('href', '#i-pencil');
      icon.appendChild(iconUse);
      edit.appendChild(icon);
      edit.addEventListener('click', (event) => {
        event.stopPropagation();
        openColorEditor(set);
      });
      row.appendChild(edit);
    }

    list.appendChild(row);
  }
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

  requireElement<HTMLElement>('#color-editor-title').textContent = set
    ? (set.builtin ? 'Duplicate color set' : 'Edit color set')
    : 'New color set';
  requireElement<HTMLInputElement>('#color-name').value = name;
  setEditorColors(colors);
  updateContrast();

  const panel = requireElement<HTMLElement>('[data-settings-panel="appearance"]');
  panel.querySelectorAll<HTMLElement>(':scope > .theme-section').forEach((section) => {
    section.hidden = true;
  });
  panel.querySelectorAll<HTMLElement>('.setting[id^="bg-"]').forEach((row) => {
    row.hidden = true;
  });
  requireElement<HTMLElement>('#color-editor').hidden = false;
  requireElement<HTMLElement>('#color-delete').hidden = !editingColorId;
  requireElement<HTMLElement>('#color-note').hidden = true;
  dialog?.classList.add('is-editing-colors');
  theme.previewColors(colors);
  requireElement<HTMLInputElement>('#color-name').focus();
}

function closeColorEditor(): void {
  requireElement<HTMLElement>('#color-editor').hidden = true;
  const panel = requireElement<HTMLElement>('[data-settings-panel="appearance"]');
  panel.querySelectorAll<HTMLElement>(':scope > .theme-section').forEach((section) => {
    section.hidden = false;
  });
  dialog?.classList.remove('is-editing-colors');
  syncBackgroundRows();
  editingColorId = null;
  if (deleteTimer) clearTimeout(deleteTimer);
  const remove = requireElement<HTMLButtonElement>('#color-delete');
  remove.textContent = 'Delete';
  remove.classList.remove('is-confirming');
  remove.hidden = true;
  requireElement<HTMLElement>('#color-note').hidden = true;
}

function cancelColorEditor(): void {
  if (requireElement<HTMLElement>('#color-editor').hidden) return;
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
  scanTips();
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
async function loadAppearanceFlags(): Promise<void> {
  const [ui, prefs] = await Promise.all([
    window.monolithApi.get_config('ui'),
    window.monolithApi.get_config('confirm_dialog_prefs')
  ]);

  const uiRecord: Record<string, unknown> = isRecord(ui) ? ui : {};
  const prefRecord: Record<string, unknown> = isRecord(prefs) ? prefs : {};
  const tabClose = uiRecord.tabCloseButtons !== false;
  const confirmSplit = prefRecord.confirmSplitClose !== false;

  requireElement<HTMLInputElement>('#setting-tab-close').checked = tabClose;
  requireElement<HTMLInputElement>('#setting-confirm-split').checked = confirmSplit;
  document.body.classList.toggle('tab-close-hidden', !tabClose);
  window.__monolithGuardPrefs = {
    confirmDirtyClose: prefRecord.confirmDirtyClose !== false,
    confirmSplitClose: confirmSplit,
    confirmAgentClose: prefRecord.confirmAgentClose !== false
  };
  workspace.setConfirmSplitClose(confirmSplit);
}

async function saveTabClose(enabled: boolean): Promise<void> {
  document.body.classList.toggle('tab-close-hidden', !enabled);
  const ui = await window.monolithApi.get_config('ui');
  const record: Record<string, unknown> = isRecord(ui) ? ui : {};
  await window.monolithApi.set_config('ui', { ...record, tabCloseButtons: enabled });
  window.dispatchEvent(new CustomEvent('monolith:uichange'));
}

async function saveConfirmSplit(enabled: boolean): Promise<void> {
  const prefs = await window.monolithApi.get_config('confirm_dialog_prefs');
  const record: Record<string, unknown> = isRecord(prefs) ? prefs : {};
  const next: Record<string, unknown> = { ...record, confirmSplitClose: enabled };
  await window.monolithApi.set_config('confirm_dialog_prefs', next);
  window.__monolithGuardPrefs = {
    confirmDirtyClose: next.confirmDirtyClose !== false,
    confirmSplitClose: enabled,
    confirmAgentClose: next.confirmAgentClose !== false
  };
  workspace.setConfirmSplitClose(enabled);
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
    button.title = preset.label;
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

  const interactive = bgType !== 'none';
  requireElement<HTMLElement>('#bg-desktop-row').toggleAttribute('hidden', bgType !== 'desktop');
  requireElement<HTMLElement>('#bg-image-row').toggleAttribute('hidden', bgType !== 'image');
  requireElement<HTMLElement>('#bg-color-row').toggleAttribute('hidden', bgType !== 'color');
  requireElement<HTMLElement>('#bg-gradient-row').toggleAttribute('hidden', bgType !== 'gradient');
  requireElement<HTMLElement>('#bg-opacity-row').toggleAttribute('hidden', !interactive);
  requireElement<HTMLElement>('#bg-layer-row').toggleAttribute('hidden', !interactive || bgType === 'desktop');

  document.querySelectorAll<HTMLElement>('#bg-type button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.bgType === bgType));
  });
  document.querySelectorAll<HTMLElement>('#bg-gradient button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.bgGradient === bgGradient));
  });
  document.querySelectorAll<HTMLElement>('#bg-layer button').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.bgLayer === bgLayer));
  });

  syncSegIndicator(document.getElementById('bg-type'));
  syncSegIndicator(document.getElementById('bg-layer'));
}

async function loadBackground(): Promise<void> {
  const config = await window.monolithApi.get_background_config();
  bgType = config.type;
  bgImage = config.image;
  bgColor = config.color;
  bgGradient = config.gradient;
  bgTransparency = config.transparency;
  bgLayer = config.type === 'desktop' ? 'behind' : config.bgLayer;

  renderGradients();
  requireElement<HTMLInputElement>('#bg-color').value = bgColor;
  requireElement<HTMLElement>('#bg-color-hex').textContent = bgColor;
  requireElement<HTMLInputElement>('#bg-opacity').value = String(bgTransparency);
  requireElement<HTMLElement>('#bg-opacity-value').textContent = `${bgTransparency}%`;
  requireElement<HTMLElement>('#bg-image-path').textContent = bgImage || 'No image selected';
  syncBackgroundRows();
}

async function persistBackground(): Promise<void> {
  try {
    await window.monolithApi.set_many_config({
      bg_type: bgType,
      bg_image: bgImage,
      bg_color: bgColor,
      bg_gradient: bgGradient,
      bg_transparency: bgTransparency,
      bg_layer: bgLayer
    });
    refreshBackground();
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

async function loadTerminal(): Promise<void> {
  const raw = await window.monolithApi.get_config('terminal');
  const config: Record<string, unknown> = isRecord(raw) ? raw : {};
  const shell = typeof config.shell === 'string' ? config.shell : '';
  const restore = config.restore !== false;
  const scrollback = typeof config.scrollback === 'number' ? config.scrollback : 5000;
  const fontSize = typeof config.fontSize === 'number' ? config.fontSize : 12;

  requireElement<HTMLInputElement>('#settings-shell').value = shell;
  requireElement<HTMLInputElement>('#settings-restore').checked = restore;
  requireElement<HTMLInputElement>('#settings-scrollback').value = String(scrollback);
  requireElement<HTMLInputElement>('#settings-fontsize').value = String(fontSize);
  window.__monolithTerminalSettings = { shell, scrollback, fontSize, restore };
}

async function saveTerminal(): Promise<void> {
  const shell = requireElement<HTMLInputElement>('#settings-shell').value.trim();
  const restore = requireElement<HTMLInputElement>('#settings-restore').checked;
  const scrollback = Math.min(50000, Math.max(500, Number(requireElement<HTMLInputElement>('#settings-scrollback').value) || 5000));
  const fontSize = Math.min(32, Math.max(8, Number(requireElement<HTMLInputElement>('#settings-fontsize').value) || 12));
  const existing = await window.monolithApi.get_config('terminal');
  const record: Record<string, unknown> = isRecord(existing) ? existing : {};
  const config = { ...record, shell, restore, scrollback, fontSize };

  await window.monolithApi.set_config('terminal', config);
  window.__monolithTerminalSettings = { shell, scrollback, fontSize, restore };
}

async function loadAgent(): Promise<void> {
  const raw = await window.monolithApi.get_config('agent');
  const config: AgentConfig = isRecord(raw) ? (raw as AgentConfig) : {};
  const agents = Array.isArray(config.custom)
    ? config.custom.filter((entry): entry is { name: string; command: string } =>
        isRecord(entry) && typeof entry.name === 'string' && typeof entry.command === 'string')
    : [];

  const pickOnNewTab = config.pickOnNewTab === true;
  requireElement<HTMLInputElement>('#settings-agent').value = config.default ?? 'opencode';
  requireElement<HTMLInputElement>('#setting-agent-picker').checked = pickOnNewTab;
  window.__monolithAgentSettings = {
    default: config.default ?? 'opencode',
    custom: agents,
    pickOnNewTab
  };
  renderCustomAgents(agents);
}

function renderCustomAgents(agents: Array<{ name: string; command: string }>): void {
  const list = requireElement<HTMLElement>('#custom-agent-list');
  list.textContent = '';
  if (agents.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'custom-agent__empty';
    empty.textContent = 'No custom agents.';
    list.appendChild(empty);
    return;
  }

  for (const agent of agents) {
    const row = document.createElement('div');
    row.className = 'custom-agent__item';
    const name = document.createElement('span');
    name.className = 'custom-agent__name';
    name.textContent = agent.name;
    const command = document.createElement('span');
    command.className = 'custom-agent__cmd';
    command.textContent = agent.command;
    const remove = document.createElement('button');
    remove.className = 'icon-btn';
    remove.setAttribute('aria-label', `Remove ${agent.name}`);
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      const next = agents.filter((entry) => entry !== agent);
      void window.monolithApi.set_config('agent', {
        default: requireElement<HTMLInputElement>('#settings-agent').value.trim() || 'opencode',
        custom: next,
        pickOnNewTab: requireElement<HTMLInputElement>('#setting-agent-picker').checked
      }).then(() => loadAgent());
    });
    row.append(name, command, remove);
    list.appendChild(row);
  }
}

async function saveAgent(): Promise<void> {
  const agents = window.__monolithAgentSettings?.custom ?? [];
  const next = {
    default: requireElement<HTMLInputElement>('#settings-agent').value.trim() || 'opencode',
    custom: agents,
    pickOnNewTab: requireElement<HTMLInputElement>('#setting-agent-picker').checked
  };
  await window.monolithApi.set_config('agent', next);
  window.__monolithAgentSettings = next;
}

function addCustomAgent(): void {
  const name = requireElement<HTMLInputElement>('#custom-agent-name').value.trim();
  const command = requireElement<HTMLInputElement>('#custom-agent-command').value.trim();
  const noteEl = requireElement<HTMLElement>('#custom-agent-note');

  if (!name || !command) {
    note(noteEl, 'Name and command are required');
    return;
  }

  const agents = window.__monolithAgentSettings?.custom ?? [];
  if (agents.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) {
    note(noteEl, 'That agent name already exists');
    return;
  }

  const next = [...agents, { name, command }];
  void window.monolithApi.set_config('agent', {
    default: requireElement<HTMLInputElement>('#settings-agent').value.trim() || 'opencode',
    custom: next,
    pickOnNewTab: requireElement<HTMLInputElement>('#setting-agent-picker').checked
  }).then(() => {
    requireElement<HTMLInputElement>('#custom-agent-name').value = '';
    requireElement<HTMLInputElement>('#custom-agent-command').value = '';
    noteEl.hidden = true;
    return loadAgent();
  });
}
function kbd(binding: string): HTMLElement {
  const wrap = document.createElement('span');
  for (const token of binding.split('+').filter(Boolean)) {
    const chip = document.createElement('span');
    chip.className = 'kbd';
    chip.textContent = token;
    wrap.appendChild(chip);
  }
  return wrap;
}

function renderShortcuts(): void {
  const list = requireElement<HTMLElement>('#shortcuts-list');
  list.textContent = '';
  const bindings = effectiveBindings();

  for (const action of bindings) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'setting setting--button';
    row.dataset.action = action.id;

    const label = document.createElement('span');
    label.className = 'setting__label';
    label.textContent = action.label;
    row.appendChild(label);
    row.appendChild(kbd(action.effective));

    row.addEventListener('click', () => beginCapture(action.id, action.label, row));
    list.appendChild(row);
  }
}

function beginCapture(id: string, label: string, row: HTMLElement): void {
  if (capturingId) endCapture();
  capturingId = id;
  captureRow = row;
  row.classList.add('is-capturing');
  const noteEl = requireElement<HTMLElement>('#shortcut-note');
  note(noteEl, `Press keys for “${label}”, or Esc to cancel`, false);
  document.addEventListener('keydown', onCapture, true);
}

function endCapture(): void {
  capturingId = null;
  captureRow?.classList.remove('is-capturing');
  captureRow = null;
  document.removeEventListener('keydown', onCapture, true);
  requireElement<HTMLElement>('#shortcut-note').hidden = true;
}

function onCapture(event: KeyboardEvent): void {
  if (!capturingId) return;
  event.preventDefault();
  event.stopPropagation();

  if (event.key === 'Escape') {
    endCapture();
    return;
  }

  const keys = captureBinding(event);
  if (!keys) return;

  const conflict = conflictFor(keys, capturingId);
  if (conflict) {
    const action = ACTIONS.find((entry) => entry.id === conflict);
    note(requireElement<HTMLElement>('#shortcut-note'), `Already used by ${action?.label ?? conflict}`);
    return;
  }

  setOverride(capturingId, keys);
  void saveOverrides();
  endCapture();
  renderShortcuts();
}

async function saveOverrides(): Promise<void> {
  await window.monolithApi.set_config('shortcut_overrides', overridesSnapshot());
}

async function resetShortcuts(): Promise<void> {
  applyOverrides({});
  await window.monolithApi.set_config('shortcut_overrides', {});
  renderShortcuts();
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

  const ranking = requireElement<HTMLElement>('#history-ranking');
  ranking.textContent = '';
  const sessions = Array.isArray(data.sessions) ? data.sessions : [];
  if (sessions.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'custom-agent__empty';
    empty.textContent = 'No history data yet. Start a session to begin tracking.';
    ranking.appendChild(empty);
    return;
  }

  const totals = new Map<string, number>();
  for (const session of sessions) {
    const command = session.command || 'shell';
    const start = session.start_time ? Date.parse(session.start_time) : NaN;
    const end = session.end_time ? Date.parse(session.end_time) : Date.now();
    if (!Number.isFinite(start)) continue;
    const minutes = Math.max(0, (end - start) / 60000);
    totals.set(command, (totals.get(command) ?? 0) + minutes);
  }

  const ordered = [...totals.entries()].sort((first, second) => second[1] - first[1]).slice(0, 8);
  for (const [command, minutes] of ordered) {
    const row = document.createElement('div');
    row.className = 'commit';
    const label = document.createElement('span');
    label.className = 'commit__msg';
    label.textContent = command;
    const value = document.createElement('span');
    value.className = 'commit__meta';
    value.textContent = `${Math.round(minutes)} min`;
    row.append(label, value);
    ranking.appendChild(row);
  }
}

async function loadHistory(): Promise<void> {
  const result = await window.monolithApi.get_history_data();
  if (result.success && isRecord(result.data)) renderHistory(result.data as HistoryData);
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
  if (!(await showConfirm('Clear history', 'Delete all history data? This cannot be undone.'))) return;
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

function showTab(tab: string): void {
  activeTab = tab;
  document.querySelectorAll<HTMLElement>('[data-settings-tab]').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.settingsTab === tab);
  });
  document.querySelectorAll<HTMLElement>('[data-settings-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.settingsPanel !== tab;
  });

  if (tab === 'history') void loadHistory();
  if (tab === 'about') void loadAbout();
  if (tab === 'appearance') {
    requestAnimationFrame(() => {
      syncSegIndicator(document.getElementById('bg-type'));
      syncSegIndicator(document.getElementById('bg-layer'));
    });
  }
}

export async function bootstrapSettings(): Promise<void> {
  if (!window.monolithApi) return;

  const prefs = await window.monolithApi.get_config('confirm_dialog_prefs');
  const record: Record<string, unknown> = isRecord(prefs) ? prefs : {};
  window.__monolithGuardPrefs = {
    confirmDirtyClose: record.confirmDirtyClose !== false,
    confirmSplitClose: record.confirmSplitClose !== false,
    confirmAgentClose: record.confirmAgentClose !== false
  };
  workspace.setConfirmSplitClose(window.__monolithGuardPrefs.confirmSplitClose !== false);

  await Promise.all([loadTerminal(), loadAgent()]);
}

function init(): void {
  if (initialized) return;
  initialized = true;
  const shell = requireElement<HTMLDialogElement>('#settings-dialog');
  dialog = shell;

  document.getElementById('settings-nav')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-settings-tab]');
    if (button?.dataset.settingsTab) showTab(button.dataset.settingsTab);
  });
  document.querySelectorAll<HTMLElement>('[data-close-settings]').forEach((button) => {
    button.addEventListener('click', () => dialog?.close());
  });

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

  document.getElementById('bg-type')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-bg-type]');
    if (!button || !isBgType(button.dataset.bgType)) return;
    bgType = button.dataset.bgType;
    if (bgType === 'desktop') {
      bgLayer = 'behind';
      bgTransparency = 100;
      requireElement<HTMLInputElement>('#bg-opacity').value = '100';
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

  document.getElementById('bg-layer')?.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-bg-layer]');
    const layer = button?.dataset.bgLayer;
    if (layer !== 'behind' && layer !== 'above') return;
    bgLayer = layer;
    syncBackgroundRows();
    void persistBackground();
  });

  requireElement<HTMLInputElement>('#setting-tab-close').addEventListener('change', (event) => {
    void saveTabClose((event.target as HTMLInputElement).checked);
  });
  requireElement<HTMLInputElement>('#setting-confirm-split').addEventListener('change', (event) => {
    void saveConfirmSplit((event.target as HTMLInputElement).checked);
  });

  for (const id of ['#settings-shell', '#settings-restore', '#settings-scrollback', '#settings-fontsize']) {
    document.querySelector(id)?.addEventListener('change', () => { void saveTerminal(); });
  }

  requireElement<HTMLInputElement>('#settings-agent').addEventListener('change', () => { void saveAgent(); });
  requireElement<HTMLInputElement>('#setting-agent-picker').addEventListener('change', () => { void saveAgent(); });
  document.getElementById('custom-agent-add')?.addEventListener('click', addCustomAgent);
  document.getElementById('shortcuts-reset')?.addEventListener('click', () => { void resetShortcuts(); });

  document.querySelectorAll<HTMLElement>('#history-toggle button').forEach((button) => {
    button.addEventListener('click', () => { void setHistoryEnabled(button.dataset.enabled === 'true'); });
  });
  document.querySelectorAll<HTMLElement>('#history-retention button').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.retention) void setHistoryRetention(button.dataset.retention);
    });
  });
  document.getElementById('history-clear')?.addEventListener('click', () => { void clearHistory(); });
  document.getElementById('check-update-btn')?.addEventListener('click', checkForUpdates);

  shell.addEventListener('close', () => {
    if (!requireElement<HTMLElement>('#color-editor').hidden) cancelColorEditor();
    endCapture();
    trigger?.focus();
  });
}

function open(): void {
  init();
  if (dialog?.open) return;
  trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  showTab(activeTab);

  requireTheme();
  renderSkins();
  renderColorSets();
  scanTips();
  void loadAppearanceFlags();
  void loadBackground();
  void loadTerminal();
  void loadAgent();
  renderShortcuts();

  dialog?.showModal();
}

function close(): void {
  if (dialog?.open) dialog.close();
}

export const settings = {
  init,
  open,
  close,
  isOpen: () => Boolean(dialog?.open)
};
