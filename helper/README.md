# LUNA Markers keypad helper (Hammerspoon)

Lets the numeric keypad recall markers anywhere in LUNA (timeline, mixer, plugin windows),
not only while the Marker Window has focus. macOS only.

| Keys | Does |
|---|---|
| `.` `4` `.` | Locate to marker 4 (as soon as the closing `.` is typed) |
| hold `Shift`, `.` `4` `.`, release `Shift` | Loop from marker 4 to the next marker on the timeline |
| hold `Shift`, `.` `4` `.` `.` `6` `.`, release `Shift` | Loop from marker 4 to marker 6 (either order) |
| `Clear` or `Esc` | Cancel the sequence |

Only keypad keys count; the top-row digits always go to LUNA. A keypad digit typed with no
sequence in progress also goes to LUNA, so LUNA's own keypad shortcuts (keypad 0 play,
keypad 3 record, and the rest) keep working. A sequence left alone for 3 seconds cancels.

How it works: the helper parses the keys and sends one MIDI SysEx message per finished
sequence out through the macOS **IAC Driver**, which loops it back in on the IAC bus. The
Marker Window Add On hears it through LUNA's MIDI input and moves the transport. The Marker Window must be open (it can be
hidden with Hide Floating Windows, and it keeps listening after you close it until the
session closes).

## Install

1. Install [Hammerspoon](https://www.hammerspoon.org/) and open it once.
2. Give Hammerspoon **Accessibility** access: System Settings > Privacy & Security >
   Accessibility > turn on Hammerspoon. (It needs this to read and swallow keys, and to tell
   when you are typing into a text field.) If macOS asks for **Input Monitoring** too, allow it.
3. Copy `luna-markers.lua` into `~/.hammerspoon/`. Copy it, don't symlink it: macOS won't
   let Hammerspoon read a file in your Documents folder without a separate permission.
   Copy it again after changing the helper.
4. Add this line to `~/.hammerspoon/init.lua` (create the file if it does not exist):
   ```lua
   require("luna-markers")
   ```
5. Hammerspoon menu > **Reload Config**. If Hammerspoon still reports Accessibility as off
   after you turned it on, quit and reopen Hammerspoon.
6. Open the Marker Window in LUNA (Add Ons > Windows > Marker Window). Its footer should say
   **Keypad helper connected** within a few seconds of LUNA coming to the front.

## MIDI setup

The helper sends on the **IAC Driver**. Hammerspoon can't create a MIDI source of its own
(`hs.midi.newVirtualSource` only wraps one that already exists), so the IAC Driver is the way
in. Check it is on: **Audio MIDI Setup** > Window > Show MIDI Studio > double-click
**IAC Driver** > tick **Device is online** (it needs at least one bus; Bus 1 is fine).
LUNA then lists the bus (for example "IAC Driver Bus 1") with its MIDI devices.

The helper sends to every IAC bus. If you use IAC buses for something else, the messages are
harmless there (a SysEx no instrument answers to), but you can add a bus just for this.

**Do not pick the IAC bus as the MIDI input of an instrument track** (or leave instrument
tracks on "All" inputs if you can avoid it). The helper only sends SysEx, which instruments
ignore, but keep it out of your recording inputs anyway.

## Config

The `config` table at the top of `luna-markers.lua`:

| Key | Default | |
|---|---|---|
| `bundleID` | `com.uaudio.luna` | LUNA's bundle ID (`osascript -e 'id of app "LUNA"'`). The helper is active only while this app is frontmost. |
| `midiDevice` | `IAC Driver` | MIDI device the messages go out on. |
| `timeout` | `3` | Seconds of no keypad input before a sequence cancels. |
| `pingInterval` | `10` | Seconds between "I'm here" messages while LUNA is front. |
| `showAlerts` | `false` | Pop-ups showing the sequence as you type it, and a notice on cancel. The Marker Window's footer shows the last command either way. "No MIDI output" always shows. |
| `textRoles` | text field, text area, combo box | Focused accessibility roles that mean "typing": keys pass straight through. |

## When it is active

- Only while LUNA is the frontmost app, decided by bundle ID, never by name. It follows app
  switches with `hs.application.watcher` and starts or stops its key tap then.
- LUNA's own plugin windows and Add On windows belong to LUNA's process, so the helper stays
  on while you use them. A plugin or dialog that runs as a separate process (some AUv3s,
  licence dialogs, standalone helper apps) turns it off while focused. That is intended.
- Not while you are typing into a text field: before starting a sequence it checks the
  focused accessibility element and lets the key through if it is a text field, text area or
  combo box.

## Live checks (spec section 8)

Checked on 2026-12-02 with LUNA 3.1.2 and Hammerspoon 1.1.1 are ticked; the rest still need
confirming:

- [x] What LUNA does natively with keypad `.` and keypad digits: keypad `.` does nothing in
      LUNA, so taking it over costs nothing. Keypad digits keep their LUNA shortcuts, since the
      helper only takes them inside a sequence started with `.`.
- [x] The helper stays active with a plugin window focused.
- [x] It turns off when another app is in front.
- [ ] It turns off for an out-of-process plugin. Not tested: no such plugin on the test
      machine. It should, since the helper goes by the frontmost app, as with other apps.
- [x] Typing into a track name or a fader value field is not captured.
- [x] LUNA lists the IAC bus ("IAC Driver Bus 1") and `Luna.MidiInput` hears the helper on it.
- [x] SysEx arrives in LUNA 3.1.2, and keypad `.N.` from the timeline locates the playhead.
- [x] Locate and loop add no undo entries.
- [x] Locate while playing with "jump now" and "at next bar".
- [x] Hide Floating Windows: the keypad still works.
- [x] Marker numbers survive closing and reopening the session, in both numbering modes.

## Troubleshooting

- **Nothing happens:** turn on `showAlerts` to see whether the helper is catching the keys. If no pop-up appears, check Accessibility access, then Hammerspoon's console
  (menu > Console) for `luna-markers` lines. "event tap was disabled" means macOS paused the
  tap; the helper restarts it within 5 seconds.
- **Pop-ups show (with `showAlerts` on) but LUNA does not move:** the Marker Window is not open, or LUNA does not hear
  the IAC bus. The footer says "device listed, no ping" when LUNA lists the bus but no message
  arrived; check LUNA's MIDI settings have the IAC bus enabled.
- **"no MIDI output":** the IAC Driver is offline. Turn it on in Audio MIDI Setup and reload.

The parser in `luna-markers.lua` is the same state machine as the Add On's
`addon/src/parser.ts`; `npm test` in `addon/` runs the spec's test vectors against both.
