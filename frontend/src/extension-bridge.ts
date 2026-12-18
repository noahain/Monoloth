import type { ExtensionInfo } from './tauri-bridge';

export const BRIDGE_VERSION = 1;
export const MAX_BRIDGE_MESSAGE_CHARS = 3_000_000;
export const MAX_SURFACE_TITLE_CHARS = 80;

export type BridgeId = string | number;

const METHODS = [
  'storage.get',
  'storage.set',
  'storage.remove',
  'workspace.get',
  'theme.get',
  'surface.setTitle',
  'services.requestConnection',
  'services.listConnections',
  'services.removeConnection',
  'services.request',
  'services.openStream',
  'services.closeStream',
  'services.listManagedLaunchers',
  'services.requestManaged'
] as const;

export type BridgeMethod = (typeof METHODS)[number];

export type BridgeErrorCode =
  | 'unsupported_version'
  | 'invalid_request'
  | 'invalid_params'
  | 'unknown_method'
  | 'permission_denied'
  | 'payload_too_large'
  | 'extension_unavailable'
  | 'storage_unavailable'
  | 'quota_exceeded'
  | 'connection_cancelled'
  | 'connection_not_found'
  | 'credentials_required'
  | 'invalid_method'
  | 'invalid_path'
  | 'invalid_headers'
  | 'request_too_large'
  | 'upstream_unreachable'
  | 'upstream_timeout'
  | 'upstream_unauthorized'
  | 'upstream_error'
  | 'redirect_rejected'
  | 'response_too_large'
  | 'stream_limit'
  | 'stream_not_found'
  | 'stream_unavailable'
  | 'stream_event_too_large'
  | 'service_unavailable'
  | 'launch_service_unsupported'
  | 'launch_cancelled'
  | 'launch_failed';

const METHOD_SET = new Set<string>(METHODS);

export interface BridgeRequest {
  id: BridgeId;
  method: BridgeMethod;
  params: Record<string, unknown>;
}

export type ParsedBridgeRequest =
  | { kind: 'request'; request: BridgeRequest }
  | { kind: 'error'; id: BridgeId; code: BridgeErrorCode; message: string };

export interface WorkspaceContext {
  name: string;
  root: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseId(raw: unknown): BridgeId | null {
  if (typeof raw === 'string') {
    return raw.length > 0 && raw.length <= 64 ? raw : null;
  }
  if (typeof raw === 'number' && Number.isSafeInteger(raw)) return raw;
  return null;
}

export function parseBridgeRequest(raw: unknown): ParsedBridgeRequest | null {
  if (!isRecord(raw)) return null;
  const id = parseId(raw.id);
  if (id === null) return null;
  if ('ok' in raw || 'event' in raw) return null;

  if (raw.v !== BRIDGE_VERSION) {
    return {
      kind: 'error',
      id,
      code: 'unsupported_version',
      message: 'Unsupported bridge version.'
    };
  }

  let encoded = '';
  try {
    encoded = JSON.stringify(raw) ?? '';
  } catch {
    return { kind: 'error', id, code: 'invalid_params', message: 'Message must be JSON-serializable.' };
  }
  if (encoded.length > MAX_BRIDGE_MESSAGE_CHARS) {
    return { kind: 'error', id, code: 'payload_too_large', message: 'Message exceeds the bridge size limit.' };
  }

  if (typeof raw.method !== 'string' || !raw.method) {
    return { kind: 'error', id, code: 'invalid_request', message: 'Request method is required.' };
  }
  if (!METHOD_SET.has(raw.method)) {
    return { kind: 'error', id, code: 'unknown_method', message: 'Unknown bridge method.' };
  }
  const params = raw.params === undefined ? {} : raw.params;
  if (!isRecord(params)) {
    return { kind: 'error', id, code: 'invalid_params', message: 'Request params must be an object.' };
  }

  return {
    kind: 'request',
    request: { id, method: raw.method as BridgeMethod, params }
  };
}

export function bridgeSuccess(id: BridgeId, result: unknown = null): Record<string, unknown> {
  return { v: BRIDGE_VERSION, id, ok: true, result: result ?? null };
}

export function bridgeError(id: BridgeId, code: string, message: string): Record<string, unknown> {
  return { v: BRIDGE_VERSION, id, ok: false, error: { code, message } };
}

export function bridgeEvent(event: string, data: unknown): Record<string, unknown> {
  return { v: BRIDGE_VERSION, event, data: data ?? null };
}

export function requiredPermission(method: BridgeMethod): string | null {
  if (method.startsWith('storage.')) return 'storage';
  if (method === 'services.requestManaged' || method === 'services.listManagedLaunchers') return 'launch-service';
  if (method.startsWith('services.')) return 'local-service';
  if (method === 'workspace.get') return 'workspace:read';
  return null;
}

export function allowsBridgeMethod(
  info: Pick<ExtensionInfo, 'permissions'>,
  method: BridgeMethod
): boolean {
  const permission = requiredPermission(method);
  return !permission || info.permissions.includes(permission);
}

export function sanitizeSurfaceTitle(raw: unknown, fallback: string): string {
  const clean = (value: string): string => value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const fallbackTitle = Array.from(clean(fallback)).slice(0, MAX_SURFACE_TITLE_CHARS).join('').trim()
    || 'Extension';
  if (typeof raw !== 'string') return fallbackTitle;
  return Array.from(clean(raw)).slice(0, MAX_SURFACE_TITLE_CHARS).join('').trim() || fallbackTitle;
}

export function workspaceContextFromRoot(root: unknown): WorkspaceContext | null {
  if (typeof root !== 'string') return null;
  const trimmed = root.trim();
  if (!trimmed) return null;
  const withoutTrailing = trimmed.replace(/[\\/]+$/, '');
  const parts = withoutTrailing.split(/[\\/]+/).filter(Boolean);
  const name = parts[parts.length - 1] || withoutTrailing || trimmed;
  return { name, root: trimmed };
}

export function extensionAssetUrl(assetBase: string, path: string, version?: string): string {
  const base = assetBase.endsWith('/') ? assetBase : `${assetBase}/`;
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  const query = version ? `?v=${encodeURIComponent(version)}` : '';
  return `${base}${encoded}${query}`;
}
