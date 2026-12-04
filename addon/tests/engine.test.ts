// Against Luna.MockEngine: no LUNA needed.
import { describe, expect, it } from 'vitest';
import { DEFAULT_TRANSPORT_SETTINGS, runCommand } from '../src/commands';
import { MarkerWindowController } from '../src/controller';
import { timelineNumbers } from '../src/numbering';
import { ADD_ON_ID, DEFAULT_SETTINGS, RECORD, loadSettings, saveSettings } from '../src/storage';
import { encodeSysEx } from '../src/sysex';

const BAR = Luna.WHOLE_NOTE;

/** A session with markers at bars 1, 9, 25 (Intro, Verse 1, Chorus) and a clip to bar 41. */
async function connected(options: { markers?: [number, string][]; clipTo?: number } = {}) {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { name: 'Demo', tracks: ['Vocal', 'Keys'] });
  engine.addMidiDevice('LUNA Markers', { uid: 'lm' });
  if (options.clipTo !== undefined) engine.addMidiClip('abc', 'Keys', { startTick: 0, stopTick: options.clipTo });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  for (const [tick, name] of options.markers ?? [[0, 'Intro'], [8 * BAR, 'Verse 1'], [24 * BAR, 'Chorus']]) {
    await session.addMarker(tick, name);
  }
  await engine.settled();
  await luna.settled();
  return { engine, luna, session };
}

function numbersOf(session: Luna.Session) {
  return timelineNumbers(
    session.markers.items.map((m) => ({ rowid: m.rowid.value!, tick: m.location.value! })),
  );
}

const t = (engine: Luna.MockEngine, prop: string) => engine.value('/sessions/abc', prop);

describe('commands on the transport', () => {
  it('goto while stopped moves the play start and keeps the loop', async () => {
    const { engine, session } = await connected();
    await session.transport.setLoop(2 * BAR, 4 * BAR);
    await engine.settled();
    const r = await runCommand(session, { kind: 'goto', a: 2 }, numbersOf(session), DEFAULT_TRANSPORT_SETTINGS);
    await engine.settled();
    expect(r).toEqual({ ok: true, message: 'Locate 2 · Verse 1' });
    expect(session.transport.playStart.value).toBe(8 * BAR);
    expect(session.transport.loopStart.value).toBe(2 * BAR);
    expect(session.transport.loopStop.value).toBe(4 * BAR);
  });

  it('goto with "clear loop on locate" seeks, collapsing the loop', async () => {
    const { engine, session } = await connected();
    await session.transport.setLoop(2 * BAR, 4 * BAR);
    await runCommand(session, { kind: 'goto', a: 3 }, numbersOf(session), { ...DEFAULT_TRANSPORT_SETTINGS, clearLoopOnLocate: true });
    await engine.settled();
    expect(session.transport.playStart.value).toBe(24 * BAR);
    expect(session.transport.loopStart.value).toBe(24 * BAR);
    expect(session.transport.loopStop.value).toBe(24 * BAR);
  });

  it('goto a number with no marker moves nothing', async () => {
    const { engine, session } = await connected();
    const before = session.transport.playStart.value;
    const r = await runCommand(session, { kind: 'goto', a: 7 }, numbersOf(session), DEFAULT_TRANSPORT_SETTINGS);
    await engine.settled();
    expect(r).toEqual({ ok: false, message: 'No marker 7' });
    expect(session.transport.playStart.value).toBe(before);
  });

  it('goto while playing passes the sync setting', async () => {
    const { engine, session } = await connected();
    engine.setValue('/sessions/abc', 'playing', true);
    await engine.settled();
    const n = engine.requests.length;
    await runCommand(session, { kind: 'goto', a: 2 }, numbersOf(session), { ...DEFAULT_TRANSPORT_SETTINGS, sync: 'next_bar' });
    await engine.settled();
    const sent = engine.requests.slice(n).map((r) => `${r.path} ${JSON.stringify(r.data)}`).join('\n');
    expect(sent).toMatch(/next_bar/);
  });

  it('loopRange loops between the two, earlier first, and turns looping on', async () => {
    const { engine, session } = await connected();
    const r = await runCommand(session, { kind: 'loopRange', a: 3, b: 2 }, numbersOf(session), DEFAULT_TRANSPORT_SETTINGS);
    await engine.settled();
    expect(r.ok).toBe(true);
    expect(session.transport.loopStart.value).toBe(8 * BAR);
    expect(session.transport.loopStop.value).toBe(24 * BAR);
    expect(session.transport.looping.value).toBe(true);
    expect(session.transport.playStart.value).toBe(8 * BAR);
    expect(session.transport.playing.value).not.toBe(true);
  });

  it('loopNext loops to the next marker on the timeline', async () => {
    const { engine, session } = await connected();
    await runCommand(session, { kind: 'loopNext', a: 1 }, numbersOf(session), DEFAULT_TRANSPORT_SETTINGS);
    await engine.settled();
    expect([session.transport.loopStart.value, session.transport.loopStop.value]).toEqual([0, 8 * BAR]);
  });

  it('loopNext from the last marker loops to the end of the last clip', async () => {
    const { engine, session } = await connected({ clipTo: 40 * BAR });
    const r = await runCommand(session, { kind: 'loopNext', a: 3 }, numbersOf(session), DEFAULT_TRANSPORT_SETTINGS);
    await engine.settled();
    expect(r).toEqual({ ok: true, message: 'Loop 3 → end' });
    expect([session.transport.loopStart.value, session.transport.loopStop.value]).toEqual([24 * BAR, 40 * BAR]);
  });

  it('loopNext from the last marker with nothing after it cancels', async () => {
    const { session } = await connected();
    const r = await runCommand(session, { kind: 'loopNext', a: 3 }, numbersOf(session), DEFAULT_TRANSPORT_SETTINGS);
    expect(r).toEqual({ ok: false, message: 'Nothing after marker 3' });
  });

  it('"start playback on loop" plays when stopped', async () => {
    const { engine, session } = await connected();
    await runCommand(session, { kind: 'loopRange', a: 1, b: 2 }, numbersOf(session), { ...DEFAULT_TRANSPORT_SETTINGS, playOnLoop: true });
    await engine.settled();
    expect(session.transport.playing.value).toBe(true);
  });

  it('transport moves add no undo entries', async () => {
    const { engine, session } = await connected();
    const before = session.undoUid?.value ?? null;
    await runCommand(session, { kind: 'loopRange', a: 1, b: 3 }, numbersOf(session), DEFAULT_TRANSPORT_SETTINGS);
    await runCommand(session, { kind: 'goto', a: 2 }, numbersOf(session), DEFAULT_TRANSPORT_SETTINGS);
    await engine.settled();
    expect(session.undoUid?.value ?? null).toBe(before);
    expect(engine.transactions).toEqual([]);
  });
});

