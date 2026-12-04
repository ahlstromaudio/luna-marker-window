// The keypad helper's SysEx format (spec section 4). No SDK imports.
//
//   F0 7D 4C 4D <cmd> <aHi> <aLo> <bHi> <bLo> F7
//   7D: non-commercial manufacturer id; 4C 4D: "LM"
//   cmd: 01 goto(a)  02 loopNext(a)  03 loopRange(a, b)  7F ping
//   a, b: marker numbers as two 7-bit bytes (0-16383); b is 0 when unused

import type { Command } from './parser';

export const SYSEX_HEADER = [0xf0, 0x7d, 0x4c, 0x4d] as const;
export const CMD_GOTO = 0x01;
export const CMD_LOOP_NEXT = 0x02;
export const CMD_LOOP_RANGE = 0x03;
export const CMD_PING = 0x7f;

export type SysExMessage = Command | { kind: 'ping' };

const hi = (n: number): number => (n >> 7) & 0x7f;
const lo = (n: number): number => n & 0x7f;

export function encodeSysEx(message: SysExMessage): number[] {
  let cmd: number;
  let a = 0;
  let b = 0;
  switch (message.kind) {
    case 'goto':
      cmd = CMD_GOTO;
      a = message.a;
      break;
    case 'loopNext':
      cmd = CMD_LOOP_NEXT;
      a = message.a;
      break;
    case 'loopRange':
      cmd = CMD_LOOP_RANGE;
      a = message.a;
      b = message.b;
      break;
    case 'ping':
      cmd = CMD_PING;
      break;
  }
  for (const n of [a, b]) {
    if (!Number.isInteger(n) || n < 0 || n > 16383) throw new RangeError(`marker number ${n} is outside 0-16383`);
  }
  return [...SYSEX_HEADER, cmd, hi(a), lo(a), hi(b), lo(b), 0xf7];
}

/** The message in `bytes`, or undefined when it is not one of ours or is malformed. */
export function decodeSysEx(bytes: readonly number[]): SysExMessage | undefined {
  if (bytes.length !== 10) return undefined;
  for (let i = 0; i < SYSEX_HEADER.length; i++) if (bytes[i] !== SYSEX_HEADER[i]) return undefined;
  if (bytes[9] !== 0xf7) return undefined;
  for (let i = 4; i < 9; i++) if (bytes[i] > 0x7f) return undefined;
  const a = (bytes[5] << 7) | bytes[6];
  const b = (bytes[7] << 7) | bytes[8];
  switch (bytes[4]) {
    case CMD_GOTO:
      return { kind: 'goto', a };
    case CMD_LOOP_NEXT:
      return { kind: 'loopNext', a };
    case CMD_LOOP_RANGE:
      return { kind: 'loopRange', a, b };
    case CMD_PING:
      return { kind: 'ping' };
    default:
      return undefined;
  }
}
