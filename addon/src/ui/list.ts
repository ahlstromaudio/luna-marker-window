// The marker list: a listbox with one row per marker, in number order, laid out as the ui-kit's
// "List window with columns" (#, Name with a colour chip, Location, Length). Follows every
// change made in LUNA (markers added, removed, moved, renamed, recoloured) and the playhead.

import { markerPositions } from '../commands';
import type { MarkerWindowController } from '../controller';
import { byNumber, sectionAt, timelineOrder } from '../numbering';
import type { Command } from '../parser';
import { argbToCss, barsText, lengthBarsText, lengthTimeText, timeText } from './format';

export type PositionFormat = 'bars' | 'time';

export interface ListHandlers {
  run(command: Command): void;
  notice(text: string, error?: boolean): void;
  /** Delete the selected marker (Delete key). */
  deleteSelected(): void;
}

interface RowParts {
  el: HTMLElement;
  marker: Luna.Marker;
  loc: HTMLElement;
  len: HTMLElement;
}

export class MarkerList {
  private rows = new Map<number, RowParts>();
  private rowReleases: Luna.Unsubscribe[] = [];
  private releases: Luna.Unsubscribe[] = [];
  private signature = '';
  private currentRowid: number | undefined;
  private editing = false;
  private pendingRender = false;
  private lengthsQueued = false;
  /** rowid of the first Shift-clicked row while Shift stays down. */
  private shiftAnchor: number | undefined;
  selected: number | undefined;
  format: PositionFormat = 'bars';
  filter = '';

  constructor(
    private readonly root: HTMLElement,
    private readonly session: Luna.Session,
    private readonly controller: MarkerWindowController,
    private readonly handlers: ListHandlers,
    private readonly onSelect: () => void,
  ) {
    this.releases.push(controller.onUpdate(() => this.render()));
    this.releases.push(session.transport.location.onChange(() => this.paintSection()));
    this.releases.push(session.transport.playStart.onChange(() => this.paintSection()));
    this.releases.push(session.musical.timeline.onChange(() => this.render(true)));
    const clearAnchor = (e: KeyboardEvent): void => {
      if (e.key === 'Shift') this.shiftAnchor = undefined;
    };
    const clearOnBlur = (): void => void (this.shiftAnchor = undefined);
    const onKey = (e: KeyboardEvent): void => this.onKey(e);
    window.addEventListener('keyup', clearAnchor);
    window.addEventListener('blur', clearOnBlur);
    root.addEventListener('keydown', onKey);
    this.releases.push(() => window.removeEventListener('keyup', clearAnchor));
    this.releases.push(() => window.removeEventListener('blur', clearOnBlur));
    this.releases.push(() => root.removeEventListener('keydown', onKey));
  }

  /** Rebuild the rows when the set of markers, their numbers, the mode, filter or format changed. */
  render(force = false): void {
    if (this.editing) {
      this.pendingRender = true;
      return;
    }
    const all = this.ordered();
    const q = this.filter.trim().toLowerCase();
    const markers = q
      ? all.filter(({ rowid, marker }) => (marker.name.value ?? '').toLowerCase().includes(q) || String(this.numberOf(rowid)) === q)
      : all;
    const signature = `${this.controller.mode}|${this.format}|${q}|${markers.map((m) => `${m.rowid}:${this.numberOf(m.rowid)}`).join(',')}`;
    if (!force && signature === this.signature) return;
    this.signature = signature;

    for (const r of this.rowReleases) r();
    this.rowReleases = [];
    this.rows.clear();
    this.root.replaceChildren();
    document.body.classList.toggle('manual', this.controller.mode === 'manual');

    if (!markers.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = all.length ? 'No markers match.' : 'No markers yet. Add one at the playhead with + Marker.';
      this.root.append(empty);
    }
    for (const { rowid, marker } of markers) this.root.append(this.row(rowid, marker));
    if (this.selected !== undefined && !this.rows.has(this.selected)) this.select(undefined);
    else this.paintSelection();
    this.currentRowid = undefined;
    this.paintSection();
    this.paintLengths();
  }

  private ordered(): { rowid: number; tick: number; marker: Luna.Marker }[] {
    return byNumber(markerPositions(this.session), this.controller.numbers);
  }

  private numberOf(rowid: number): number | undefined {
    return this.controller.numbers[String(rowid)];
  }

