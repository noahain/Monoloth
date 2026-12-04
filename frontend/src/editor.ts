import { readClipboardText } from './clipboard';
import { showContextMenu, type ContextMenuItem } from './context-menu';
import { showChoice, showConfirm } from './dialog';
import { extOfPath } from './file-icons';
import { svgIcon } from './icons';
import {
  isMarkdownPath,
  isSvgPath,
  loadAssetUrl,
  mediaKind,
  resolveLocalMediaPath,
  type MediaKind
} from './media';
import { renderMarkdown } from './markdown';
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
  markdown: 'markdown',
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

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function mediaError(message: string, path: string): HTMLElement {
  const card = document.createElement('div');
  card.className = 'empty media__error';
  const title = document.createElement('span');
  title.className = 'empty__title';
  title.textContent = 'Cannot preview this file';
  const detail = document.createElement('span');
  detail.textContent = message;
  const open = document.createElement('button');
  open.className = 'btn';
  open.textContent = 'Open externally';
  open.addEventListener('click', () => { void window.monolithApi.open_external(path); });
  card.append(title, detail, open);
  return card;
}

function mediaMenu(event: MouseEvent, tab: SurfaceTab, root: HTMLElement, path: string): void {
  const groups = workspace.activeGroups();
  const groupId = root.closest<HTMLElement>('.group')?.dataset.group ?? '';
  const items: ContextMenuItem[][] = [[
    {
      label: 'Open externally',
      icon: 'i-external',
      run: () => { void window.monolithApi.open_external(path); }
    },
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
  ]];

  if (groupId) {
    items.push([
      {
        label: 'Close tab',
        icon: 'i-x',
        danger: true,
        run: () => { void groups?.closeTab(groupId, tab.id); }
      },
      {
        label: 'Split right',
        icon: 'i-split',
        disabled: !groups,
        run: () => { groups?.splitWithTab(groupId, tab.id, 'row'); }
      },
      {
        label: 'Split down',
        icon: 'i-split-down',
        disabled: !groups,
        run: () => { groups?.splitWithTab(groupId, tab.id, 'column'); }
      }
    ]);
  }

  showContextMenu(event, items, { footer: path });
}

function createMedia(tab: SurfaceTab, host: HTMLElement, kind: MediaKind): SurfaceInstance {
  const root = document.createElement('div');
  root.className = 'surface media';
  root.dataset.surface = 'file';

  const frame = document.createElement('div');
  frame.className = 'media__frame';
  const status = document.createElement('span');
  status.className = 'media__status';
  status.textContent = 'Loading…';

  const content = kind === 'video'
    ? document.createElement('video')
    : document.createElement('img');
  content.className = `media__content media__content--${kind}`;
  if (content instanceof HTMLVideoElement) {
    content.controls = true;
    content.preload = 'metadata';
    content.playsInline = true;
  } else {
    content.alt = fileName(tab.path ?? '');
  }

  frame.append(content);
  root.append(frame, status);
  host.appendChild(root);

  let path = tab.path ?? '';
  let token = 0;
  let disposed = false;
  let errors: AbortController | null = null;

  const showError = (message: string): void => {
    frame.hidden = true;
    status.hidden = true;
    root.querySelector('.media__error')?.remove();
    root.appendChild(mediaError(message, path));
  };

  const load = (): void => {
    const current = ++token;
    errors?.abort();
    errors = new AbortController();
    root.querySelector('.media__error')?.remove();
    frame.hidden = false;
    status.hidden = false;
    status.textContent = 'Loading…';
    content.removeAttribute('src');

    content.addEventListener('error', () => {
      if (disposed || current !== token) return;
      showError(kind === 'video'
        ? 'The webview does not support this video format or codec.'
        : 'The file could not be decoded as an image.');
    }, { signal: errors.signal, once: true });

    void loadAssetUrl(path).then((url) => {
      if (disposed || current !== token) return;
      content.src = url;
    }).catch((error: unknown) => {
      if (disposed || current !== token) return;
      showError(String(error instanceof Error ? error.message : error));
    });
  };

  const ready = (): void => {
    if (disposed || token === 0) return;
    root.querySelector('.media__error')?.remove();
    status.hidden = true;
  };

  content.addEventListener('load', ready);
  content.addEventListener('loadeddata', ready);

  root.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    mediaMenu(event, tab, root, path);
  });

  load();

  return {
    node: root,
    focus(): void {},
    fit(): void {},
    retarget(nextPath: string): void {
      path = nextPath;
      tab.path = nextPath;
      if (content instanceof HTMLImageElement) content.alt = fileName(nextPath);
      load();
    },
    dispose(): void {
      disposed = true;
      token += 1;
      errors?.abort();
      if (content instanceof HTMLVideoElement) content.pause();
      content.removeAttribute('src');
      content.remove();
      root.remove();
    }
  };
}

