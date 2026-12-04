# LUNA Marker Window: Build Spec

A floating LUNA Add On that lists the session's markers and brings Pro Tools-style keypad
marker recall to LUNA, plus a small Hammerspoon helper so the keypad works anywhere in LUNA,
not only when the marker window has focus.

Target: LUNA 3.1.2 or later, `@uaudio/luna-builder-sdk` 3.1.2 Update 2 (2026-12-01) or later,
macOS first.

---

## 1. Goals

1. A floating marker window with a cleaner layout than the existing community marker Add Ons.
2. While the marker window is open, typing on the numeric keypad:
   - `.4.` moves the playhead to marker 4.
   - `Shift` + `.4..6.` loops from marker 4 to marker 6.
   - `Shift` + `.4.` loops from marker 4 to the next marker (the whole section).
3. Marker numbers follow timeline order by default. The user can turn that off and set the
   numbers by hand.
4. The keypad works while the user is working in LUNA's timeline, mixer or plugin windows,
   not only when the marker window has keyboard focus.

Non-goals for v1: Windows support for the helper, memory locations that store anything other
than a position (zoom, track visibility and so on), editing marker colours.

---

## 2. Architecture

```
 Numeric keypad
      │
      ▼
 Hammerspoon helper (helper/luna-markers.lua)
   • only active while LUNA is the frontmost app
   • parses .N. / Shift sequences, swallows only those keys
   • sends one command per finished sequence as SysEx
      │   virtual MIDI source "LUNA Markers"
      ▼   (fallback: IAC bus named "LUNA Markers")
 LUNA's MIDI input
      │   Luna.MidiInput.onSysEx
      ▼
 Marker Window Add On (addon/)
   • floating window, run_hidden
   • resolves marker numbers to ticks
   • drives the transport: seek / setPlayStart / setLoop / reveal
```

The Add On also contains its own copy of the key parser and handles the same keys directly
when its window has focus, so the feature works without the helper (at reduced convenience).

Why MIDI: an Add On page cannot receive incoming connections, but `Luna.MidiInput` already
hears every MIDI device LUNA sees. A virtual MIDI source from Hammerspoon needs no extra
server, no `network` permission, and adds negligible latency.

---

## 3. Key grammar

Keys: keypad `.` (Decimal), keypad `0`–`9`, `Shift`, keypad `Clear` and `Esc` to cancel.

| Input | Action |
|---|---|
| `.N.` | Locate to marker N. Runs as soon as the closing `.` is typed. |
| `Shift` held + `.A.` then release `Shift` | Loop from marker A to the next marker by number order (see section 5). |
| `Shift` held + `.A..B.` then release `Shift` | Loop from marker A to marker B. |
| `Clear` or `Esc` during a sequence | Cancel. |

Rules:

- Every marker in a sequence is wrapped in its own pair of dots, so a range has two dots in a
  row: `.4..6.`.
- With `Shift` held, nothing runs until `Shift` is released. That is how `.4.` (loop to next)
  is told apart from the start of `.4..6.` (range). On release:
  - one complete `.A.` → loop A to next marker
  - two complete `.A..B.` → loop A to B
  - anything incomplete → cancel
- Without `Shift`, `.N.` runs on the closing dot.
- Range order does not matter: `.6..4.` loops 4 to 6 (loop start is the earlier position).
- `A == B` cancels with a "same marker" notice.
- A sequence times out after 3 s of no keypad input (configurable) and cancels.
- Multi-digit numbers work: `.12.`.
- A number with no marker cancels with a notice; nothing moves.
- Top-row digits are never captured. Only keypad keys.

### Test vectors (both parsers must pass these)

| Keys | Result |
|---|---|
| `. 4 .` | `goto(4)` |
| `. 1 2 .` | `goto(12)` |
| `Shift↓ . 4 . Shift↑` | `loopNext(4)` |
| `Shift↓ . 4 . . 6 . Shift↑` | `loopRange(4, 6)` |
| `Shift↓ . 6 . . 4 . Shift↑` | `loopRange(6, 4)` (normalised by position later) |
| `Shift↓ . 4 . . 6 Shift↑` | cancel (incomplete) |
| `. 4 Esc` | cancel |
| `. .` | cancel (no number) |
| `. 4 . . 6 .` without Shift | `goto(4)`, then `goto(6)` |
| `4` alone | not captured, passes to LUNA |

---

## 4. Hammerspoon helper

File: `helper/luna-markers.lua`, loaded from `~/.hammerspoon/init.lua` with
`require("luna-markers")`.

### Front-app check

- Active only when `hs.application.frontmostApplication():bundleID()` is LUNA's bundle ID.
  Look the ID up on the machine (`osascript -e 'id of app "LUNA"'`) and keep it in a config
  table at the top of the file. Do not match on app name only.
