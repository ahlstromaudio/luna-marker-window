// Marker Window: DOM wiring. Connects to LUNA, follows the focused session, renders the marker
// list, handles the keypad while the window has focus, and listens for the keypad helper.
// The layout is the ui-kit's "List window with columns", top tools variant (index.html).
//
// npm run build bundles this file and everything it imports into dist/main.js, one classic
// script (an IIFE) that index.html loads after vendor/luna.global.js.

import { markerPositions } from './commands';
import { MarkerWindowController } from './controller';
import { type NumberingMode, stepFrom } from './numbering';
import { type Command, describeCommand } from './parser';
import { type Settings, DEFAULT_SETTINGS, loadSettings, saveSettings } from './storage';
import { barsText, timeText } from './ui/format';
import { bindKeypad } from './ui/keys';
import { MarkerList } from './ui/list';

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`index.html has no #${id}`);
  return el as T;
}

let luna: Luna.Client | undefined;
let settings: Settings = { ...DEFAULT_SETTINGS };
let controller: MarkerWindowController | undefined;
let list: MarkerList | undefined;
let releases: Luna.Unsubscribe[] = [];
let bound: string | undefined;
let statusText = 'Connecting…';

// ---- notices ------------------------------------------------------------------------------

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function notice(text: string, error = false): void {
  const el = $('toast');
  el.textContent = text;
  el.classList.toggle('error', error);
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
}

function run(command: Command): void {
  if (!controller) return;
  void controller.run(command, 'window').then((r) => {
    if (!r.ok) notice(r.message, true);
  });
}

// ---- readout: the playhead, or the keypad sequence while one is typed ----------------------

let sequenceText = '';
let sequenceTimer: ReturnType<typeof setTimeout> | undefined;

function showSequence(text: string, holdMs = 0): void {
  sequenceText = text;
  if (sequenceTimer) clearTimeout(sequenceTimer);
  if (text && holdMs) sequenceTimer = setTimeout(() => showSequence(''), holdMs);
  renderReadout();
}

function renderReadout(): void {
  const pos = $('pos');
  const readout = $('readout');
  const c = controller;
  readout.classList.toggle('sequence', !!sequenceText);
  let text = sequenceText;
  if (!text && c) {
    const t = c.session.transport;
    try {
      text = settings.format === 'time' ? timeText(t.seconds) : barsText(c.session.musical.timeline.barBeat(t.tick));
    } catch {
      text = '–'; // the tempo map has not loaded
    }
  }
  if (pos.textContent !== text) pos.textContent = text;
  // Previous and next follow the playhead: disabled when there is no marker before or after it.
  const markers = c ? markerPositions(c.session) : [];
  const tick = c?.session.transport.tick ?? 0;
  $<HTMLButtonElement>('prev').disabled = !stepFrom(markers, tick, -1);
  $<HTMLButtonElement>('next').disabled = !stepFrom(markers, tick, 1);
  $<HTMLButtonElement>('add').disabled = !c;
}

// ---- tool state ---------------------------------------------------------------------------

function pressToggle(group: HTMLElement, value: string): void {
  for (const b of group.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === value));
}

function renderTools(): void {
  const c = controller;
  pressToggle($('t-format'), settings.format);
  pressToggle($('t-numbering'), c?.mode ?? settings.defaultMode);
  for (const b of $('t-numbering').querySelectorAll('button')) b.disabled = !c;
  $('renumber').hidden = c?.mode !== 'manual';

  const helper = $('helper');
  const connected = !!c?.helperConnected();
  helper.classList.toggle('on', connected);
  helper.querySelector('.label')!.textContent = connected
    ? 'Keypad helper connected'
    : c?.helperDeviceListed()
      ? 'Keypad helper: device listed, no ping yet'
      : 'Keypad helper not seen (keypad works while this window has focus)';
  $('last-line').hidden = !c?.last;
  const last = $('last');
  last.textContent = c?.last ? `${c.last.text}${c.last.source === 'keypad helper' ? ' (keypad)' : ''}` : '';
  last.style.color = c?.last?.ok === false ? '#ff8a80' : '';
  if (!c) showEmpty(statusText);
  renderReadout();
}

function showEmpty(text: string): void {
  if (controller) return;
  const empty = document.createElement('div');
  empty.className = 'empty';
  empty.textContent = text;
  $('rows').replaceChildren(empty);
}

function setStatus(text: string): void {
  statusText = text;
  showEmpty(text);
}

function renderSelection(): void {
  $<HTMLButtonElement>('delete').disabled = list?.selected === undefined;
}

// ---- panels -------------------------------------------------------------------------------

