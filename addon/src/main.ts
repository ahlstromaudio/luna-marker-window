// Marker Window: DOM wiring. Connects to LUNA, follows the focused session, renders the marker
// list, handles the keypad while the window has focus, and listens for the keypad helper.
//
// npm run build bundles this file and everything it imports into dist/main.js, one classic
// script (an IIFE) that index.html loads after vendor/luna.global.js.

import { MarkerWindowController } from './controller';
import type { NumberingMode } from './numbering';
import { type Command, describeCommand } from './parser';
import { type Settings, DEFAULT_SETTINGS, loadSettings, saveSettings } from './storage';
import { bindKeypad } from './ui/keys';
import { MarkerList } from './ui/list';

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`index.html has no #${id}`);
  return el as T;
}

let luna: Luna.Client;
let settings: Settings = { ...DEFAULT_SETTINGS };
let controller: MarkerWindowController | undefined;
let list: MarkerList | undefined;
let releases: Luna.Unsubscribe[] = [];
let bound: string | undefined;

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

// ---- footer -------------------------------------------------------------------------------

function renderFooter(): void {
  const c = controller;
  $<HTMLSelectElement>('mode').value = c?.mode ?? settings.defaultMode;
  $('mode').toggleAttribute('disabled', !c);
  $('renumber').hidden = c?.mode !== 'manual';
  const helper = $('helper');
  const connected = !!c?.helperConnected();
  helper.classList.toggle('on', connected);
  helper.querySelector('.label')!.textContent = connected
    ? 'Keypad helper connected'
    : c?.helperDeviceListed()
      ? 'Keypad helper: device listed, no ping'
      : 'Keypad helper not seen';
  const last = $('last');
  last.textContent = c?.last ? `${c.last.text}${c.last.source === 'keypad helper' ? ' (keypad)' : ''}` : '';
  last.classList.toggle('error', c?.last?.ok === false);
  const count = c ? c.session.markers.items.length : 0;
  $('count').textContent = c ? String(count) : '';
}

function renderSelection(): void {
  $<HTMLButtonElement>('delete').disabled = list?.selected === undefined;
}

// ---- numbering mode -----------------------------------------------------------------------

function wireMode(): void {
  const select = $<HTMLSelectElement>('mode');
  select.onchange = () => {
    const mode = select.value as NumberingMode;
    if (!controller) return;
    if (mode === 'timeline' && controller.mode === 'manual') {
      // Confirm in the page: LUNA's web view may not show window.confirm().
      select.value = 'manual';
      $('confirm').hidden = false;
      return;
    }
    void controller.setMode(mode);
  };
  $('confirm-yes').onclick = () => {
    $('confirm').hidden = true;
    void controller?.setMode('timeline');
  };
  $('confirm-no').onclick = () => {
    $('confirm').hidden = true;
    renderFooter();
  };
  $('renumber').onclick = () => void controller?.renumberByTimeline();
}

// ---- settings -----------------------------------------------------------------------------

function paintSettings(): void {
  $<HTMLSelectElement>('set-default-mode').value = settings.defaultMode;
  $<HTMLInputElement>('set-clear-loop').checked = settings.clearLoopOnLocate;
  $<HTMLSelectElement>('set-sync').value = settings.sync;
  $<HTMLInputElement>('set-reveal').checked = settings.reveal;
  $<HTMLInputElement>('set-play-on-loop').checked = settings.playOnLoop;
  $<HTMLInputElement>('set-timeout').value = String(settings.timeoutMs / 1000);
}

