import { describe, expect, it } from 'vitest';
import {
  allowsBridgeMethod,
  bridgeError,
  bridgeEvent,
  bridgeSuccess,
  extensionAssetUrl,
  parseBridgeRequest,
  requiredPermission,
  sanitizeSurfaceTitle,
  workspaceContextFromRoot
} from './extension-bridge';

describe('extension bridge protocol', () => {
  it('parses a valid v1 request and fills missing params', () => {
    expect(parseBridgeRequest({ v: 1, id: 7, method: 'theme.get' })).toEqual({
      kind: 'request',
      request: { id: 7, method: 'theme.get', params: {} }
    });
    expect(parseBridgeRequest({ v: 1, id: 'note-1', method: 'storage.get', params: { key: 'note' } }))
      .toMatchObject({ kind: 'request', request: { method: 'storage.get', params: { key: 'note' } } });
  });

  it('ignores non-envelopes and messages without a usable id', () => {
    expect(parseBridgeRequest(null)).toBeNull();
    expect(parseBridgeRequest('hello')).toBeNull();
    expect(parseBridgeRequest({ v: 1, method: 'theme.get' })).toBeNull();
    expect(parseBridgeRequest({ v: 1, id: '', method: 'theme.get' })).toBeNull();
    expect(parseBridgeRequest({ v: 1, id: 1.5, method: 'theme.get' })).toBeNull();
    expect(parseBridgeRequest({ v: 1, id: 1, ok: true })).toBeNull();
    expect(parseBridgeRequest({ v: 1, id: 1, event: 'theme.changed' })).toBeNull();
  });

  it('rejects wrong versions, unknown methods, bad params, and oversized payloads', () => {
    expect(parseBridgeRequest({ v: 2, id: 1, method: 'theme.get' })).toEqual({
      kind: 'error',
      id: 1,
      code: 'unsupported_version',
      message: 'Unsupported bridge version.'
    });
    expect(parseBridgeRequest({ v: 1, id: 2, method: 'storage.clear' })).toMatchObject({
      kind: 'error',
      code: 'unknown_method'
    });
    expect(parseBridgeRequest({ v: 1, id: 6, method: 'services.request', params: { connectionId: 'c1' } }))
      .toMatchObject({ kind: 'request', request: { method: 'services.request' } });
    expect(parseBridgeRequest({ v: 1, id: 8, method: 'services.requestManaged', params: { service: 'opencode' } }))
      .toMatchObject({ kind: 'request', request: { method: 'services.requestManaged' } });
    expect(parseBridgeRequest({ v: 1, id: 9, method: 'services.listManagedLaunchers' }))
      .toMatchObject({ kind: 'request', request: { method: 'services.listManagedLaunchers', params: {} } });
    expect(parseBridgeRequest({ v: 1, id: 3, method: 'storage.set', params: [] })).toMatchObject({
      kind: 'error',
      code: 'invalid_params'
    });
    expect(parseBridgeRequest({
      v: 1,
      id: 4,
      method: 'storage.set',
      params: { key: 'note', value: 'x'.repeat(3_000_001) }
    })).toMatchObject({ kind: 'error', code: 'payload_too_large' });

    const cyclic: Record<string, unknown> = { v: 1, id: 5, method: 'theme.get' };
    cyclic.params = cyclic;
    expect(parseBridgeRequest(cyclic)).toMatchObject({ kind: 'error', code: 'invalid_params' });
  });

  it('builds response and event envelopes', () => {
    expect(bridgeSuccess('a', undefined)).toEqual({ v: 1, id: 'a', ok: true, result: null });
    expect(bridgeError(9, 'permission_denied', 'Nope')).toEqual({
      v: 1,
      id: 9,
      ok: false,
      error: { code: 'permission_denied', message: 'Nope' }
    });
    expect(bridgeEvent('theme.changed', { ink: '#fff' })).toEqual({
      v: 1,
      event: 'theme.changed',
      data: { ink: '#fff' }
    });
  });

  it('maps methods to manifest permissions', () => {
    expect(requiredPermission('storage.get')).toBe('storage');
    expect(requiredPermission('workspace.get')).toBe('workspace:read');
    expect(requiredPermission('theme.get')).toBeNull();
    expect(requiredPermission('surface.setTitle')).toBeNull();
    expect(requiredPermission('services.request')).toBe('local-service');
    expect(requiredPermission('services.openStream')).toBe('local-service');
    expect(requiredPermission('services.listManagedLaunchers')).toBe('launch-service');
    expect(requiredPermission('services.requestManaged')).toBe('launch-service');
    expect(allowsBridgeMethod({ permissions: ['storage'] }, 'storage.set')).toBe(true);
    expect(allowsBridgeMethod({ permissions: ['storage'] }, 'workspace.get')).toBe(false);
    expect(allowsBridgeMethod({ permissions: [] }, 'theme.get')).toBe(true);
    expect(allowsBridgeMethod({ permissions: ['local-service'] }, 'services.request')).toBe(true);
    expect(allowsBridgeMethod({ permissions: [] }, 'services.request')).toBe(false);
    expect(allowsBridgeMethod({ permissions: ['launch-service'] }, 'services.requestManaged')).toBe(true);
    expect(allowsBridgeMethod({ permissions: ['launch-service'] }, 'services.listManagedLaunchers')).toBe(true);
    expect(allowsBridgeMethod({ permissions: ['local-service'] }, 'services.requestManaged')).toBe(false);
    expect(allowsBridgeMethod({ permissions: ['local-service'] }, 'services.listManagedLaunchers')).toBe(false);
  });

  it('sanitizes titles and falls back for empty values', () => {
    expect(sanitizeSurfaceTitle('  Notes\n\tfor  today  ', 'Fallback')).toBe('Notes for today');
    expect(sanitizeSurfaceTitle('', '  Field   Notes ')).toBe('Field Notes');
    expect(sanitizeSurfaceTitle('   ', '')).toBe('Extension');
    expect(sanitizeSurfaceTitle('a'.repeat(120), 'Fallback')).toHaveLength(80);
    expect(sanitizeSurfaceTitle(42, 'Fallback')).toBe('Fallback');
  });

  it('derives a workspace context from Windows and POSIX roots', () => {
    expect(workspaceContextFromRoot('F:\\Coding Projects\\Monolith\\')).toEqual({
      name: 'Monolith',
      root: 'F:\\Coding Projects\\Monolith\\'
    });
    expect(workspaceContextFromRoot('/home/noah/project/')).toEqual({
      name: 'project',
      root: '/home/noah/project/'
    });
    expect(workspaceContextFromRoot('C:\\')).toEqual({ name: 'C:', root: 'C:\\' });
    expect(workspaceContextFromRoot('')).toBeNull();
    expect(workspaceContextFromRoot(undefined)).toBeNull();
  });

  it('builds encoded extension asset URLs', () => {
    expect(extensionAssetUrl('http://monoloth-ext.localhost/demo.field-notes/', 'assets/bg image.png', '1.0.0'))
      .toBe('http://monoloth-ext.localhost/demo.field-notes/assets/bg%20image.png?v=1.0.0');
    expect(extensionAssetUrl('monoloth-ext://localhost/demo.field-notes', 'index.html'))
      .toBe('monoloth-ext://localhost/demo.field-notes/index.html');
  });
});
