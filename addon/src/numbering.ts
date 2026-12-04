// Marker numbering (spec section 5). Pure functions over plain marker data, no SDK imports,
// so the rules are tested without an engine.
//
// Timeline mode: 1, 2, 3... by position; markers at the same tick are ordered by rowid.
// Manual mode: the user's numbers, kept in `numbers` ({ [rowid]: number }) and reconciled with
// the markers as they come and go.

export type NumberingMode = 'timeline' | 'manual';

/** What numbering needs from a marker. */
export interface MarkerPos {
  rowid: number;
  tick: number;
}

/** rowid -> number, as stored in session storage (JSON object keys are strings). */
export type NumberMap = Record<string, number>;

export interface NumberingState {
  mode: NumberingMode;
  /** Manual mode only; empty in timeline mode. */
  numbers: NumberMap;
}

/** Markers in timeline order: by tick, then rowid. */
export function timelineOrder<T extends MarkerPos>(markers: readonly T[]): T[] {
  return [...markers].sort((x, y) => x.tick - y.tick || x.rowid - y.rowid);
}

/** 1, 2, 3... in timeline order. */
export function timelineNumbers(markers: readonly MarkerPos[]): NumberMap {
  const out: NumberMap = {};
  timelineOrder(markers).forEach((m, i) => (out[String(m.rowid)] = i + 1));
  return out;
}

function lowestUnused(used: Set<number>): number {
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

/**
 * Bring manual numbers in line with the markers: drop numbers of deleted markers, give new
 * markers the lowest unused number (in timeline order when several arrive at once), and break
 * any duplicate by renumbering the later rowid. Returns a new map.
 */
export function reconcileManual(numbers: NumberMap, markers: readonly MarkerPos[]): NumberMap {
  const alive = new Set(markers.map((m) => String(m.rowid)));
  const out: NumberMap = {};
  const used = new Set<number>();
  // Keep existing numbers, earliest rowid first, so a duplicate loses on the later marker.
  const kept = Object.keys(numbers)
    .filter((k) => alive.has(k))
    .sort((a, b) => Number(a) - Number(b));
  const needs: string[] = [];
  for (const k of kept) {
    const n = numbers[k];
    if (Number.isInteger(n) && n > 0 && !used.has(n)) {
      out[k] = n;
      used.add(n);
    } else needs.push(k);
  }
  const fresh = timelineOrder(markers.filter((m) => !(String(m.rowid) in numbers)));
  for (const k of [...needs, ...fresh.map((m) => String(m.rowid))]) {
    const n = lowestUnused(used);
    out[k] = n;
    used.add(n);
  }
  return out;
}

/** The numbers in effect for `state`. */
export function effectiveNumbers(state: NumberingState, markers: readonly MarkerPos[]): NumberMap {
  return state.mode === 'timeline' ? timelineNumbers(markers) : reconcileManual(state.numbers, markers);
}

/** rowid of the marker numbered `n`, or undefined. */
export function rowidFor(numbers: NumberMap, n: number): number | undefined {
  for (const [k, v] of Object.entries(numbers)) if (v === n) return Number(k);
  return undefined;
}

/**
 * Give marker `rowid` the number `n`. If another marker has `n`, the two swap. Returns a new map.
 */
export function setNumber(numbers: NumberMap, rowid: number, n: number): NumberMap {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`marker number must be a whole number above 0, not ${n}`);
  const out = { ...numbers };
  const key = String(rowid);
  const previous = out[key];
  const holder = rowidFor(out, n);
  if (holder !== undefined && holder !== rowid) {
    if (previous === undefined) delete out[String(holder)];
    else out[String(holder)] = previous;
  }
  out[key] = n;
  return out;
}

/**
 * After a drag: the rows now read `rowids` from top to bottom. The numbers already in use are
 * dealt out again in ascending order, so the set of numbers (gaps included) stays the same.
 */
export function reorder(numbers: NumberMap, rowids: readonly number[]): NumberMap {
  const values = rowids.map((r) => numbers[String(r)]).filter((n): n is number => n !== undefined).sort((a, b) => a - b);
  if (values.length !== rowids.length) throw new Error('reorder: every row needs a number');
  const out: NumberMap = { ...numbers };
  rowids.forEach((r, i) => (out[String(r)] = values[i]));
  return out;
}

/** Rows to show: markers sorted by their number. */
export function byNumber<T extends MarkerPos>(markers: readonly T[], numbers: NumberMap): T[] {
  return [...markers].sort((x, y) => (numbers[String(x.rowid)] ?? Infinity) - (numbers[String(y.rowid)] ?? Infinity) || x.tick - y.tick);
}

/** The next marker on the timeline strictly after `from`'s position, whatever the numbering. */
export function nextOnTimeline<T extends MarkerPos>(markers: readonly T[], from: MarkerPos): T | undefined {
  return timelineOrder(markers).find((m) => m.tick > from.tick);
}

/** The marker whose section holds `tick`: the last one at or before it. */
export function sectionAt<T extends MarkerPos>(markers: readonly T[], tick: number): T | undefined {
  let found: T | undefined;
  for (const m of timelineOrder(markers)) {
    if (m.tick <= tick) found = m;
    else break;
  }
  return found;
}

/**
 * The marker the previous / next buttons go to from the playhead at `tick`: the last one
 * strictly before it, or the first one strictly after it, on the timeline.
 */
export function stepFrom<T extends MarkerPos>(markers: readonly T[], tick: number, direction: -1 | 1): T | undefined {
  const ordered = timelineOrder(markers);
  if (direction > 0) return ordered.find((m) => m.tick > tick);
  let found: T | undefined;
  for (const m of ordered) {
    if (m.tick < tick) found = m;
    else break;
  }
  return found;
}

/** Two maps hold the same numbers. */
export function sameNumbers(a: NumberMap, b: NumberMap): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => a[k] === b[k]);
}
