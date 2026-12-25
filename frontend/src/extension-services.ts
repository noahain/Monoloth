import { isDialogSuppressed, open as openDialog } from './dialog';
import { enhanceLiquidGlass } from './liquid-glass';
import { motionMode } from './motion';
import { cleanupDialogFusion, closeDialogFusion, openDialogFusion } from './overlay-fusion';
import { acquireOverlay, overlayViewportRect } from './overlay-lock';
import { show as showToast } from './toast';
import type {
  LocalServiceCallResponse,
  LocalServiceConnection,
  LocalServiceError,
  LocalServiceSocketEvent,
  LocalServiceStreamEvent,
  ManagedLauncher,
  ManagedService
} from './tauri-bridge';

export interface ConnectionPrefill {
  label?: string;
  baseUrl?: string;
  authMode?: 'none' | 'basic' | 'bearer';
  username?: string;
}

export type ServiceRequestOutcome =
  | { ok: true; status: number; headers: Record<string, string>; body: string; encoding: 'text' | 'base64' }
  | { ok: false; error: LocalServiceError };

export interface ServiceRequestOptions {
  responseType: 'text' | 'base64';
  timeoutMs?: number;
}

export function parseServiceRequestOptions(raw: {
  responseType?: unknown;
  timeoutMs?: unknown;
}): { ok: true; options: ServiceRequestOptions } | { ok: false; message: string } {
  const responseType = raw.responseType === undefined ? 'text' : raw.responseType;
  if (responseType !== 'text' && responseType !== 'base64') {
    return { ok: false, message: 'responseType must be "text" or "base64".' };
  }
  if (raw.timeoutMs === undefined) {
    return { ok: true, options: { responseType } };
  }
  if (
    typeof raw.timeoutMs !== 'number'
    || !Number.isInteger(raw.timeoutMs)
    || raw.timeoutMs < 1000
    || raw.timeoutMs > 600000
  ) {
    return { ok: false, message: 'timeoutMs must be an integer from 1000 to 600000.' };
  }
  return { ok: true, options: { responseType, timeoutMs: raw.timeoutMs } };
}

const connectionErrors = new Map<string, string>();
let dialogCounter = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function notifyConnectionsChanged(): void {
  window.dispatchEvent(new CustomEvent('monolith:connectionschange'));
}

export function connectionErrorMessage(connectionId: string): string | null {
  return connectionErrors.get(connectionId) ?? null;
}

export function credentialStorageLabel(connection: Pick<LocalServiceConnection, 'authMode' | 'sessionOnly'>): string {
  if (connection.authMode === 'none') return 'No credentials';
  return connection.sessionOnly
    ? 'Session only, re-enter after restart'
    : 'Stored in the system credential store';
}

export function authModeLabel(mode: string): string {
  if (mode === 'basic') return 'Basic';
  if (mode === 'bearer') return 'Bearer token';
  return 'None';
}

export function sanitizeConnectionPrefill(raw: unknown): ConnectionPrefill {
  if (!isRecord(raw)) return {};
  const prefill: ConnectionPrefill = {};
  if (typeof raw.label === 'string' && raw.label.trim()) {
    prefill.label = raw.label.trim().slice(0, 80);
  }
  if (typeof raw.baseUrl === 'string' && raw.baseUrl.trim()) {
    prefill.baseUrl = raw.baseUrl.trim().slice(0, 512);
  }
  if (raw.authMode === 'none' || raw.authMode === 'basic' || raw.authMode === 'bearer') {
    prefill.authMode = raw.authMode;
  }
  if (typeof raw.username === 'string' && raw.username.trim()) {
    prefill.username = raw.username.trim().slice(0, 128);
  }
  return prefill;
}

