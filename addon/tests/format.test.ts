import { describe, expect, it } from 'vitest';
import { stepFrom } from '../src/numbering';
import { argbToCss, barsText, lengthBarsText, lengthTimeText, timeText } from '../src/ui/format';

const TPB = Luna.TICKS_PER_BEAT;

describe('display formats', () => {
  it('bars like the ui-kit list window', () => {
    expect(barsText({ bar: 5, beat: 1, tick: 0 })).toBe('5 | 1 | 000');
    expect(barsText({ bar: 2, beat: 2, tick: TPB / 8 })).toBe('2 | 2 | 120');
    expect(barsText(undefined)).toBe('–');
  });

  it('time to a tenth', () => {
    expect(timeText(0)).toBe('00:00.0');
    expect(timeText(16)).toBe('00:16.0');
    expect(timeText(723.56)).toBe('12:03.5');
    expect(timeText(3723)).toBe('1:02:03.0');
    expect(timeText(undefined)).toBe('–');
  });

  it('length in bars, or beats when the markers sit differently in their bars', () => {
    expect(lengthBarsText({ bar: 1, beat: 1, tick: 0 }, { bar: 9, beat: 1, tick: 0 }, 32 * TPB)).toBe('8 bars');
    expect(lengthBarsText({ bar: 1, beat: 1, tick: 0 }, { bar: 2, beat: 1, tick: 0 }, 4 * TPB)).toBe('1 bar');
    expect(lengthBarsText({ bar: 1, beat: 1, tick: 0 }, { bar: 2, beat: 3, tick: 0 }, 6 * TPB)).toBe('6 beats');
    expect(lengthBarsText({ bar: 1, beat: 1, tick: 0 }, { bar: 1, beat: 3, tick: TPB / 2 }, 2.5 * TPB)).toBe('2.5 beats');
    expect(lengthBarsText({ bar: 1, beat: 1, tick: 0 }, undefined, 0)).toBe('');
  });

  it('length in time', () => {
    expect(lengthTimeText(16)).toBe('16.0 s');
    expect(lengthTimeText(64)).toBe('1:04.0');
    expect(lengthTimeText(0)).toBe('');
  });

  it('colour chip from ARGB', () => {
    expect(argbToCss(0xff541f31)).toBe('#541f31');
    expect(argbToCss(undefined)).toContain('var(');
  });
});

describe('previous / next marker from the playhead', () => {
  const markers = [
    { rowid: 1, tick: 0 },
    { rowid: 2, tick: 100 },
    { rowid: 3, tick: 200 },
  ];
  it('steps strictly before and after', () => {
    expect(stepFrom(markers, 100, -1)?.rowid).toBe(1);
    expect(stepFrom(markers, 100, 1)?.rowid).toBe(3);
    expect(stepFrom(markers, 150, -1)?.rowid).toBe(2);
    expect(stepFrom(markers, 150, 1)?.rowid).toBe(3);
  });
  it('has nothing past the ends', () => {
    expect(stepFrom(markers, 0, -1)).toBeUndefined();
    expect(stepFrom(markers, 200, 1)).toBeUndefined();
    expect(stepFrom([], 0, 1)).toBeUndefined();
  });
});
