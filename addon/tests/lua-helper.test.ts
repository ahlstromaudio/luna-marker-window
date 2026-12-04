// The Hammerspoon helper's parser and SysEx encoder, run in fengari (Lua 5.3 in JS) against the
// same vectors as src/parser.ts. Outside Hammerspoon (`hs` is nil) the helper file returns only
// its pure parts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { encodeSysEx, type SysExMessage } from '../src/sysex';
import { VECTORS } from './vectors';

const require = createRequire(import.meta.url);
const { lua, lauxlib, lualib, to_luastring, to_jsstring } = require('fengari');

const helperPath = fileURLToPath(new URL('../../helper/luna-markers.lua', import.meta.url));
const helperSource = readFileSync(helperPath, 'utf8');

/** Run `body` (Lua) with the helper module as `M`; it must return a string. */
function runLua(body: string): string {
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  const chunk = `local M = (function()\n${helperSource}\nend)()\n${body}`;
  if (lauxlib.luaL_loadstring(L, to_luastring(chunk)) !== lua.LUA_OK || lua.lua_pcall(L, 0, 1, 0) !== lua.LUA_OK) {
    throw new Error(to_jsstring(lua.lua_tostring(L, -1)));
  }
  return to_jsstring(lua.lua_tostring(L, -1));
}

function luaInput(key: string): string {
  if (key === '.') return '{type="dot"}';
  if (/^\d$/.test(key)) return `{type="digit", digit=${key}}`;
  if (key === 'S↓') return '{type="shift", down=true}';
  if (key === 'S↑') return '{type="shift", down=false}';
  if (key === 'Esc' || key === 'Clear') return '{type="clear"}';
  if (key === 'T') return '{type="timeout"}';
  return '{type="other"}';
}

describe('Hammerspoon helper parser (spec section 3 vectors)', () => {
  for (const v of VECTORS) {
    it(v.name, () => {
      const result = runLua(`
        local p = M.Parser.new()
        local out, consumed = {}, {}
        for _, input in ipairs({ ${v.keys.map(luaInput).join(', ')} }) do
          local step = p:feed(input)
          table.insert(consumed, tostring(step.consumed))
          local c = step.command
          if c then
            if c.kind == "loopRange" then table.insert(out, "loopRange(" .. c.a .. "," .. c.b .. ")")
            else table.insert(out, c.kind .. "(" .. c.a .. ")") end
          end
          if step.cancelled then table.insert(out, "cancel") end
        end
        return table.concat(out, ";") .. "|" .. table.concat(consumed, ";") .. "|" .. tostring(p.active)`);
      const [out, consumed, active] = result.split('|');
      expect(out ? out.split(';') : []).toEqual(v.out);
      if (v.consumed) expect(consumed.split(';').map((c) => c === 'true')).toEqual(v.consumed);
      expect(active).toBe('false');
    });
  }

  it('shows the sequence as it is typed', () => {
    expect(
      runLua(`
        local p = M.Parser.new()
        local texts = {}
        for _, input in ipairs({ {type="shift", down=true}, {type="dot"}, {type="digit", digit=4}, {type="dot"}, {type="dot"}, {type="digit", digit=6} }) do
          p:feed(input); table.insert(texts, p:text())
        end
        return table.concat(texts, ",")`),
    ).toBe(',.,.4,.4.,.4..,.4..6');
  });
});

describe('Hammerspoon helper SysEx', () => {
  const cases: SysExMessage[] = [
    { kind: 'goto', a: 4 },
    { kind: 'loopNext', a: 200 },
    { kind: 'loopRange', a: 16383, b: 6 },
    { kind: 'ping' },
  ];
  for (const c of cases) {
    it(`encodes ${JSON.stringify(c)} like the Add On`, () => {
      const fields = Object.entries(c).map(([k, v]) => `${k}=${typeof v === 'string' ? `"${v}"` : v}`).join(', ');
      const hex = runLua(`return M.toHex(M.encodeSysEx({ ${fields} }))`);
      expect(hex.split(' ').map((h) => parseInt(h, 16))).toEqual(encodeSysEx(c));
    });
  }
});