function wireSettings(): void {
  $('settings-btn').onclick = () => {
    const panel = $('settings');
    panel.hidden = !panel.hidden;
    $('settings-btn').classList.toggle('on', !panel.hidden);
  };
  const save = (): void => {
    const seconds = Number($<HTMLInputElement>('set-timeout').value);
    settings = {
      defaultMode: $<HTMLSelectElement>('set-default-mode').value === 'manual' ? 'manual' : 'timeline',
      clearLoopOnLocate: $<HTMLInputElement>('set-clear-loop').checked,
      sync: $<HTMLSelectElement>('set-sync').value === 'next_bar' ? 'next_bar' : 'now',
      reveal: $<HTMLInputElement>('set-reveal').checked,
      playOnLoop: $<HTMLInputElement>('set-play-on-loop').checked,
      timeoutMs: Number.isFinite(seconds) ? Math.min(30, Math.max(0.5, seconds)) * 1000 : DEFAULT_SETTINGS.timeoutMs,
    };
    if (controller) controller.settings = settings;
    paintSettings();
    void saveSettings(luna, settings).catch((e) => notice(`Settings not saved: ${e.message ?? e}`, true));
  };
  for (const id of ['set-default-mode', 'set-clear-loop', 'set-sync', 'set-reveal', 'set-play-on-loop', 'set-timeout']) {
    $(id).addEventListener('change', save);
  }
}

// ---- header -------------------------------------------------------------------------------

function wireHeader(): void {
  $('add').onclick = async () => {
    const c = controller;
    if (!c) return;
    const tick = c.session.transport.tick;
    try {
      await c.session.addMarker(tick, `Marker ${c.session.markers.items.length + 1}`);
    } catch (e) {
      notice(`Could not add a marker: ${(e as Error).message ?? e}`, true);
    }
  };
  $('delete').onclick = async () => {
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
  };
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
  const session = luna.sessions.current();
  if (session?.uid === bound && controller) return;
  unbind();
  if (!session) {
    $('status').textContent = 'No session open';
    $('list').replaceChildren();
    renderFooter();
    return;
  }
  bound = session.uid;
  $('status').textContent = '';
  await session.ready();
  const c = new MarkerWindowController(luna, session, settings);
  controller = c;
  await c.start();
  if (controller !== c) return; // the session changed while starting
  list = new MarkerList($('list'), session, c, { run, notice }, renderSelection);
  list.render(true);
  releases.push(c.onUpdate(renderFooter));
  renderFooter();
  renderSelection();
  try {
    await c.listenForHelper();
  } catch (e) {
    console.warn('Marker Window: no MIDI input for the keypad helper', e);
  }
}

async function connect(): Promise<void> {
  for (;;) {
    try {
      // Inside LUNA the page URL carries ?port=; in a browser this falls back to LUNA on localhost.
      luna = await Luna.connect();
      break;
    } catch (e) {
      $('status').textContent = e instanceof Luna.NotRunning ? 'Waiting for LUNA…' : String((e as Error).message ?? e);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  // Play, record, undo and redo still work with the window focused (outside LUNA; inside LUNA
  // every key the page does not claim goes on to LUNA's own shortcuts).
  Luna.bindShortcuts(luna);
  settings = await loadSettings(luna);
  paintSettings();
  await luna.sessions.ready();
  luna.sessions.focused.onChange(() => void bindSession());
  luna.sessions.items.onChange(() => void bindSession());
  luna.status.onChange(() => {
    if (luna.status.value === 'disconnected') $('status').textContent = 'Reconnecting…';
    else if (luna.status.value === 'connected') {
      $('status').textContent = '';
      unbind();
      void bindSession();
    }
  });
  await bindSession();
}

// ---- start --------------------------------------------------------------------------------

document.body.dataset.target = Luna.addOnTarget() ?? 'window';
wireHeader();
wireMode();
wireSettings();
paintSettings();
renderFooter();
bindKeypad({
  command: (command) => {
    $('sequence').textContent = describeCommand(command);
    run(command);
  },
  progress: (text) => {
    if (text) $('sequence').textContent = `→ ${text}`;
  },
  cancelled: (reason) => {
    $('sequence').textContent = '';
    notice(`Cancelled: ${reason}`);
  },
  timeoutMs: () => settings.timeoutMs,
});
// Refresh the helper status as pings come and go (run_hidden keeps this timer at full speed).
setInterval(renderFooter, 5000);
void connect();
