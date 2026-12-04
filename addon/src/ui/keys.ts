// Keypad marker recall while the window has focus (spec section 7, "Focused-window keys").
// Only keypad keys are captured; top-row digits always go on to LUNA. Keys the parser does not
// consume are left alone, so LUNA's own shortcuts keep working in the window.

import { type Command, KeypadParser, type ParserInput } from '../parser';

export interface KeypadHandlers {
  command(command: Command): void;
  /** The sequence typed so far, '' when none. */
  progress(text: string): void;
  cancelled(reason: string): void;
  timeoutMs(): number;
}

function inputFor(e: KeyboardEvent): ParserInput | undefined {
  if (e.code === 'NumpadDecimal') return { type: 'dot' };
  const digit = /^Numpad(\d)$/.exec(e.code);
  if (digit) return { type: 'digit', digit: Number(digit[1]) };
  // The Mac keypad's Clear key reports NumLock in WebKit and Chrome.
  if (e.code === 'NumpadClear' || e.code === 'NumLock' || e.key === 'Clear' || e.code === 'Escape') return { type: 'clear' };
  if (e.key === 'Shift') return undefined;
  return { type: 'other' };
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

/** Install the listeners; returns the function that removes them. */
export function bindKeypad(handlers: KeypadHandlers, target: Window = window): () => void {
  const parser = new KeypadParser();
  let shift = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const report = (step: ReturnType<KeypadParser['feed']>): void => {
    if (step.command) handlers.command(step.command);
    if (step.cancelled) handlers.cancelled(step.cancelled);
    handlers.progress(parser.text);
    if (timer) clearTimeout(timer);
    timer = parser.inSequence ? setTimeout(() => report(parser.feed({ type: 'timeout' })), handlers.timeoutMs()) : undefined;
  };

  const setShift = (down: boolean): void => {
    if (down === shift) return;
    shift = down;
    report(parser.feed({ type: 'shift', down }));
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (isTyping(e.target)) return;
    if (e.key === 'Shift') {
      if (!e.repeat) setShift(true);
      return;
    }
    setShift(e.shiftKey); // a Shift pressed before the window had focus
    const input = inputFor(e);
    if (!input) return;
    if (input.type === 'other' && !parser.inSequence) return;
    if (e.repeat && parser.inSequence) {
      e.preventDefault();
      return;
    }
    const step = parser.feed(input);
    if (step.consumed) {
      e.preventDefault();
      e.stopPropagation();
    }
    report(step);
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    if (e.key === 'Shift' || (shift && !e.shiftKey)) setShift(false);
  };

  const onBlur = (): void => {
    const was = parser.inSequence;
    parser.reset();
    shift = false;
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (was) handlers.cancelled('window lost focus');
    handlers.progress('');
  };

  target.addEventListener('keydown', onKeyDown, true);
  target.addEventListener('keyup', onKeyUp, true);
  target.addEventListener('blur', onBlur);
  return () => {
    target.removeEventListener('keydown', onKeyDown, true);
    target.removeEventListener('keyup', onKeyUp, true);
    target.removeEventListener('blur', onBlur);
    if (timer) clearTimeout(timer);
  };
}