- Plugin windows LUNA hosts, and Add On windows, should belong to LUNA's process, so LUNA
  stays frontmost while using them. **Verify** with an in-process UAD plugin, a third-party
  AU, and the marker window itself. Any plugin that runs as a separate process (some AUv3s,
  licence dialogs, standalone helper apps) will turn the helper off while it is focused. That
  is the correct behaviour.
- Watch frontmost-app changes with `hs.application.watcher` and start or stop the event tap,
  rather than checking on every key.

### Text fields

Do not capture while the user is typing into a text field (track rename, fader value entry,
plugin preset name). Before starting a sequence, check the focused accessibility element via
`hs.axuielement.systemWideElement():attributeValue("AXFocusedUIElement")`; if its role is
`AXTextField`, `AXTextArea` or `AXComboBox`, pass the key through. **Verify** what LUNA's
own value-entry fields report; adjust the role list if needed.

### Capture and swallow policy

- Use `hs.eventtap` on `keyDown`, `keyUp` and `flagsChanged`.
- Keypad `.` with no sequence in progress starts a sequence and is swallowed.
- While a sequence is in progress, keypad digits, keypad `.`, `Clear` and `Esc` are swallowed.
  Any other key cancels the sequence and passes through.
- Keypad digits with no sequence in progress pass through, so LUNA's own keypad shortcuts
  (keypad 0 play, keypad 3 record, and any others) keep working.
- **Verify** whether LUNA binds keypad `.` itself. If it does, list that in the README; the
  helper will take it over only while LUNA is front.

### Feedback

Show the sequence as it is typed with a small, short-lived `hs.alert` (for example
`→ .4..6.`), and a short notice on cancel or error. Allow turning this off in config.

### Sending commands

- Preferred: create a virtual MIDI source named `LUNA Markers` (`hs.midi.newVirtualSource`).
  **Verify** that LUNA lists it in `luna.midiDevices` and that `Luna.MidiInput` hears it.
- Fallback: send to an IAC Driver bus named `LUNA Markers` (the user enables it once in Audio
  MIDI Setup).
- Tell the user, in the README, not to use this device as a MIDI input on instrument tracks.

### Message format

Non-commercial SysEx, so it can never collide with a real device:

```
F0 7D 4C 4D <cmd> <aHi> <aLo> <bHi> <bLo> F7
          L  M
cmd: 01 goto(a)   02 loopNext(a)   03 loopRange(a, b)   7F ping
a, b: marker numbers as two 7-bit bytes (0–16383); b is 0 when unused
```

`ping` lets the Add On show "Keypad helper connected". The helper sends one on start and
every 10 s while LUNA is front.

---

## 5. Marker numbering

### Modes

- **Timeline order** (default): markers are numbered 1, 2, 3… by position. Adding a marker
  before others renumbers everything after it. Markers at the same tick are ordered by
  `rowid`.
- **Manual**: the user's own numbers, which stay put when markers move or new ones are added.
  - Switching to Manual freezes the current timeline numbers as the starting point.
  - A new marker gets the lowest unused number.
  - The user can drag rows to reorder, or click a number and type a new one. Typing a number
    that is taken swaps the two.
  - "Renumber by timeline" button resets to timeline order without leaving Manual mode.
  - Switching back to Timeline order discards the manual numbers after a confirm.

"Next marker" for `Shift` + `.A.` means the next marker **on the timeline** after A's
position, in both modes. If A is the last marker, loop from A to the end of the session's
last clip; if there are no clips after A, cancel with a notice.

### Storage

- Per session in `session.storage` (non-undoable edits), record `markerWindow`:
  - `mode`: `"timeline"` or `"manual"`
  - `numbers`: `{ [rowid]: number }` (Manual only)
- Defaults for new sessions in `luna.preferences.context('com.ahlstromaudio.marker-window')`:
  default mode, jump behaviour, loop behaviour, timeout.
- On load and on every `session.markers.onChange`, reconcile: drop numbers for deleted rowids,
  assign numbers to new markers.

---

## 6. Transport behaviour

Use ticks throughout; `marker.location` is in ticks.

### `goto(N)`

- Stopped: `transport.setPlayStart(tick)` so an existing loop range is kept
  (`transport.seek` replaces the loop range, SDK fact 89). Option: "Clear loop on locate",
  which uses `seek` instead.
- Playing: `setPlayStart(tick, { sync })`, where `sync` is a setting:
  `'now'` (default) or `'next_bar'`.
- Then `session.context.reveal(tick)` so the timeline scrolls to it (setting, default on).

### `loopNext(A)` and `loopRange(A, B)`

