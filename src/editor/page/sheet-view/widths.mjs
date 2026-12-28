import { COLUMNS_MOST, FIT_MOST, LEAST, TAKEN, mostOf, plainPx, pxOfWidth } from "../../../shared/column-widths.mjs";
import { areaOf } from "../../../shared/grid/select.mjs";
import { placeOfColumn } from "./map.mjs";

// A workbook's columns drawn wider or narrower (docs/folders.md "Editing a workbook", "A column's width"): the right edge of a column's
// letter taken with the pointer, as a data file's is (.dv-grip: src/shared/grid/resize.mjs). The column follows, drawn anew once a
// frame, its numbers coming and going (`####`); let go it is one change of ./edit.mjs's (`ask`: what the server is asked,
// src/server/sheet-widths.mjs), drawn so until it is in the file.
//   - Esc, or the window left, puts it back as it was; let go where it was taken nothing is written;
//   - several columns chosen by their letters, one of them drawn: all of them are as wide, as it is let go;
//   - a double click fits the column (each of those chosen) to what the windows here say of it: nothing is read for it, FIT_MOST at most;
//   - no narrower than LEAST, no wider than Excel's most, a frozen one than leaves them standing still (half the view: map.mjs frozenOf).

/** Whether `columns` are widths a change may ask for ([{ c, px }]). */
export const areWidths = (columns) => Array.isArray(columns) && columns.length > 0 && columns.length <= COLUMNS_MOST && columns.every((each) => Number.isInteger(each?.c) && Number.isInteger(each.px));

/** The first column that is as wide in the one of two heads as it is not in the other, or -1: where to look after an undo. */
export function turnedColumn(before, after) {
  const runs = [before?.cols ?? [], after?.cols ?? []];
  const pxAt = (head, col) => {
    const run = (head?.cols ?? []).find((each) => col >= each.min && col <= each.max);
    return run ? pxOfWidth(run.width ?? 0, head.digit ?? 7) : plainPx(head, head?.digit ?? 7);
  };
  // (As wide all along a run: only where one starts, or the one before it ends, may they part.)
  const starts = [...new Set([0, ...runs.flat().flatMap(({ min, max }) => [min, max + 1])])].sort((a, b) => a - b);
  return starts.find((col) => col < COLUMNS_MOST && pxAt(before, col) !== pxAt(after, col)) ?? -1;
}

/**
 * `root` (the page, its cursor while one is drawn), `stage` (the grid's, its letters in it), `model`: sheet() (the name of the one shown), idOf(name) (a sheet's number in the file),
 * head() (its facts' head), editable(), geometry(), room() (px across the columns have), selection(), edits() (./edit.mjs), version(),
 * opening() (as an edge is taken: an open cell is done, the keys are the sheet's), relayout(), reveal(p), words(c, p) (the cells here of column `c`:
 * [{ t, b }]), widthOf(words, bold).
 */
