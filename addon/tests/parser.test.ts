import { describe, expect, it } from 'vitest';
import { type Command, KeypadParser, type ParserInput } from '../src/parser';
import { VECTORS } from './vectors';

export function keyToInput(key: string): ParserInput {
  if (key === '.') return { type: 'dot' };
  if (/^\d$/.test(key)) return { type: 'digit', digit: Number(key) };
  if (key === 'S↓') return { type: 'shift', down: true };
  if (key === 'S↑') return { type: 'shift', down: false };
  if (key === 'Esc' || key === 'Clear') return { type: 'clear' };
  if (key === 'T') return { type: 'timeout' };
  return { type: 'other' };
}

export function commandText(c: Command): string {
  return c.kind === 'loopRange' ? `loopRange(${c.a},${c.b})` : `${c.kind}(${c.a})`;
}

describe('KeypadParser (spec section 3 vectors)', () => {
  for (const v of VECTORS) {
    it(v.name, () => {
      const p = new KeypadParser();
      const out: string[] = [];
      const consumed: boolean[] = [];
      for (const key of v.keys) {
        const step = p.feed(keyToInput(key));
        consumed.push(step.consumed);
        if (step.command) out.push(commandText(step.command));
        if (step.cancelled) out.push('cancel');
      }
      expect(out).toEqual(v.out);
      if (v.consumed) expect(consumed).toEqual(v.consumed);
      expect(p.inSequence).toBe(false);
    });
  }

  it('shows the sequence as it is typed', () => {
    const p = new KeypadParser();
    const texts: string[] = [];
    for (const key of ['S↓', '.', '4', '.', '.', '6', '.']) {
      p.feed(keyToInput(key));
      texts.push(p.text);
    }
    expect(texts).toEqual(['', '.', '.4', '.4.', '.4..', '.4..6', '.4..6.']);
  });

  it('gives a reason when it cancels', () => {
    const p = new KeypadParser();
    p.feed({ type: 'shift', down: true });
    for (const k of ['.', '4', '.', '.', '4', '.']) p.feed(keyToInput(k));
    expect(p.feed({ type: 'shift', down: false }).cancelled).toBe('same marker');
  });
});
