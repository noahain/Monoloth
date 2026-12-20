import { imagePasteSequence } from './agent-paste';
import { copyText, readClipboardText } from './clipboard';
import { showContextMenu, type ContextMenuItem } from './context-menu';
import { showChoice } from './dialog';
import { agentFontFamily, terminalFontFamily } from './fonts';
import { surfaces, type SurfaceDefinition, type SurfaceInstance, type SurfaceTab } from './surfaces';
import { show as showToast } from './toast';
import { workspace } from './workspace';

interface XTermLike {
  write(data: string): void;
  writeln(data: string): void;
  focus(): void;
  dispose(): void;
  getSelection(): string;
  selectAll(): void;
  clear(): void;
  paste(data: string): void;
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
  fontFamily?: string;
  scrollback?: number;
  webgl?: boolean;
  focus?: boolean;
  theme: Record<string, string>;
  startLabel: string;
  contextMenuHandler?(event: MouseEvent): void;
  customKeyHandler?(event: KeyboardEvent): boolean;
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
let sessionSeq = 0;

let shellPreference: Promise<string> | null = null;

function preferredShell(): Promise<string> {
  shellPreference ??= window.monolithApi.get_config('panelShell')
    .then((value) => (typeof value === 'string' && value.trim() ? value : 'cmd'))
    .catch(() => 'cmd');
  return shellPreference;
}

export function webglEnabledFor(
  type: 'terminal' | 'agent',
  terminalSetting: boolean | undefined,
  agentSetting: boolean | undefined
): boolean {
  return (type === 'agent' ? agentSetting : terminalSetting) !== false;
}

export type TerminalClipboardAction = 'copy' | 'paste' | 'consume' | 'pass';

export function terminalClipboardAction(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>,
  hasSelection: boolean,
  isMac = false
): TerminalClipboardAction {
  const key = event.key.toLowerCase();
  if (key === 'c' && !event.altKey) {
    if (isMac) {
      if (event.metaKey) return hasSelection ? 'copy' : 'consume';
    } else if (event.ctrlKey) {
      if (hasSelection) return 'copy';
      if (event.shiftKey) return 'consume';
    }
  }
  if (!isMac && event.ctrlKey && key === 'insert' && !event.shiftKey && !event.altKey) {
    return hasSelection ? 'copy' : 'consume';
  }
  const paste = key === 'v' && !event.altKey && (event.ctrlKey || event.metaKey);
  const insertPaste = key === 'insert' && event.shiftKey
    && !event.ctrlKey && !event.metaKey && !event.altKey;
  if (paste || insertPaste) return 'paste';
  return 'pass';
}

function shellFor(tab: SurfaceTab): Promise<string | null> {
  if (tab.type !== 'terminal') return Promise.resolve(null);
  if (tab.shell) return Promise.resolve(tab.shell);
  const settings = window.__monolithTerminalSettings;
  if (settings) return Promise.resolve(settings.shell ?? '');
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

interface TerminalMenuContext {
  tab: SurfaceTab;
  root: HTMLElement;
  term(): XTermLike | null;
  paste(): void;
  reload(): void;
}

function openTerminalMenu(event: MouseEvent, context: TerminalMenuContext): void {
  const selection = context.term()?.getSelection() ?? '';
  const groups = workspace.activeGroups();
  const groupId = context.root.closest<HTMLElement>('.group')?.dataset.group ?? '';

  const split = (dir: 'row' | 'column'): void => {
    const currentGroups = workspace.activeGroups();
    const currentGroupId = context.root.closest<HTMLElement>('.group')?.dataset.group;
    if (!currentGroups || !currentGroupId) return;
    currentGroups.split(currentGroupId, dir, false);
    currentGroups.openTab(null, {
      type: 'terminal',
      cwd: context.tab.cwd ?? '',
      root: context.tab.root ?? ''
    });
  };

  const closeTab = (): void => {
    const currentGroups = workspace.activeGroups();
    const currentGroupId = context.root.closest<HTMLElement>('.group')?.dataset.group;
    if (currentGroups && currentGroupId) void currentGroups.closeTab(currentGroupId, context.tab.id);
  };

  const clipItems: ContextMenuItem[] = [
    {
      label: 'Copy',
      icon: 'i-copy',
      disabled: selection.length === 0,
      run: () => {
        context.term()?.focus();
        void copyText(selection);
      }
    },
    {
      label: 'Paste',
      icon: 'i-clipboard',
      run: () => context.paste()
    },
    {
      label: 'Select all',
      icon: 'i-text-select',
      run: () => {
        const term = context.term();
        term?.selectAll();
        term?.focus();
      }
    }
  ];
  if (context.tab.type !== 'agent') {
    clipItems.push({
      label: 'Clear',
      icon: 'i-eraser',
      run: () => {
        const term = context.term();
        term?.clear();
        term?.focus();
      }
    });
  }

  showContextMenu(event, [
    clipItems,
    [
      { label: 'Split right', icon: 'i-split', disabled: !groups || !groupId, run: () => split('row') },
      { label: 'Split down', icon: 'i-split-down', disabled: !groups || !groupId, run: () => split('column') }
    ],
    [
      {
        label: context.tab.type === 'agent' ? 'Reload agent' : 'Reload terminal',
        icon: 'i-refresh',
        run: context.reload
      },
      { label: 'Close tab', icon: 'i-x', danger: true, disabled: !groups || !groupId, run: closeTab }
    ]
  ], { footer: context.tab.cwd ?? context.tab.root ?? '' });
}

function create(tab: SurfaceTab, host: HTMLElement): SurfaceInstance {
  const root = node('div', 'surface');
  root.dataset.surface = tab.type;

  const terminalDiv = node('div', 'surface__terminal');
  root.appendChild(terminalDiv);
  host.appendChild(root);

  let sessionId = tab.sessionId ?? tab.id;
  const state: SessionState = { refs: null, disposed: false, pty: false, epoch: 0 };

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
      window.dispatchEvent(new CustomEvent('monolith:nativecontextchange'));
      if (state.pty) void window.monolithApi.terminate_terminal(sessionId).catch(() => {});
      state.refs?.term.dispose();
      root.remove();
    },
    isBusy(): boolean {
      return tab.type === 'agent' && state.pty;
    }
  };