function createEditor(tab: SurfaceTab, host: HTMLElement): SurfaceInstance {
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

  let previewButton: HTMLButtonElement | null = null;
  let previewPane: HTMLElement | null = null;
  let previewing = false;
  let previewToken = 0;

  function showMediaError(message: string): void {
    void showConfirm('Cannot open file', message);
  }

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

    if (previewing && previewPane) {
      const selection = window.getSelection()?.toString() ?? '';
      items.push([
        {
          label: 'Copy',
          shortcut: 'Ctrl+C',
          disabled: !selection,
          run: () => {
            void navigator.clipboard.writeText(selection).catch(() => showToast('Could not copy'));
          }
        },
        {
          label: 'Select all',
          shortcut: 'Ctrl+A',
          run: () => {
            const range = document.createRange();
            range.selectNodeContents(previewPane as HTMLElement);
            const selected = window.getSelection();
            selected?.removeAllRanges();
            selected?.addRange(range);
          }
        }
      ]);
    }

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
        if (previewing) void showPreview();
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

  function renderPreviewButton(): void {
    if (!previewButton) return;
    const icon = svgIcon(previewing ? 'i-code' : 'i-eye');
    const label = document.createElement('span');
    label.textContent = previewing ? 'Edit' : 'Preview';
    previewButton.replaceChildren(icon, label);
    previewButton.setAttribute('aria-label', `${previewing ? 'Edit' : 'Preview'} ${fileName(path)}`);
  }

  async function showPreview(): Promise<void> {
    const cm = state.cm;
    const pane = previewPane;
    if (!cm || !pane) return;

    const token = ++previewToken;
    pane.classList.add('is-loading');
    try {
      if (isMarkdownPath(path)) {
        const html = await renderMarkdown(cm.getValue(), path);
        if (token === previewToken) pane.innerHTML = html;
      } else {
        const image = document.createElement('img');
        image.className = 'markdown__svg';
        image.alt = fileName(path);
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cm.getValue())}`;
        if (token === previewToken) pane.replaceChildren(image);
      }
    } catch (error: unknown) {
      if (token === previewToken) pane.textContent = String(error);
    }
    if (token === previewToken) pane.classList.remove('is-loading');
  }

  function setPreviewing(next: boolean): void {
    if (!previewButton || !previewPane || previewing === next) return;
    previewing = next;
    code.hidden = next;
    previewPane.hidden = !next;
    renderPreviewButton();
    if (next) {
      void showPreview();
    } else {
      previewToken += 1;
      previewPane.innerHTML = '';
      state.cm?.refresh();
      state.cm?.focus();
    }
  }

  function installPreview(): void {
    if (previewButton || !(isMarkdownPath(path) || isSvgPath(path))) return;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn editor__preview-btn';
    button.addEventListener('click', () => setPreviewing(!previewing));
    root.appendChild(button);
    previewButton = button;

    const pane = document.createElement('div');
    pane.className = 'markdown';
    pane.hidden = true;
    pane.addEventListener('click', (event) => {
      const anchor = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
      if (!anchor) return;
      const href = anchor.getAttribute('href') ?? '';
      if (!href || href.startsWith('#')) return;
      event.preventDefault();
      if (/^https?:\/\//i.test(href) || href.startsWith('mailto:')) {
        void window.monolithApi.open_external(href);
        return;
      }
      const local = resolveLocalMediaPath(path, href);
      if (!local) return;
      workspace.activeGroups()?.openTab(null, {
        type: 'file',
        path: local,
        root: workspace.activeRoot(),
        pinned: false
      });
    });
    pane.addEventListener('auxclick', (event) => {
      if ((event.target as HTMLElement).closest('a[href]')) event.preventDefault();
    });
    root.appendChild(pane);
    previewPane = pane;
    renderPreviewButton();
  }

  function removePreview(): void {
    if (!previewing) {
      previewButton?.remove();
      previewPane?.remove();
      previewButton = null;
      previewPane = null;
      return;
    }
    setPreviewing(false);
    previewButton?.remove();
    previewPane?.remove();
    previewButton = null;
    previewPane = null;
  }

  void ensureCore()
    .then(() => ensureMode(extOfPath(path)))
    .then(() => window.monolithApi.read_text_file(path, 5 * 1024 * 1024))
    .then((file) => {
      if (file.truncated) {
        void showConfirm('File too large', 'Opened with truncated content.');
      }

      const textarea = document.createElement('textarea');
      code.appendChild(textarea);
      const cm = window.CodeMirror?.fromTextArea(textarea, {
        mode: MODES[extOfPath(path)] ?? null,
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
      installPreview();
    })
    .catch((error: unknown) => {
      showMediaError(String(error));
    });

  return {
    node: root,
    focus(): void {
      if (previewing) previewButton?.focus();
      else state.cm?.focus();
    },
    fit(): void {
      if (!previewing) state.cm?.refresh();
    },
    retarget(nextPath: string): void {
      const wasPreviewable = isMarkdownPath(path) || isSvgPath(path);
      path = nextPath;
      tab.path = nextPath;
      const previewable = isMarkdownPath(path) || isSvgPath(path);
      if (wasPreviewable !== previewable || !previewable) removePreview();
      else if (previewing) void showPreview();
    },
    dispose(): void {
      editors.delete(tab.id);
      previewToken += 1;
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

function create(tab: SurfaceTab, host: HTMLElement): SurfaceInstance {
  const kind = mediaKind(tab.path ?? '');
  if (kind) return createMedia(tab, host, kind);
  return createEditor(tab, host);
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
