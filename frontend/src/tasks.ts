import { showContextMenu } from './context-menu';
import { isDialogSuppressed, showConfirm } from './dialog';
import { EVENTS } from './events';
import { svgIcon } from './icons';
import { motionMode, readEasing, reducedMotion, revealElement, runAnim } from './motion';
import type { ApiResult, TaskBoard, TaskItem, TaskList, TaskNote } from './tauri-bridge';
import { surfaces, type SurfaceInstance, type SurfaceTab } from './surfaces';
import { hasDirtyDraft, nextSelection, savedFieldValue, type TaskFieldRef, type TaskSelection } from './tasks-state';
import { show as showToast } from './toast';
import { sameRoot } from './workspace';

type Editable = HTMLInputElement | HTMLTextAreaElement;
type MutationResult = ApiResult<{ board: TaskBoard; noteId?: string }>;

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function fieldRef(element: HTMLElement): TaskFieldRef | null {
  const field = element.dataset.field;
  if (field === 'list-title' && element.dataset.listId) return { kind: 'list-title', listId: element.dataset.listId };
  if (field === 'item-text' && element.dataset.itemId) return { kind: 'item-text', itemId: element.dataset.itemId };
  if (field === 'note-title' && element.dataset.noteId) return { kind: 'note-title', noteId: element.dataset.noteId };
  if (field === 'note-body' && element.dataset.noteId) return { kind: 'note-body', noteId: element.dataset.noteId };
  return null;
}

function isEditable(value: Element | null): value is Editable {
  return value instanceof HTMLInputElement || value instanceof HTMLTextAreaElement;
}

interface EditState {
  ref: TaskFieldRef;
  value: string;
  start: number | null;
  end: number | null;
}