  private row(rowid: number, marker: Luna.Marker): HTMLElement {
    const el = document.createElement('div');
    el.className = 'row';
    el.id = `row-${rowid}`;
    el.setAttribute('role', 'option');
    el.dataset.rowid = String(rowid);
    const cell = (cls: string): HTMLElement => {
      const s = document.createElement('span');
      s.className = cls;
      return s;
    };
    const num = cell('c-num');
    const nameCell = cell('c-name');
    const chip = cell('chip');
    const name = cell('text');
    const loc = cell('c-loc');
    const len = cell('c-len');
    nameCell.append(chip, name);
    el.append(num, nameCell, loc, len);

    num.textContent = String(this.numberOf(rowid) ?? '');
    if (this.controller.mode === 'manual') num.title = 'Drag to reorder, double-click to change the number';
    const paintName = (): void => {
      name.textContent = marker.name.value || 'Untitled';
      name.title = marker.name.value ?? '';
    };
    const paintColor = (): void => void (chip.style.background = argbToCss(marker.color.value));
    const paintLoc = (): void => {
      loc.textContent = this.format === 'time' ? timeText(marker.seconds.value) : barsText(marker.barBeat.value);
      this.queueLengths();
    };
    paintName();
    paintColor();
    paintLoc();
    this.rowReleases.push(
      marker.name.onChange(paintName),
      marker.color.onChange(paintColor),
      marker.barBeat.onChange(paintLoc),
      marker.seconds.onChange(paintLoc),
    );

    el.addEventListener('click', (e) => {
      if (this.editing || (e.target as HTMLElement).closest('input')) return;
      if ((e.target as HTMLElement).closest('.c-num') && this.controller.mode === 'manual') {
        this.select(rowid);
        return;
      }
      this.select(rowid);
      const n = this.numberOf(rowid);
      if (n === undefined) return;
      if (e.shiftKey) {
        const anchor = this.shiftAnchor !== undefined ? this.numberOf(this.shiftAnchor) : undefined;
        if (anchor !== undefined && this.shiftAnchor !== rowid) {
          this.handlers.run({ kind: 'loopRange', a: anchor, b: n });
          this.shiftAnchor = undefined;
        } else {
          this.handlers.run({ kind: 'loopNext', a: n });
          this.shiftAnchor = rowid;
        }
      } else {
        this.shiftAnchor = undefined;
        this.handlers.run({ kind: 'goto', a: n });
      }
    });
    name.addEventListener('dblclick', () => this.editName(name, marker));
    num.addEventListener('dblclick', () => {
      if (this.controller.mode === 'manual') this.editNumber(num, rowid);
    });
    num.addEventListener('pointerdown', (e) => this.drag(e, el));
    this.rows.set(rowid, { el, marker, loc, len });
    return el;
  }

  select(rowid: number | undefined): void {
    this.selected = rowid;
    this.paintSelection();
    if (rowid !== undefined) this.rows.get(rowid)?.el.scrollIntoView({ block: 'nearest' });
    this.onSelect();
  }

  private paintSelection(): void {
    for (const [id, { el }] of this.rows) el.setAttribute('aria-selected', String(id === this.selected));
    if (this.selected !== undefined && this.rows.has(this.selected)) this.root.setAttribute('aria-activedescendant', `row-${this.selected}`);
    else this.root.removeAttribute('aria-activedescendant');
  }

  /** Mark the marker the playhead is in: its location turns the current-position amber. */
  paintSection(): void {
    const current = sectionAt(markerPositions(this.session), this.session.transport.tick)?.rowid;
    if (current === this.currentRowid) return;
    if (this.currentRowid !== undefined) this.rows.get(this.currentRowid)?.el.classList.remove('current');
    if (current !== undefined) this.rows.get(current)?.el.classList.add('current');
    this.currentRowid = current;
  }

  private queueLengths(): void {
    if (this.lengthsQueued) return;
    this.lengthsQueued = true;
    queueMicrotask(() => {
      this.lengthsQueued = false;
      this.paintLengths();
    });
  }

  /** Length of each marker's section: to the next marker on the timeline. */
  private paintLengths(): void {
    const ordered = timelineOrder(markerPositions(this.session));
    ordered.forEach((m, i) => {
      const parts = this.rows.get(m.rowid);
      if (!parts) return;
      const next = ordered[i + 1];
      if (!next) {
        parts.len.textContent = '';
        return;
      }
      parts.len.textContent =
        this.format === 'time'
          ? lengthTimeText((next.marker.seconds.value ?? NaN) - (m.marker.seconds.value ?? NaN))
          : lengthBarsText(m.marker.barBeat.value, next.marker.barBeat.value, next.tick - m.tick);
    });
  }

