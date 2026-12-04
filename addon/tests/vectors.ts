// Spec section 3 test vectors: the contract src/parser.ts and helper/luna-markers.lua share.
//
// Keys: '.' keypad decimal, '0'-'9' keypad digits, 'S↓' / 'S↑' Shift, 'Esc', 'Clear',
// 'x' any other key, 'T' the sequence timeout.
// `out` lists every outcome in order: 'goto(4)', 'loopNext(4)', 'loopRange(4,6)' or 'cancel'.
// `consumed` (optional) is, per key, whether the parser swallows it. Shift is never swallowed.

export interface Vector {
  name: string;
  keys: string[];
  out: string[];
  consumed?: boolean[];
}

export const VECTORS: Vector[] = [
  { name: '. 4 .', keys: ['.', '4', '.'], out: ['goto(4)'], consumed: [true, true, true] },
  { name: '. 1 2 .', keys: ['.', '1', '2', '.'], out: ['goto(12)'] },
  { name: 'Shift . 4 . release', keys: ['S↓', '.', '4', '.', 'S↑'], out: ['loopNext(4)'], consumed: [false, true, true, true, false] },
  { name: 'Shift . 4 . . 6 . release', keys: ['S↓', '.', '4', '.', '.', '6', '.', 'S↑'], out: ['loopRange(4,6)'] },
  { name: 'Shift . 6 . . 4 . release', keys: ['S↓', '.', '6', '.', '.', '4', '.', 'S↑'], out: ['loopRange(6,4)'] },
  { name: 'Shift . 4 . . 6 release (incomplete)', keys: ['S↓', '.', '4', '.', '.', '6', 'S↑'], out: ['cancel'] },
  { name: '. 4 Esc', keys: ['.', '4', 'Esc'], out: ['cancel'], consumed: [true, true, true] },
  { name: '. 4 Clear', keys: ['.', '4', 'Clear'], out: ['cancel'] },
  { name: '. . (no number)', keys: ['.', '.'], out: ['cancel'] },
  { name: '. 4 . . 6 . without Shift', keys: ['.', '4', '.', '.', '6', '.'], out: ['goto(4)', 'goto(6)'] },
  { name: '4 alone passes through', keys: ['4'], out: [], consumed: [false] },
  // Beyond the spec's table: rules from section 3 and 4.
  { name: 'Shift . 4 . . 4 . release (same marker)', keys: ['S↓', '.', '4', '.', '.', '4', '.', 'S↑'], out: ['cancel'] },
  { name: 'timeout cancels', keys: ['.', '4', 'T'], out: ['cancel'] },
  { name: 'other key cancels and passes through', keys: ['.', '4', 'x'], out: ['cancel'], consumed: [true, true, false] },
  { name: 'Esc with nothing in progress passes through', keys: ['Esc'], out: [], consumed: [false] },
  { name: 'Shift pressed mid-sequence makes it a loop', keys: ['.', '4', 'S↓', '.', 'S↑'], out: ['loopNext(4)'] },
  { name: 'Shift released before the closing dot cancels', keys: ['S↓', '.', '4', 'S↑'], out: ['cancel'] },
  { name: 'a third marker cancels', keys: ['S↓', '.', '1', '.', '.', '2', '.', '.', 'S↑'], out: ['cancel'] },
  { name: 'digit between markers cancels', keys: ['S↓', '.', '1', '.', '2', 'S↑'], out: ['cancel'] },
  { name: 'Shift alone does nothing', keys: ['S↓', 'S↑'], out: [] },
  { name: 'number too large cancels', keys: ['.', '1', '6', '3', '8', '4', '.'], out: ['cancel'] },
  { name: 'largest number', keys: ['.', '1', '6', '3', '8', '3', '.'], out: ['goto(16383)'] },
];