function fieldRow(labelText: string, control: HTMLElement, hint?: string): HTMLElement {
  const row = document.createElement('label');
  row.className = 'connection-field';
  const label = document.createElement('span');
  label.className = 'connection-field__label';
  label.textContent = labelText;
  row.append(label, control);
  if (hint) {
    const note = document.createElement('span');
    note.className = 'connection-field__hint';
    note.textContent = hint;
    row.appendChild(note);
  }
  return row;
}

function inputField(className = 'field'): HTMLInputElement {
  const input = document.createElement('input');
  input.className = className;
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  return input;
}

export function openConnectionDialog(options: {
  extensionId: string;
  extensionName: string;
  existing?: LocalServiceConnection;
  prefill?: ConnectionPrefill;
}): Promise<LocalServiceConnection | null> {
  return new Promise((resolve) => {
    const existing = options.existing;
    const prefill = options.prefill ?? {};
    const dialog = document.createElement('dialog');
    dialog.className = 'modal modal--dialog connection-dialog';
    dialog.innerHTML =
      '<form class="modal__frame connection-form" novalidate>' +
      '<div class="modal__head"><div class="modal__title"></div><button class="icon-btn connection-form__close" type="button" aria-label="Close">×</button></div>' +
      '<div class="modal__body"><div class="modal__content"></div></div>' +
      '<div class="modal__foot"><button class="btn" type="button" data-connection-cancel>Cancel</button><button class="btn btn--primary" type="submit"></button></div>' +
      '</form>';
    const form = dialog.querySelector<HTMLFormElement>('.connection-form')!;
    const titleEl = dialog.querySelector<HTMLElement>('.modal__title')!;
    const content = dialog.querySelector<HTMLElement>('.modal__content')!;
    const closeButton = dialog.querySelector<HTMLButtonElement>('.connection-form__close')!;
    const cancelButton = dialog.querySelector<HTMLButtonElement>('[data-connection-cancel]')!;
    const submitButton = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;

    const id = ++dialogCounter;
    titleEl.id = `monolith-connection-title-${id}`;
    titleEl.textContent = existing ? `Update ${existing.label}` : 'Connect local service';
    dialog.setAttribute('aria-labelledby', titleEl.id);
    submitButton.textContent = existing ? 'Save' : 'Connect';

    const lead = document.createElement('p');
    lead.className = 'connection-form__lead';
    lead.textContent = existing
      ? `Update this connection for ${options.extensionName}. Leave the secret blank to keep the current one.`
      : `${options.extensionName} wants to connect to a local service. The service address and credentials stay with Monoloth; the extension only receives a connection id.`;
    content.appendChild(lead);

    const labelInput = inputField();
    labelInput.value = existing?.label ?? prefill.label ?? '';
    labelInput.placeholder = 'OpenCode';
    labelInput.maxLength = 80;
    const baseUrlInput = inputField();
    baseUrlInput.value = existing?.baseUrl ?? prefill.baseUrl ?? '';
    baseUrlInput.placeholder = 'http://127.0.0.1:4096';
    baseUrlInput.inputMode = 'url';
    baseUrlInput.maxLength = 512;

    const authSelect = document.createElement('select');
    authSelect.className = 'field';
    for (const [value, text] of [['none', 'None'], ['basic', 'Basic username and password'], ['bearer', 'Bearer token']] as const) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      authSelect.appendChild(option);
    }
    authSelect.value = existing?.authMode ?? prefill.authMode ?? 'none';

    const usernameInput = inputField();
    usernameInput.value = existing?.username ?? prefill.username ?? '';
    usernameInput.placeholder = 'opencode';
    usernameInput.autocomplete = 'username';
    usernameInput.maxLength = 128;
    const passwordInput = inputField();
    passwordInput.type = 'password';
    passwordInput.autocomplete = 'new-password';
    passwordInput.placeholder = existing?.authMode === 'basic' ? 'Leave blank to keep current password' : 'Password';
    passwordInput.maxLength = 2048;
    const tokenInput = inputField();
    tokenInput.type = 'password';
    tokenInput.autocomplete = 'new-password';
    tokenInput.placeholder = existing?.authMode === 'bearer' ? 'Leave blank to keep current token' : 'Token';
    tokenInput.maxLength = 2048;

    const basicGroup = document.createElement('div');
    basicGroup.className = 'connection-form__credentials';
    basicGroup.append(fieldRow('Username', usernameInput), fieldRow('Password', passwordInput));
    const bearerGroup = document.createElement('div');
    bearerGroup.className = 'connection-form__credentials';
    bearerGroup.append(fieldRow('Token', tokenInput));

    const errorBox = document.createElement('div');
    errorBox.className = 'connection-form__error';
    errorBox.setAttribute('role', 'alert');
    errorBox.hidden = true;

    const updateAuthFields = (): void => {
      const mode = authSelect.value;
      basicGroup.hidden = mode !== 'basic';
      bearerGroup.hidden = mode !== 'bearer';
      usernameInput.disabled = mode !== 'basic';
      passwordInput.disabled = mode !== 'basic';
      tokenInput.disabled = mode !== 'bearer';
    };
    authSelect.addEventListener('change', updateAuthFields);
    updateAuthFields();

    content.append(
      fieldRow('Label', labelInput),
      fieldRow('Base URL', baseUrlInput, 'Use localhost, 127.0.0.1, or ::1. Only this address can be reached through the connection.'),
      fieldRow('Authentication', authSelect),
      basicGroup,
      bearerGroup,
      errorBox
    );

    const showError = (message: string): void => {
      errorBox.textContent = message;
      errorBox.hidden = false;
    };

    let settled = false;
    let closing = false;
    let submitting = false;
    let result: LocalServiceConnection | null = null;
    let glassCleanup: (() => void) | null = null;
    let overlayRelease: (() => void) | null = null;
    let removed = false;
    const removeDialog = (): void => {
      if (removed) return;
      removed = true;
      cleanupDialogFusion(dialog);
      glassCleanup?.();
      glassCleanup = null;
      overlayRelease?.();
      overlayRelease = null;
      dialog.remove();
      resolve(result);
    };
    const closeWith = (value: LocalServiceConnection | null): void => {
      if (closing) return;
      closing = true;
      result = value;
      if (closeDialogFusion(dialog, () => { dialog.close(); })) return;
      dialog.close();
    };

    closeButton.addEventListener('click', () => {
      if (!submitting) closeWith(null);
    });
    cancelButton.addEventListener('click', () => {
      if (!submitting) closeWith(null);
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (submitting || closing) return;
      errorBox.hidden = true;
      const label = labelInput.value.trim();
      const baseUrl = baseUrlInput.value.trim();
      const authMode = authSelect.value as 'none' | 'basic' | 'bearer';
      if (!label) {
        showError('Enter a label for this connection.');
        labelInput.focus();
        return;
      }
      if (!baseUrl) {
        showError('Enter the local service address, for example http://127.0.0.1:4096.');
        baseUrlInput.focus();
        return;
      }
      const password = authMode === 'basic' ? passwordInput.value : '';
      const token = authMode === 'bearer' ? tokenInput.value : '';
      const username = authMode === 'basic' ? usernameInput.value.trim() : '';
      submitting = true;
      submitButton.disabled = true;
      cancelButton.disabled = true;
      closeButton.disabled = true;
      void window.monolithApi.approve_local_service({
        extensionId: options.extensionId,
        connectionId: existing?.id ?? null,
        label,
        baseUrl,
        authMode,
        username: authMode === 'basic' ? username : null,
        password: password ? password : null,
        token: token ? token : null
      }).then((response) => {
        submitting = false;
        submitButton.disabled = false;
        cancelButton.disabled = false;
        closeButton.disabled = false;
        if (closing) return;
        if (!response.success) {
          showError(response.error || 'Could not save this connection.');
          return;
        }
        const connection = response.connection;
        connectionErrors.delete(connection.id);
        notifyConnectionsChanged();
        showToast(existing ? 'Connection updated' : 'Connection approved');
        closeWith(connection);
      });
    });

    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      if (!submitting) closeWith(null);
    });
    dialog.addEventListener('close', () => {
      if (settled) return;
      settled = true;
      window.setTimeout(removeDialog, motionMode() === 'fluid' ? 190 : 110);
    });

    let downOnBackdrop = false;
    dialog.addEventListener('pointerdown', (event) => {
      downOnBackdrop = event.target === dialog;
    });
    dialog.addEventListener('click', (event) => {
      if (downOnBackdrop && event.target === dialog && !submitting) closeWith(null);
    });

    document.body.appendChild(dialog);
    dialog.showModal();
    overlayRelease = acquireOverlay(() => dialog.open ? overlayViewportRect() : null);
    const fused = openDialogFusion(dialog, null, () => {
      if (removed || closing) return;
      glassCleanup = enhanceLiquidGlass(dialog);
    });
    if (!fused) glassCleanup = enhanceLiquidGlass(dialog);
    labelInput.focus();
  });
}

