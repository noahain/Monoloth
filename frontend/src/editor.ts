import { readClipboardText } from './clipboard';
import { showContextMenu, type ContextMenuItem } from './context-menu';
import { showChoice, showConfirm } from './dialog';
import { surfaces, type SurfaceInstance, type SurfaceTab } from './surfaces';
import { show as showToast } from './toast';
import { workspace } from './workspace';

interface CodeMirrorEditor {
  getValue(): string;
  setValue(value: string): void;
  getSelection(): string;
  replaceSelection(text: string): void;
  execCommand(command: string): void;
  on(event: 'change', handler: () => void): void;
  setOption(name: string, value: unknown): void;
  refresh(): void;
  focus(): void;
  toTextArea(): void;
}

interface CodeMirrorStatic {
  fromTextArea(textarea: HTMLTextAreaElement, options: Record<string, unknown>): CodeMirrorEditor;
}

declare global {
  interface Window {
    CodeMirror?: CodeMirrorStatic;
  }
}

const MODES: Record<string, string> = {
  js: 'javascript',
  ts: 'javascript',
  json: 'javascript',
  rs: 'rust',
  py: 'python',
  md: 'markdown',
  sh: 'shell',
  css: 'css',
  html: 'htmlmixed'
};

const MODE_DEPS: Record<string, string[]> = {
  htmlmixed: ['xml', 'javascript', 'css']
};

const loaded = { core: false, modes: new Set<string>() };
const editors = new Map<string, EditorState>();

interface EditorState {
  cm: CodeMirrorEditor | null;
  saved: string;
  dirty: boolean;
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
  });
}

