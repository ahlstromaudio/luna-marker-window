-- LUNA Markers keypad helper for Hammerspoon.
--
-- Brings Pro Tools-style keypad marker recall to LUNA while you work anywhere in LUNA
-- (timeline, mixer, plugin windows), not only when the Marker Window has focus:
--
--   .4.             locate to marker 4
--   Shift + .4.     loop from marker 4 to the next marker (on release of Shift)
--   Shift + .4..6.  loop from marker 4 to marker 6 (on release of Shift)
--   Clear / Esc     cancel
--
-- It parses the keys and sends one SysEx per finished sequence to the Marker Window Add On
-- through the IAC Driver, which loops it back into LUNA. It is active only while LUNA is the
-- frontmost app and you are not typing into a text field.
--
-- Install: copy this file to ~/.hammerspoon/ and add to ~/.hammerspoon/init.lua:
--     require("luna-markers")
-- See README.md next to this file.
--
-- The parser below implements the same state machine as addon/src/parser.ts; the test
-- vectors in addon/tests/vectors.ts are the shared contract and run against both.

---------------------------------------------------------------------------------------------
-- Config
---------------------------------------------------------------------------------------------

local config = {
  -- LUNA's bundle ID, from: osascript -e 'id of app "LUNA"'
  bundleID = "com.uaudio.luna",
  -- MIDI device the SysEx goes out on. The IAC Driver loops it back into LUNA, which hears
  -- it on the IAC bus's input (Audio MIDI Setup > MIDI Studio > IAC Driver > Device is online).
  midiDevice = "IAC Driver",
  -- Cancel a sequence after this many seconds with no keypad input.
  timeout = 3,
  -- Seconds between pings while LUNA is front, so the Add On can show "connected".
  pingInterval = 10,
  -- Show the sequence as it is typed and a notice on cancel, as on-screen pop-ups. Off by
  -- default: the Marker Window's footer shows the last command. A "no MIDI output" warning
  -- always shows, since the helper cannot work without it.
  showAlerts = false,
  alertSeconds = 0.8,
  -- Focused accessibility roles that mean "the user is typing": keys pass straight through.
  textRoles = { AXTextField = true, AXTextArea = true, AXComboBox = true, AXSearchField = true },
}

---------------------------------------------------------------------------------------------
-- Parser (pure Lua, no hs.*): the same machine as addon/src/parser.ts
---------------------------------------------------------------------------------------------

local MAX_MARKER_NUMBER = 16383
local MAX_DIGITS = 5

local Parser = {}
Parser.__index = Parser

function Parser.new()
  local self = setmetatable({}, Parser)
  self.shiftDown = false
  self:clear()
  return self
end

function Parser:clear()
  self.active = false
  self.shifted = false
  self.numbers = {}
  self.digits = nil -- string while a marker is open, nil between markers
end

function Parser:reset()
  self.shiftDown = false
  self:clear()
end

-- The sequence as typed so far: ".4..6"
function Parser:text()
  if not self.active then return "" end
  local s = ""
  for _, n in ipairs(self.numbers) do s = s .. "." .. n .. "." end
  if self.digits ~= nil then s = s .. "." .. self.digits end
  return s
end

function Parser:cancel(reason, consumed)
  self:clear()
  return { consumed = consumed, cancelled = reason }
end