function wirePanel(buttonId: string, panelId: string): void {
  const button = $(buttonId);
  button.addEventListener('click', () => {
    const open = $(panelId).hidden;
    for (const [b, p] of [['help', 'help-panel'], ['more', 'more-panel']]) {
      $(p).hidden = !(open && p === panelId);
      $(b).setAttribute('aria-expanded', String(open && b === buttonId));
    }
  });
}

// ---- numbering mode -----------------------------------------------------------------------

function wireNumbering(): void {
  $('t-numbering').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b || !controller) return;
    const mode = b.dataset.v as NumberingMode;
    if (mode === controller.mode) return;
    if (mode === 'timeline') {
      // Confirm in the page: LUNA's web view may not show window.confirm().
      $('confirm-panel').hidden = false;
      $('confirm-yes').focus();
      return;
    }
    void controller.setMode(mode);
  });
  $('confirm-yes').onclick = () => {
    $('confirm-panel').hidden = true;
    void controller?.setMode('timeline');
    $('rows').focus();
  };
  $('confirm-no').onclick = () => {
    $('confirm-panel').hidden = true;
    renderTools();
    $('rows').focus();
  };
  $('renumber').onclick = () => void controller?.renumberByTimeline();
}

// ---- settings -----------------------------------------------------------------------------

function paintSettings(): void {
  for (const group of document.querySelectorAll<HTMLElement>('[data-setting]')) {
    pressToggle(group, String(settings[group.dataset.setting as keyof Settings]));
  }
  $<HTMLInputElement>('set-timeout').value = String(settings.timeoutMs / 1000);
  renderTools();
}

function saveAll(next: Settings): void {
  settings = next;
  if (controller) controller.settings = settings;
  paintSettings();
  if (luna) void saveSettings(luna, settings).catch((e) => notice(`Settings not saved: ${e.message ?? e}`, true));
}

function wireSettings(): void {
  for (const group of document.querySelectorAll<HTMLElement>('[data-setting]')) {
    group.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      const key = group.dataset.setting as keyof Settings;
      const raw = b.dataset.v!;
      const value = raw === 'true' ? true : raw === 'false' ? false : raw;
      saveAll({ ...settings, [key]: value } as Settings);
    });
  }
  $('set-timeout').addEventListener('change', () => {
    const seconds = Number($<HTMLInputElement>('set-timeout').value);
    saveAll({ ...settings, timeoutMs: Number.isFinite(seconds) ? Math.min(30, Math.max(0.5, seconds)) * 1000 : DEFAULT_SETTINGS.timeoutMs });
  });
  $('t-format').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    saveAll({ ...settings, format: b.dataset.v === 'time' ? 'time' : 'bars' });
    if (list) {
      list.format = settings.format;
      list.render(true);
    }
  });
}

// ---- tools: previous / add / next, search, delete -----------------------------------------

function step(direction: -1 | 1): void {
  const c = controller;
  if (!c) return;
  const to = stepFrom(markerPositions(c.session), c.session.transport.tick, direction);
  if (!to) return;
  const n = c.numbers[String(to.rowid)];
  if (n === undefined) return;
  list?.select(to.rowid);
  run({ kind: 'goto', a: n });
}

async function deleteSelected(): Promise<void> {
  const c = controller;
  const rowid = list?.selected;
  if (!c || rowid === undefined) return;
  const marker = c.session.markers.items.find((m) => m.rowid.value === rowid);
  list?.select(undefined);
  try {
    await marker?.delete();
  } catch (e) {
    notice(`Could not delete: ${(e as Error).message ?? e}`, true);
  }
}

function wireTools(): void {
  $('prev').onclick = () => step(-1);
  $('next').onclick = () => step(1);
  $('add').onclick = async () => {
    const c = controller;
    if (!c) return;
    try {
      await c.session.addMarker(c.session.transport.tick, `Marker ${c.session.markers.items.length + 1}`);
    } catch (e) {
      notice(`Could not add a marker: ${(e as Error).message ?? e}`, true);
    }
  };
  $('delete').onclick = () => void deleteSelected();

  const q = $<HTMLInputElement>('q');
  const tools = document.querySelector('.tools')!;
  q.addEventListener('input', () => {
    if (!list) return;
    list.filter = q.value;
    list.render();
  });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && q.value) {
      e.preventDefault();
      q.value = '';
      q.dispatchEvent(new Event('input'));
    } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
      e.preventDefault();
      $('rows').focus();
    }
  });
  q.addEventListener('focus', () => tools.classList.add('searching'));
  q.addEventListener('blur', () => tools.classList.remove('searching'));
}

