# Marker Window

A floating LUNA Add On that lists the session's markers and brings Pro Tools-style keypad
marker recall to LUNA. Built with `@uaudio/luna-builder-sdk` 3.1.2, in TypeScript.
Spec: `../luna-marker-window-spec.md`. Keypad anywhere in LUNA: `../helper/`.

## Using it

Open it from **Add Ons > Windows > Marker Window** (it can also move to the editor panel under
the Timeline with the host switch in its header). It opens with each session it was open in.

- **Click** a row: locate to that marker. **Shift-click**: loop from it to the next marker.
  **Shift-click a second row** while still holding Shift: loop between the two.
- **Double-click a name** to rename the marker. **+** adds a marker at the playhead, **−**
  deletes the selected one, **⚙** opens the settings.
- The row the playhead is in is highlighted, and the list follows every change made in LUNA.
- **Keypad**, while the window has focus: `.4.` locates to marker 4; hold Shift, `.4.`,
  release: loop 4 to the next marker; hold Shift, `.4..6.`, release: loop 4 to 6;
  Clear/Esc cancels. With the Hammerspoon helper (`../helper/README.md`) the same keys work
  anywhere in LUNA.

### Numbering

The footer picks the mode, stored per session:

- **Timeline order** (default): 1, 2, 3… by position. Adding a marker before others
  renumbers the rest.
- **Manual numbers**: switching freezes the current numbers. New markers get the lowest
  unused number. Drag a row by its handle to reorder, or click a number and type a new one
  (a taken number swaps). **Renumber by timeline** resets the order without leaving Manual.
  Going back to Timeline order asks before discarding the manual numbers.

"Next marker" for a loop is always the next one on the timeline. From the last marker, the
loop runs to the end of the session's last clip.

### Settings (saved on this computer, for every session)

| Setting | Default | |
|---|---|---|
| Clear loop on locate | off | Locate with LUNA's own seek, which collapses the loop range. Off keeps an existing loop. |
| While playing, jump | now | Or at the next bar. |
| Scroll timeline to marker | on | `session.context.reveal()`. |
| Start playback on loop | off | Play after setting a loop while stopped. |
| Sequence timeout | 3 s | Keypad sequences in the window. The helper has its own `timeout`. |
| Numbering for new sessions | Timeline order | |

## Building

```sh
npm install
npm test                  # parser vectors (TS and the helper's Lua), numbering, SysEx, mock-engine transport tests
npm run build             # type-check, then src/ -> dist/main.js
npx ua-builder serve      # http://localhost:8790/ ; LUNA must be running for live data
npm run install-addon     # build, then link into LUNA's Add Ons folder
npm run pack              # build, then a .lunaaddon for distribution
```

`install` links this folder, so LUNA loads whatever `dist/` holds: rebuild (or keep
`npm run dev` running) and reopen the Add On after a change.

The SDK comes from the `ua-luna-builder` Claude Code plugin
(`claude plugin install ua-luna-builder@luna-builder-sdk`); `package.json` points at the
plugin's installed copy. If the plugin updates to a new version, update that path and run
`npm install` again.

| File | |
|---|---|
| `src/parser.ts` | Pure keypad state machine; `../helper/luna-markers.lua` is the same machine in Lua. |
| `src/numbering.ts` | Timeline and manual numbering, reconcile, swaps, next marker. |
| `src/commands.ts` | goto / loopNext / loopRange on the transport. |
| `src/sysex.ts` | The helper's SysEx format, `F0 7D 4C 4D <cmd> <aHi> <aLo> <bHi> <bLo> F7`. |
| `src/storage.ts` | Per-session numbering in `session.storage`, defaults in `luna.preferences`. |
| `src/controller.ts` | One session's state, no DOM: what the tests drive. |
| `src/ui/` | Marker list, focused-window keypad, formatting. `src/main.ts` wires the page. |
| `tests/vectors.ts` | The spec's key-sequence test vectors, shared by both parsers. |

## Manifest notes

- `targets: ["window", "editor"]`, floating, `show_with_session`, 320 × 480, `min_width` 260.
- `run_hidden: true` so the keypad helper is still heard while LUNA hides floating windows.
- `unload_on_close: false`: closing the window keeps the page loaded, so the helper's keys
  keep working until the session closes. Set it to `true` if you would rather closing the
  window turn the keypad helper off.
- No `network` entries: the page talks only to LUNA.
- `icon: "icon.png"`, a 512 × 512 render of `icon.svg` (edit the SVG, then render it again
  with headless Chrome). LUNA 3.1.2 reads the field but does not draw icons in its menus yet.
