import { describe, expect, it } from 'vitest';
import { formatMcpSnippets, normalizeMcpSettings } from './mcp-snippet';

describe('normalizeMcpSettings', () => {
  it('defaults every switch to false for missing or invalid input', () => {
    expect(normalizeMcpSettings(null)).toEqual({
      enabled: false,
      allowTerminalWrite: false,
      allowBrowserControl: false,
      allowTasksWrite: false,
      allowWhiteboardWrite: false,
      allowGitDiffOpen: false,
      allowAgentTabs: false,
      allowFileTabs: false,
      allowExtensionTabs: false
    });
    expect(normalizeMcpSettings({ enabled: true, allowTerminalWrite: 'yes', allowBrowserControl: true })).toEqual({
      enabled: true,
      allowTerminalWrite: false,
      allowBrowserControl: true,
      allowTasksWrite: false,
      allowWhiteboardWrite: false,
      allowGitDiffOpen: false,
      allowAgentTabs: false,
      allowFileTabs: false,
      allowExtensionTabs: false
    });
  });
});

describe('formatMcpSnippets', () => {
  const exe = 'C:\\Program Files\\Monoloth\\Monoloth.exe';

  it('formats Claude Code and OpenCode as parseable JSON with executable and mcp arg', () => {
    const snippets = formatMcpSnippets(exe);
    const claude = snippets.find((entry) => entry.id === 'claude');
    const opencode = snippets.find((entry) => entry.id === 'opencode');
    expect(claude).toBeDefined();
    expect(opencode).toBeDefined();
    const claudeJson = JSON.parse(claude!.text) as { mcpServers: { monoloth: { command: string; args: string[] } } };
    expect(claudeJson.mcpServers.monoloth.command).toBe(exe);
    expect(claudeJson.mcpServers.monoloth.args).toEqual(['mcp']);
    const openJson = JSON.parse(opencode!.text) as { mcp: { servers: { monoloth: { type: string; command: string[] } } } };
    expect(openJson.mcp.servers.monoloth).toEqual({ type: 'local', command: [exe, 'mcp'] });
  });

  it('formats Codex TOML with escaped executable path', () => {
    const codex = formatMcpSnippets(exe).find((entry) => entry.id === 'codex');
    expect(codex?.text).toContain('[mcp_servers.monoloth]');
    expect(codex?.text).toContain('command = "C:\\\\Program Files\\\\Monoloth\\\\Monoloth.exe"');
    expect(codex?.text).toContain('args = ["mcp"]');
  });

  it('never includes a token or auth secret', () => {
    for (const snippet of formatMcpSnippets(exe)) {
      expect(snippet.text.toLowerCase()).not.toContain('token');
      expect(snippet.text.toLowerCase()).not.toContain('"auth"');
    }
  });
});