function loadCss(href: string): void {
  if (document.querySelector(`link[href="${href}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  document.head.appendChild(link);
}

function extOf(path: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(path);
  return match?.[1]?.toLowerCase() ?? '';
}

function ensureCore(): Promise<void> {
  if (loaded.core) return Promise.resolve();
  loadCss('lib/codemirror.css');
  return loadScript('lib/codemirror.js').then(() => {
    loaded.core = true;
  });
}

async function ensureMode(ext: string): Promise<void> {
  const mode = MODES[ext];
  if (!mode || loaded.modes.has(mode)) return;

  for (const dependency of MODE_DEPS[mode] ?? []) {
    if (loaded.modes.has(dependency)) continue;
    await loadScript(`lib/cm-modes/${dependency}.js`);
    loaded.modes.add(dependency);
  }

  await loadScript(`lib/cm-modes/${mode}.js`);
  loaded.modes.add(mode);
}

function create(tab: SurfaceTab, host: HTMLElement): SurfaceInstance {
  const root = document.createElement('div');
  root.className = 'surface';
  root.dataset.surface = 'file';

  const code = document.createElement('div');
  code.className = 'code';
  root.appendChild(code);
  host.appendChild(root);

  let path = tab.path ?? '';
  const state: EditorState = { cm: null, saved: '', dirty: false };
  editors.set(tab.id, state);

  function openTextMenu(event: MouseEvent): void {
    const cm = state.cm;
    if (!cm) return;
    const selection = cm.getSelection();

    const items: ContextMenuItem[] = [
      {
        label: 'Cut',
        shortcut: 'Ctrl+X',
        disabled: selection.length === 0,
        run: () => {
          const current = state.cm;
          if (!current) return;
          const text = current.getSelection();
          if (!text) return;
          void navigator.clipboard.writeText(text).then(() => {
            current.replaceSelection('');
            current.focus();
          }).catch(() => showToast('Could not cut'));
        }
      },
      {
        label: 'Copy',
        shortcut: 'Ctrl+C',
        disabled: selection.length === 0,
        run: () => {
          state.cm?.focus();
          void navigator.clipboard.writeText(selection).catch(() => showToast('Could not copy'));
        }
      },
      {
        label: 'Paste',
        shortcut: 'Ctrl+V',
        run: () => {
          void readClipboardText().then((text) => {
            state.cm?.replaceSelection(text);
            state.cm?.focus();
          }).catch((error: unknown) => showToast(`Could not read the clipboard: ${String(error)}`));
        }
      },
      {
        label: 'Select all',
        shortcut: 'Ctrl+A',
        run: () => {
          state.cm?.execCommand('selectAll');
          state.cm?.focus();
        }
      }
    ];

    showContextMenu(event, [items]);
  }

  function openPaneMenu(event: MouseEvent): void {
    const groups = workspace.activeGroups();
    const groupId = root.closest<HTMLElement>('.group')?.dataset.group ?? '';
    const items: ContextMenuItem[][] = [];

    if (state.dirty) {
      items.push([{
        label: 'Save',
        shortcut: 'Ctrl+S',
        run: () => { void save(); }
      }]);
    }
    items.push([{
      label: 'Reload from disk',
      icon: 'i-refresh',
      run: () => { void reload(); }
    }]);

    const actions: ContextMenuItem[] = [];
    if (groupId) {
      actions.push({
        label: 'Close tab',
        icon: 'i-x',
        danger: true,
        run: () => { void groups?.closeTab(groupId, tab.id); }
      });
      actions.push({
        label: 'Split right',
        icon: 'i-split',
        disabled: !groups,
        run: () => { groups?.splitWithTab(groupId, tab.id, 'row'); }
      });
      actions.push({
        label: 'Split down',
        icon: 'i-split-down',
        disabled: !groups,
        run: () => { groups?.splitWithTab(groupId, tab.id, 'column'); }
      });
    }
    if (actions.length > 0) items.push(actions);

    if (path) {
      items.push([
        {
          label: 'Copy path',
          icon: 'i-copy',
          run: () => { void navigator.clipboard.writeText(path); }
        },
        {
          label: 'Reveal in Explorer',
          icon: 'i-external',
          run: () => { void window.monolithApi.open_in_explorer(path); }
        }
      ]);
    }

    showContextMenu(event, items, { footer: path });
  }

  root.addEventListener('contextmenu', (event) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    event.preventDefault();
    if (target.closest('.CodeMirror')) openTextMenu(event);
    else openPaneMenu(event);
  });

  function markDirty(): void {
    if (!state.cm) return;
    state.dirty = state.cm.getValue() !== state.saved;
    root.classList.toggle('is-dirty', state.dirty);
    window.dispatchEvent(new CustomEvent('monolith:tabstate', {
      detail: { tab, dirty: state.dirty }
    }));
  }

  function save(): Promise<boolean> {
    if (!state.cm) return Promise.resolve(false);
    const content = state.cm.getValue();
    return window.monolithApi.write_text_file(path, content).then(() => {
      state.saved = content;
      markDirty();
      return true;
    }).catch((error: unknown) => {
      void showConfirm('Save failed', String(error));
      return false;
    });
  }

  function reload(): void {
    const read = (): void => {
      void window.monolithApi.read_text_file(path, 5 * 1024 * 1024).then((file) => {
        if (!state.cm) return;
        state.cm.setValue(file.content);
        state.saved = file.content;
        markDirty();
        state.cm.refresh();
      }).catch((error: unknown) => {
        void showConfirm('Cannot reload file', String(error));
      });
    };

    if (!state.dirty) {
      read();
      return;
    }

    void showChoice('Reload file?', ['Reload', 'Cancel']).then((choice) => {
      if (choice === 0) read();
    });
  }

  void ensureCore()
    .then(() => ensureMode(extOf(path)))
    .then(() => window.monolithApi.read_text_file(path, 5 * 1024 * 1024))
    .then((file) => {
      if (file.truncated) {
        void showConfirm('File too large', 'Opened with truncated content.');
      }

      const textarea = document.createElement('textarea');
      code.appendChild(textarea);
      const cm = window.CodeMirror?.fromTextArea(textarea, {
        mode: MODES[extOf(path)] ?? null,
        lineNumbers: true,
        lineWrapping: false,
        indentUnit: 4
      });
      if (!cm) throw new Error('CodeMirror unavailable');

      state.cm = cm;
      cm.setValue(file.content);
      state.saved = file.content;
      cm.on('change', markDirty);
      cm.setOption('extraKeys', { 'Ctrl-S': () => { void save(); } });
      cm.refresh();
    })
    .catch((error: unknown) => {
      void showConfirm('Cannot open file', String(error));
    });

  return {
    node: root,
    focus(): void {
      state.cm?.focus();
    },
    fit(): void {
      state.cm?.refresh();
    },
    retarget(nextPath: string): void {
      path = nextPath;
      tab.path = nextPath;
    },
    dispose(): void {
      editors.delete(tab.id);
      state.cm?.toTextArea();
      root.remove();
    },
    isDirty(): boolean {
      return state.dirty;
    },
    save,
    reload
  };
}

function canClose(tab: SurfaceTab): Promise<boolean> {
  const state = editors.get(tab.id);
  if (!state?.dirty) return Promise.resolve(true);
  if (window.__monolithGuardPrefs?.confirmDirtyClose === false) return Promise.resolve(true);

  return showChoice('Unsaved changes', ['Save', 'Discard', 'Cancel']).then((choice) => {
    if (choice === 0) {
      const editor = state.cm;
      if (!editor) return false;
      return window.monolithApi.write_text_file(tab.path ?? '', editor.getValue()).then(() => {
        state.saved = editor.getValue();
        state.dirty = false;
        return true;
      }).catch((error: unknown) => {
        void showConfirm('Save failed', String(error));
        return false;
      });
    }
    return choice === 1;
  });
}

export function installEditor(): void {
  surfaces.register('file', {
    icon: 'i-file',
    title: (tab) => tab.path?.split(/[\\/]/).pop() ?? 'File',
    create,
    canClose,
    serialize: (tab) => ({ type: 'file', path: tab.path ?? '', root: tab.root ?? '' })
  });
}
