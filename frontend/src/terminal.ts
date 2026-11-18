import { showChoice } from './dialog';
import { surfaces, type SurfaceDefinition, type SurfaceInstance, type SurfaceTab } from './surfaces';
import { show as showToast } from './toast';

interface XTermLike {
  write(data: string): void;
  writeln(data: string): void;
  focus(): void;
  dispose(): void;
}

interface TerminalRefs {
  term: XTermLike;
  fitAddon: { fit(): void } | null;
}

interface TerminalViewOptions {
  terminalDiv: HTMLElement;
  sessionId: string;
  dir: string;
  fontSize: number;
  scrollback?: number;
  theme: Record<string, string>;
  startLabel: string;
  startPty(cols: number, rows: number): Promise<unknown>;
  onTermCreated(refs: TerminalRefs): void;
  onPtyResult(result: { success?: boolean }): void;
  onPtyError(error: unknown): void;
  abortCheck(): boolean;
}

declare global {
  interface Window {
    MonolithTerminalView?: {
      create(options: TerminalViewOptions): Promise<TerminalRefs | null>;
    };
  }
}

interface SessionState {
  refs: TerminalRefs | null;
  disposed: boolean;
  pty: boolean;
  epoch: number;
}

const sessions = new Map<string, SessionState>();
const generations = new Map<string, number>();

let shellPreference: Promise<string> | null = null;

function preferredShell(): Promise<string> {
  shellPreference ??= window.monolithApi.get_config('panelShell')
    .then((value) => (typeof value === 'string' && value.trim() ? value : 'cmd'))
    .catch(() => 'cmd');
  return shellPreference;
}

function shellFor(tab: SurfaceTab): Promise<string | null> {
  if (tab.type !== 'terminal') return Promise.resolve(null);
  if (tab.shell) return Promise.resolve(tab.shell);
  const configured = window.__monolithTerminalSettings?.shell;
  if (configured) return Promise.resolve(configured);
  return preferredShell();
}

function node(tag: string, className: string): HTMLElement {
  const element = document.createElement(tag);
  element.className = className;
  return element;
}

function resolvedColor(name: string, fallback: string): string {
  const probe = document.createElement('span');
  probe.style.color = `var(${name})`;
  document.body.appendChild(probe);
  const value = window.getComputedStyle(probe).color;
  probe.remove();
  return value || fallback;
}

function terminalTheme(): Record<string, string> {
  return {
    background: 'rgba(0, 0, 0, 0)',
    foreground: resolvedColor('--fg-body', '#d8d5d1'),
    cursor: resolvedColor('--accent', '#8b86a3'),
    selectionBackground: 'rgba(116, 110, 135, 0.35)'
  };
}

function errorLine(term: XTermLike | null | undefined, message: string): void {
  if (!term) return;
  term.writeln('');
  term.writeln(`\x1b[31m${message}\x1b[0m`);
}

function resolveCwd(tab: SurfaceTab): Promise<string> {
  const home = navigator.userAgent.includes('Windows') ? '%USERPROFILE%' : '~';
  const fallback = tab.root || home;
  const cwd = tab.cwd;
  if (!cwd) {
    return window.monolithApi.get_last_directory()
      .then((result) => result.path || fallback)
      .catch(() => fallback);
  }

  return window.monolithApi.get_path_info(cwd).then((info) => {
    if (info.exists) return cwd;
    return fallback;
  }).catch(() => fallback);
}

