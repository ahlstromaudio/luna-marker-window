// Where state lives (spec section 5, "Storage"). No DOM.
//
// Per session, in session.storage (non-undoable): context ADD_ON_ID, record "markerWindow",
// fields "mode" and "numbers" ({ [rowid]: number }, Manual only).
// Per computer, in luna.preferences.context(ADD_ON_ID): the defaults below, as one "settings" value.

import { DEFAULT_TRANSPORT_SETTINGS, type TransportSettings } from './commands';
import type { NumberMap, NumberingMode, NumberingState } from './numbering';

export const ADD_ON_ID = 'com.ahlstromaudio.marker-window';
export const RECORD = 'markerWindow';

export interface Settings extends TransportSettings {
  /** Numbering mode for a session that has none stored yet. */
  defaultMode: NumberingMode;
  /** Keypad sequence timeout in the window, milliseconds. */
  timeoutMs: number;
  /** How the list and the playhead readout show positions. */
  format: 'bars' | 'time';
}

export const DEFAULT_SETTINGS: Settings = {
  ...DEFAULT_TRANSPORT_SETTINGS,
  defaultMode: 'timeline',
  timeoutMs: 3000,
  format: 'bars',
};

/** Fill in defaults for anything missing or of the wrong type. */
export function normaliseSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Settings, unknown>>;
  const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
  return {
    defaultMode: r.defaultMode === 'manual' ? 'manual' : 'timeline',
    timeoutMs: typeof r.timeoutMs === 'number' && r.timeoutMs >= 500 && r.timeoutMs <= 30000 ? r.timeoutMs : DEFAULT_SETTINGS.timeoutMs,
    format: r.format === 'time' ? 'time' : 'bars',
    clearLoopOnLocate: bool(r.clearLoopOnLocate, DEFAULT_SETTINGS.clearLoopOnLocate),
    sync: r.sync === 'next_bar' ? 'next_bar' : 'now',
    reveal: bool(r.reveal, DEFAULT_SETTINGS.reveal),
    playOnLoop: bool(r.playOnLoop, DEFAULT_SETTINGS.playOnLoop),
  };
}

export async function loadSettings(luna: Luna.Client): Promise<Settings> {
  try {
    return normaliseSettings(await luna.preferences.context(ADD_ON_ID).get('settings'));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(luna: Luna.Client, settings: Settings): Promise<void> {
  await luna.preferences.context(ADD_ON_ID).set('settings', settings);
}

function cleanNumbers(raw: unknown): NumberMap {
  const out: NumberMap = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (/^\d+$/.test(k) && typeof v === 'number' && Number.isInteger(v) && v > 0) out[k] = v;
    }
  }
  return out;
}

/** The session's numbering state as stored. `mode` is undefined when the session has none yet. */
export class SessionNumberingStore {
  readonly context: Luna.StorageContext;

  constructor(readonly session: Luna.Session) {
    this.context = session.storage.context(ADD_ON_ID);
  }

  async load(): Promise<void> {
    await this.context.load();
  }

  read(defaultMode: NumberingMode): NumberingState & { stored: boolean } {
    const mode = this.context.value<string>(RECORD, 'mode').value;
    const numbers = cleanNumbers(this.context.value(RECORD, 'numbers').value);
    if (mode === 'timeline' || mode === 'manual') return { mode, numbers: mode === 'manual' ? numbers : {}, stored: true };
    return { mode: defaultMode, numbers: {}, stored: false };
  }

  /** Follow changes made by anyone (another window, undo of nothing, a reload). */
  onChange(fn: () => void): Luna.Unsubscribe {
    const stops = [this.context.value(RECORD, 'mode').onChange(fn), this.context.value(RECORD, 'numbers').onChange(fn)];
    return () => stops.forEach((s) => s());
  }

  async write(state: NumberingState): Promise<void> {
    await this.put('mode', state.mode);
    await this.put('numbers', state.mode === 'manual' ? state.numbers : {});
  }

  private async put(field: string, value: unknown): Promise<void> {
    const records = this.context.records.value ?? [];
    const exists = records.includes(RECORD) && this.context.value(RECORD, field).value !== undefined;
    if (exists) await this.context.set(RECORD, field, value);
    else await this.context.add(RECORD, field, value);
  }
}
