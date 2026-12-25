import { copyText, readClipboardText } from './clipboard';
import { showMenuAt, type ContextMenuItem } from './context-menu';
import {
  allowsBridgeMethod,
  bridgeError,
  bridgeEvent,
  bridgeSuccess,
  MAX_CLIPBOARD_TEXT_CHARS,
  parseBridgeRequest,
  sanitizeSurfaceTitle,
  validClipboardText,
  validExternalUrl,
  validateSocketSend,
  workspaceContextFromRoot,
  type BridgeErrorCode,
  type BridgeRequest
} from './extension-bridge';
import {
  closeServiceSocket,
  closeServiceStream,
  listConnectionsForExtension,
  listManagedLaunchersForExtension,
  openServiceSocket,
  openServiceStream,
  parseServiceRequestOptions,
  removeConnection,
  requestConnectionForExtension,
  sendServiceSocket,
  serviceRequest,
  startManagedForExtension,
  stopManagedForExtension
} from './extension-services';
import { surfaceEntryUrl, surfaceExtensionState, type SurfaceResolution } from './extensions';
import { svgIcon } from './icons';
import { surfaces, type SurfaceInstance, type SurfaceTab } from './surfaces';
import type { ExtensionInfo, LocalServiceSocketEvent, LocalServiceStreamEvent } from './tauri-bridge';
import { FALLBACK_SURFACE_THEME, type SurfaceTheme } from './theme';
import { show as showToast } from './toast';
import { workspace } from './workspace';

const LOAD_TIMEOUT_MS = 12000;

let installed = false;
let streamCounter = 0;
let socketCounter = 0;

function nextStreamId(): string {
  streamCounter += 1;
  return `s-${Date.now().toString(36)}-${streamCounter.toString(36)}`;
}

