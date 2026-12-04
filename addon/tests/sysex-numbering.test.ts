import { describe, expect, it } from 'vitest';
import { decodeSysEx, encodeSysEx, type SysExMessage } from '../src/sysex';
import {
  byNumber,
  nextOnTimeline,
  reconcileManual,
  reorder,
  rowidFor,
  sectionAt,
  setNumber,
  timelineNumbers,
} from '../src/numbering';

describe('SysEx', () => {
  const cases: SysExMessage[] = [
    { kind: 'goto', a: 4 },
    { kind: 'goto', a: 0 },
    { kind: 'loopNext', a: 128 },
    { kind: 'loopRange', a: 4, b: 6 },
    { kind: 'loopRange', a: 16383, b: 1 },
    { kind: 'ping' },
  ];
  for (const c of cases) {
    it(`round-trips ${JSON.stringify(c)}`, () => {
      expect(decodeSysEx(encodeSysEx(c))).toEqual(c);
    });
  }

  it('matches the spec bytes', () => {
    expect(encodeSysEx({ kind: 'goto', a: 4 })).toEqual([0xf0, 0x7d, 0x4c, 0x4d, 0x01, 0x00, 0x04, 0x00, 0x00, 0xf7]);
    expect(encodeSysEx({ kind: 'loopRange', a: 130, b: 6 })).toEqual([0xf0, 0x7d, 0x4c, 0x4d, 0x03, 0x01, 0x02, 0x00, 0x06, 0xf7]);
    expect(encodeSysEx({ kind: 'ping' })).toEqual([0xf0, 0x7d, 0x4c, 0x4d, 0x7f, 0, 0, 0, 0, 0xf7]);
  });

  it('ignores anything else', () => {
    expect(decodeSysEx([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7])).toBeUndefined();
    expect(decodeSysEx([0xf0, 0x7d, 0x4c, 0x4d, 0x05, 0, 4, 0, 0, 0xf7])).toBeUndefined();
    expect(decodeSysEx([0xf0, 0x7d, 0x4c, 0x4d, 0x01, 0, 4, 0, 0xf7])).toBeUndefined();
    expect(decodeSysEx([0xf0, 0x7d, 0x4c, 0x4e, 0x01, 0, 4, 0, 0, 0xf7])).toBeUndefined();
  });

  it('refuses numbers it cannot carry', () => {
    expect(() => encodeSysEx({ kind: 'goto', a: 16384 })).toThrow(RangeError);
  });
});

describe('numbering', () => {
  const m = (rowid: number, tick: number) => ({ rowid, tick });

  it('numbers by position, same tick by rowid', () => {
    expect(timelineNumbers([m(5, 300), m(2, 100), m(9, 100), m(1, 200)])).toEqual({ '2': 1, '9': 2, '1': 3, '5': 4 });
  });

  it('renumbers everything after a marker added earlier', () => {
    const before = timelineNumbers([m(1, 100), m(2, 200)]);
    const after = timelineNumbers([m(1, 100), m(2, 200), m(3, 50)]);
    expect(before).toEqual({ '1': 1, '2': 2 });
    expect(after).toEqual({ '3': 1, '1': 2, '2': 3 });
  });

  it('manual: keeps numbers when markers move or are added; new ones get the lowest unused', () => {
    const numbers = { '1': 1, '2': 3 };
    expect(reconcileManual(numbers, [m(1, 900), m(2, 100), m(3, 50)])).toEqual({ '1': 1, '2': 3, '3': 2 });
  });

  it('manual: drops deleted markers', () => {
    expect(reconcileManual({ '1': 1, '2': 2, '3': 3 }, [m(1, 0), m(3, 10)])).toEqual({ '1': 1, '3': 3 });
  });

  it('manual: several new markers are numbered in timeline order', () => {
    expect(reconcileManual({ '1': 2 }, [m(1, 0), m(7, 300), m(8, 100)])).toEqual({ '1': 2, '8': 1, '7': 3 });
  });

  it('manual: a duplicate is broken on the later rowid', () => {
    expect(reconcileManual({ '1': 2, '2': 2 }, [m(1, 0), m(2, 10)])).toEqual({ '1': 2, '2': 1 });
  });

  it('manual: a taken number swaps', () => {
    expect(setNumber({ '1': 1, '2': 2, '3': 3 }, 3, 1)).toEqual({ '1': 3, '2': 2, '3': 1 });
    expect(setNumber({ '1': 1, '2': 2 }, 2, 7)).toEqual({ '1': 1, '2': 7 });
    expect(() => setNumber({ '1': 1 }, 1, 0)).toThrow(RangeError);
  });

  it('manual: drag reorder deals the same numbers out again', () => {
    expect(reorder({ '1': 1, '2': 2, '3': 5 }, [3, 1, 2])).toEqual({ '3': 1, '1': 2, '2': 5 });
  });

  it('finds markers by number and orders rows by number', () => {
    const numbers = { '1': 2, '2': 1 };
    expect(rowidFor(numbers, 1)).toBe(2);
    expect(rowidFor(numbers, 3)).toBeUndefined();
    expect(byNumber([m(1, 0), m(2, 100)], numbers).map((x) => x.rowid)).toEqual([2, 1]);
  });

  it('next marker is the next on the timeline, whatever the numbers', () => {
    const markers = [m(1, 0), m(2, 400), m(3, 200), m(4, 200)];
    expect(nextOnTimeline(markers, m(1, 0))?.rowid).toBe(3);
    expect(nextOnTimeline(markers, m(3, 200))?.rowid).toBe(2);
    expect(nextOnTimeline(markers, m(2, 400))).toBeUndefined();
  });

  it('finds the section holding a tick', () => {
    const markers = [m(1, 100), m(2, 400)];
    expect(sectionAt(markers, 50)).toBeUndefined();
    expect(sectionAt(markers, 100)?.rowid).toBe(1);
    expect(sectionAt(markers, 399)?.rowid).toBe(1);
    expect(sectionAt(markers, 1000)?.rowid).toBe(2);
  });
});
