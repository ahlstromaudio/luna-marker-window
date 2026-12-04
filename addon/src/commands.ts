// goto / loopNext / loopRange against LUNA's transport (spec section 6). Ticks throughout.
// No DOM, so tests run it on Luna.MockEngine.
//
// Every move here is a transport move, not a session edit, so it should add no undo entry.

import type { Command } from './parser';
import { type NumberMap, nextOnTimeline, rowidFor } from './numbering';

export type SyncMode = 'now' | 'next_bar';

export interface TransportSettings {
  /** Locate with seek(), which also collapses the loop range (LUNA's own locate). Default off. */
  clearLoopOnLocate: boolean;
  /** When playing, jump now or at the next bar. */
  sync: SyncMode;
  /** Scroll the timeline to the target. Default on. */
  reveal: boolean;
  /** Start playback after setting a loop while stopped. Default off. */
  playOnLoop: boolean;
}

export const DEFAULT_TRANSPORT_SETTINGS: TransportSettings = {
  clearLoopOnLocate: false,
  sync: 'now',
  reveal: true,
  playOnLoop: false,
};

export interface CommandResult {
  ok: boolean;
  /** For the footer and the helper's notice: "Locate 4 · Chorus" or "No marker 7". */
  message: string;
}

/** The marker numbered `n` under `numbers`. */
export function markerByNumber(session: Luna.Session, numbers: NumberMap, n: number): Luna.Marker | undefined {
  const rowid = rowidFor(numbers, n);
  if (rowid === undefined) return undefined;
  return session.markers.items.find((m) => m.rowid.value === rowid);
}

export function markerPositions(session: Luna.Session): { rowid: number; tick: number; marker: Luna.Marker }[] {
  const out: { rowid: number; tick: number; marker: Luna.Marker }[] = [];
  for (const marker of session.markers.items) {
    const rowid = marker.rowid.value;
    const tick = marker.location.value;
    if (typeof rowid === 'number' && typeof tick === 'number') out.push({ rowid, tick, marker });
  }
  return out;
}

/** The end of the last clip on any track's active playlist, or undefined when there are none. */
export async function lastClipEnd(session: Luna.Session): Promise<number | undefined> {
  let end: number | undefined;
  await session.tracks.membersReady();
  for (const track of session.tracks.items) {
    const pl = session.playlistFor(track);
    if (!pl) continue;
    await pl.clips.load();
    for (const clip of pl.clips.items) {
      const stop = clip.stop.value;
      if (typeof stop === 'number' && (end === undefined || stop > end)) end = stop;
    }
  }
  return end;
}

/** Scroll the timeline to `tick`; `from` is where the playhead was before the move. */
async function reveal(session: Luna.Session, tick: number, from: number, settings: TransportSettings): Promise<void> {
  if (!settings.reveal) return;
  try {
    await session.context.reveal(tick, { direction: tick < from ? 'back' : 'forward' });
  } catch (e) {
    // A headless engine has no timeline to scroll.
    if (!(e instanceof Luna.Unsupported)) throw e;
  }
}

/** Move the playhead to `tick` as section 6 says. */
export async function locate(session: Luna.Session, tick: number, settings: TransportSettings): Promise<void> {
  const t = session.transport;
  const options = t.playing.value ? { sync: settings.sync } : undefined;
  const from = t.tick;
  if (settings.clearLoopOnLocate) await t.seek(tick, options);
  else await t.setPlayStart(tick, options);
  await reveal(session, tick, from, settings);
}

/** Set the loop to [start, stop), turn looping on, put the play start at `start`. */
export async function loopBetween(session: Luna.Session, start: number, stop: number, settings: TransportSettings): Promise<void> {
  const t = session.transport;
  const playing = t.playing.value === true;
  const from = t.tick;
  await t.setLoop(start, stop);
  if (t.looping.value !== true) await t.looping.set(true);
  await t.setPlayStart(start, playing ? { sync: settings.sync } : undefined);
  await reveal(session, start, from, settings);
  if (settings.playOnLoop && !playing) await t.play();
}

const label = (n: number, m: Luna.Marker): string => {
  const name = m.name.value;
  return name ? `${n} · ${name}` : `${n}`;
};

/** Run a parsed command. Never throws for a user mistake: a bad number answers ok: false. */
export async function runCommand(
  session: Luna.Session,
  command: Command,
  numbers: NumberMap,
  settings: TransportSettings,
): Promise<CommandResult> {
  const a = markerByNumber(session, numbers, command.a);
  if (!a || a.location.value === undefined) return { ok: false, message: `No marker ${command.a}` };
  const aTick = a.location.value;

  if (command.kind === 'goto') {
    await locate(session, aTick, settings);
    return { ok: true, message: `Locate ${label(command.a, a)}` };
  }

  if (command.kind === 'loopRange') {
    const b = markerByNumber(session, numbers, command.b);
    if (!b || b.location.value === undefined) return { ok: false, message: `No marker ${command.b}` };
    if (command.a === command.b) return { ok: false, message: 'Same marker' };
    const bTick = b.location.value;
    if (aTick === bTick) return { ok: false, message: `Markers ${command.a} and ${command.b} are at the same position` };
    await loopBetween(session, Math.min(aTick, bTick), Math.max(aTick, bTick), settings);
    return { ok: true, message: `Loop ${command.a} → ${command.b}` };
  }

  // loopNext: the next marker on the timeline after A, else the end of the last clip.
  const positions = markerPositions(session);
  const next = nextOnTimeline(positions, { rowid: a.rowid.value ?? -1, tick: aTick });
  if (next) {
    await loopBetween(session, aTick, next.tick, settings);
    const nextNumber = numbers[String(next.rowid)];
    return { ok: true, message: `Loop ${command.a} → ${nextNumber ?? 'next'}` };
  }
  const end = await lastClipEnd(session);
  if (end === undefined || end <= aTick) return { ok: false, message: `Nothing after marker ${command.a}` };
  await loopBetween(session, aTick, end, settings);
  return { ok: true, message: `Loop ${command.a} → end` };
}