export async function requestConnectionForExtension(
  extensionId: string,
  extensionName: string,
  prefill: unknown
): Promise<LocalServiceConnection | null> {
  return openConnectionDialog({
    extensionId,
    extensionName,
    prefill: sanitizeConnectionPrefill(prefill)
  });
}

export async function editConnection(
  extensionId: string,
  extensionName: string,
  connection: LocalServiceConnection
): Promise<LocalServiceConnection | null> {
  return openConnectionDialog({ extensionId, extensionName, existing: connection });
}

export async function listConnectionRecords(extensionId?: string): Promise<LocalServiceConnection[]> {
  const result = await window.monolithApi.list_local_services(extensionId);
  return result.success ? result.connections : [];
}

export async function listConnectionsForExtension(extensionId: string): Promise<{
  ok: boolean;
  connections: Array<{ id: string; label: string }>;
  error?: string;
}> {
  const [result, managed] = await Promise.all([
    window.monolithApi.list_local_services(extensionId),
    window.monolithApi.list_managed_services(extensionId)
  ]);
  if (!result.success) return { ok: false, connections: [], error: result.error || 'Could not list connections.' };
  const managedServices = managed.success ? managed.services : [];
  const merged = new Map<string, { id: string; label: string }>();
  for (const entry of [...managedServices, ...result.connections]) {
    if (!merged.has(entry.id)) merged.set(entry.id, { id: entry.id, label: entry.label });
  }
  return { ok: true, connections: [...merged.values()] };
}