-- input: { type = "dot" | "digit" | "clear" | "other" | "shift" | "timeout", digit = n, down = bool }
-- returns { consumed = bool, command = { kind = "goto"|"loopNext"|"loopRange", a = n, b = n }?, cancelled = reason? }
function Parser:feed(input)
  local t = input.type
  if t == "shift" then
    self.shiftDown = input.down
    if not self.active then return { consumed = false } end
    if input.down then
      self.shifted = true
      return { consumed = false }
    end
    if not self.shifted then return { consumed = false } end
    local complete = self.digits == nil
    local numbers = self.numbers
    self:clear()
    if not complete or #numbers == 0 then return { consumed = false, cancelled = "incomplete" } end
    if #numbers == 1 then return { consumed = false, command = { kind = "loopNext", a = numbers[1] } } end
    if numbers[1] == numbers[2] then return { consumed = false, cancelled = "same marker" } end
    return { consumed = false, command = { kind = "loopRange", a = numbers[1], b = numbers[2] } }
  elseif t == "timeout" then
    if self.active then return self:cancel("timed out", false) end
    return { consumed = false }
  elseif t == "dot" then
    if not self.active then
      self.active = true
      self.shifted = self.shiftDown
      self.numbers = {}
      self.digits = ""
      return { consumed = true }
    end
    if self.digits == nil then
      if #self.numbers >= 2 then return self:cancel("too many markers", true) end
      self.digits = ""
      return { consumed = true }
    end
    if self.digits == "" then return self:cancel("no number", true) end
    local n = tonumber(self.digits)
    if n > MAX_MARKER_NUMBER then return self:cancel("number too large", true) end
    if not self.shifted then
      self:clear()
      return { consumed = true, command = { kind = "goto", a = n } }
    end
    table.insert(self.numbers, n)
    self.digits = nil
    return { consumed = true }
  elseif t == "digit" then
    if not self.active then return { consumed = false } end
    if self.digits == nil then return self:cancel("expected .", true) end
    if #self.digits >= MAX_DIGITS then return self:cancel("number too large", true) end
    self.digits = self.digits .. tostring(input.digit)
    return { consumed = true }
  elseif t == "clear" then
    if self.active then return self:cancel("cancelled", true) end
    return { consumed = false }
  else -- "other"
    if self.active then return self:cancel("cancelled", false) end
    return { consumed = false }
  end
end

---------------------------------------------------------------------------------------------
-- SysEx: F0 7D 4C 4D <cmd> <aHi> <aLo> <bHi> <bLo> F7 (same as addon/src/sysex.ts)
---------------------------------------------------------------------------------------------

local CMD = { ["goto"] = 0x01, loopNext = 0x02, loopRange = 0x03, ping = 0x7F }

local function encodeSysEx(message)
  local a = message.a or 0
  local b = message.b or 0
  return { 0xF0, 0x7D, 0x4C, 0x4D, CMD[message.kind], (a >> 7) & 0x7F, a & 0x7F, (b >> 7) & 0x7F, b & 0x7F, 0xF7 }
end

local function toHex(bytes)
  local parts = {}
  for i, byte in ipairs(bytes) do parts[i] = string.format("%02X", byte) end
  return table.concat(parts, " ")
end

local function describe(command)
  if command.kind == "goto" then return "→ " .. command.a end
  if command.kind == "loopNext" then return "⟲ " .. command.a .. " → next" end
  return "⟲ " .. command.a .. " → " .. command.b
end

local M = { Parser = Parser, encodeSysEx = encodeSysEx, toHex = toHex, describe = describe, config = config }

