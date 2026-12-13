import { describe, expect, it } from 'vitest';
import { delimiterForPath, parseDelimited } from './csv';

describe('parseDelimited', () => {
  it('parses comma-separated rows', () => {
    expect(parseDelimited('name,age\nalice,30\nbob,25', ',')).toEqual([
      ['name', 'age'],
      ['alice', '30'],
      ['bob', '25']
    ]);
  });

  it('handles quoted fields containing the delimiter', () => {
    expect(parseDelimited('name,note\n"alice, a","hi, there"', ',')).toEqual([
      ['name', 'note'],
      ['alice, a', 'hi, there']
    ]);
  });

  it('unescapes doubled quotes inside quoted fields', () => {
    expect(parseDelimited('quote\n"she said ""hi"""', ',')).toEqual([
      ['quote'],
      ['she said "hi"']
    ]);
  });

  it('keeps newlines inside quoted fields', () => {
    expect(parseDelimited('a,b\n"x\ny",z', ',')).toEqual([
      ['a', 'b'],
      ['x\ny', 'z']
    ]);
  });

  it('handles CRLF row endings', () => {
    expect(parseDelimited('a,b\r\nc,d\r\n', ',')).toEqual([
      ['a', 'b'],
      ['c', 'd']
    ]);
  });

  it('does not add a trailing row for a final newline', () => {
    expect(parseDelimited('a,b\n', ',')).toEqual([['a', 'b']]);
  });

  it('skips blank lines instead of rendering one-cell rows', () => {
    expect(parseDelimited('a,b\n\nc,d\n\n', ',')).toEqual([
      ['a', 'b'],
      ['c', 'd']
    ]);
    expect(parseDelimited('a,b\n""\n', ',')).toEqual([
      ['a', 'b'],
      ['']
    ]);
  });

  it('returns no rows for empty text', () => {
    expect(parseDelimited('', ',')).toEqual([]);
  });

  it('keeps ragged rows and trailing empty fields', () => {
    expect(parseDelimited('a,b,\nshort', ',')).toEqual([
      ['a', 'b', ''],
      ['short']
    ]);
  });

  it('parses tab-separated text with the tab delimiter', () => {
    expect(parseDelimited('a\tb\n"x\ty"\tz', '\t')).toEqual([
      ['a', 'b'],
      ['x\ty', 'z']
    ]);
  });
});

describe('delimiterForPath', () => {
  it('uses tabs for tsv and commas otherwise', () => {
    expect(delimiterForPath('data.tsv')).toBe('\t');
    expect(delimiterForPath('data.csv')).toBe(',');
    expect(delimiterForPath('DATA.CSV')).toBe(',');
  });
});