export async function listManagedLaunchersForExtension(extensionId: string): Promise<{
  ok: boolean;
  launchers: Array<{ id: string; name: string }>;
  error?: string;
}> {
  const result = await window.monolithApi.list_managed_launchers(extensionId);
  if (!result.success) {
    return { ok: false, launchers: [], error: result.error || 'Could not list managed launchers.' };
  }
  return {
    ok: true,
    launchers: result.launchers.map((launcher) => ({ id: launcher.service, name: launcher.name }))
  };
}

export async function startManagedForExtension(
  extensionId: string,
  extensionName: string,
  service: string,
  workspaceRoot: string
): Promise<{ ok: true; connection: LocalServiceConnection } | { ok: false; error: LocalServiceError }> {
  const listed = await listManagedLaunchersForExtension(extensionId);
  if (!listed.ok) {
    return {
      ok: false,
      error: { code: 'service_unavailable', message: listed.error || 'Could not list managed services.' }
    };
  }
  const launcher = listed.launchers.find((entry) => entry.id === service);
  if (!launcher) {
    return {
      ok: false,
      error: { code: 'launch_service_unsupported', message: 'This extension does not declare that managed service.' }
    };
  }
  if (!isDialogSuppressed('confirmStartManagedService')) {
    const body = document.createElement('div');
    const message = document.createElement('p');
    message.textContent = `${extensionName} wants to start ${launcher.name}. Monoloth will run its declared command on a loopback port with generated credentials and keep it running until you stop it in Settings → Extensions or close Monoloth.`;
    body.appendChild(message);
    const choice = await openDialog(`Start ${launcher.name}?`, body, [`Start ${launcher.name}`, 'Cancel'], {
      defaultIndex: 0,
      cancelValue: 1,
      prefKey: 'confirmStartManagedService'
    });
    if (choice !== 0) {
      return { ok: false, error: { code: 'launch_cancelled', message: 'The managed launch was cancelled.' } };
    }
  }
  const result = await window.monolithApi.start_managed_service({
    extensionId,
    service,
    workspaceRoot: workspaceRoot || null
  });
  if (!result.success) {
    return {
      ok: false,
      error: { code: 'launch_failed', message: result.error || `${launcher.name} could not be started.` }
    };
  }
  window.dispatchEvent(new CustomEvent('monolith:managedchange'));
  notifyConnectionsChanged();
  return { ok: true, connection: result.connection };
}

