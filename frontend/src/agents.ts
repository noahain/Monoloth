export interface AgentChoice {
  id: string;
  label: string;
  command: string;
  icon: string;
  mark: boolean;
}

export const BUILTIN_AGENTS: AgentChoice[] = [
  { id: 'claude', label: 'Claude Code', command: 'claude', icon: 'i-agent-claude', mark: true },
  { id: 'codex', label: 'Codex', command: 'codex', icon: 'i-agent-codex', mark: true },
  { id: 'opencode', label: 'OpenCode', command: 'opencode', icon: 'i-agent-opencode', mark: true },
  { id: 'cursor-agent', label: 'Cursor', command: 'cursor-agent', icon: 'i-agent-cursor', mark: true }
];

export function agentChoices(
  settings: Window['__monolithAgentSettings'] = window.__monolithAgentSettings
): AgentChoice[] {
  const custom = settings?.custom ?? [];
  return [
    ...BUILTIN_AGENTS,
    ...custom.map((entry) => ({
      id: entry.name,
      label: entry.name,
      command: entry.command,
      icon: 'i-agents',
      mark: false
    }))
  ];
}

export function agentPickerChoices(
  settings: Window['__monolithAgentSettings'] = window.__monolithAgentSettings
): AgentChoice[] {
  const choices = agentChoices(settings);
  const key = defaultAgentKey(settings);
  if (!choices.some((choice) => choice.id === key)) {
    choices.push({ id: key, label: key, command: key, icon: 'i-agents', mark: false });
  }
  return choices;
}

export function defaultAgentKey(
  settings: Window['__monolithAgentSettings'] = window.__monolithAgentSettings
): string {
  return settings?.default || 'opencode';
}

export function defaultAgentCommand(
  settings: Window['__monolithAgentSettings'] = window.__monolithAgentSettings
): string {
  const key = defaultAgentKey(settings);
  return agentChoices(settings).find((choice) => choice.id === key)?.command ?? key;
}

export function agentMeta(
  command: string | null | undefined,
  settings: Window['__monolithAgentSettings'] = window.__monolithAgentSettings
): AgentChoice | null {
  return agentChoices(settings).find((choice) => choice.command === command) ?? null;
}

export function agentLabel(
  command: string,
  settings: Window['__monolithAgentSettings'] = window.__monolithAgentSettings
): string {
  return agentMeta(command, settings)?.label ?? 'Agent';
}

export async function setDefaultAgent(id: string): Promise<void> {
  const settings = window.__monolithAgentSettings;
  const next = {
    default: id,
    custom: settings?.custom ?? [],
    pickOnNewTab: settings?.pickOnNewTab !== false,
    webgl: settings?.webgl !== false
  };
  window.__monolithAgentSettings = next;
  window.dispatchEvent(new CustomEvent('monolith:agentschange'));
  if (window.monolithApi) await window.monolithApi.set_config('agent', next);
}
