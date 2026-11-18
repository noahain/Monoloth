import { describe, expect, it } from 'vitest';
import { filterRows } from './palette';

const rows = [
  { id: 'a', label: 'New agent tab', group: 'Actions', hint: 'Ctrl+T', run: () => {} },
  { id: 'b', label: 'Settings', group: 'Actions', hint: 'Ctrl+,', run: () => {} },
  { id: 'c', label: 'package.json', group: 'Files', hint: 'C:\\repo', run: () => {} }
];

describe('palette filtering', () => {
  it('returns every row for an empty query', () => {
    expect(filterRows(rows, '  ')).toHaveLength(3);
  });

  it('matches labels case-insensitively', () => {
    expect(filterRows(rows, 'AGENT').map((row) => row.id)).toEqual(['a']);
  });

  it('matches the hint as well as the label', () => {
    expect(filterRows(rows, 'ctrl+,').map((row) => row.id)).toEqual(['b']);
  });
});
