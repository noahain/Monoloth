import { describe, expect, it } from 'vitest';
import { agentChoices, defaultAgentCommand, defaultAgentKey } from './agents';

const settings = {
  default: 'My Agent',
  custom: [{ name: 'My Agent', command: 'my-agent --fast' }],
  pickOnNewTab: true
};

describe('agent choices', () => {
  it('lists the four built-ins before custom agents', () => {
    const choices = agentChoices(settings);

    expect(choices.slice(0, 4).map((choice) => choice.command))
      .toEqual(['claude', 'codex', 'opencode', 'cursor-agent']);
    expect(choices[4]).toMatchObject({
      id: 'My Agent',
      label: 'My Agent',
      command: 'my-agent --fast',
      builtin: false
    });
  });

  it('resolves a custom default to its command', () => {
    expect(defaultAgentKey(settings)).toBe('My Agent');
    expect(defaultAgentCommand(settings)).toBe('my-agent --fast');
  });

  it('falls back to opencode when no default is stored', () => {
    expect(defaultAgentKey({})).toBe('opencode');
    expect(defaultAgentCommand({ default: 'claude' })).toBe('claude');
  });
});