function nextSocketId(): string {
  socketCounter += 1;
  return `w-${Date.now().toString(36)}-${socketCounter.toString(36)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseHeadersParam(raw: unknown): Record<string, string> | null {
  if (raw === undefined || raw === null) return {};
  if (!isRecord(raw)) return null;
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (typeof value !== 'string') return null;
    headers[name] = value;
  }
  return headers;
}

function fallbackTheme(): SurfaceTheme {
  return { ...FALLBACK_SURFACE_THEME, palette: { ...FALLBACK_SURFACE_THEME.palette }, variables: {} };
}

function currentSurfaceTheme(): SurfaceTheme {
  try {
    const theme = window.MonolithTheme?.readSurfaceTheme();
    if (theme && typeof theme.palette?.ink === 'string') return theme;
  } catch {
    return fallbackTheme();
  }
  return fallbackTheme();
}

function openExtensions(): void {
  void import('./settings').then((module) => module.settings.openAt('extensions'));
}

interface StatusAction {
  label: string;
  primary?: boolean;
  run: () => void;
}

function statusPanel(options: {
  title: string;
  message: string;
  loading?: boolean;
  actions?: StatusAction[];
}): HTMLElement {
  const panel = document.createElement('div');
  panel.className = 'extension-surface__status' + (options.loading ? ' extension-surface__status--loading' : '');
  panel.appendChild(svgIcon('i-extensions', 'i i--lg extension-surface__icon'));

  const title = document.createElement('div');
  title.className = 'extension-surface__title';
  title.textContent = options.title;
  panel.appendChild(title);

  const message = document.createElement('div');
  message.className = 'extension-surface__text';
  message.textContent = options.message;
  panel.appendChild(message);

  if (options.actions?.length) {
    const actions = document.createElement('div');
    actions.className = 'extension-surface__actions';
    for (const action of options.actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = action.primary ? 'btn btn--primary' : 'btn';
      button.textContent = action.label;
      button.addEventListener('click', action.run);
      actions.appendChild(button);
    }
    panel.appendChild(actions);
  }
  return panel;
}

function storageKey(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 128
    && !/[\u0000-\u001f\u007f]/.test(value);
}

interface SurfaceMenuRequest {
  x: number;
  y: number;
  selection: string;
  editable: boolean;
}

function parseSurfaceMenuRequest(raw: unknown): SurfaceMenuRequest | null {
  if (!isRecord(raw) || !isRecord(raw.data)) return null;
  if (raw.v !== 1 || raw.event !== 'surface.contextmenu') return null;
  const payload = raw.data;
  if (typeof payload.x !== 'number' || !Number.isFinite(payload.x)) return null;
  if (typeof payload.y !== 'number' || !Number.isFinite(payload.y)) return null;
  return {
    x: payload.x,
    y: payload.y,
    selection: typeof payload.selection === 'string' ? payload.selection.slice(0, 200000) : '',
    editable: payload.editable === true
  };
}

function storageError(id: string | number, error: unknown): Record<string, unknown> {
  const text = String(error ?? '').toLowerCase();
  let code: BridgeErrorCode = 'storage_unavailable';
  let message = 'Extension storage is unavailable.';
  if (text.includes('quota')) {
    code = 'quota_exceeded';
    message = 'Extension storage is full (256 MB limit).';
  } else if (text.includes('permission')) {
    code = 'permission_denied';
    message = 'This extension does not have storage permission.';
  }
  return bridgeError(id, code, message);
}

function unavailableContent(resolution: SurfaceResolution, tab: SurfaceTab, fallbackName: string): {
  title: string;
  message: string;
  openPrimary: boolean;
} {
  const name = resolution.info?.name?.trim() || fallbackName.trim() || tab.extensionId || 'Extension';
  const title = tab.title?.trim() || fallbackName.trim() || name;
  const openPrimary = resolution.state !== 'safe-mode';
  let message = 'Open Extensions to manage installed packs.';
  if (resolution.state === 'safe-mode') {
    message = `Safe mode is on for this launch, so ${name} is not running. Restart Monolith normally to use it.`;
  } else if (resolution.state === 'missing') {
    message = 'This surface extension is no longer installed. Install it again from Settings → Extensions, or close this tab.';
  } else if (resolution.state === 'disabled') {
    message = `${name} is disabled. Enable it in Settings → Extensions to load this surface. Its saved tab stays here until then.`;
  } else if (resolution.state === 'wrong-type') {
    message = `${name} is not a surface extension. Open Extensions to manage installed packs.`;
  } else if (resolution.state === 'error') {
    message = `${name} could not be loaded. Check Settings → Extensions for details, or reinstall the pack.`;
  }
  return { title, message, openPrimary };
}

function createExtensionSurface(tab: SurfaceTab): SurfaceInstance {
  const root = document.createElement('div');
  root.className = 'surface extension-surface';
  root.dataset.surface = 'extension';

  let disposed = false;
  let iframe: HTMLIFrameElement | null = null;
  let messageHandler: ((event: MessageEvent) => void) | null = null;
  let frameSignature = '';
  let failedSignature = '';
  let loadTimer = 0;
  const activeStreams = new Map<string, (event: LocalServiceStreamEvent) => void>();
  const activeSockets = new Map<string, (event: LocalServiceSocketEvent) => void>();

  function closeAllStreams(): void {
    if (activeStreams.size === 0) return;
    const extensionId = tab.extensionId;
    const ids = [...activeStreams.keys()];
    activeStreams.clear();
    if (!extensionId) return;
    for (const streamId of ids) void closeServiceStream(extensionId, streamId);
  }

  function closeAllSockets(): void {
    if (activeSockets.size === 0) return;
    const extensionId = tab.extensionId;
    const ids = [...activeSockets.keys()];
    activeSockets.clear();
    if (!extensionId) return;
    for (const socketId of ids) void closeServiceSocket(extensionId, socketId);
  }

  function clearTimer(): void {
    if (!loadTimer) return;
    window.clearTimeout(loadTimer);
    loadTimer = 0;
  }

  function clearFrame(): void {
    closeAllStreams();
    closeAllSockets();
    clearTimer();
    if (messageHandler) {
      window.removeEventListener('message', messageHandler);
      messageHandler = null;
    }
    if (iframe) {
      iframe.src = 'about:blank';
      iframe.remove();
      iframe = null;
    }
    frameSignature = '';
  }

  function postToFrame(target: HTMLIFrameElement | null, payload: Record<string, unknown>): void {
    if (disposed || !target || iframe !== target || !target.isConnected) return;
    try {
      target.contentWindow?.postMessage(payload, '*');
    } catch {
      return;
    }
  }

  function closeTab(): void {
    window.dispatchEvent(new CustomEvent('monolith:tabclose', { detail: { tab } }));
  }

  function showUnavailable(resolution: SurfaceResolution): void {
    clearFrame();
    root.textContent = '';
    const content = unavailableContent(resolution, tab, tab.title ?? '');
    const actions: StatusAction[] = [{
      label: 'Open Extensions',
      primary: content.openPrimary,
      run: openExtensions
    }, {
      label: 'Close tab',
      run: closeTab
    }];
    if (resolution.state === 'error') {
      actions.unshift({ label: 'Reload', run: () => { reload(); } });
    }
    root.appendChild(statusPanel({
      title: content.title,
      message: content.message,
      actions
    }));
  }

  function failFrame(info: ExtensionInfo, signature: string, message: string): void {
    clearFrame();
    failedSignature = signature;
    root.textContent = '';
    root.appendChild(statusPanel({
      title: `${info.name} did not load`,
      message,
      actions: [
        { label: 'Reload', primary: true, run: () => { reload(); } },
        { label: 'Open Extensions', run: openExtensions },
        { label: 'Close tab', run: closeTab }
      ]
    }));
  }

  async function handleRequest(request: BridgeRequest): Promise<Record<string, unknown>> {
    const resolution = surfaceExtensionState(tab.extensionId);
    if (!resolution.usable || !resolution.info) {
      return bridgeError(request.id, 'extension_unavailable', 'This extension is not available.');
    }
    const info = resolution.info;
    if (!allowsBridgeMethod(info, request.method)) {
      return bridgeError(request.id, 'permission_denied', 'This extension does not have permission for that action.');
    }

    const params = request.params;
    if (request.method === 'theme.get') {
      return bridgeSuccess(request.id, currentSurfaceTheme());
    }
    if (request.method === 'workspace.get') {
      return bridgeSuccess(request.id, workspaceContextFromRoot(tab.root));
    }
    if (request.method === 'surface.setTitle') {
      if (typeof params.title !== 'string') {
        return bridgeError(request.id, 'invalid_params', 'title must be a string.');
      }
      const title = sanitizeSurfaceTitle(params.title, info.name || tab.extensionId || 'Extension');
      tab.title = title;
      window.dispatchEvent(new CustomEvent('monolith:tabtitle', { detail: { tab } }));
      return bridgeSuccess(request.id, { title });
    }
    if (request.method === 'host.openExternal') {
      const url = validExternalUrl(params.url);
      if (!url) {
        return bridgeError(request.id, 'invalid_params', 'url must be an http, https, or mailto URL.');
      }
      const opened = await window.monolithApi.open_external(url);
      if (!opened.success) {
        return bridgeError(request.id, 'host_error', opened.error || 'Could not open the link.');
      }
      return bridgeSuccess(request.id, null);
    }
    if (request.method === 'clipboard.writeText') {
      const text = validClipboardText(params.text);
      if (text === null) {
        return bridgeError(
          request.id,
          'invalid_params',
          `text must be a string of at most ${MAX_CLIPBOARD_TEXT_CHARS} characters.`
        );
      }
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        return bridgeError(request.id, 'host_error', 'Could not write to the clipboard.');
      }
      return bridgeSuccess(request.id, null);
    }

    if (request.method === 'storage.get' || request.method === 'storage.set' || request.method === 'storage.remove') {
      if (!storageKey(params.key)) {
        return bridgeError(request.id, 'invalid_params', 'key must be 1 to 128 characters without control characters.');
      }
      try {
        if (request.method === 'storage.get') {
          const result = await window.monolithApi.get_extension_storage(info.id, params.key);
          if (!result.success) return storageError(request.id, result.error);
          return bridgeSuccess(request.id, result.value ?? null);
        }
        if (request.method === 'storage.set') {
          if (params.value === undefined) {
            return bridgeError(request.id, 'invalid_params', 'value is required.');
          }
          const result = await window.monolithApi.set_extension_storage(info.id, params.key, params.value);
          if (!result.success) return storageError(request.id, result.error);
          return bridgeSuccess(request.id, null);
        }
        const result = await window.monolithApi.remove_extension_storage(info.id, params.key);
        if (!result.success) return storageError(request.id, result.error);
        return bridgeSuccess(request.id, null);
      } catch (error: unknown) {
        return storageError(request.id, error instanceof Error ? error.message : error);
      }
    }

    if (request.method === 'services.listConnections') {
      const listed = await listConnectionsForExtension(info.id);
      if (!listed.ok) {
        return bridgeError(request.id, 'service_unavailable', listed.error || 'Could not list connections.');
      }
      return bridgeSuccess(request.id, listed.connections);
    }
    if (request.method === 'services.requestConnection') {
      const connection = await requestConnectionForExtension(info.id, info.name, params);
      if (!connection) {
        return bridgeError(request.id, 'connection_cancelled', 'The connection request was cancelled.');
      }
      return bridgeSuccess(request.id, connection.id);
    }
    if (request.method === 'services.removeConnection') {
      if (typeof params.connectionId !== 'string' || !params.connectionId) {
        return bridgeError(request.id, 'invalid_params', 'connectionId is required.');
      }
      const removed = await removeConnection(info.id, params.connectionId);
      if (!removed.ok) {
        const notFound = (removed.error ?? '').toLowerCase().includes('not found');
        return bridgeError(
          request.id,
          notFound ? 'connection_not_found' : 'service_unavailable',
          removed.error || 'Could not remove the connection.'
        );
      }
      return bridgeSuccess(request.id, null);
    }
    if (request.method === 'services.stopManaged') {
      if (typeof params.service !== 'string' || !params.service) {
        return bridgeError(request.id, 'invalid_params', 'service is required.');
      }
      const stopped = await stopManagedForExtension(info.id, params.service, tab.root ?? '');
      if (!stopped.ok) {
        return bridgeError(request.id, stopped.error.code, stopped.error.message);
      }
      return bridgeSuccess(request.id, { stopped: stopped.stopped });
    }
    if (request.method === 'services.request') {
      if (typeof params.connectionId !== 'string' || !params.connectionId) {
        return bridgeError(request.id, 'invalid_params', 'connectionId is required.');
      }
      if (!isRecord(params.request)) {
        return bridgeError(request.id, 'invalid_params', 'request must be an object.');
      }
      const method = params.request.method;
      const path = params.request.path;
      if (typeof method !== 'string' || !method || typeof path !== 'string') {
        return bridgeError(request.id, 'invalid_params', 'method and path are required.');
      }
      const headers = parseHeadersParam(params.request.headers);
      if (headers === null) {
        return bridgeError(request.id, 'invalid_headers', 'Headers must be a string map.');
      }
      const options = parseServiceRequestOptions({
        responseType: params.request.responseType,
        timeoutMs: params.request.timeoutMs
      });
      if (!options.ok) {
        return bridgeError(request.id, 'invalid_params', options.message);
      }
      const result = await serviceRequest(info.id, params.connectionId, {
        method,
        path,
        headers,
        body: params.request.body,
        responseType: options.options.responseType,
        timeoutMs: options.options.timeoutMs
      });
      if (!result.ok) {
        return bridgeError(request.id, result.error.code, result.error.message);
      }
      return bridgeSuccess(request.id, {
        status: result.status,
        headers: result.headers,
        body: result.body,
        encoding: result.encoding
      });
    }
    if (request.method === 'services.openStream') {
      if (typeof params.connectionId !== 'string' || !params.connectionId) {
        return bridgeError(request.id, 'invalid_params', 'connectionId is required.');
      }
      if (!isRecord(params.request) || typeof params.request.path !== 'string') {
        return bridgeError(request.id, 'invalid_params', 'request.path is required.');
      }
      const headers = parseHeadersParam(params.request.headers);
      if (headers === null) {
        return bridgeError(request.id, 'invalid_headers', 'Headers must be a string map.');
      }
      const ownerFrame = iframe;
      if (!ownerFrame) {
        return bridgeError(request.id, 'stream_unavailable', 'The surface frame is not available.');
      }
      const extensionId = info.id;
      const streamId = nextStreamId();
      const queued: LocalServiceStreamEvent[] = [];
      let ready = false;
      const deliver = (event: LocalServiceStreamEvent): void => {
        if (!activeStreams.has(streamId)) return;
        if (disposed || iframe !== ownerFrame || !ownerFrame.isConnected) return;
        const payload: Record<string, unknown> = { streamId: event.streamId, type: event.type };
        if (event.event !== undefined) payload.event = event.event;
        if (event.id !== undefined) payload.id = event.id;
        if (event.data !== undefined) payload.data = event.data;
        if (event.error) payload.error = { code: event.error.code, message: event.error.message };
        try {
          ownerFrame.contentWindow?.postMessage(bridgeEvent('services.stream', payload), '*');
        } catch {
          return;
        }
        if (event.type === 'error' || event.type === 'close') activeStreams.delete(streamId);
      };
      const handler = (event: LocalServiceStreamEvent): void => {
        if (!activeStreams.has(streamId)) return;
        if (!ready) {
          queued.push(event);
          return;
        }
        deliver(event);
      };
      activeStreams.set(streamId, handler);
      const opened = await openServiceStream(extensionId, params.connectionId, streamId, params.request.path, headers, handler);
      if (!opened.ok) {
        activeStreams.delete(streamId);
        return bridgeError(request.id, opened.error.code, opened.error.message);
      }
      if (!activeStreams.has(streamId)) {
        void closeServiceStream(extensionId, streamId);
        return bridgeError(request.id, 'stream_not_found', 'The stream was closed.');
      }
      window.setTimeout(() => {
        if (!activeStreams.has(streamId)) return;
        ready = true;
        for (const event of queued.splice(0)) deliver(event);
      }, 0);
      return bridgeSuccess(request.id, streamId);
    }
    if (request.method === 'services.closeStream') {
      if (typeof params.streamId !== 'string' || !params.streamId) {
        return bridgeError(request.id, 'invalid_params', 'streamId is required.');
      }
      if (!activeStreams.has(params.streamId)) {
        return bridgeError(request.id, 'stream_not_found', 'Stream not found.');
      }
      activeStreams.delete(params.streamId);
      await closeServiceStream(info.id, params.streamId);
      return bridgeSuccess(request.id, null);
    }
    if (request.method === 'services.openSocket') {
      if (typeof params.connectionId !== 'string' || !params.connectionId) {
        return bridgeError(request.id, 'invalid_params', 'connectionId is required.');
      }
      if (!isRecord(params.request) || typeof params.request.path !== 'string') {
        return bridgeError(request.id, 'invalid_params', 'request.path is required.');
      }
      const headers = parseHeadersParam(params.request.headers);
      if (headers === null) {
        return bridgeError(request.id, 'invalid_headers', 'Headers must be a string map.');
      }
      const ownerFrame = iframe;
      if (!ownerFrame) {
        return bridgeError(request.id, 'socket_unavailable', 'The surface frame is not available.');
      }
      const extensionId = info.id;
      const socketId = nextSocketId();
      const queued: LocalServiceSocketEvent[] = [];
      let ready = false;
      const deliver = (event: LocalServiceSocketEvent): void => {
        if (!activeSockets.has(socketId)) return;
        if (disposed || iframe !== ownerFrame || !ownerFrame.isConnected) return;
        const payload: Record<string, unknown> = { socketId: event.socketId, type: event.type };
        if (event.data !== undefined) payload.data = event.data;
        if (event.code !== undefined) payload.code = event.code;
        if (event.reason !== undefined) payload.reason = event.reason;
        if (event.error) payload.error = { code: event.error.code, message: event.error.message };
        try {
          ownerFrame.contentWindow?.postMessage(bridgeEvent('services.socket', payload), '*');
        } catch {
          return;
        }
        if (event.type === 'error' || event.type === 'close') activeSockets.delete(socketId);
      };
      const handler = (event: LocalServiceSocketEvent): void => {
        if (!activeSockets.has(socketId)) return;
        if (!ready) {
          queued.push(event);
          return;
        }
        deliver(event);
      };
      activeSockets.set(socketId, handler);
      const opened = await openServiceSocket(
        extensionId,
        params.connectionId,
        socketId,
        params.request.path,
        headers,
        handler
      );
      if (!opened.ok) {
        activeSockets.delete(socketId);
        return bridgeError(request.id, opened.error.code, opened.error.message);
      }
      if (!activeSockets.has(socketId)) {
        void closeServiceSocket(extensionId, socketId);
        return bridgeError(request.id, 'socket_not_found', 'The socket was closed.');
      }
      window.setTimeout(() => {
        if (!activeSockets.has(socketId)) return;
        ready = true;
        for (const event of queued.splice(0)) deliver(event);
      }, 0);
      return bridgeSuccess(request.id, socketId);
    }
    if (request.method === 'services.sendSocket') {
      if (typeof params.socketId !== 'string' || !params.socketId) {
        return bridgeError(request.id, 'invalid_params', 'socketId is required.');
      }
      const payload = validateSocketSend(params.data, params.encoding);
      if (!payload.ok) {
        return bridgeError(request.id, payload.code, payload.message);
      }
      if (!activeSockets.has(params.socketId)) {
        return bridgeError(request.id, 'socket_not_found', 'Socket not found.');
      }
      const sent = await sendServiceSocket(info.id, params.socketId, payload.data, payload.encoding);
      if (!sent.ok) {
        return bridgeError(request.id, sent.error.code, sent.error.message);
      }
      return bridgeSuccess(request.id, null);
    }
    if (request.method === 'services.closeSocket') {
      if (typeof params.socketId !== 'string' || !params.socketId) {
        return bridgeError(request.id, 'invalid_params', 'socketId is required.');
      }
      if (!activeSockets.has(params.socketId)) {
        return bridgeError(request.id, 'socket_not_found', 'Socket not found.');
      }
      activeSockets.delete(params.socketId);
      const closed = await closeServiceSocket(info.id, params.socketId);
      if (!closed.ok) {
        return bridgeError(request.id, closed.error.code, closed.error.message);
      }
      return bridgeSuccess(request.id, null);
    }
    if (request.method === 'services.listManagedLaunchers') {
      const listed = await listManagedLaunchersForExtension(info.id);
      if (!listed.ok) {
        return bridgeError(request.id, 'service_unavailable', listed.error || 'Could not list managed launchers.');
      }
      return bridgeSuccess(request.id, listed.launchers);
    }
    if (request.method === 'services.requestManaged') {
      if (typeof params.service !== 'string' || !params.service) {
        return bridgeError(request.id, 'invalid_params', 'service is required.');
      }
      const started = await startManagedForExtension(info.id, info.name, params.service, tab.root ?? '');
      if (!started.ok) {
        return bridgeError(request.id, started.error.code, started.error.message);
      }
      return bridgeSuccess(request.id, started.connection.id);
    }

    return bridgeError(request.id, 'unknown_method', 'Unknown bridge method.');
  }

  function mountFrame(info: ExtensionInfo, url: string, signature: string): void {
    clearFrame();
    root.textContent = '';

    const frame = document.createElement('iframe');
    frame.className = 'extension-surface__frame';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('title', info.name || 'Extension surface');

    const loadingPanel = statusPanel({
      title: `Loading ${info.name}`,
      message: 'Starting the surface in its isolated frame.',
      loading: true
    });

    const handler = (event: MessageEvent): void => {
      if (disposed || iframe !== frame || event.source !== frame.contentWindow) return;
      const menuRequest = parseSurfaceMenuRequest(event.data);
      if (menuRequest) {
        openSurfaceMenu(frame, menuRequest);
        return;
      }
      const parsed = parseBridgeRequest(event.data);
      if (!parsed) return;
      const send = (payload: Record<string, unknown>): void => postToFrame(frame, payload);
      if (parsed.kind === 'error') {
        send(bridgeError(parsed.id, parsed.code, parsed.message));
        return;
      }
      void handleRequest(parsed.request).then(send);
    };

    const onLoad = (): void => {
      if (iframe !== frame) return;
      clearTimer();
      loadingPanel.remove();
    };
    const onError = (): void => {
      if (iframe !== frame) return;
      failFrame(info, signature, 'The surface file could not be loaded. Try reloading it, or check the extension folder.');
    };

    iframe = frame;
    messageHandler = handler;
    frameSignature = signature;
    window.addEventListener('message', handler);
    frame.addEventListener('load', onLoad);
    frame.addEventListener('error', onError);
    root.append(frame, loadingPanel);
    loadTimer = window.setTimeout(() => {
      if (iframe !== frame) return;
      failFrame(info, signature, 'The surface did not finish loading. Try reloading it, or check Settings → Extensions.');
    }, LOAD_TIMEOUT_MS);
    frame.src = url;
  }

  function update(force = false): void {
    if (disposed) return;
    const resolution = surfaceExtensionState(tab.extensionId);
    if (!resolution.usable || !resolution.info) {
      failedSignature = '';
      showUnavailable(resolution);
      return;
    }
    const info = resolution.info;
    const url = surfaceEntryUrl(info);
    if (!url) {
      showUnavailable({ info, state: 'error', usable: false });
      return;
    }
    const signature = `${info.id}|${info.version}|${info.entry}|${url}`;
    if (!force && failedSignature === signature) return;
    if (!force && iframe && frameSignature === signature) return;
    failedSignature = '';
    mountFrame(info, url, signature);
  }

  function reload(): void {
    if (disposed) return;
    failedSignature = '';
    clearFrame();
    update(true);
  }

  function sendFrameCommand(command: Record<string, unknown>): void {
    postToFrame(iframe, bridgeEvent('surface.command', command));
  }

  function openSurfaceMenu(frame: HTMLIFrameElement, request: SurfaceMenuRequest): void {
    const rect = frame.getBoundingClientRect();
    const currentGroups = workspace.activeGroups();
    const groupId = root.closest<HTMLElement>('.group')?.dataset.group ?? '';
    const canManageTab = Boolean(currentGroups && groupId);
    const split = (dir: 'row' | 'column'): void => {
      if (!currentGroups || !groupId) return;
      currentGroups.split(groupId, dir, false);
      currentGroups.openTab(null, {
        type: 'terminal',
        cwd: tab.cwd ?? '',
        root: tab.root ?? ''
      });
    };
    const closeTab = (): void => {
      if (currentGroups && groupId) void currentGroups.closeTab(groupId, tab.id);
    };
    const clipItems: ContextMenuItem[] = [
      {
        label: 'Copy',
        icon: 'i-copy',
        disabled: request.selection.length === 0,
        run: () => { void copyText(request.selection); }
      },
      {
        label: 'Paste',
        icon: 'i-clipboard',
        disabled: !request.editable,
        run: () => {
          void readClipboardText()
            .then((text) => {
              if (!text) return;
              sendFrameCommand({ command: 'paste', text });
            })
            .catch(() => showToast('Could not read the clipboard'));
        }
      },
      {
        label: 'Select all',
        icon: 'i-text-select',
        run: () => { sendFrameCommand({ command: 'selectAll' }); }
      }
    ];
    showMenuAt(rect.left + request.x, rect.top + request.y, [
      clipItems,
      [
        { label: 'Split right', icon: 'i-split', disabled: !canManageTab, run: () => split('row') },
        { label: 'Split down', icon: 'i-split-down', disabled: !canManageTab, run: () => split('column') }
      ],
      [
        { label: 'Reload surface', icon: 'i-refresh', run: reload },
        { label: 'Close tab', icon: 'i-x', danger: true, disabled: !canManageTab, run: closeTab }
      ]
    ], { footer: tab.root ?? tab.title ?? '' });
  }

  function onExtensionsChange(): void {
    update();
  }

  function onThemeChange(): void {
    postToFrame(iframe, bridgeEvent('theme.changed', currentSurfaceTheme()));
  }

  window.addEventListener('monolith:extensionschange', onExtensionsChange);
  window.addEventListener('monolith:themechange', onThemeChange);
  window.addEventListener('monolith:fontchange', onThemeChange);

  const surface: SurfaceInstance = {
    node: root,
    focus(): void {
      if (iframe) {
        iframe.focus();
        try {
          iframe.contentWindow?.focus();
        } catch {
          return;
        }
        return;
      }
      root.querySelector<HTMLElement>('button')?.focus();
    },
    fit(): void {},
    reload,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      window.removeEventListener('monolith:extensionschange', onExtensionsChange);
      window.removeEventListener('monolith:themechange', onThemeChange);
      window.removeEventListener('monolith:fontchange', onThemeChange);
      clearFrame();
      root.remove();
    }
  };

  root.dataset.extensionId = tab.extensionId ?? '';
  update(true);
  return surface;
}

export function installExtensionSurfaces(): void {
  if (installed) return;
  installed = true;
  surfaces.register('extension', {
    icon: 'i-extensions',
    title: (tab) => {
      const resolution = surfaceExtensionState(tab.extensionId);
      return tab.title?.trim() || resolution.info?.name?.trim() || tab.extensionId || 'Extension';
    },
    create: (tab, host) => {
      const surface = createExtensionSurface(tab);
      host.appendChild(surface.node);
      return surface;
    },
    serialize: (tab) => {
      if (!tab.extensionId) return null;
      return { extensionId: tab.extensionId, title: tab.title ?? '' };
    }
  });
}