export function createSheetWidths({ root, stage, model }) {
  let drag = null; // { sheet, c, p, x (the pointer's, where it took the edge), px0 (as wide as it was), px, chosen, twice, content }
  let laid = ""; // what the grid was laid out with
  const digit = () => model.head()?.digit ?? 7;

  // The widest column `p` may be: a frozen one leaves the frozen pane half the view (more, and none would stand still).
  function most(p) {
    const g = model.geometry();
    const own = mostOf(digit());
    return p < g.fc && model.room() ? Math.max(g.widths[p], Math.min(own, Math.floor(model.room() / 2) - (g.fw - g.widths[p]))) : own;
  }
  const within = (px, p) => Math.max(LEAST, Math.min(most(p), Math.round(px)));

  // The columns a drawing of the one at `p` goes for: the whole ones chosen, where it is one of them.
  function chosen(p) {
    const g = model.geometry();
    const sel = model.selection();
    const area = sel ? areaOf(sel) : null;
    const whole = area && area.top === 0 && area.bottom >= g.reach.rows - 1 && p >= area.left && p <= area.right;
    return g.list.slice(whole ? area.left : p, (whole ? area.right : p) + 1);
  }
  // `columns` written, those that are so wide already left out (the one drawn, `was`, is laid out as it was drawn).
  function write(columns, was) {
    const g = model.geometry();
    const turned = columns.filter(({ c, px }) => (c === was.c ? was.px0 : g.widths[placeOfColumn(g.list, c)]) !== px);
    if (turned.length) model.edits().add({ kind: "widths", base: { sheet: model.sheet(), id: model.idOf(model.sheet()), version: model.version(), marks: {} }, cells: [], ask: { kind: "widths", columns: turned } });
  }
  // A digit of the file's font wider than one here: as much more room, or a number that shows here is `####` in Excel.
  function fitted(c) {
    const p = placeOfColumn(model.geometry().list, c);
    let wide = 0;
    for (const { t, b } of model.words(c, p)) for (const line of t.split(/\r?\n/)) wide = Math.max(wide, model.widthOf(line.slice(0, FIT_MOST / 2), b));
    return wide ? { c, px: within(Math.min(FIT_MOST, Math.ceil(wide * Math.max(1, digit() / model.widthOf("0", false))) + TAKEN), p) } : null;
  }

  // ---------- the pointer ----------
  function take(event) {
    const grip = event.button === 0 ? event.target.closest?.(".sv-grip") : null;
    if (!grip) return;
    event.preventDefault();
    event.stopPropagation();
    if (drag || !model.head()) return;
    const p = Number(grip.parentElement.dataset.p);
    const columns = chosen(p);
    model.opening();
    const g = model.geometry();
    drag = { sheet: model.sheet(), c: g.list[p], p, x: event.clientX, px0: g.widths[p], px: g.widths[p], chosen: columns, twice: event.detail === 2, content: g.content };
    grip.classList.add("on");
    root.classList.add("sv-sizing");
    addEventListener("mousemove", follow, true);
    addEventListener("mouseup", done, true);
    addEventListener("keydown", key, true);
    addEventListener("blur", leave);
  }
  const pxAt = (event) => within(drag.px0 + event.clientX - drag.x, drag.p);
  function follow(event) {
    if (!(event.buttons & 1)) return leave(); // (let go where this page did not hear of it)
    if (drag.sheet !== model.sheet() || !model.editable()) return leave(); // (another sheet shows, or no more is written)
    drag.px = pxAt(event);
    if (stale()) model.relayout(); // (the grid draws in the frame this came in)
  }
  function over() {
    const was = drag;
    drag = null;
    root.classList.remove("sv-sizing");
    removeEventListener("mousemove", follow, true);
    removeEventListener("mouseup", done, true);
    removeEventListener("keydown", key, true);
    removeEventListener("blur", leave);
    return was;
  }
  function leave() {
    over();
    model.relayout();
  }
  function done(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (drag.sheet !== model.sheet() || !model.editable()) return leave();
    const px = pxAt(event);
    const was = over();
    if (px !== was.px0) write(was.chosen.map((c) => ({ c, px })), was);
    else if (was.twice) write(was.chosen.map(fitted).filter(Boolean), was);
    if (stale()) model.relayout();
    else for (const node of stage.querySelectorAll(".sv-grip.on")) node.classList.remove("on");
  }
  // No key goes on to the sheet while the button is held.
  function key(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === "Escape") leave();
  }
  stage.addEventListener("mousedown", take, true);

  // ---------- what the grid draws ----------
  const own = () => (drag && drag.sheet === model.sheet() ? drag : null);
  const now = () => [...(model.edits()?.widths(model.sheet()) ?? []), ...(own() ? [drag] : [])];
  const wordsOf = (columns) => columns.map(({ c, px }) => `${c}:${px}`).join();
  const stale = () => wordsOf(now()) !== laid;
  return {
    /** The widths over the file's as the grid is laid out: Map column → px, or null. */
    drawn() {
      const columns = now();
      laid = wordsOf(columns);
      return columns.length ? new Map(columns.map(({ c, px }) => [c, px])) : null;
    },
    /** Whether the grid is laid out with others than there are now. */
    stale,
    /** Sheet `from` is called `to` now: an edge of it that is held goes on. */
    renamed(from, to) {
      if (drag?.sheet === from) drag.sheet = to;
    },
    /** px the sheet scrolls across at least: one narrowed at its right end does not run away from the pointer. */
    content: () => own()?.content ?? 0,
    /** A step taken back, or done again: the first column that is not as wide as in `before` (the head it had) brought into view. */
    show(before) {
      const c = before ? turnedColumn(before, model.head()) : -1;
      const p = c < 0 ? -1 : placeOfColumn(model.geometry().list, c);
      if (p >= 0) model.reveal(p);
    },
    /** The edge to take, on the letter of place `p`; null where nothing is written. */
    grip(p) {
      if (!model.editable()) return null;
      const node = document.createElement("div");
      node.className = `sv-grip${own()?.p === p ? " on" : ""}`;
      return node;
    },
  };
}
