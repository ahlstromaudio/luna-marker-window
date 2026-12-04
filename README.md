<img src="addon/icon.png" width="96" align="right" alt="Marker Window icon">

# Marker Window for LUNA

A floating marker list for Universal Audio's LUNA, with Pro Tools-style numeric keypad
marker recall. Type `.4.` on the keypad to jump to marker 4, or hold Shift and type `.4..6.`
to loop between markers 4 and 6, from anywhere in LUNA.

<img src="addon/screenshot.png" width="320" alt="The Marker Window listing a session's markers">

**[Download the latest release](https://github.com/ahlstromaudio/luna-marker-window/releases/latest)**
(the `.lunaaddon` file; double-click it with LUNA 3.1.2 or later running).

## Features

- **Marker list** in LUNA's own look, built on UA's
  [luna-ui-kit](https://github.com/uaudio-labs/luna-ui-kit) list-window pattern: colour,
  number, name, location (bars or time) and section length. It follows every change made in
  LUNA live and marks the section the playhead is in.
- **Previous / + Marker / Next** tools, a playhead readout, and search by name or number.
- **Click to locate, Shift-click to loop** a section, or Shift-click two rows to loop
  between them. Double-click to rename; add and delete from the header.
- **Keypad recall**, Pro Tools style:

  | Keys | Does |
  |---|---|
  | `.4.` | Locate to marker 4 |
  | Shift + `.4.` | Loop marker 4 to the next marker |
  | Shift + `.4..6.` | Loop marker 4 to marker 6 |
  | Clear / Esc | Cancel |

- **Two numbering modes**: timeline order, or manual numbers you set by drag-and-drop or by
  typing, saved with the session.
- **Works anywhere in LUNA** with the optional Hammerspoon helper, including over plugin
  windows and with floating windows hidden. LUNA's own keypad shortcuts keep working.
- Locate and loop are transport moves only: they add nothing to the undo history.

## How it works

```
 Numeric keypad
      │
      ▼
 Hammerspoon helper (helper/luna-markers.lua)
   • active only while LUNA is the frontmost app, never while typing in a text field
   • parses .N. / Shift sequences and swallows only those keys
   • sends one SysEx message per finished sequence
      │   macOS IAC Driver (loops back into LUNA's MIDI input)
      ▼
 Marker Window Add On (addon/, TypeScript)
   • hears the SysEx through LUNA's MIDI input
   • resolves marker numbers to positions
   • drives the transport: play start, loop range, timeline scroll
```

An Add On page can't accept incoming connections, but it can hear every MIDI device LUNA
sees, so the helper talks to it over MIDI: no server, no network permission, and no
noticeable latency. Messages use the non-commercial SysEx ID (`F0 7D 4C 4D …`), so they can
never collide with real hardware.

The key grammar is one state machine written twice, in TypeScript for the window and in Lua
for the helper. A shared set of test vectors runs against both: the Lua copy runs inside the
test suite through [fengari](https://github.com/fengari-lua/fengari), a Lua VM in JavaScript.

## Repository

| Path | |
|---|---|
| [`addon/`](addon/) | The LUNA Add On: source, tests, manifest. [README](addon/README.md) |
| [`helper/`](helper/) | The Hammerspoon keypad helper and its setup guide. [README](helper/README.md) |
| [`luna-marker-window-spec.md`](luna-marker-window-spec.md) | The original build spec. The virtual MIDI source it planned became the IAC Driver route, since Hammerspoon can't create a MIDI source of its own. |

## Building

The Add On is built with UA's `@uaudio/luna-builder-sdk` 3.1.2, which comes from the
`ua-luna-builder` Claude Code plugin rather than npm:

```bash
claude plugin marketplace add uaudio-labs/luna-builder-sdk
claude plugin install ua-luna-builder@luna-builder-sdk
```

`addon/package.json` points at the plugin's installed copy; adjust that path if yours
differs. Then, in `addon/`:

```bash
npm install
npm test          # 94 tests: both parsers, numbering, SysEx, transport on LUNA's mock engine
npm run build
npm run pack      # writes the .lunaaddon
```

Tested live on LUNA 3.1.2 with Hammerspoon 1.1.1 on macOS; the checklist is in
[`helper/README.md`](helper/README.md#live-checks-spec-section-8).

## License

MIT, see [LICENSE](LICENSE). Two files are Universal Audio's, under the Apache License 2.0
(license and notice alongside each): `addon/vendor/luna.global.js`, the LUNA builder SDK
runtime, and `addon/styles/luna-list-tokens.css`, the LUNA look from luna-ui-kit.
