// Display helpers. No SDK or DOM.

/** CSS colour from LUNA's packed ARGB integer (alpha ignored: LUNA's marker colours are opaque). */
export function argbToCss(argb: number | undefined): string {
  if (typeof argb !== 'number') return 'var(--muted)';
  return `#${((argb >>> 0) & 0xffffff).toString(16).padStart(6, '0')}`;
}

/** "9|1" from a bar|beat. */
export function barBeatText(bb: { bar: number; beat: number } | undefined): string {
  return bb ? `${bb.bar}|${bb.beat}` : '–';
}

/** "0:16", "12:03", "1:02:03". */
export function minSecText(seconds: number | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '–';
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