  function forwardImagePaste(): void {
    if (tab.type !== 'agent') {
      showToast('The clipboard does not contain text');
      return;
    }
    if (!state.pty) return;
    void window.monolithApi.send_input(sessionId, imagePasteSequence(tab.agent)).catch(() => {});
    state.refs?.term.focus();
  }

  function pasteFromClipboard(): void {
    void readClipboardText()
      .then((text) => {
        if (!text) {
          forwardImagePaste();
          return;
        }
        const term = state.refs?.term;
        term?.paste(text);
        term?.focus();
      })
      .catch(() => forwardImagePaste());
  }

  function handleTerminalKey(event: KeyboardEvent): boolean {
    if (event.type !== 'keydown') return true;
    const selection = state.refs?.term.getSelection() ?? '';
    const action = terminalClipboardAction(
      event,
      selection.length > 0,
      navigator.userAgent.includes('Mac')
    );
    if (action === 'copy') {
      event.preventDefault();
      void copyText(selection);
      return false;
    }
    if (action === 'paste') {
      event.preventDefault();
      pasteFromClipboard();
      return false;
    }
    if (action === 'consume') {
      event.preventDefault();
      return false;
    }
    return true;
  }

  function start(): void {
    const epoch = ++state.epoch;
    void resolveCwd(tab).then((cwd) => {
      if (state.disposed || epoch !== state.epoch) return null;

      if (cwd !== tab.cwd) {
        const fellBack = Boolean(tab.cwd);
        tab.cwd = cwd;
        if (fellBack) showToast('Folder unavailable; starting at the workspace root');
      }

      if (sessionId) sessions.delete(sessionId);
      sessionId = `${tab.id}-${++sessionSeq}`;
      tab.sessionId = sessionId;
      window.dispatchEvent(new CustomEvent('monolith:nativecontextchange'));
      sessions.set(sessionId, state);
      const activeSessionId = sessionId;

      return window.MonolithTerminalView?.create({
        terminalDiv,
        sessionId: activeSessionId,
        dir: cwd,
        fontSize: window.__monolithTerminalSettings?.fontSize ?? 12,
        fontFamily: tab.type === 'agent'
          ? agentFontFamily()
          : tab.type === 'terminal' ? terminalFontFamily() : undefined,
        scrollback: window.__monolithTerminalSettings?.scrollback ?? 2000,
        webgl: webglEnabledFor(
          tab.type === 'agent' ? 'agent' : 'terminal',
          window.__monolithTerminalSettings?.webgl,
          window.__monolithAgentSettings?.webgl
        ),
        focus: false,
        theme: terminalTheme(),
        startLabel: tab.type === 'agent' ? (tab.agent ?? 'agent') : 'shell',
        contextMenuHandler: (event) => openTerminalMenu(event, {
          tab,
          root,
          term: () => state.refs?.term ?? null,
          paste: pasteFromClipboard,
          reload: () => surface.reload?.()
        }),
        customKeyHandler: handleTerminalKey,
        startPty: (cols, rows) =>
          shellFor(tab).then((shellName) =>
            window.monolithApi.start_terminal(
              activeSessionId,
              cwd,
              true,
              shellName,
              cols,
              rows,
              null,
              tab.type === 'agent' ? tab.agent ?? null : null
            )
          ),
        onTermCreated: (refs) => {
          state.refs = refs;
          if (root.isConnected && !root.hidden && root.offsetParent !== null) refs.term.focus();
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
      return showChoice(
        'Agent is running',
        ['Close and stop the process', 'Cancel'],
        { prefKey: 'confirmAgentClose' }
      ).then((choice) => choice === 0);
    },
    serialize: (tab) => ({ type, agent: tab.agent ?? null, cwd: tab.cwd ?? '' })
  };
}

export function installTerminal(): void {
  window.writeToTerm = writeToTerm;
  surfaces.register('terminal', definition('terminal'));
  surfaces.register('agent', definition('agent'));
}
