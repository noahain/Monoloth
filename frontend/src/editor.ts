import { showChoice, showConfirm } from './dialog';
import { surfaces, type SurfaceInstance, type SurfaceTab } from './surfaces';

interface CodeMirrorEditor {
  getValue(): string;
  setValue(value: string): void;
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
  html: 'html'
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

function ensureMode(ext: string): Promise<void> {
  const mode = MODES[ext];
  if (!mode || loaded.modes.has(mode)) return Promise.resolve();
  return loadScript(`lib/cm-modes/${mode}.js`).then(() => {
    loaded.modes.add(mode);
  });
}

function create(tab: SurfaceTab, host: HTMLElement): SurfaceInstance {
  const root = document.createElement('div');
  root.className = 'surface';
  root.dataset.surface = 'file';

  const code = document.createElement('div');
  code.className = 'code';
  root.appendChild(code);
  host.appendChild(root);

  const path = tab.path ?? '';
  const state: EditorState = { cm: null, saved: '', dirty: false };
  editors.set(tab.id, state);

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