function create(tab: SurfaceTab, host: HTMLElement): SurfaceInstance {
  const root = make('div', 'surface tasks-surface');
  root.dataset.surface = 'tasks';
  host.appendChild(root);

  const workspaceRoot = tab.root ?? '';
  let board: TaskBoard = { lists: [], notes: [] };
  let selection: TaskSelection | null = null;
  let pendingReload = false;
  let pendingSaves = 0;
  let bodyTimer = 0;
  let disposed = false;
  let loadError: string | null = null;
  let failedMessage: string | null = null;
  let lastFailed: (() => Promise<void>) | null = null;
  let hasLoadedBoard = false;
  let renderedSelection = '';
  let freshRailId: string | null = null;
  const renderedRailIds = new Set<string>();
  const renderedItemIds = new Set<string>();

  function fluidEnabled(): boolean {
    return motionMode() === 'fluid' && !reducedMotion();
  }

  function enterElement(element: HTMLElement, kind: 'rail' | 'create' | 'main' | 'row' | 'banner', delay = 0): void {
    if (reducedMotion()) return;
    if (motionMode() !== 'fluid') {
      revealElement(element, { y: 4, delay: kind === 'banner' ? 0 : delay, duration: 140 });
      return;
    }
    const springSoft = readEasing('--spring-soft', 'cubic-bezier(0.22, 1, 0.36, 1)');
    const springHero = readEasing('--spring-hero', 'cubic-bezier(0.22, 1, 0.36, 1)');
    if (kind === 'create') {
      runAnim(element, [
        { opacity: '0', transform: 'translate3d(-14px, 0, 0) scale(0.84)' },
        { opacity: '1', transform: 'translate3d(3px, 0, 0) scale(1.04)', offset: 0.62 },
        { opacity: '1', transform: 'translate3d(0, 0, 0) scale(1)' }
      ], { duration: 540, delay, easing: springHero, fill: 'backwards' });
      return;
    }
    if (kind === 'banner') {
      runAnim(element, [
        { opacity: '0', transform: 'translate3d(0, -8px, 0) scale(0.985)' },
        { opacity: '1', transform: 'translate3d(0, 0, 0) scale(1)' }
      ], { duration: 420, delay, easing: springSoft, fill: 'backwards' });
      return;
    }
    if (kind === 'main') {
      runAnim(element, [
        { opacity: '0', transform: 'translate3d(14px, 10px, 0) scale(0.972)' },
        { opacity: '1', transform: 'translate3d(-2px, 0, 0) scale(1.006)', offset: 0.66 },
        { opacity: '1', transform: 'translate3d(0, 0, 0) scale(1)' }
      ], { duration: 500, delay, easing: springSoft, fill: 'backwards' });
      return;
    }
    if (kind === 'row') {
      runAnim(element, [
        { opacity: '0', transform: 'translate3d(-18px, 0, 0) scale(0.94)' },
        { opacity: '1', transform: 'translate3d(2px, 0, 0) scale(1.012)', offset: 0.64 },
        { opacity: '1', transform: 'translate3d(0, 0, 0) scale(1)' }
      ], { duration: 480, delay, easing: springHero, fill: 'backwards' });
      return;
    }
    runAnim(element, [
      { opacity: '0', transform: 'translate3d(-12px, 0, 0) scale(0.96)' },
      { opacity: '1', transform: 'translate3d(2px, 0, 0) scale(1.01)', offset: 0.64 },
      { opacity: '1', transform: 'translate3d(0, 0, 0) scale(1)' }
    ], { duration: 460, delay, easing: springSoft, fill: 'backwards' });
  }

  function activeFieldDirty(): boolean {
    const active = document.activeElement;
    if (!isEditable(active) || !root.contains(active)) return false;
    const ref = fieldRef(active);
    if (!ref) return false;
    return hasDirtyDraft([{ focused: true, value: active.value, savedValue: savedFieldValue(board, ref) }], pendingSaves);
  }

  function captureEditState(): EditState | null {
    const active = document.activeElement;
    if (!isEditable(active) || !root.contains(active)) return null;
    const ref = fieldRef(active);
    if (!ref) return null;
    return { ref, value: active.value, start: active.selectionStart, end: active.selectionEnd };
  }

  function restoreEditState(state: EditState | null): void {
    if (!state) return;
    for (const element of root.querySelectorAll<Editable>('input, textarea')) {
      const ref = fieldRef(element);
      if (!ref || JSON.stringify(ref) !== JSON.stringify(state.ref)) continue;
      const changed = element.value !== state.value;
      if (changed) element.value = state.value;
      element.focus({ preventScroll: true });
      if (state.start !== null && state.end !== null) {
        const max = element.value.length;
        element.setSelectionRange(Math.min(state.start, max), Math.min(state.end, max));
      }
      if (changed) element.dispatchEvent(new Event('input', { bubbles: true }));
      break;
    }
  }

  function renderPreservingEdits(): void {
    const state = captureEditState();
    render();
    restoreEditState(state);
  }

  function renderBanner(): void {
    root.querySelector('.tasks-banner')?.remove();
    if (!lastFailed) return;
    const banner = make('div', 'tasks-banner');
    const actions = make('div', 'tasks-actions');
    const retry = make('button', 'btn btn--quiet', 'Retry');
    retry.type = 'button';
    retry.addEventListener('click', () => {
      const run = lastFailed;
      if (run) void run();
    });
    const discard = make('button', 'btn btn--quiet', 'Discard');
    discard.type = 'button';
    discard.addEventListener('click', () => {
      lastFailed = null;
      failedMessage = null;
      pendingReload = false;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      void loadBoard();
    });
    actions.append(retry, discard);
    banner.append(make('span', '', failedMessage ?? 'Could not save changes'), actions);
    root.querySelector('.tasks-main')?.prepend(banner);
    enterElement(banner, 'banner');
  }

  async function loadBoard(force = false): Promise<boolean> {
    let result: ApiResult<{ board: TaskBoard }>;
    try {
      result = await window.monolithApi.get_task_board(workspaceRoot);
    } catch (error: unknown) {
      result = { success: false, error: String(error), board: { lists: [], notes: [] } };
    }
    if (disposed) return false;
    if (!result.success) {
      hasLoadedBoard = true;
      loadError = result.error ?? 'Could not load tasks';
      render();
      return true;
    }
    if (!force && hasLoadedBoard && loadError === null && JSON.stringify(result.board) === JSON.stringify(board)) return false;
    hasLoadedBoard = true;
    loadError = null;
    board = result.board;
    selection = nextSelection(board, selection);
    renderPreservingEdits();
    return true;
  }

  function requestReload(): void {
    if (pendingSaves > 0 || lastFailed || activeFieldDirty()) {
      pendingReload = true;
      return;
    }
    void loadBoard();
  }

  async function mutate(
    run: () => Promise<MutationResult>,
    onSuccess?: (result: MutationResult) => void
  ): Promise<MutationResult | null> {
    pendingSaves += 1;
    const result = await run();
    pendingSaves -= 1;
    if (disposed) return null;
    if (!result.success) {
      showToast(result.error ?? 'Could not save changes');
      render();
      return null;
    }
    board = result.board;
    onSuccess?.(result);
    selection = nextSelection(board, selection);
    if (pendingReload && !activeFieldDirty()) {
      pendingReload = false;
      if (await loadBoard()) return result;
    }
    renderPreservingEdits();
    return result;
  }

  async function persistField(ref: TaskFieldRef, value: string, element: Editable): Promise<void> {
    const run = (): Promise<MutationResult> => {
      if (ref.kind === 'list-title') return window.monolithApi.rename_task_list(workspaceRoot, ref.listId, value);
      if (ref.kind === 'item-text') return window.monolithApi.update_task_item(workspaceRoot, ref.itemId, { text: value });
      if (ref.kind === 'note-title') return window.monolithApi.update_task_note(workspaceRoot, ref.noteId, { title: value });
      return window.monolithApi.update_task_note(workspaceRoot, ref.noteId, { body: value });
    };
    pendingSaves += 1;
    const result = await run();
    pendingSaves -= 1;
    if (disposed) return;
    if (!result.success) {
      showToast(result.error ?? 'Could not save changes');
      lastFailed = () => persistField(ref, value, element);
      failedMessage = 'Could not save changes';
      renderBanner();
      return;
    }
    lastFailed = null;
    failedMessage = null;
    board = result.board;
    selection = nextSelection(board, selection);
    if (pendingReload && !activeFieldDirty()) {
      pendingReload = false;
      if (await loadBoard()) return;
    }
    if (document.activeElement !== element) renderPreservingEdits();
  }

  function bindCommit(input: Editable, ref: TaskFieldRef): void {
    input.addEventListener('change', () => {
      if (input.value === savedFieldValue(board, ref)) return;
      void persistField(ref, input.value, input);
    });
  }

  function addList(): void {
    void mutate(
      () => window.monolithApi.create_task_list(workspaceRoot, 'New todo list'),
      (saved) => {
        const created = saved.board.lists[saved.board.lists.length - 1];
        if (!created) return;
        freshRailId = `list:${created.id}`;
        selection = { kind: 'list', id: created.id };
      }
    );
  }

  function addNote(): void {
    void mutate(
      () => window.monolithApi.save_task_note(workspaceRoot, null, '', ''),
      (saved) => {
        const noteId = saved.noteId ?? saved.board.notes[saved.board.notes.length - 1]?.id;
        if (!noteId) return;
        freshRailId = `note:${noteId}`;
        selection = { kind: 'note', id: noteId };
      }
    );
  }

  function selectEntry(kind: 'list' | 'note', id: string, focusTitle = false): void {
    selection = { kind, id };
    render();
    if (!focusTitle) return;
    const title = root.querySelector<HTMLInputElement>('.tasks-sheet__title');
    title?.focus();
    title?.select();
  }

  async function confirmDelete(prefKey: string, title: string, message: string): Promise<boolean> {
    if (isDialogSuppressed(prefKey)) return true;
    const confirmed = await showConfirm(title, message, { destructive: true, prefKey });
    return confirmed && !disposed;
  }

  async function deleteList(listId: string): Promise<void> {
    const list = board.lists.find((entry) => entry.id === listId);
    if (!list) return;
    const title = list.title || 'Untitled todo list';
    const count = list.items.length;
    const detail = count > 0 ? ` and its ${count} ${count === 1 ? 'item' : 'items'}` : '';
    if (!(await confirmDelete('confirmDeleteTodoList', 'Delete todo list', `Delete "${title}"${detail}? This cannot be undone.`))) return;
    await mutate(() => window.monolithApi.delete_task_list(workspaceRoot, listId));
  }

  async function deleteNote(noteId: string): Promise<void> {
    const note = board.notes.find((entry) => entry.id === noteId);
    if (!note) return;
    const title = note.title || 'Untitled note';
    if (!(await confirmDelete('confirmDeleteNote', 'Delete note', `Delete "${title}"? This cannot be undone.`))) return;
    await mutate(() => window.monolithApi.delete_task_note(workspaceRoot, noteId));
  }

  async function deleteItem(itemId: string): Promise<void> {
    let item: TaskItem | undefined;
    for (const list of board.lists) {
      item = list.items.find((entry) => entry.id === itemId);
      if (item) break;
    }
    if (!item) return;
    if (!(await confirmDelete('confirmDeleteTask', 'Delete task', `Delete "${item.text}"? This cannot be undone.`))) return;
    await mutate(() => window.monolithApi.delete_task_item(workspaceRoot, itemId));
  }

  function toggleItemDone(item: TaskItem): void {
    void mutate(() => window.monolithApi.update_task_item(workspaceRoot, item.id, { done: !item.done }));
  }

  function entryContextMenu(event: MouseEvent, kind: 'list' | 'note', entry: TaskList | TaskNote): void {
    const fallback = kind === 'list' ? 'Untitled todo list' : 'Untitled note';
    const title = entry.title || fallback;
    showContextMenu(event, [
      [{ label: 'Rename', icon: 'i-pencil', run: () => selectEntry(kind, entry.id, true) }],
      [{
        label: kind === 'list' ? 'Delete todo list' : 'Delete note',
        icon: 'i-x',
        danger: true,
        run: () => {
          if (kind === 'list') void deleteList(entry.id);
          else void deleteNote(entry.id);
        }
      }]
    ], { footer: title });
  }

  function renderRail(): HTMLElement {
    const rail = make('aside', 'tasks-rail');
    const section = (label: string, kind: 'list' | 'note', entries: Array<{ id: string; title: string }>, onAdd: () => void): void => {
      const group = make('div', 'tasks-rail__group');
      const head = make('div', 'tasks-rail__head');
      const add = make('button', 'icon-btn tasks-rail__add');
      add.type = 'button';
      add.setAttribute('aria-label', kind === 'list' ? 'New todo list' : 'New note');
      add.setAttribute('data-tip', kind === 'list' ? 'New todo list' : 'New note');
      add.appendChild(svgIcon('i-plus', 'i i--sm'));
      add.addEventListener('click', onAdd);
      head.append(make('span', '', label), add);
      group.appendChild(head);
      for (const entry of entries) {
        const item = make('div', 'row tasks-rail__item');
        item.dataset.railId = `${kind}:${entry.id}`;
        item.classList.toggle('is-active', selection?.kind === kind && selection.id === entry.id);
        const open = make('button', 'tasks-rail__open');
        open.type = 'button';
        open.appendChild(make('span', 'row__name trunc', entry.title || (kind === 'note' ? 'Untitled note' : 'Untitled todo list')));
        open.addEventListener('click', () => selectEntry(kind, entry.id));
        const remove = make('button', 'icon-btn icon-btn--danger tasks-rail__delete');
        remove.type = 'button';
        remove.setAttribute('aria-label', kind === 'list' ? 'Delete todo list' : 'Delete note');
        remove.setAttribute('data-tip', kind === 'list' ? 'Delete todo list' : 'Delete note');
        remove.appendChild(svgIcon('i-x', 'i i--sm'));
        remove.addEventListener('click', () => {
          if (kind === 'list') void deleteList(entry.id);
          else void deleteNote(entry.id);
        });
        item.append(open, remove);
        item.addEventListener('contextmenu', (event) => {
          if (event.target instanceof HTMLElement && event.target.closest('.tasks-rail__delete')) return;
          const source = kind === 'list'
            ? board.lists.find((list) => list.id === entry.id)
            : board.notes.find((note) => note.id === entry.id);
          if (source) entryContextMenu(event, kind, source);
        });
        group.appendChild(item);
      }
      rail.appendChild(group);
    };
    section('Todo lists', 'list', board.lists.map((list) => ({ id: list.id, title: list.title })), addList);
    section('Notes', 'note', board.notes.map((note) => ({ id: note.id, title: note.title })), addNote);
    rail.addEventListener('contextmenu', (event) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('.tasks-rail__item, .tasks-rail__head, button')) return;
      showContextMenu(event, [[
        { label: 'New todo list', icon: 'i-plus', run: addList },
        { label: 'New note', icon: 'i-plus', run: addNote }
      ]]);
    });
    return rail;
  }

  function renderList(listId: string, main: HTMLElement): void {
    const list = board.lists.find((entry) => entry.id === listId);
    if (!list) {
      selection = null;
      renderMain();
      return;
    }
    const sheet = make('section', 'tasks-sheet');
    const head = make('header', 'tasks-sheet__head');
    const bar = make('div', 'tasks-sheet__bar');
    bar.appendChild(make('span', 'tasks-sheet__eyebrow', 'Todo list'));
    const remove = make('button', 'icon-btn icon-btn--danger tasks-sheet__delete');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Delete todo list');
    remove.setAttribute('data-tip', 'Delete todo list');
    remove.appendChild(svgIcon('i-x', 'i i--sm'));
    remove.addEventListener('click', () => { void deleteList(list.id); });
    bar.appendChild(remove);
    const title = make('input', 'tasks-sheet__title');
    title.value = list.title;
    title.placeholder = 'Untitled todo list';
    title.dataset.field = 'list-title';
    title.dataset.listId = list.id;
    title.setAttribute('aria-label', 'Todo list title');
    bindCommit(title, { kind: 'list-title', listId: list.id });
    head.append(bar, title);
    sheet.appendChild(head);

    const items = make('div', 'tasks-list');
    if (list.items.length === 0) {
      items.appendChild(make('div', 'tasks-list__empty', 'No items yet'));
    }
    const foot = make('footer', 'tasks-sheet__foot');
    const count = make('span', 'tasks-sheet__count');
    const updateCount = (): void => {
      const done = list.items.filter((entry) => entry.done).length;
      const total = list.items.length;
      count.textContent = `${total} ${total === 1 ? 'item' : 'items'}${done > 0 ? ` · ${done} done` : ''}`;
    };
    updateCount();
    for (const item of list.items) {
      const row = make('div', 'tasks-item');
      row.dataset.itemId = item.id;
      row.classList.toggle('is-done', item.done);
      row.addEventListener('contextmenu', (event) => {
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (target?.closest('input, textarea')) return;
        showContextMenu(event, [
          [{
            label: item.done ? 'Mark as not done' : 'Mark as done',
            icon: 'i-check',
            run: () => toggleItemDone(item)
          }],
          [{ label: 'Delete task', icon: 'i-x', danger: true, run: () => { void deleteItem(item.id); } }]
        ], { footer: list.title || 'Untitled todo list' });
      });
      const checkLabel = make('label', 'check');
      const check = make('input');
      check.type = 'checkbox';
      check.checked = item.done;
      check.setAttribute('aria-label', item.done ? 'Mark task not done' : 'Mark task done');
      const checkBox = make('span', 'check__box');
      checkBox.appendChild(svgIcon('i-check', 'i i--xs'));
      checkLabel.append(check, checkBox);
      check.addEventListener('change', () => {
        row.classList.toggle('is-done', check.checked);
        item.done = check.checked;
        updateCount();
        if (fluidEnabled()) {
          runAnim(checkBox, [
            { transform: 'scale(0.82)' },
            { transform: 'scale(1.16)', offset: 0.58 },
            { transform: 'scale(1)' }
          ], { duration: 360, easing: readEasing('--spring-hero', 'cubic-bezier(0.22, 1, 0.36, 1)') });
        }
        void window.monolithApi.update_task_item(workspaceRoot, item.id, { done: check.checked }).then((result) => {
          if (!result.success) {
            check.checked = !check.checked;
            item.done = check.checked;
            row.classList.toggle('is-done', check.checked);
            updateCount();
            showToast(result.error ?? 'Could not update task');
            return;
          }
          board = result.board;
        });
      });
      const text = make('input', 'field tasks-item__text');
      text.value = item.text;
      text.dataset.field = 'item-text';
      text.dataset.itemId = item.id;
      text.setAttribute('aria-label', 'Task text');
      bindCommit(text, { kind: 'item-text', itemId: item.id });
      const del = make('button', 'icon-btn icon-btn--danger tasks-item__delete');
      del.type = 'button';
      del.setAttribute('aria-label', 'Delete task');
      del.setAttribute('data-tip', 'Delete task');
      del.appendChild(svgIcon('i-x', 'i i--sm'));
      del.addEventListener('click', () => { void deleteItem(item.id); });
      row.append(checkLabel, text, del);
      items.appendChild(row);
    }
    sheet.appendChild(items);

    const addRow = make('div', 'tasks-add');
    const input = make('input', 'field');
    input.placeholder = 'Add item';
    input.setAttribute('aria-label', 'Add item');
    const add = make('button', 'btn', 'Add');
    add.type = 'button';
    const submit = (): void => {
      const value = input.value;
      if (!value.trim()) return;
      input.value = '';
      void mutate(() => window.monolithApi.add_task_item(workspaceRoot, list.id, value));
    };
    add.addEventListener('click', submit);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submit();
      }
    });
    addRow.append(input, add);
    sheet.appendChild(addRow);

    foot.append(make('span', 'setting__hint', 'Changes save automatically.'), count);
    sheet.appendChild(foot);

    const openListMenu = (event: MouseEvent): void => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('.tasks-item, input, textarea')) return;
      showContextMenu(event, [
        [{ label: 'Add item', icon: 'i-plus', run: () => input.focus() }],
        [{ label: 'Delete todo list', icon: 'i-x', danger: true, run: () => { void deleteList(list.id); } }]
      ], { footer: list.title || 'Untitled todo list' });
    };
    head.addEventListener('contextmenu', openListMenu);
    items.addEventListener('contextmenu', openListMenu);
    main.appendChild(sheet);
  }

  function renderNote(noteId: string, main: HTMLElement): void {
    const note = board.notes.find((entry) => entry.id === noteId);
    if (!note) {
      selection = null;
      renderMain();
      return;
    }
    const sheet = make('section', 'tasks-sheet');
    const head = make('header', 'tasks-sheet__head');
    const bar = make('div', 'tasks-sheet__bar');
    const eyebrow = make('span', 'tasks-sheet__eyebrow', 'Note');
    const remove = make('button', 'icon-btn icon-btn--danger tasks-sheet__delete');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Delete note');
    remove.setAttribute('data-tip', 'Delete note');
    remove.appendChild(svgIcon('i-x', 'i i--sm'));
    remove.addEventListener('click', () => { void deleteNote(note.id); });
    bar.append(eyebrow, remove);
    const title = make('input', 'tasks-sheet__title');
    title.value = note.title;
    title.placeholder = 'Untitled note';
    title.dataset.field = 'note-title';
    title.dataset.noteId = note.id;
    title.setAttribute('aria-label', 'Note title');
    bindCommit(title, { kind: 'note-title', noteId: note.id });
    head.append(bar, title);
    head.addEventListener('contextmenu', (event) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('input, textarea')) return;
      showContextMenu(event, [[
        { label: 'Delete note', icon: 'i-x', danger: true, run: () => { void deleteNote(note.id); } }
      ]], { footer: note.title || 'Untitled note' });
    });
    sheet.appendChild(head);

    const body = make('textarea', 'tasks-note__body');
    body.value = note.body;
    body.placeholder = 'Write a note...';
    body.dataset.field = 'note-body';
    body.dataset.noteId = note.id;
    body.setAttribute('aria-label', 'Note body');
    const foot = make('footer', 'tasks-sheet__foot');
    const count = make('span', 'tasks-sheet__count');
    const updateCount = (text: string): void => {
      const words = text.trim() ? text.trim().split(/\s+/).length : 0;
      count.textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
    };
    updateCount(note.body);
    body.addEventListener('input', () => {
      updateCount(body.value);
      window.clearTimeout(bodyTimer);
      bodyTimer = window.setTimeout(() => {
        bodyTimer = 0;
        void persistField({ kind: 'note-body', noteId: note.id }, body.value, body);
      }, 500);
    });
    body.addEventListener('blur', () => {
      if (!bodyTimer) return;
      window.clearTimeout(bodyTimer);
      bodyTimer = 0;
      if (body.value !== savedFieldValue(board, { kind: 'note-body', noteId: note.id })) {
        void persistField({ kind: 'note-body', noteId: note.id }, body.value, body);
      }
    });
    foot.append(make('span', 'setting__hint', 'Changes save automatically.'), count);
    sheet.append(body, foot);
    main.appendChild(sheet);
  }

  function renderMain(): void {
    const main = root.querySelector<HTMLElement>('.tasks-main') ?? make('main', 'tasks-main');
    main.replaceChildren();
    if (loadError) {
      const box = make('div', 'empty tasks-error');
      box.append(make('div', 'empty__title', 'Tasks storage could not be read'), make('div', 'mono-sm tasks-error__detail', loadError));
      const actions = make('div', 'tasks-actions');
      const retry = make('button', 'btn', 'Retry');
      retry.type = 'button';
      retry.addEventListener('click', () => void loadBoard());
      const reset = make('button', 'btn btn--danger', 'Back up and reset');
      reset.type = 'button';
      reset.addEventListener('click', () => {
        void window.monolithApi.reset_task_storage().then((result) => {
          if (!result.success) {
            showToast(result.error ?? 'Could not reset task storage');
            return;
          }
          void loadBoard();
        });
      });
      actions.append(retry, reset);
      box.appendChild(actions);
      main.appendChild(box);
      return;
    }
    if (!selection) {
      const empty = make('div', 'empty tasks-empty');
      empty.append(make('div', 'empty__title', 'No todo lists or notes yet'), make('div', 'setting__hint', 'Create a todo list to track work, or a note to write something down.'));
      const actions = make('div', 'tasks-actions');
      const newList = make('button', 'btn btn--primary', 'New todo list');
      newList.type = 'button';
      newList.addEventListener('click', addList);
      const newNote = make('button', 'btn', 'New note');
      newNote.type = 'button';
      newNote.addEventListener('click', addNote);
      actions.append(newList, newNote);
      empty.appendChild(actions);
      main.appendChild(empty);
      return;
    }
    if (selection.kind === 'list') renderList(selection.id, main);
    else renderNote(selection.id, main);
  }

  function render(): void {
    const nextSelectionKey = selection ? `${selection.kind}:${selection.id}` : loadError ? 'error' : 'empty';
    const fluid = fluidEnabled();
    const previousTops = new Map<string, number>();
    if (fluid && nextSelectionKey === renderedSelection) {
      for (const row of root.querySelectorAll<HTMLElement>('.tasks-item[data-item-id]')) {
        const id = row.dataset.itemId;
        if (id) previousTops.set(id, row.getBoundingClientRect().top);
      }
    }
    root.replaceChildren(renderRail(), make('main', 'tasks-main'));
    renderMain();
    if (!hasLoadedBoard) {
      renderedSelection = nextSelectionKey;
      return;
    }
    const railItems = [...root.querySelectorAll<HTMLElement>('.tasks-rail__item')];
    const nextRailIds = new Set<string>();
    const enteringRail: HTMLElement[] = [];
    for (const item of railItems) {
      const id = item.dataset.railId ?? '';
      if (!id) continue;
      nextRailIds.add(id);
      if (!renderedRailIds.has(id)) enteringRail.push(item);
    }
    renderedRailIds.clear();
    for (const id of nextRailIds) renderedRailIds.add(id);
    enteringRail.forEach((item, index) => {
      const created = freshRailId !== null && item.dataset.railId === freshRailId;
      enterElement(item, created ? 'create' : 'rail', fluid ? Math.min(index * 24, 160) : 0);
    });
    freshRailId = null;

    const main = root.querySelector<HTMLElement>('.tasks-main');
    const rows = [...root.querySelectorAll<HTMLElement>('[data-item-id]')];
    const nextItemIds = new Set<string>();
    const enteringRows: HTMLElement[] = [];
    for (const row of rows) {
      const id = row.dataset.itemId ?? '';
      if (!id) continue;
      nextItemIds.add(id);
      if (!renderedItemIds.has(id)) enteringRows.push(row);
    }
    renderedItemIds.clear();
    for (const id of nextItemIds) renderedItemIds.add(id);
    if (main) {
      if (nextSelectionKey !== renderedSelection) {
        [...main.children].forEach((child, index) => {
          if (!(child instanceof HTMLElement) || child.classList.contains('tasks-banner')) return;
          enterElement(child, 'main', fluid ? Math.min(index * 28, 112) : 0);
        });
      } else {
        enteringRows.forEach((row, index) => {
          enterElement(row, 'row', fluid ? Math.min(index * 28, 140) : 0);
        });
      }
    }
    if (fluid && previousTops.size > 0) {
      const springSoft = readEasing('--spring-soft', 'cubic-bezier(0.22, 1, 0.36, 1)');
      for (const row of root.querySelectorAll<HTMLElement>('.tasks-item[data-item-id]')) {
        const id = row.dataset.itemId;
        if (!id) continue;
        const previous = previousTops.get(id);
        if (previous === undefined) continue;
        const delta = previous - row.getBoundingClientRect().top;
        if (Math.abs(delta) < 0.5) continue;
        runAnim(row, [
          { transform: `translate3d(0, ${delta}px, 0)` },
          { transform: 'translate3d(0, 0, 0)' }
        ], { duration: 480, easing: springSoft });
      }
    }
    renderedSelection = nextSelectionKey;
  }

  function onTasksChange(event: Event): void {
    const workspace = (event as CustomEvent<string>).detail;
    if (disposed || !workspace || !sameRoot(workspace, workspaceRoot)) return;
    requestReload();
  }

  window.addEventListener(EVENTS.tasksChangeWindow, onTasksChange);

  const surface: SurfaceInstance = {
    node: root,
    focus(): void {
      root.querySelector<HTMLElement>('input, textarea, button')?.focus();
    },
    fit(): void {},
    reload(): void {
      void loadBoard(true);
    },
    dispose(): void {
      disposed = true;
      window.clearTimeout(bodyTimer);
      window.removeEventListener(EVENTS.tasksChangeWindow, onTasksChange);
      root.remove();
    }
  };

  render();
  void loadBoard();
  return surface;
}

export function installTasks(): void {
  surfaces.register('tasks', {
    icon: 'i-tasks',
    title: (tab) => tab.title ?? 'Tasks',
    create,
    serialize: () => ({ type: 'tasks' })
  });
}
