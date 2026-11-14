import { describe, expect, it } from 'vitest';
import { indicatorStyle } from './shell';

describe('shell indicator', () => {
  it('maps the active tab rect to width and left', () => {
    expect(indicatorStyle({ offsetWidth: 120, offsetLeft: 8 })).toEqual({
      width: '120px',
      left: '8px'
    });
  });

  it('handles a zero-width tab', () => {
    expect(indicatorStyle({ offsetWidth: 0, offsetLeft: 0 })).toEqual({
      width: '0px',
      left: '0px'
    });
  });
});
