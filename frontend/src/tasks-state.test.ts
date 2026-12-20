import { describe, expect, it } from 'vitest';
import { hasDirtyDraft, nextSelection, savedFieldValue } from './tasks-state';
import type { TaskBoard } from './tauri-bridge';

const board: TaskBoard = {
  lists: [
    {
      id: 'l1',
      title: 'To do',
      items: [
        { id: 'i1', text: 'Fix login', done: false, createdAt: 1, updatedAt: 1 }
      ]
    }
  ],
  notes: [
    { id: 'n1', title: 'Deploy', body: 'Steps', updatedAt: 1 }
  ]
};

describe('nextSelection', () => {
  it('keeps a selection that still exists', () => {
    expect(nextSelection(board, { kind: 'list', id: 'l1' })).toEqual({ kind: 'list', id: 'l1' });
    expect(nextSelection(board, { kind: 'note', id: 'n1' })).toEqual({ kind: 'note', id: 'n1' });
  });

  it('falls back to the first list, then first note, then null', () => {
    expect(nextSelection(board, { kind: 'list', id: 'gone' })).toEqual({ kind: 'list', id: 'l1' });
    expect(nextSelection({ lists: [], notes: board.notes }, null)).toEqual({ kind: 'note', id: 'n1' });
    expect(nextSelection({ lists: [], notes: [] }, null)).toBeNull();
  });
});

describe('savedFieldValue', () => {
  it('resolves list titles, item text, and note fields', () => {
    expect(savedFieldValue(board, { kind: 'list-title', listId: 'l1' })).toBe('To do');
    expect(savedFieldValue(board, { kind: 'item-text', itemId: 'i1' })).toBe('Fix login');
    expect(savedFieldValue(board, { kind: 'note-title', noteId: 'n1' })).toBe('Deploy');
    expect(savedFieldValue(board, { kind: 'note-body', noteId: 'n1' })).toBe('Steps');
  });

  it('returns empty text for missing entities', () => {
    expect(savedFieldValue(board, { kind: 'item-text', itemId: 'gone' })).toBe('');
    expect(savedFieldValue(board, { kind: 'note-body', noteId: 'gone' })).toBe('');
  });
});

describe('hasDirtyDraft', () => {
  it('is dirty only for a focused changed field or a pending save', () => {
    expect(hasDirtyDraft([{ focused: true, value: 'New', savedValue: 'Old' }], 0)).toBe(true);
    expect(hasDirtyDraft([{ focused: true, value: 'Old', savedValue: 'Old' }], 0)).toBe(false);
    expect(hasDirtyDraft([{ focused: false, value: 'New', savedValue: 'Old' }], 0)).toBe(false);
    expect(hasDirtyDraft([], 1)).toBe(true);
  });
});
