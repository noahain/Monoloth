import { copyText } from './clipboard';
import { isDialogSuppressed, showConfirm } from './dialog';
import { formatMcpSnippets, MCP_SETTING_FIELDS, normalizeMcpSettings } from './mcp-snippet';
import type { McpStatus } from './tauri-bridge';
import { show as showToast } from './toast';

let initialized = false;
let status: McpStatus | null = null;

function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function readForm(): ReturnType<typeof normalizeMcpSettings> {
  const raw: Record<string, boolean> = {};
  for (const field of MCP_SETTING_FIELDS) {
    raw[field.key] = byId<HTMLInputElement>(field.id)?.checked === true;
  }
  return normalizeMcpSettings(raw);
}

function writeForm(settings: ReturnType<typeof normalizeMcpSettings>): void {
  for (const field of MCP_SETTING_FIELDS) {
    const input = byId<HTMLInputElement>(field.id);
    if (input) input.checked = settings[field.key];
  }
}

function renderStatus(settings: ReturnType<typeof normalizeMcpSettings>): void {
  const label = byId<HTMLElement>('mcp-status');
  if (label) {
    if (status?.error) {
      label.textContent = `Error: ${status.error}`;
    } else if (!settings.enabled) {
      label.textContent = 'Stopped';
    } else if (status?.running) {
      label.textContent = `Running on 127.0.0.1:${status.port ?? ''}`;
    } else {
      label.textContent = 'Stopped';
    }
  }
  const executable = byId<HTMLElement>('mcp-executable');
  if (executable) executable.textContent = status?.executablePath ? `Executable: ${status.executablePath}` : '';
  const host = byId<HTMLElement>('mcp-snippets');
  if (!host) return;
  host.replaceChildren();
  if (!status?.executablePath) return;
  for (const snippet of formatMcpSnippets(status.executablePath)) {
    const card = document.createElement('div');
    card.className = 'mcp-snippet';
    const head = document.createElement('div');
    head.className = 'mcp-snippet__head';
    const labelEl = document.createElement('span');
    labelEl.textContent = snippet.label;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'btn btn--quiet';
    copy.textContent = 'Copy';
    copy.addEventListener('click', () => {
      void copyText(snippet.text).then(() => showToast('Copied config')).catch(() => showToast('Could not copy config'));
    });
    head.append(labelEl, copy);
    const pre = document.createElement('pre');
    pre.textContent = snippet.text;
    card.append(head, pre);
    host.appendChild(card);
  }
}

export async function refreshMcpPanel(): Promise<void> {
  if (!window.monolithApi) return;
  const raw = await window.monolithApi.get_config('mcp').catch(() => null);
  const settings = normalizeMcpSettings(raw);
  const result = await window.monolithApi.get_mcp_status().catch(() => null);
  status = result?.success ? result : null;
  writeForm(settings);
  renderStatus(settings);
}

async function saveFromForm(): Promise<void> {
  const settings = readForm();
  const result = await window.monolithApi.set_mcp_settings(settings).catch((error: unknown) => ({
    success: false as const,
    error: String(error)
  }));
  if (!result.success) {
    showToast(result.error ?? 'Could not update MCP settings');
    await refreshMcpPanel();
    return;
  }
  status = result;
  renderStatus(settings);
}

async function clearBrowserData(): Promise<void> {
  if (!isDialogSuppressed('confirmClearBrowserData')) {
    const confirmed = await showConfirm(
      'Clear Browser data',
      'Clear cookies, site storage, cache, and service workers for the shared Browser profile? Open Browser tabs keep in-memory state until reloaded.',
      { destructive: true, prefKey: 'confirmClearBrowserData' }
    );
    if (!confirmed) return;
  }
  const result = await window.monolithApi.clear_browser_data();
  if (!result.success) {
    showToast(result.error ?? 'Could not clear Browser data');
    return;
  }
  showToast('Browser data cleared. Reload open Browser tabs to apply.');
}

export function initMcpPanel(): void {
  if (initialized) return;
  initialized = true;
  for (const field of MCP_SETTING_FIELDS) {
    byId<HTMLInputElement>(field.id)?.addEventListener('change', () => {
      void saveFromForm();
    });
  }
  byId<HTMLButtonElement>('mcp-clear-browser-data')?.addEventListener('click', () => {
    void clearBrowserData();
  });
  void refreshMcpPanel();
}
