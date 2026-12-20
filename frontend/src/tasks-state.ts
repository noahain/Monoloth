import type { TaskBoard } from './tauri-bridge';

export type TaskSelection = { kind: 'list'; id: string } | { kind: 'note'; id: string };

export type TaskFieldRef =
  | { kind: 'list-title'; listId: string }
  | { kind: 'item-text'; itemId: string }
  | { kind: 'note-title'; noteId: string }
  | { kind: 'note-body'; noteId: string };

export function nextSelection(board: TaskBoard, current: TaskSelection | null): TaskSelection | null {
  if (current?.kind === 'list' && board.lists.some((list) => list.id === current.id)) return current;
  if (current?.kind === 'note' && board.notes.some((note) => note.id === current.id)) return current;
  const firstList = board.lists[0];
  if (firstList) return { kind: 'list', id: firstList.id };
  const firstNote = board.notes[0];
  if (firstNote) return { kind: 'note', id: firstNote.id };
  return null;
}

export function savedFieldValue(board: TaskBoard, ref: TaskFieldRef): string {
  if (ref.kind === 'list-title') {
    return board.lists.find((list) => list.id === ref.listId)?.title ?? '';
  }
  if (ref.kind === 'item-text') {
    for (const list of board.lists) {
      const item = list.items.find((entry) => entry.id === ref.itemId);
      if (item) return item.text;
    }
    return '';
  }
  const note = board.notes.find((entry) => entry.id === ref.noteId);
  if (!note) return '';
  return ref.kind === 'note-title' ? note.title : note.body;
}

export function hasDirtyDraft(
  fields: Array<{ focused: boolean; value: string; savedValue: string }>,
  pendingSaves: number
): boolean {
  if (pendingSaves > 0) return true;
  return fields.some((field) => field.focused && field.value !== field.savedValue);
}
