// The Add On's state for one session, with no DOM: numbering (kept in session storage and
// reconciled with the markers), commands from the page and from the keypad helper's SysEx,
// and the helper's ping. main.ts renders it; the tests drive it on Luna.MockEngine.

import { type CommandResult, runCommand, markerPositions } from './commands';
import {
  type NumberMap,
  type NumberingMode,
  type NumberingState,
  effectiveNumbers,
  reorder,
  sameNumbers,
  setNumber,
  timelineNumbers,
} from './numbering';
import { type Command, describeCommand } from './parser';
import { decodeSysEx } from './sysex';
import { type Settings, SessionNumberingStore } from './storage';

/** How long after the helper's last ping it still counts as connected (it pings every 10 s). */
export const HELPER_TIMEOUT_MS = 25_000;

export interface LastCommand {
  text: string;
  ok: boolean;
  source: 'window' | 'keypad helper';
  at: number;
}

export class MarkerWindowController {
  readonly store: SessionNumberingStore;
  private state: NumberingState = { mode: 'timeline', numbers: {} };
  private current: NumberMap = {};
  private releases: Luna.Unsubscribe[] = [];
  private markerReleases: Luna.Unsubscribe[] = [];
  private listeners = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private writing: Promise<void> = Promise.resolve();
  private disposed = false;
  last: LastCommand | undefined;
  /** Date.now() of the helper's last ping or command, if any. */
  lastHelperContact: number | undefined;

  constructor(
    readonly luna: Luna.Client,
    readonly session: Luna.Session,
    public settings: Settings,
    private readonly now: () => number = Date.now,
  ) {
    this.store = new SessionNumberingStore(session);
  }

  get mode(): NumberingMode {
    return this.state.mode;
  }

  /** rowid -> number in effect now. */
  get numbers(): NumberMap {
    return this.current;
  }

  numberOf(marker: Luna.Marker): number | undefined {
    const rowid = marker.rowid.value;
    return rowid === undefined ? undefined : this.current[String(rowid)];
  }

  helperConnected(): boolean {
    return this.lastHelperContact !== undefined && this.now() - this.lastHelperContact < HELPER_TIMEOUT_MS;
  }

  onUpdate(fn: () => void): Luna.Unsubscribe {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }

  async start(): Promise<void> {
    await this.session.markers.membersReady();
    await this.store.load();
    const read = this.store.read(this.settings.defaultMode);
    this.state = { mode: read.mode, numbers: read.numbers };
    if (!read.stored && read.mode === 'manual') {
      // A new session whose default is Manual starts from the timeline numbers.
      this.state.numbers = timelineNumbers(markerPositions(this.session));
      await this.persist();
    }
    this.reconcile();
    this.releases.push(this.session.markers.onChange(() => this.reconcile()));
    this.releases.push(
      this.store.onChange(() => {
        const r = this.store.read(this.settings.defaultMode);
        if (!r.stored) return;
        this.state = { mode: r.mode, numbers: r.numbers };
        this.reconcile();
      }),
    );
  }

  /** Recompute numbers from the markers; in Manual, store any change (new or deleted markers). */
  reconcile(): void {
    if (this.disposed) return;
    this.watchMarkers();
    const next = effectiveNumbers(this.state, markerPositions(this.session));
    if (this.state.mode === 'manual' && !sameNumbers(next, this.state.numbers)) {
      this.state = { mode: 'manual', numbers: next };
      void this.persist();
    }
    this.current = next;
    this.notify();
  }

  /** Timeline numbers follow positions, so follow every marker's location. */
  private watchMarkers(): void {
    for (const r of this.markerReleases) r();
    this.markerReleases = this.session.markers.items.map((m) =>
      m.location.onChange(() => {
        if (this.state.mode === 'timeline') {
          this.current = timelineNumbers(markerPositions(this.session));
          this.notify();
        }
      }),
    );
  }

  private persist(): Promise<void> {
    const state = { mode: this.state.mode, numbers: { ...this.state.numbers } };
    this.writing = this.writing.then(() => this.store.write(state)).catch((e) => console.error('Marker Window: saving numbers failed', e));
    return this.writing;
  }

  /** Wait for pending storage writes (tests, and before switching sessions). */
  flush(): Promise<void> {
    return this.writing;
  }

  async setMode(mode: NumberingMode): Promise<void> {
    if (mode === this.state.mode) return;
    // Switching to Manual freezes the timeline numbers; back to Timeline drops the manual ones.
    this.state = mode === 'manual' ? { mode, numbers: timelineNumbers(markerPositions(this.session)) } : { mode, numbers: {} };
    this.reconcile();
    await this.persist();
  }

  /** Manual mode: reset to timeline order without leaving Manual. */
  async renumberByTimeline(): Promise<void> {
    if (this.state.mode !== 'manual') return;
    this.state = { mode: 'manual', numbers: timelineNumbers(markerPositions(this.session)) };
    this.reconcile();
    await this.persist();
  }

  /** Manual mode: give a marker a number; a taken number swaps. */
  async setNumber(rowid: number, n: number): Promise<void> {
    if (this.state.mode !== 'manual') return;
    this.state = { mode: 'manual', numbers: setNumber(this.state.numbers, rowid, n) };
    this.reconcile();
    await this.persist();
  }

  /** Manual mode: the rows were dragged into this order. */
  async reorder(rowids: number[]): Promise<void> {
    if (this.state.mode !== 'manual') return;
    this.state = { mode: 'manual', numbers: reorder(this.state.numbers, rowids) };
    this.reconcile();
    await this.persist();
  }

  /** Run a command; commands run one at a time, in the order they arrive. */
  run(command: Command, source: LastCommand['source'] = 'window'): Promise<CommandResult> {
    const job = this.queue.then(async () => {
      let result: CommandResult;
      try {
        result = await runCommand(this.session, command, this.current, this.settings);
      } catch (e) {
        result = { ok: false, message: `${describeCommand(command)} failed: ${(e as Error).message ?? e}` };
      }
      this.last = { text: result.message, ok: result.ok, source, at: this.now() };
      this.notify();
      return result;
    });
    this.queue = job.catch(() => undefined);
    return job;
  }

  /** True when LUNA lists a MIDI device the helper can send on (an IAC Driver bus, or one named "LUNA Markers"). */
  helperDeviceListed(): boolean {
    return this.luna.midiDevices.items.some((d) => /LUNA Markers|IAC/i.test(d.name.value ?? ''));
  }

  /** Handle one SysEx from LUNA's MIDI input. Returns whether it was ours. */
  handleSysEx(bytes: readonly number[]): boolean {
    const message = decodeSysEx(bytes);
    if (!message) return false;
    this.lastHelperContact = this.now();
    if (message.kind === 'ping') this.notify();
    else void this.run(message, 'keypad helper');
    return true;
  }

  /** Listen for the helper on every MIDI device LUNA hears. */
  async listenForHelper(): Promise<void> {
    await this.luna.midiDevices.load();
    const input = new Luna.MidiInput(this.luna);
    this.releases.push(
      input.onSysEx('all', (bytes) => {
        this.handleSysEx(bytes);
      }),
    );
    this.releases.push(this.luna.midiDevices.onChange(() => this.notify()));
  }

  dispose(): void {
    this.disposed = true;
    for (const r of [...this.releases, ...this.markerReleases]) r();
    this.releases = [];
    this.markerReleases = [];
    this.listeners.clear();
  }
}
