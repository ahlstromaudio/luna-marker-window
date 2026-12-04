// Display helpers. No DOM; the SDK only for its tick constants and bar|beat formatter.

export interface BarBeat {
  bar: number;
  beat: number;
  tick: number;
}

/** CSS colour from LUNA's packed ARGB integer (alpha ignored: LUNA's marker colours are opaque). */
export function argbToCss(argb: number | undefined): string {
  if (typeof argb !== 'number') return 'var(--luna-list-color-text-index)';
  return `#${((argb >>> 0) & 0xffffff).toString(16).padStart(6, '0')}`;
}

/** "5 | 1 | 000": LUNA's counter, spaced as the ui-kit's list window shows positions. */
export function barsText(bb: BarBeat | undefined): string {
  if (!bb) return '–';
  return Luna.formatBarBeat(bb).replace(/\|/g, ' | ');
}

/** "00:16.0", "12:03.5", "1:02:03.0": minutes and seconds to a tenth. */
export function timeText(seconds: number | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '–';
  const tenths = Math.max(0, Math.floor(seconds * 10 + 1e-6));
  const s = Math.floor(tenths / 10);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = `${String(s % 60).padStart(2, '0')}.${tenths % 10}`;
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`;
}

/**
 * Length from one marker to the next, in bars when both sit at the same place in their bar
 * ("8 bars"), otherwise in beats ("6 beats", "2.5 beats").
 */
export function lengthBarsText(from: BarBeat | undefined, to: BarBeat | undefined, ticks: number): string {
  if (!from || !to || !(ticks > 0)) return '';
  if (from.beat === to.beat && from.tick === to.tick) {
    const bars = to.bar - from.bar;
    return `${bars} ${bars === 1 ? 'bar' : 'bars'}`;
  }
  const beats = Math.round((ticks / Luna.TICKS_PER_BEAT) * 100) / 100;
  return `${beats} ${beats === 1 ? 'beat' : 'beats'}`;
}

/** Length from one marker to the next in time: "16.0 s", "1:04.0". */
export function lengthTimeText(seconds: number | undefined): string {
  if (typeof seconds !== 'number' || !(seconds > 0)) return '';
  if (seconds < 60) return `${(Math.floor(seconds * 10 + 1e-6) / 10).toFixed(1)} s`;
  return timeText(seconds).replace(/^0(?=\d:)/, '');
}
