// The marker list: one row per marker, in number order. Follows every change made in LUNA
// (markers added, removed, moved, renamed, recoloured) and the playhead's section.

import { markerPositions } from '../commands';
import type { MarkerWindowController } from '../controller';
import { byNumber, sectionAt } from '../numbering';
import type { Command } from '../parser';
import { argbToCss, barBeatText, minSecText } from './format';

export interface ListHandlers {
  run(command: Command): void;
  notice(text: string, error?: boolean): void;
}

export class MarkerList {
  private rows = new Map<number, HTMLElement>();
  private rowReleases: Luna.Unsubscribe[] = [];
  private releases: Luna.Unsubscribe[] = [];
  private signature = '';
  private currentRowid: number | undefined;
  private editing = false;
  private pendingRender = false;
  /** rowid of the first Shift-clicked row while Shift stays down. */
  private shiftAnchor: number | undefined;
  selected: number | undefined;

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
    const clearAnchor = (e: KeyboardEvent): void => {
      if (e.key === 'Shift') this.shiftAnchor = undefined;
    };
    const clearOnBlur = (): void => void (this.shiftAnchor = undefined);
    window.addEventListener('keyup', clearAnchor);
    window.addEventListener('blur', clearOnBlur);
    this.releases.push(() => window.removeEventListener('keyup', clearAnchor));
    this.releases.push(() => window.removeEventListener('blur', clearOnBlur));
  }

  /** Rebuild the rows when the set of markers, their numbers or the mode changed. */
  render(force = false): void {
    if (this.editing) {
      this.pendingRender = true;
      return;
    }
    const markers = this.ordered();
    const signature = `${this.controller.mode}|${markers.map((m) => `${m.rowid}:${this.controller.numbers[String(m.rowid)]}`).join(',')}`;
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
      empty.textContent = 'No markers yet. Add one at the playhead with +.';
      this.root.append(empty);
    }
    for (const { rowid, marker } of markers) this.root.append(this.row(rowid, marker));
    if (this.selected !== undefined && !this.rows.has(this.selected)) {
      this.selected = undefined;
      this.onSelect();
    }
    this.currentRowid = undefined;
    this.paintSection();
  }

  private ordered(): { rowid: number; tick: number; marker: Luna.Marker }[] {
    return byNumber(markerPositions(this.session), this.controller.numbers);
  }

  private row(rowid: number, marker: Luna.Marker): HTMLElement {
    const el = document.createElement('div');
    el.className = 'row';
    el.dataset.rowid = String(rowid);
    el.classList.toggle('selected', rowid === this.selected);
    el.innerHTML =
      '<span class="handle" title="Drag to renumber">⋮⋮</span><span class="dot"></span><span class="num"></span>' +
      '<span class="name"></span><span class="bb"></span><span class="ms"></span>';
    const q = (s: string) => el.querySelector<HTMLElement>(s)!;
    const dot = q('.dot');
    const num = q('.num');
    const name = q('.name');
    const bb = q('.bb');
    const ms = q('.ms');

    num.textContent = String(this.controller.numbers[String(rowid)] ?? '');
    const paintName = () => {
      name.textContent = marker.name.value || 'Untitled';
      name.title = marker.name.value ?? '';
    };
    const paintColor = () => (dot.style.background = argbToCss(marker.color.value));
    const paintBarBeat = () => (bb.textContent = barBeatText(marker.barBeat.value));
    const paintSeconds = () => (ms.textContent = minSecText(marker.seconds.value));
    paintName();
    paintColor();
    paintBarBeat();
    paintSeconds();
    this.rowReleases.push(
      marker.name.onChange(paintName),
      marker.color.onChange(paintColor),
      marker.barBeat.onChange(paintBarBeat),
      marker.seconds.onChange(paintSeconds),
    );

    el.addEventListener('click', (e) => {
      if (this.editing || (e.target as HTMLElement).closest('.handle, input')) return;
      if ((e.target as HTMLElement).closest('.num') && this.controller.mode === 'manual') return;
      this.select(rowid);
      const n = this.controller.numbers[String(rowid)];
      if (n === undefined) return;
      if (e.shiftKey) {
        const anchor = this.shiftAnchor !== undefined ? this.controller.numbers[String(this.shiftAnchor)] : undefined;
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
    num.addEventListener('click', () => {
      if (this.controller.mode === 'manual') this.editNumber(num, rowid);
    });
    q('.handle').addEventListener('pointerdown', (e) => this.drag(e, el));
    this.rows.set(rowid, el);
    return el;
  }

  select(rowid: number | undefined): void {
    this.selected = rowid;
    for (const [id, el] of this.rows) el.classList.toggle('selected', id === rowid);
    this.onSelect();
  }

  /** Highlight the section the playhead is in. */
  paintSection(): void {
    const t = this.session.transport;
    const tick = t.playing.value ? (t.location.value?.tick ?? t.tick) : t.tick;
    const current = sectionAt(markerPositions(this.session), tick)?.rowid;
    if (current === this.currentRowid) return;
    if (this.currentRowid !== undefined) this.rows.get(this.currentRowid)?.classList.remove('current');
    if (current !== undefined) this.rows.get(current)?.classList.add('current');
    this.currentRowid = current;
  }

  private inlineEdit(cell: HTMLElement, value: string, kind: 'text' | 'number', commit: (v: string) => Promise<void>): void {
    if (this.editing) return;
    this.editing = true;
    const input = document.createElement('input');
    input.type = kind === 'number' ? 'number' : 'text';
    if (kind === 'number') input.min = '1';
    input.value = value;
    input.className = 'edit';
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

  /** Manual mode: drag a row by its handle to a new place; the numbers follow the new order. */
  private drag(e: PointerEvent, row: HTMLElement): void {
    if (this.controller.mode !== 'manual') return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    row.classList.add('dragging');
    const others = () => [...this.root.querySelectorAll<HTMLElement>('.row')].filter((r) => r !== row);
    const move = (ev: PointerEvent): void => {
      const before = others().find((r) => {
        const box = r.getBoundingClientRect();
        return ev.clientY < box.top + box.height / 2;
      });
      if (before) this.root.insertBefore(row, before);
      else this.root.append(row);
    };
    const up = (): void => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      row.classList.remove('dragging');
      const order = [...this.root.querySelectorAll<HTMLElement>('.row')].map((r) => Number(r.dataset.rowid));
      this.signature = '';
      void this.controller.reorder(order).catch((err) => this.handlers.notice(String(err?.message ?? err), true));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  }

  dispose(): void {
    for (const r of [...this.rowReleases, ...this.releases]) r();
    this.rowReleases = [];
    this.releases = [];
  }
}