  /** The listbox's keys. Every other key goes on (keypad sequences, and LUNA's shortcuts). */
  private onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || this.editing) return;
    if (e.target !== this.root) return;
    const ids = [...this.rows.keys()];
    if (!ids.length) return;
    const at = this.selected === undefined ? -1 : ids.indexOf(this.selected);

    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      // Manual numbers: move the selected marker up or down one place.
      if (this.controller.mode !== 'manual' || at < 0 || this.filter.trim()) return;
      e.preventDefault();
      const to = e.key === 'ArrowUp' ? at - 1 : at + 1;
      if (to < 0 || to >= ids.length) return;
      const order = [...ids];
      [order[at], order[to]] = [order[to], order[at]];
      this.reorder(order);
      return;
    }
    if (e.altKey) return;

    const target = { ArrowUp: Math.max(0, at - 1), ArrowDown: Math.min(ids.length - 1, at + 1), Home: 0, End: ids.length - 1 }[e.key];
    if (target !== undefined) {
      e.preventDefault();
      this.select(ids[target]);
      return;
    }
    if (this.selected === undefined) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const n = this.numberOf(this.selected);
      if (n !== undefined) this.handlers.run({ kind: e.shiftKey ? 'loopNext' : 'goto', a: n });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      this.handlers.deleteSelected();
    }
  }

  private inlineEdit(cell: HTMLElement, value: string, kind: 'text' | 'number', commit: (v: string) => Promise<void>): void {
    if (this.editing) return;
    this.editing = true;
    const input = document.createElement('input');
    input.type = kind === 'number' ? 'number' : 'text';
    if (kind === 'number') input.min = '1';
    input.value = value;
    input.className = 'edit';
    input.setAttribute('aria-label', kind === 'number' ? 'Marker number' : 'Marker name');
    const old = cell.textContent;
    cell.replaceChildren(input);
    input.focus();
    input.select();
    let done = false;
    const finish = async (save: boolean): Promise<void> => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      cell.textContent = old;
      this.editing = false;
      this.root.focus();
      if (save && v !== value) {
        try {
          await commit(v);
        } catch (e) {
          this.handlers.notice((e as Error).message ?? String(e), true);
        }
      }
      if (this.pendingRender) {
        this.pendingRender = false;
        this.render(true);
      }
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') void finish(true);
      else if (e.key === 'Escape') void finish(false);
    });
    input.addEventListener('blur', () => void finish(true));
  }

  private editName(cell: HTMLElement, marker: Luna.Marker): void {
    this.inlineEdit(cell, marker.name.value ?? '', 'text', async (v) => {
      await marker.rename(v);
    });
  }

  private editNumber(cell: HTMLElement, rowid: number): void {
    this.inlineEdit(cell, cell.textContent ?? '', 'number', async (v) => {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1 || n > 16383) throw new Error('Marker numbers run from 1 to 16383');
      await this.controller.setNumber(rowid, n);
    });
  }

  private reorder(order: number[]): void {
    this.signature = '';
    void this.controller.reorder(order).catch((err) => this.handlers.notice(String(err?.message ?? err), true));
  }

  /** Manual numbers: drag a row by its number to a new place; the numbers follow the new order. */
  private drag(e: PointerEvent, row: HTMLElement): void {
    if (this.controller.mode !== 'manual' || e.button !== 0 || this.editing) return;
    const handle = e.currentTarget as HTMLElement;
    const startY = e.clientY;
    const before = [...this.rows.keys()];
    let dragging = false;
    handle.setPointerCapture(e.pointerId);
    const others = (): HTMLElement[] => [...this.root.querySelectorAll<HTMLElement>('.row')].filter((r) => r !== row);
    const move = (ev: PointerEvent): void => {
      if (!dragging) {
        if (Math.abs(ev.clientY - startY) < 4) return;
        if (this.filter.trim()) {
          this.handlers.notice('Clear the filter to reorder markers');
          end();
          return;
        }
        dragging = true;
        row.classList.add('dragging');
      }
      const target = others().find((r) => {
        const box = r.getBoundingClientRect();
        return ev.clientY < box.top + box.height / 2;
      });
      if (target) this.root.insertBefore(row, target);
      else this.root.append(row);
    };
    const end = (): void => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      handle.removeEventListener('lostpointercapture', end);
      if (!dragging) return;
      dragging = false;
      row.classList.remove('dragging');
      const order = [...this.root.querySelectorAll<HTMLElement>('.row')].map((r) => Number(r.dataset.rowid));
      if (order.join() !== before.join()) this.reorder(order);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('lostpointercapture', end);
  }

  dispose(): void {
    for (const r of [...this.rowReleases, ...this.releases]) r();
    this.rowReleases = [];
    this.releases = [];
  }
}
