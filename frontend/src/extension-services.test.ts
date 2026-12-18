import { describe, expect, it } from 'vitest';
import {
  authModeLabel,
  credentialStorageLabel,
  sanitizeConnectionPrefill
} from './extension-services';

describe('extension connection helpers', () => {
  it('keeps only non-secret prefill fields from a surface request', () => {
    expect(sanitizeConnectionPrefill({
      label: '  OpenCode  ',
      baseUrl: ' http://127.0.0.1:4096 ',
      authMode: 'basic',
      username: ' opencode ',
      password: 'should-not-pass',
      token: 'should-not-pass',
      extensionId: 'other.extension'
    })).toEqual({
      label: 'OpenCode',
      baseUrl: 'http://127.0.0.1:4096',
      authMode: 'basic',
      username: 'opencode'
    });
    expect(sanitizeConnectionPrefill({
      label: '',
      baseUrl: 12,
      authMode: 'digest',
      username: null
    })).toEqual({});
    expect(sanitizeConnectionPrefill(null)).toEqual({});
    expect(sanitizeConnectionPrefill(['basic'])).toEqual({});
  });

  it('truncates oversized prefill text', () => {
    const prefill = sanitizeConnectionPrefill({
      label: 'a'.repeat(100),
      baseUrl: 'b'.repeat(600),
      username: 'c'.repeat(150)
    });
    expect(prefill.label).toHaveLength(80);
    expect(prefill.baseUrl).toHaveLength(512);
    expect(prefill.username).toHaveLength(128);
  });

  it('labels auth modes and credential storage in plain language', () => {
    expect(authModeLabel('none')).toBe('None');
    expect(authModeLabel('basic')).toBe('Basic');
    expect(authModeLabel('bearer')).toBe('Bearer token');
    expect(authModeLabel('other')).toBe('None');
    expect(credentialStorageLabel({ authMode: 'none', sessionOnly: false })).toBe('No credentials');
    expect(credentialStorageLabel({ authMode: 'basic', sessionOnly: false }))
      .toBe('Stored in the system credential store');
    expect(credentialStorageLabel({ authMode: 'bearer', sessionOnly: true }))
      .toBe('Session only, re-enter after restart');
  });
});
