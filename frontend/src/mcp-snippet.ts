import type { McpSettings } from './tauri-bridge';

export const MCP_SETTING_FIELDS: ReadonlyArray<{ id: string; key: keyof McpSettings }> = [
  { id: 'mcp-enabled', key: 'enabled' },
  { id: 'mcp-allow-terminal', key: 'allowTerminalWrite' },
  { id: 'mcp-allow-browser', key: 'allowBrowserControl' },
  { id: 'mcp-allow-tasks', key: 'allowTasksWrite' }
];

export interface McpSnippet {
  id: 'claude' | 'codex' | 'opencode';
  label: string;
  text: string;
}

export function normalizeMcpSettings(raw: unknown): McpSettings {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return {
    enabled: value.enabled === true,
    allowTerminalWrite: value.allowTerminalWrite === true,
    allowBrowserControl: value.allowBrowserControl === true,
    allowTasksWrite: value.allowTasksWrite === true
  };
}

function tomlString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function formatMcpSnippets(executablePath: string): McpSnippet[] {
  const claude = JSON.stringify({
    mcpServers: {
      monoloth: {
        command: executablePath,
        args: ['mcp']
      }
    }
  }, null, 2);
  const codex = `[mcp_servers.monoloth]\ncommand = ${tomlString(executablePath)}\nargs = ["mcp"]\n`;
  const opencode = JSON.stringify({
    mcp: {
      servers: {
        monoloth: {
          type: 'local',
          command: [executablePath, 'mcp']
        }
      }
    }
  }, null, 2);
  return [
    { id: 'claude', label: 'Claude Code (.mcp.json)', text: claude },
    { id: 'codex', label: 'Codex (config.toml)', text: codex },
    { id: 'opencode', label: 'OpenCode (opencode.json)', text: opencode }
  ];
}