1. Work out `start` and `stop` ticks (earlier position first).
2. `transport.setLoop(start, stop)` and `transport.looping.set(true)`.
3. `transport.setPlayStart(start)` (with `sync` as above when playing).
4. `context.reveal(start)`.
5. Setting "Start playback on loop" (default off): `transport.play()` if stopped.

All of these are transport moves, not session edits, so they should not add undo entries.
**Verify** that against a live LUNA.

---

## 7. Add On

### Manifest

- Created with `npx ua-builder new marker-window --name "Marker Window" --template add-on-typescript`.
- `targets: ["window", "editor"]`, default `"window"`, `floating: true`.
- `run_hidden: true` so the keypad still works when LUNA hides floating windows.
- `unload_on_close: false` is optional; all state is in storage either way.
- `show_with_session: true` so it reopens with each session.
- Size around 320 × 480, `min_width` 260, resizable.
- No `network` entries needed.
- Categories: check with `Luna.suggestAddOnCategories()`.

### Layout

One compact list, one row per marker:

```
 ●  #  Name              Bar|Beat   Min:Sec
 ●  1  Intro             1|1        0:00
 ●  2  Verse 1           9|1        0:16   ◀ playhead is in this section
 ●  3  Chorus           25|1        0:48
```

- Colour dot from `marker.color` (ARGB int).
- Highlight the section the playhead is in, following `transport.location`.
- Click a row: `goto`. `Shift`-click: `loopNext`. `Shift`-click a second row while holding
  Shift: `loopRange`.
- Double-click the name to rename (`marker.rename`).
- Header buttons: add marker at playhead (`session.addMarker`), delete selected, settings.
- Footer: numbering mode, keypad helper status (connected / not seen), last command.
- Manual mode: drag handle on each row, editable number cell.
- Follow every change made in LUNA without a refresh (`session.markers.onChange`,
  `marker.barBeat.onChange`, `marker.seconds.onChange`).

### Focused-window keys

When the window has focus, handle the same grammar in the page (`keydown`/`keyup` with
`e.code` values `NumpadDecimal`, `Numpad0`–`Numpad9`, `NumpadClear`, `Escape`, and
`e.shiftKey`). Keep `Luna.bindShortcuts` for play, record, undo and redo so those still work
in the window.

### Code layout

```
addon/
  src/parser.ts       pure key-sequence parser, no SDK imports
  src/numbering.ts    timeline/manual numbering, reconcile
  src/commands.ts     goto / loopNext / loopRange against the transport
  src/sysex.ts        encode/decode the SysEx format
  src/ui/...          list, settings
  tests/              vitest on Luna.MockEngine
helper/
  luna-markers.lua
  README.md           install, Accessibility permission, MIDI setup
```

`parser.ts` and the Lua parser implement the same state machine; the test vectors in
section 3 are the shared contract.

---

## 8. Testing

- Unit: parser against every test vector; numbering reconcile (add, delete, move, same-tick
  markers, manual swaps); SysEx encode/decode round trip.
- Mock engine: build a session with markers, feed SysEx with
  `engine.receiveMidi(device, [[0xF0, 0x7D, 0x4C, 0x4D, 0x01, 0x00, 0x04, 0x00, 0x00, 0xF7]])`,
  assert the play start and loop points.
- Live LUNA (manual checklist):
  - [ ] Keypad `.` and keypad digits: what LUNA does with them natively.
  - [ ] Helper stays active with an in-process plugin window focused, and with the marker window focused.
  - [ ] Helper turns off for an out-of-process plugin or another app.
  - [ ] Typing into a track name or a fader value field is not captured.
  - [ ] Virtual MIDI source is listed by LUNA and heard by `Luna.MidiInput` (else use IAC).
  - [ ] SysEx arrives in LUNA 3.1.2.
  - [ ] Locate and loop add no undo entries.
  - [ ] Locate while playing with `sync: 'now'` and `'next_bar'`.
  - [ ] Hide Floating Windows: keypad still works.
  - [ ] Numbers survive closing and reopening the session in both modes.

---

## 9. Milestones

1. Parser + tests (no LUNA needed).
2. Add On: marker list, click to locate and loop, live follow. Install and use with the mouse.
3. Focused-window keypad support.
4. Numbering modes and storage.
5. Hammerspoon helper: front-app check, text-field guard, swallow policy, SysEx out.
6. Add On listens for SysEx; helper status in the footer.
7. Live checklist, README, `ua-builder pack`.

---

## 10. Starting in Claude Code

```bash
claude plugin marketplace add uaudio-labs/luna-builder-sdk
claude plugin install ua-luna-builder@luna-builder-sdk
```

Then point Claude Code at this file and ask it to start with milestone 1 using the
`create-add-on` skill. The SDK's `docs/QUICKSTART.md`, `docs/MANIFEST.md` and
`examples/midi-input.html` are the most relevant references.
