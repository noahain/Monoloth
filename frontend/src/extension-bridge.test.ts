import { describe, expect, it } from 'vitest';
import {
  allowsBridgeMethod,
  bridgeError,
  bridgeEvent,
  bridgeSuccess,
  extensionAssetUrl,
  MAX_BRIDGE_MESSAGE_CHARS,
  MAX_CLIPBOARD_TEXT_CHARS,
  MAX_EXTERNAL_URL_CHARS,
  MAX_SOCKET_MESSAGE_BYTES,
  parseBridgeRequest,
  requiredPermission,
  sanitizeSurfaceTitle,
  validClipboardText,
  validExternalUrl,
  validateSocketSend,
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
      params: { key: 'note', value: 'x'.repeat(MAX_BRIDGE_MESSAGE_CHARS) }
    })).toMatchObject({ kind: 'error', code: 'payload_too_large' });
    expect(parseBridgeRequest({
      v: 1,
      id: 10,
      method: 'storage.set',
      params: { key: 'note', value: 'x'.repeat(MAX_BRIDGE_MESSAGE_CHARS - 1000) }
    })).toMatchObject({ kind: 'request', request: { method: 'storage.set' } });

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
    expect(requiredPermission('services.stopManaged')).toBe('launch-service');
    expect(allowsBridgeMethod({ permissions: ['launch-service'] }, 'services.stopManaged')).toBe(true);
    expect(allowsBridgeMethod({ permissions: ['local-service'] }, 'services.stopManaged')).toBe(false);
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

  it('gates host actions with their own permissions', () => {
    expect(parseBridgeRequest({
      v: 1,
      id: 11,
      method: 'host.openExternal',
      params: { url: 'https://opencode.ai' }
    })).toMatchObject({ kind: 'request', request: { method: 'host.openExternal' } });
    expect(parseBridgeRequest({
      v: 1,
      id: 12,
      method: 'clipboard.writeText',
      params: { text: 'hi' }
    })).toMatchObject({ kind: 'request', request: { method: 'clipboard.writeText' } });
    expect(requiredPermission('host.openExternal')).toBe('open-external');
    expect(requiredPermission('clipboard.writeText')).toBe('clipboard');
    expect(allowsBridgeMethod({ permissions: ['open-external'] }, 'host.openExternal')).toBe(true);
    expect(allowsBridgeMethod({ permissions: ['open-external'] }, 'clipboard.writeText')).toBe(false);
    expect(allowsBridgeMethod({ permissions: ['clipboard'] }, 'clipboard.writeText')).toBe(true);
    expect(allowsBridgeMethod({ permissions: [] }, 'host.openExternal')).toBe(false);
  });

  it('validates external URLs for host opening', () => {
    for (const url of ['https://opencode.ai/docs', 'http://127.0.0.1:4096', 'mailto:a@b.com']) {
      expect(validExternalUrl(url)).toBe(url);
    }
    for (const url of [
      'javascript:alert(1)',
      'file:///C:/x',
      'ftp://x',
      '/relative',
      '',
      'a'.repeat(MAX_EXTERNAL_URL_CHARS + 1),
      42,
      null
    ]) {
      expect(validExternalUrl(url)).toBeNull();
    }
  });

  it('validates clipboard text size', () => {
    expect(validClipboardText('')).toBe('');
    expect(validClipboardText('x'.repeat(MAX_CLIPBOARD_TEXT_CHARS))).toHaveLength(MAX_CLIPBOARD_TEXT_CHARS);
    expect(validClipboardText('x'.repeat(MAX_CLIPBOARD_TEXT_CHARS + 1))).toBeNull();
    expect(validClipboardText(42)).toBeNull();
    expect(validClipboardText(null)).toBeNull();
  });

  it('gates socket methods with the local-websocket permission', () => {
    for (const method of ['services.openSocket', 'services.sendSocket', 'services.closeSocket'] as const) {
      expect(parseBridgeRequest({ v: 1, id: method, method, params: {} }))
        .toMatchObject({ kind: 'request', request: { method } });
      expect(requiredPermission(method)).toBe('local-websocket');
      expect(allowsBridgeMethod({ permissions: ['local-websocket'] }, method)).toBe(true);
      expect(allowsBridgeMethod({ permissions: ['local-service'] }, method)).toBe(false);
    }
  });

  it('validates socket send payloads and size limits', () => {
    expect(validateSocketSend('hello', undefined))
      .toEqual({ ok: true, data: 'hello', encoding: 'text' });
    expect(validateSocketSend('aGk=', 'base64'))
      .toEqual({ ok: true, data: 'aGk=', encoding: 'base64' });
    for (const [data, encoding] of [
      [42, undefined],
      ['hello', 'hex'],
      ['not base64!', 'base64'],
      ['abc', 'base64']
    ] as const) {
      expect(validateSocketSend(data, encoding)).toMatchObject({ ok: false, code: 'invalid_params' });
    }
    expect(validateSocketSend('x'.repeat(MAX_SOCKET_MESSAGE_BYTES + 1), undefined))
      .toMatchObject({ ok: false, code: 'socket_message_too_large' });
    const oversizedBase64 = 'A'.repeat(Math.ceil((MAX_SOCKET_MESSAGE_BYTES + 1) / 3) * 4);
    expect(validateSocketSend(oversizedBase64, 'base64'))
      .toMatchObject({ ok: false, code: 'socket_message_too_large' });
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