function create(tab: SurfaceTab, host: HTMLElement): SurfaceInstance {
  const root = node('div', 'surface');
  root.dataset.surface = tab.type;

  const terminalDiv = node('div', 'surface__terminal');
  root.appendChild(terminalDiv);
  host.appendChild(root);

  const sessionId = tab.sessionId ?? tab.id;
  const state: SessionState = { refs: null, disposed: false, pty: false, epoch: 0 };
  sessions.set(sessionId, state);

  const surface: SurfaceInstance = {
    node: root,
    focus(): void {
      state.refs?.term.focus();
    },
    write(data: string): void {
      state.refs?.term.write(data);
    },
    fit(): void {
      if (!state.refs?.fitAddon) return;
      if (!terminalDiv.clientWidth || !terminalDiv.clientHeight) return;
      try {
        state.refs.fitAddon.fit();
      } catch {
        /* xterm can throw while the pane is hidden */
      }
    },
    reload(): void {
      if (state.disposed) return;
      if (state.pty) void window.monolithApi.terminate_terminal(sessionId).catch(() => {});
      state.refs?.term.dispose();
      state.refs = null;
      state.pty = false;
      terminalDiv.textContent = '';
      start();
    },
    dispose(): void {
      state.disposed = true;
      state.epoch += 1;
      observer?.disconnect();
      sessions.delete(sessionId);
      if (state.pty) void window.monolithApi.terminate_terminal(sessionId).catch(() => {});
      state.refs?.term.dispose();
      root.remove();
    },
    isBusy(): boolean {
      return tab.type === 'agent' && state.pty;
    }
  };

  function start(): void {
    const epoch = ++state.epoch;
    void resolveCwd(tab).then((cwd) => {
      if (state.disposed || epoch !== state.epoch) return null;

      if (cwd !== tab.cwd) {
        const fellBack = Boolean(tab.cwd);
        tab.cwd = cwd;
        if (fellBack) showToast('Folder unavailable; starting at the workspace root');
      }

      return window.MonolithTerminalView?.create({
        terminalDiv,
        sessionId,
        dir: cwd,
        fontSize: window.__monolithTerminalSettings?.fontSize ?? 12,
        scrollback: window.__monolithTerminalSettings?.scrollback ?? 2000,
        theme: terminalTheme(),
        startLabel: tab.type === 'agent' ? (tab.agent ?? 'agent') : 'shell',
        startPty: (cols, rows) =>
          shellFor(tab).then((shellName) =>
            window.monolithApi.start_terminal(
              sessionId,
              cwd,
              true,
              shellName,
              cols,
              rows,
              null
            )
          ),
        onTermCreated: (refs) => {
          state.refs = refs;
        },
        onPtyResult: (result) => {
          state.pty = Boolean(result?.success);
        },
        onPtyError: (error) => errorLine(state.refs?.term, String(error)),
        abortCheck: () => state.disposed || epoch !== state.epoch
      });
    }).then((refs) => {
      if (!refs || state.disposed || epoch !== state.epoch) return;
      state.refs = refs;
      if (tab.type === 'agent') root.classList.add('surface--agent');
    }).catch((error: unknown) => {
      errorLine(state.refs?.term, String(error));
    });
  }

  let frame = 0;
  const observer = typeof ResizeObserver === 'undefined'
    ? null
    : new ResizeObserver(() => {
        if (state.disposed || frame) return;
        if (!terminalDiv.clientWidth || !terminalDiv.clientHeight) return;
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          surface.fit();
        });
      });
  observer?.observe(terminalDiv);

  start();
  return surface;
}

export function writeToTerm(
  data: string,
  eof = false,
  sessionId = 'main',
  generation = 0
): void {
  const state = sessions.get(sessionId);
  if (!state?.refs) return;
  const current = generations.get(sessionId) ?? 0;
  if (generation > 0 && current > 0 && generation < current) return;
  state.refs.term.write(data);
  if (eof) state.refs.term.write('\r\n');
}

export function bumpGeneration(sessionId: string): void {
  generations.set(sessionId, (generations.get(sessionId) ?? 0) + 1);
}

function definition(type: 'terminal' | 'agent'): SurfaceDefinition {
  return {
    icon: type === 'agent' ? 'i-agents' : 'i-terminal',
    title: (tab) => tab.title ?? (type === 'agent' ? 'Agent' : 'Terminal'),
    create,
    canClose: (tab) => {
      if (type !== 'agent') return Promise.resolve(true);
      if (window.__monolithGuardPrefs?.confirmAgentClose === false) return Promise.resolve(true);
      const state = sessions.get(tab.sessionId ?? tab.id);
      if (!state?.pty) return Promise.resolve(true);
      return showChoice('Agent is running', ['Close and stop the process', 'Cancel'])
        .then((choice) => choice === 0);
    },
    serialize: (tab) => ({ type, agent: tab.agent ?? null, cwd: tab.cwd ?? '' })
  };
}

export function installTerminal(): void {
  window.writeToTerm = writeToTerm;
  surfaces.register('terminal', definition('terminal'));
  surfaces.register('agent', definition('agent'));
}