describe('controller', () => {
  it('plays the spec example: SysEx goto(4) from the helper device', async () => {
    const { engine, luna, session } = await connected({
      markers: [[0, 'A'], [4 * BAR, 'B'], [8 * BAR, 'C'], [12 * BAR, 'D'], [16 * BAR, 'E'], [20 * BAR, 'F']],
    });
    const c = new MarkerWindowController(luna, session, { ...DEFAULT_SETTINGS });
    await c.start();
    await c.listenForHelper();
    await engine.settled();
    engine.receiveMidi('lm', [[0xf0, 0x7d, 0x4c, 0x4d, 0x01, 0x00, 0x04, 0x00, 0x00, 0xf7]]);
    await engine.settled();
    await luna.settled();
    await c.run({ kind: 'goto', a: 4 }); // queued after the helper's command; same target
    await engine.settled();
    expect(session.transport.playStart.value).toBe(12 * BAR);
    expect(c.helperConnected()).toBe(true);
    expect(c.helperDeviceListed()).toBe(true);
    expect(c.last?.source).toBe('window');

    engine.receiveMidi('lm', [encodeSysEx({ kind: 'loopRange', a: 6, b: 4 })]);
    await engine.settled();
    await luna.settled();
    await c.run({ kind: 'goto', a: 999 }).catch(() => undefined); // wait for the queue
    await engine.settled();
    expect([session.transport.loopStart.value, session.transport.loopStop.value]).toEqual([12 * BAR, 20 * BAR]);
    expect(session.transport.looping.value).toBe(true);
    c.dispose();
  });

  it('a ping marks the helper connected, and it times out', async () => {
    const { luna, session } = await connected();
    let now = 1000;
    const c = new MarkerWindowController(luna, session, { ...DEFAULT_SETTINGS }, () => now);
    await c.start();
    expect(c.helperConnected()).toBe(false);
    expect(c.handleSysEx(encodeSysEx({ kind: 'ping' }))).toBe(true);
    expect(c.helperConnected()).toBe(true);
    now += 30_000;
    expect(c.helperConnected()).toBe(false);
    expect(c.handleSysEx([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7])).toBe(false);
    c.dispose();
  });

  it('timeline mode renumbers as markers are added', async () => {
    const { engine, luna, session } = await connected();
    const c = new MarkerWindowController(luna, session, { ...DEFAULT_SETTINGS });
    await c.start();
    const verse = session.markers.items.find((m) => m.name.value === 'Verse 1')!;
    expect(c.numberOf(verse)).toBe(2);
    await session.addMarker(4 * BAR, 'Pre');
    await engine.settled();
    await luna.settled();
    expect(c.numberOf(verse)).toBe(3);
    c.dispose();
  });

  it('manual mode freezes numbers, keeps them, and stores them in the session', async () => {
    const { engine, luna, session } = await connected();
    const c = new MarkerWindowController(luna, session, { ...DEFAULT_SETTINGS });
    await c.start();
    await c.setMode('manual');
    const verse = session.markers.items.find((m) => m.name.value === 'Verse 1')!;
    await session.addMarker(4 * BAR, 'Pre');
    await engine.settled();
    await luna.settled();
    await c.flush();
    const pre = session.markers.items.find((m) => m.name.value === 'Pre')!;
    expect(c.numberOf(verse)).toBe(2);
    expect(c.numberOf(pre)).toBe(4);

    // Typing a taken number swaps.
    await c.setNumber(pre.rowid.value!, 2);
    expect(c.numberOf(pre)).toBe(2);
    expect(c.numberOf(verse)).toBe(4);
    await c.flush();
    await engine.settled();

    // What a reopened session reads back.
    const stored = engine.children(`/sessions/abc/storage`);
    expect(stored.some((p) => p.includes(ADD_ON_ID))).toBe(true);
    const fresh = new MarkerWindowController(luna, session, { ...DEFAULT_SETTINGS });
    await fresh.start();
    expect(fresh.mode).toBe('manual');
    expect(fresh.numberOf(pre)).toBe(2);
    expect(fresh.numberOf(verse)).toBe(4);

    // Deleting drops the number; renumber goes back to timeline order, staying Manual.
    await verse.delete();
    await engine.settled();
    await luna.settled();
    await c.flush();
    expect(Object.keys(c.numbers)).toHaveLength(3);
    await c.renumberByTimeline();
    expect(c.mode).toBe('manual');
    expect(c.numberOf(pre)).toBe(2);

    // Back to Timeline discards the manual numbers.
    await c.setMode('timeline');
    await c.flush();
    await engine.settled();
    const again = new MarkerWindowController(luna, session, { ...DEFAULT_SETTINGS, defaultMode: 'manual' });
    await again.start();
    expect(again.mode).toBe('timeline');
    c.dispose();
    fresh.dispose();
    again.dispose();
  });

  it('a new session with Manual as the default starts from timeline numbers', async () => {
    const { luna, session } = await connected();
    const c = new MarkerWindowController(luna, session, { ...DEFAULT_SETTINGS, defaultMode: 'manual' });
    await c.start();
    await c.flush();
    expect(c.mode).toBe('manual');
    const chorus = session.markers.items.find((m) => m.name.value === 'Chorus')!;
    expect(c.numberOf(chorus)).toBe(3);
    expect(c.store.read('timeline')).toMatchObject({ mode: 'manual', stored: true });
    expect(session.storage.context(ADD_ON_ID).value(RECORD, 'mode').value).toBe('manual');
    c.dispose();
  });
});

describe('preferences', () => {
  it('saves and loads the defaults', async () => {
    const { luna } = await connected();
    expect(await loadSettings(luna)).toEqual(DEFAULT_SETTINGS);
    await saveSettings(luna, { ...DEFAULT_SETTINGS, sync: 'next_bar', timeoutMs: 5000 });
    expect(await loadSettings(luna)).toMatchObject({ sync: 'next_bar', timeoutMs: 5000 });
  });
});
