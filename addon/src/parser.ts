// Keypad marker-recall parser: a pure state machine with no SDK or DOM imports.
//
// helper/luna-markers.lua implements the same machine in Lua. The test vectors in
// tests/vectors.ts (spec section 3) are the shared contract; both parsers run them.
//
// Grammar:
//   .N.                     goto(N), as soon as the closing dot is typed (Shift not held)
//   Shift + .A. , release   loopNext(A)
//   Shift + .A..B. , release loopRange(A, B)
//   Clear / Esc             cancel
//
// A sequence becomes "shifted" when Shift is down as it starts or goes down during it. A shifted
// sequence runs nothing until Shift is released; then one complete marker is loopNext, two are
// loopRange, and anything else cancels.

export type Command =
  | { kind: 'goto'; a: number }
  | { kind: 'loopNext'; a: number }
  | { kind: 'loopRange'; a: number; b: number };

export type ParserInput =
  | { type: 'dot' }
  | { type: 'digit'; digit: number }
  | { type: 'clear' } // keypad Clear or Esc
  | { type: 'other' } // any other key
  | { type: 'shift'; down: boolean }
  | { type: 'timeout' };

export interface ParserStep {
  /** True when the key belongs to the parser and must not reach LUNA. */
  consumed: boolean;
  /** A finished command. */
  command?: Command;
  /** Why a sequence in progress was dropped. */
  cancelled?: string;
}

/** Largest marker number the SysEx format carries (two 7-bit bytes). */
export const MAX_MARKER_NUMBER = 16383;
const MAX_DIGITS = 5;

export class KeypadParser {
  private shiftDown = false;
  private active = false;
  private shifted = false;
  /** Complete marker numbers in this sequence. */
  private numbers: number[] = [];
  /** Digits of the marker being typed, or null when between markers (no dot open). */
  private digits: string | null = null;

  /** True while a sequence is in progress. */
  get inSequence(): boolean {
    return this.active;
  }

  /** The sequence as typed so far, for feedback: ".4..6" */
  get text(): string {
    if (!this.active) return '';
    let s = this.numbers.map((n) => `.${n}.`).join('');
    if (this.digits !== null) s += `.${this.digits}`;
    return s;
  }

  /** Forget everything, Shift state included (window blur, focus loss). */
  reset(): void {
    this.shiftDown = false;
    this.clear();
  }

  feed(input: ParserInput): ParserStep {
    switch (input.type) {
      case 'shift':
        return this.onShift(input.down);
      case 'timeout':
        return this.active ? this.cancel('timed out', false) : { consumed: false };
      case 'dot':
        return this.onDot();
      case 'digit':
        return this.onDigit(input.digit);
      case 'clear':
        return this.active ? this.cancel('cancelled', true) : { consumed: false };
      case 'other':
        return this.active ? this.cancel('cancelled', false) : { consumed: false };
    }
  }

  private onShift(down: boolean): ParserStep {
    this.shiftDown = down;
    if (!this.active) return { consumed: false };
    if (down) {
      this.shifted = true;
      return { consumed: false };
    }
    if (!this.shifted) return { consumed: false };
    // Shift released on a shifted sequence: resolve it.
    const complete = this.digits === null;
    const numbers = this.numbers;
    this.clear();
    if (!complete || numbers.length === 0) return { consumed: false, cancelled: 'incomplete' };
    if (numbers.length === 1) return { consumed: false, command: { kind: 'loopNext', a: numbers[0] } };
    const [a, b] = numbers;
    if (a === b) return { consumed: false, cancelled: 'same marker' };
    return { consumed: false, command: { kind: 'loopRange', a, b } };
  }

  private onDot(): ParserStep {
    if (!this.active) {
      this.active = true;
      this.shifted = this.shiftDown;
      this.numbers = [];
      this.digits = '';
      return { consumed: true };
    }
    if (this.digits === null) {
      // Opening the next marker of a range.
      if (this.numbers.length >= 2) return this.cancel('too many markers', true);
      this.digits = '';
      return { consumed: true };
    }
    // Closing the marker being typed.
    if (this.digits === '') return this.cancel('no number', true);
    const n = Number(this.digits);
    if (n > MAX_MARKER_NUMBER) return this.cancel('number too large', true);
    if (!this.shifted) {
      this.clear();
      return { consumed: true, command: { kind: 'goto', a: n } };
    }
    this.numbers.push(n);
    this.digits = null;
    return { consumed: true };
  }

  private onDigit(digit: number): ParserStep {
    if (!this.active) return { consumed: false };
    if (this.digits === null) return this.cancel('expected .', true);
    if (this.digits.length >= MAX_DIGITS) return this.cancel('number too large', true);
    this.digits += String(digit);
    return { consumed: true };
  }

  private cancel(reason: string, consumed: boolean): ParserStep {
    this.clear();
    return { consumed, cancelled: reason };
  }

  private clear(): void {
    this.active = false;
    this.shifted = false;
    this.numbers = [];
    this.digits = null;
  }
}

/** Human text for a command: "→ 4", "loop 4 → next", "loop 4 → 6". */
export function describeCommand(c: Command): string {
  switch (c.kind) {
    case 'goto':
      return `Locate ${c.a}`;
    case 'loopNext':
      return `Loop ${c.a} → next`;
    case 'loopRange':
      return `Loop ${c.a} → ${c.b}`;
  }
}