/**
 * Space is LUNA's transport, with or without Shift or Cmd. A browser activates a focused button
 * on Space whatever the modifiers, so on a focused button the page claims Space and activates
 * the button once on release (the ui-kit's rule). Anywhere else Space goes on to LUNA.
 */
function wireSpace(): void {
  let spaceButton: HTMLButtonElement | null = null;
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    if (e.code !== 'Space' || !(e.target instanceof HTMLButtonElement) || e.target.disabled) return;
    e.preventDefault();
    if (!e.repeat) spaceButton = e.target;
  });
  document.addEventListener('keyup', (e) => {
    if (e.code !== 'Space' || !spaceButton) return;
    e.preventDefault();
    const target = spaceButton;
    spaceButton = null;
    if (target.isConnected && !target.disabled && document.activeElement === target) target.click();
  });
  document.addEventListener('focusout', (e) => {
    if (e.target === spaceButton) spaceButton = null;
  });
  window.addEventListener('blur', () => (spaceButton = null));
}

/** Width classes: the add label hides when narrow, search takes its row while typing when compact, and one row of tools when wide. */
function wireFit(): void {
  const fit = (): void => {
    const w = document.body.clientWidth;
    document.body.classList.toggle('narrow', w < 292);
    document.body.classList.toggle('compact', w < 421);
    document.body.classList.toggle('wide', w >= 640);
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(fit).observe(document.body);
  else window.addEventListener('resize', fit);
  fit();
}

// ---- session ------------------------------------------------------------------------------

function unbind(): void {
  list?.dispose();
  controller?.dispose();
  for (const r of releases) r();
  releases = [];
  list = undefined;
  controller = undefined;
  bound = undefined;
}

async function bindSession(): Promise<void> {
  const client = luna!;
  const session = client.sessions.current();
  if (session?.uid === bound && controller) return;
  unbind();
  if (!session) {
    setStatus('No session open');
    renderTools();
    return;
  }
  bound = session.uid;
  await session.ready();
  const c = new MarkerWindowController(client, session, settings);
  controller = c;
  await c.start();
  if (controller !== c) return; // the session changed while starting
  list = new MarkerList($('rows'), session, c, { run, notice, deleteSelected: () => void deleteSelected() }, renderSelection);
  list.format = settings.format;
  list.filter = $<HTMLInputElement>('q').value;
  list.render(true);
  releases.push(c.onUpdate(renderTools));
  releases.push(session.transport.location.onChange(renderReadout));
  releases.push(session.transport.playStart.onChange(renderReadout));
  releases.push(session.musical.timeline.onChange(renderReadout));
  renderTools();
  renderSelection();
  try {
    await c.listenForHelper();
  } catch (e) {
    console.warn('Marker Window: no MIDI input for the keypad helper', e);
  }
}

async function connect(): Promise<void> {
  let client: Luna.Client;
  for (;;) {
    try {
      // Inside LUNA the page URL carries ?port=; in a browser this falls back to LUNA on localhost.
      client = await Luna.connect();
      break;
    } catch (e) {
      setStatus(e instanceof Luna.NotRunning ? 'Waiting for LUNA…' : String((e as Error).message ?? e));
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  luna = client;
  // Play, record, undo and redo still work with the window focused (outside LUNA; inside LUNA
  // every key the page does not claim goes on to LUNA's own shortcuts).
  Luna.bindShortcuts(client);
  settings = await loadSettings(client);
  paintSettings();
  await client.sessions.ready();
  client.sessions.focused.onChange(() => void bindSession());
  client.sessions.items.onChange(() => void bindSession());
  client.status.onChange(() => {
    if (client.status.value === 'disconnected') {
      unbind();
      setStatus('Reconnecting…');
    } else if (client.status.value === 'connected') {
      unbind();
      void bindSession();
    }
  });
  await bindSession();
}

// ---- start --------------------------------------------------------------------------------

document.body.dataset.target = Luna.addOnTarget() ?? 'window';
wireFit();
wireSpace();
wireTools();
wirePanel('help', 'help-panel');
wirePanel('more', 'more-panel');
wireNumbering();
wireSettings();
paintSettings();
bindKeypad({
  command: (command) => {
    showSequence(describeCommand(command), 1500);
    run(command);
  },
  progress: (text) => {
    if (text) showSequence(text);
  },
  cancelled: (reason) => {
    showSequence('');
    notice(`Cancelled: ${reason}`);
  },
  timeoutMs: () => settings.timeoutMs,
});
// Refresh the helper status as pings come and go (run_hidden keeps this timer at full speed).
setInterval(renderTools, 5000);
void connect();