export async function stopManagedForExtension(
  extensionId: string,
  service: string,
  workspaceRoot: string
): Promise<{ ok: true; stopped: boolean } | { ok: false; error: LocalServiceError }> {
  const result = await window.monolithApi.stop_managed_service_for(
    extensionId,
    service,
    workspaceRoot || undefined
  );
  if (!result.success) {
    const message = result.error || 'Could not stop the managed service.';
    const code = message.toLowerCase().includes('declare')
      ? 'launch_service_unsupported'
      : 'service_unavailable';
    return { ok: false, error: { code, message } };
  }
  window.dispatchEvent(new CustomEvent('monolith:managedchange'));
  return { ok: true, stopped: result.stopped };
}

export async function listManagedRecords(extensionId?: string): Promise<ManagedService[]> {
  const result = await window.monolithApi.list_managed_services(extensionId);
  return result.success ? result.services : [];
}

export async function listManagedLauncherRecords(extensionId?: string): Promise<ManagedLauncher[]> {
  const result = await window.monolithApi.list_managed_launchers(extensionId);
  return result.success ? result.launchers : [];
}

export async function stopManagedRecord(id: string): Promise<{ ok: boolean; error?: string }> {
  const result = await window.monolithApi.stop_managed_service(id);
  if (!result.success) return { ok: false, error: result.error || 'Could not stop the managed service.' };
  connectionErrors.delete(id);
  window.dispatchEvent(new CustomEvent('monolith:managedchange'));
  notifyConnectionsChanged();
  return { ok: true };
}

export async function saveManagedLauncherExecutable(
  extensionId: string,
  service: string,
  value: string
): Promise<{ ok: boolean; executable?: string; error?: string }> {
  const result = await window.monolithApi.set_managed_launcher_executable(extensionId, service, value);
  if (!result.success) return { ok: false, error: result.error || 'Could not save the executable.' };
  return { ok: true, executable: result.executable };
}

export async function removeConnection(extensionId: string, connectionId: string): Promise<{ ok: boolean; error?: string }> {
  const result = await window.monolithApi.remove_local_service(extensionId, connectionId);
  if (!result.success) return { ok: false, error: result.error || 'Could not remove this connection.' };
  connectionErrors.delete(connectionId);
  notifyConnectionsChanged();
  return { ok: true };
}