-- Loaded outside Hammerspoon (the Add On's tests): the pure parts only.
if not hs then return M end

---------------------------------------------------------------------------------------------
-- Hammerspoon
---------------------------------------------------------------------------------------------

local log = hs.logger.new("luna-markers", "info")
local keycodes = hs.keycodes.map

-- Keypad keys by key code. Top-row digits have other codes and are never captured.
local KEYPAD = {}
KEYPAD[keycodes["pad."]] = { type = "dot" }
for d = 0, 9 do KEYPAD[keycodes["pad" .. d]] = { type = "digit", digit = d } end
KEYPAD[keycodes["padclear"]] = { type = "clear" }
KEYPAD[keycodes["escape"]] = { type = "clear" }

local parser = Parser.new()
local midi = nil
local tap = nil
local timeoutTimer = nil
local pingTimer = nil
local watchdog = nil
local appWatcher = nil
local swallowedDown = {} -- key codes whose keyDown we swallowed, so we swallow their keyUp too
local lunaFront = false

local function alert(text, always)
  if not config.showAlerts and not always then return end
  hs.alert.closeAll(0)
  hs.alert.show(text, { textSize = 18, radius = 6, fadeInDuration = 0, fadeOutDuration = 0.15 }, hs.screen.mainScreen(), config.alertSeconds)
end

-- MIDI out: the MIDI device named config.midiDevice (the IAC Driver). Hammerspoon cannot
-- create a virtual MIDI source of its own (hs.midi.newVirtualSource only wraps one that
-- already exists), so the helper sends through the IAC Driver, which loops back into LUNA.
-- hs.midi sends to every destination of the device, that is every IAC bus.
local function openMidi()
  if midi then return midi end
  local devices = hs.midi.devices() or {}
  for _, name in ipairs(devices) do
    if name == config.midiDevice then
      midi = hs.midi.new(name)
      if midi then
        log.i("sending on MIDI device " .. name)
        return midi
      end
    end
  end
  log.e("no MIDI output: no MIDI device named \"" .. config.midiDevice .. "\" (found: "
    .. table.concat(devices, ", ") .. "). Turn on the IAC Driver in Audio MIDI Setup.")
  return nil
end

local function send(message)
  local out = openMidi()
  if not out then
    alert("LUNA Markers: no MIDI output", true)
    return false
  end
  out:sendSysex(toHex(encodeSysEx(message)))
  return true
end

local function stopTimeout()
  if timeoutTimer then timeoutTimer:stop() end
  timeoutTimer = nil
end

local function handle(step)
  if step.command then
    stopTimeout()
    if send(step.command) then alert(describe(step.command)) end
  elseif step.cancelled then
    stopTimeout()
    alert("✕ " .. step.cancelled)
  elseif parser.active then
    alert("→ " .. parser:text())
    stopTimeout()
    timeoutTimer = hs.timer.doAfter(config.timeout, function()
      timeoutTimer = nil
      handle(parser:feed({ type = "timeout" }))
    end)
  else
    stopTimeout()
  end
end

-- True while the user is typing into a text field (track rename, value entry, preset name).
local function typingInTextField()
  local ok, focused = pcall(function()
    return hs.axuielement.systemWideElement():attributeValue("AXFocusedUIElement")
  end)
  if not ok or not focused then return false end
  local role = focused:attributeValue("AXRole")
  return role ~= nil and config.textRoles[role] == true
end

local function onEvent(event)
  local evType = event:getType()
  local types = hs.eventtap.event.types

  if evType == types.flagsChanged then
    local shift = event:getFlags().shift == true
    if shift ~= parser.shiftDown then handle(parser:feed({ type = "shift", down = shift })) end
    return false -- never swallow Shift
  end

  local code = event:getKeyCode()

  if evType == types.keyUp then
    if swallowedDown[code] then
      swallowedDown[code] = nil
      return true
    end
    return false
  end

  -- keyDown
  local input = KEYPAD[code]
  if not input then
    if parser.active then handle(parser:feed({ type = "other" })) end
    return false
  end
  if event:getProperty(hs.eventtap.event.properties.keyboardEventAutorepeat) ~= 0 then
    if parser.active then
      swallowedDown[code] = true
      return true
    end
    return false
  end
  -- Starting a sequence: not while the user is typing into a text field.
  if not parser.active and input.type == "dot" and typingInTextField() then return false end
  -- Keep Shift in step with the event, in case a flagsChanged was missed.
  local shift = event:getFlags().shift == true
  if shift ~= parser.shiftDown then handle(parser:feed({ type = "shift", down = shift })) end

  local step = parser:feed(input)
  handle(step)
  if step.consumed then swallowedDown[code] = true end
  return step.consumed
end

local function ping()
  if lunaFront then send({ kind = "ping" }) end
end

local function setActive(active)
  if active == lunaFront then return end
  lunaFront = active
  if active then
    tap:start()
    watchdog:start()
    ping()
    pingTimer:start()
    log.i("LUNA is front: keypad marker recall on")
  else
    tap:stop()
    watchdog:stop()
    pingTimer:stop()
    stopTimeout()
    if parser.active then alert("✕ cancelled") end
    parser:reset()
    swallowedDown = {}
    log.i("LUNA is not front: keypad marker recall off")
  end
end

local function lunaIsFront()
  local app = hs.application.frontmostApplication()
  return app ~= nil and app:bundleID() == config.bundleID
end

local types = hs.eventtap.event.types
tap = hs.eventtap.new({ types.keyDown, types.keyUp, types.flagsChanged }, onEvent)
pingTimer = hs.timer.new(config.pingInterval, ping)
-- macOS turns off an event tap that is slow to answer; turn it back on.
watchdog = hs.timer.new(5, function()
  if lunaFront and not tap:isEnabled() then
    log.w("event tap was disabled; restarting it")
    tap:start()
  end
end)
appWatcher = hs.application.watcher.new(function(_, event, app)
  if event == hs.application.watcher.activated or event == hs.application.watcher.deactivated
    or event == hs.application.watcher.terminated then
    setActive(lunaIsFront())
  end
end)
appWatcher:start()

openMidi()
setActive(lunaIsFront())
-- One ping on start, even with LUNA in the background, so the Add On sees the helper.
if midi then send({ kind = "ping" }) end

M.stop = function()
  setActive(false)
  appWatcher:stop()
end
M.tap = tap
M.parser = parser
M.send = send

return M