export async function serviceRequest(
  extensionId: string,
  connectionId: string,
  request: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
    responseType?: 'text' | 'base64';
    timeoutMs?: number;
  }
): Promise<ServiceRequestOutcome> {
  let body: string | undefined;
  const headers: Record<string, string> = { ...(request.headers ?? {}) };
  if (request.body !== undefined && request.body !== null) {
    if (typeof request.body === 'string') {
      body = request.body;
    } else {
      try {
        body = JSON.stringify(request.body);
      } catch {
        return { ok: false, error: { code: 'invalid_params', message: 'Request body is not JSON-serializable.' } };
      }
      if (!Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
        headers['content-type'] = 'application/json';
      }
    }
  }
  const response: LocalServiceCallResponse = await window.monolithApi.local_service_request({
    extensionId,
    connectionId,
    method: request.method,
    path: request.path,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    body,
    responseType: request.responseType ?? 'text',
    timeoutMs: request.timeoutMs
  });
  if (!response.ok) {
    const error = response.error ?? { code: 'upstream_error', message: 'The local service request failed.' };
    if (error.code === 'upstream_unauthorized' || error.code === 'credentials_required') {
      connectionErrors.set(connectionId, error.message);
      notifyConnectionsChanged();
    }
    return { ok: false, error };
  }
  if (connectionErrors.delete(connectionId)) notifyConnectionsChanged();
  return {
    ok: true,
    status: response.status ?? 0,
    headers: response.headers ?? {},
    body: response.body ?? '',
    encoding: response.encoding === 'base64' ? 'base64' : 'text'
  };
}

export async function openServiceStream(
  extensionId: string,
  connectionId: string,
  streamId: string,
  path: string,
  headers: Record<string, string>,
  onEvent: (event: LocalServiceStreamEvent) => void
): Promise<{ ok: true } | { ok: false; error: LocalServiceError }> {
  const response = await window.monolithApi.open_local_service_stream({
    extensionId,
    connectionId,
    streamId,
    path,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    onEvent
  });
  if (!response.ok) {
    const error = response.error ?? { code: 'upstream_error', message: 'The local service stream could not be opened.' };
    if (error.code === 'upstream_unauthorized' || error.code === 'credentials_required') {
      connectionErrors.set(connectionId, error.message);
      notifyConnectionsChanged();
    }
    return { ok: false, error };
  }
  if (connectionErrors.delete(connectionId)) notifyConnectionsChanged();
  return { ok: true };
}

export async function closeServiceStream(extensionId: string, streamId: string): Promise<void> {
  await window.monolithApi.close_local_service_stream(extensionId, streamId);
}

export async function openServiceSocket(
  extensionId: string,
  connectionId: string,
  socketId: string,
  path: string,
  headers: Record<string, string>,
  onEvent: (event: LocalServiceSocketEvent) => void
): Promise<{ ok: true } | { ok: false; error: LocalServiceError }> {
  const response = await window.monolithApi.open_local_service_socket({
    extensionId,
    connectionId,
    socketId,
    path,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    onEvent
  });
  if (!response.ok) {
    const error = response.error ?? { code: 'upstream_error', message: 'The local service socket could not be opened.' };
    if (error.code === 'upstream_unauthorized' || error.code === 'credentials_required') {
      connectionErrors.set(connectionId, error.message);
      notifyConnectionsChanged();
    }
    return { ok: false, error };
  }
  if (connectionErrors.delete(connectionId)) notifyConnectionsChanged();
  return { ok: true };
}

export async function sendServiceSocket(
  extensionId: string,
  socketId: string,
  data: string,
  encoding: 'text' | 'base64'
): Promise<{ ok: true } | { ok: false; error: LocalServiceError }> {
  const response = await window.monolithApi.send_local_service_socket({
    extensionId,
    socketId,
    data,
    encoding
  });
  if (!response.ok) {
    return {
      ok: false,
      error: response.error ?? { code: 'upstream_error', message: 'The local service socket message could not be sent.' }
    };
  }
  return { ok: true };
}

export async function closeServiceSocket(
  extensionId: string,
  socketId: string
): Promise<{ ok: true } | { ok: false; error: LocalServiceError }> {
  const response = await window.monolithApi.close_local_service_socket(extensionId, socketId);
  if (!response.ok) {
    return {
      ok: false,
      error: response.error ?? { code: 'socket_unavailable', message: 'The local service socket could not be closed.' }
    };
  }
  return { ok: true };
}
