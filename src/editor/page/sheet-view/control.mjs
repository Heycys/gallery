import { t } from "../../../shared/i18n/index.mjs";
import { PASTE_CELLS_MOST, htmlOf, tableClip, tsvOf } from "../../../shared/grid/clipboard.mjs";
import { createGridControl } from "../../../shared/grid/controller.mjs";
import { edgeScroll } from "../../../shared/grid/edge-scroll.mjs";
import { areaOf, cellCount, oneCell } from "../../../shared/grid/select.mjs";
import { imeKey } from "../../../shared/type-catch.mjs";
import { grownToMerges, isMerged, mergeAt, stepFrom } from "./map.mjs";
import { HEAD } from "./style.mjs";

// An Excel workbook's sheet under the reader's hands (docs/folders.md "Excel workbooks"): the table's core (src/shared/grid/
// controller.mjs: a press, a drag, Shift, the arrows, Tab) on a host that writes nothing (`readOnlyHost`: editable() false, so
// that the core's every way to a write, Delete, Ctrl+D, a key typed, a paste, a cut's emptying, an input method's word, ends
// before it; its write() counted, never called: tests/unit/sheet-readonly-page.mjs), and, before the core, the keys and the
// clipboard a sheet's are (Excel's, where they differ from a table's):
//   - the arrows step out of a merged area whole and onto the first cell of one (a merge is one cell); Ctrl+arrows to the
//     sheet's edges (its last row, its last column: where its cells end, not the grid drawn past them); Ctrl+A the sheet's
//     cells; Ctrl+Home, Ctrl+End; PageUp, PageDown a screen; Home the row's first; Enter, Shift+Enter down and up (as Excel
//     moves with nothing to edit); F2 or a double click opens the cell's card (cellcard.mjs: what it holds, whole), Esc closes
//     it; Ctrl+PageUp, Ctrl+PageDown the sheet before and after;
//   - a key that would write (Delete, Backspace, a letter, a paste, Ctrl+D) writes nothing and says, once in a while, that the
//     workbook is read only; a cut copies, says it was not cut;
//   - a copy: the selection grown to the merged areas it meets, as words between tabs and lines (and a table, two columns or
//     more), each cell as it shows (a merged area's words in its first cell, the cells it covers empty; a formula with no
//     result, a string not read: empty), past PASTE_CELLS_MOST cells nothing and said why; rows not read yet read first (the
//     clipboard written as they come: ClipboardItem's promise, asked in the reader's own event); one cell its words alone;
//   - the pointer held past the view's edges while it selects: the sheet scrolls, the range following.
// `model` (index.mjs): geometry(), places() (the merged areas: map.mjs mergePlaces), rowsShown() (the sheet's rows as shown:
// the rows past them the grid's alone), extentPlaces() (its columns' places), areaRead(area) (its cells here), readArea(area)
// (they read: a promise of true, or false where they do not), wordsOf(area) (rows of words, as copied), switchSheet(step),
// openCard(), closeCard() (false: it was not open), said(words, tone).

/** ms between two sentences that the workbook is read only (a reader typing a word is told once). */
const READ_ONLY_SAID = 4000;

/** The core's host of a sheet's: it writes nothing. */
export function readOnlyHost({ say = () => {} } = {}) {
  let writes = 0;
  return {
    editable: () => false,
    text: () => "",
    write: () => {
      writes += 1;
      return false;
    },
    addsRows: () => false,
    toggle() {},
    open() {},
    edit() {},
    editing: () => false,
    endEdit() {},
    rowMenu() {},
    clickEdit: () => false,
    say,
    formulaSaid: () => "",
    /** How many writes the core asked of it (none ever: the read-only page's proof). */
    get writes() {
      return writes;
    },
  };
}

export function createSheetControl({ root, scroll, stage, grid, model, menuOpen = () => false }) {
  const host = readOnlyHost({ say: (words) => model.said(words, "info") });
  const control = createGridControl({ surface: grid.surface, host, focus: scroll, cells: stage });
  let saidAt = -Infinity;
  const readOnly = () => {
    const now = performance.now();
    if (now - saidAt < READ_ONLY_SAID) return;
    saidAt = now;
    model.said(t("Excel 工作簿在 Gallery 里只能看；要改，用 Excel 或 WPS 打开"), "info");
  };

  const size = () => grid.surface.size();
  const lastRow = () => Math.max(0, Math.min(size().rows, model.rowsShown() || size().rows) - 1);
  const lastPlace = () => Math.max(0, Math.min(size().columns, model.extentPlaces() || size().columns) - 1);
  const go = (r, c, { extend = false } = {}) => {
    const sel = control.selection();
    if (extend && sel) control.select({ ...sel, r1: r, c1: c });
    else control.select(oneCell(r, c));
  };

  // ---------- the keys before the core's ----------
  const onKey = (event) => {
    if (event.target !== scroll || event.defaultPrevented) return;
    if (menuOpen()) return void event.stopPropagation(); // the menu's keys (cards.mjs took them)
    if (imeKey(event)) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key;
    const stop = () => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    if (mod && !event.altKey && (key === "PageUp" || key === "PageDown")) {
      stop();
      return model.switchSheet(key === "PageUp" ? -1 : 1);
    }
    const sel = control.selection();
    const { rows, columns } = size();
    if (!rows || !columns) return;
    const at = sel ?? oneCell(0, 0);
    const places = model.places();
    if (key === "F2") {
      stop();
      if (!sel) control.select(oneCell(0, 0));
      return model.openCard();
    }
    if (key === "Escape" && model.closeCard()) return stop();
    if (key === "Enter" && !mod) {
      stop();
      if (!sel) return control.select(oneCell(0, 0));
      const next = stepFrom(at.r1, at.c1, event.shiftKey ? -1 : 1, 0, { places, rows, columns });
      return go(next.r, next.c);
    }
    if (mod && !event.altKey && key.toLowerCase() === "a") {
      stop();
      return control.select({ r0: 0, c0: 0, r1: lastRow(), c1: lastPlace() }, { reveal: false });
    }
    if (mod && (key === "Home" || key === "End")) {
      stop();
      return key === "Home" ? go(0, 0, { extend: event.shiftKey }) : go(lastRow(), lastPlace(), { extend: event.shiftKey });
    }
    if (key === "Home" && !mod) {
      stop();
      return go(at.r1, 0, { extend: event.shiftKey });
    }
    if (key === "PageDown" || key === "PageUp") {
      stop();
      const page = grid.pageRows();
      const r = Math.max(0, Math.min(rows - 1, at.r1 + (key === "PageDown" ? page : -page)));
      return go(r, at.c1, { extend: event.shiftKey });
    }
    if (mod && key.startsWith("Arrow")) {
      // To the sheet's edges (where its cells end), as Excel's Ctrl+arrow at a sheet's last cells.
      stop();
      const r = key === "ArrowDown" ? (at.r1 < lastRow() ? lastRow() : rows - 1) : key === "ArrowUp" ? 0 : at.r1;
      const c = key === "ArrowRight" ? (at.c1 < lastPlace() ? lastPlace() : columns - 1) : key === "ArrowLeft" ? 0 : at.c1;
      return go(r, c, { extend: event.shiftKey });
    }
    if (!mod && !event.shiftKey && !event.altKey && key.startsWith("Arrow") && sel && places.length) {
      // Out of a merged area whole, onto the first cell of one.
      const step = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] }[key];
      if (!step) return;
      stop();
      const next = stepFrom(at.r1, at.c1, step[0], step[1], { places, rows, columns });
      return go(next.r, next.c);
    }
    // What would write: nothing written (the core's ways end at editable()), the reader told.
    if (!event.altKey && (key === "Delete" || key === "Backspace" || (mod && key.toLowerCase() === "d") || (!mod && key.length === 1 && key !== " "))) {
      stop();
      return readOnly();
    }
  };
  root.addEventListener("keydown", onKey, true);

  // ---------- the clipboard ----------
  function onCopy(event, cut) {
    if (event.target !== scroll && !scroll.contains(event.target)) return;
    const sel = control.selection();
    if (!sel) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const area = grownToMerges(areaOf(sel), model.places());
    const count = cellCount(area);
    if (count > PASTE_CELLS_MOST) return void model.said(t("一次最多复制 {0} 格，选中的有 {1} 格，没有复制", PASTE_CELLS_MOST.toLocaleString(), count.toLocaleString()), "info");
    const one = count === 1 || isOneMerge(area);
    const done = () => model.said(cut ? t("工作簿只读，没有剪切；已复制 {0} 格", count.toLocaleString()) : t("已复制 {0} 格", count.toLocaleString()), "info");
    if (model.areaRead(area, { whole: one })) {
      const block = model.wordsOf(area);
      const words = one ? block[0][0] : tsvOf(block);
      event.clipboardData.setData("text/plain", words);
      if (!one && area.right > area.left) event.clipboardData.setData("text/html", htmlOf(block));
      tableClip.last = one ? "" : words;
      return done();
    }
    // Not read yet (rows far from the view, a cell's whole words): read first, the clipboard written as they come.
    const made = model.readArea(area, { whole: one }).then((read) => {
      if (!read) throw new Error("not read");
      return model.wordsOf(area, { whole: one });
    });
    const items = {
      "text/plain": made.then((block) => {
        const words = one ? block[0][0] : tsvOf(block);
        tableClip.last = one ? "" : words;
        return new Blob([words], { type: "text/plain" });
      }),
    };
    if (!one && area.right > area.left) items["text/html"] = made.then((block) => new Blob([htmlOf(block)], { type: "text/html" }));
    model.said(t("正在读取要复制的格子…"), "info");
    let written;
    try {
      written = navigator.clipboard.write([new ClipboardItem(items)]);
    } catch (error) {
      written = Promise.reject(error);
    }
    written.then(done, () => model.said(t("没能读到这些格子，没有复制"), "error"));
  }
  // The area is one merged area alone: its words alone, as one cell's.
  const isOneMerge = (area) => {
    const place = mergeAt(model.places(), area.top, area.left);
    return Boolean(place) && isMerged(place) && place.top === area.top && place.left === area.left && place.bottom === area.bottom && place.right === area.right;
  };
  root.addEventListener("copy", (event) => onCopy(event, false), true);
  root.addEventListener("cut", (event) => onCopy(event, true), true);
  root.addEventListener("paste", (event) => {
    if (event.target !== scroll && !scroll.contains(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    readOnly();
  }, true);

  // ---------- the pointer ----------
  // The pointer held past the view's edges while it selects: the sheet scrolls (faster the further), the range following.
  let pointer = null;
  const follow = () => {
    const sel = control.selection();
    if (!sel || !pointer) return;
    const view = scroll.getBoundingClientRect();
    const g = model.geometry();
    const x = Math.max(view.left + g.num + 1, Math.min(view.left + scroll.clientWidth - 2, pointer.x));
    const y = Math.max(view.top + HEAD + 1, Math.min(view.top + grid.viewHeight() - 2, pointer.y));
    const hit = grid.surface.at(x, y);
    if (hit && (hit.r !== sel.r1 || hit.c !== sel.c1)) control.select({ ...sel, r1: hit.r, c1: hit.c }, { reveal: false });
  };
  const edges = edgeScroll(() => [{ el: scroll, axis: "y" }, { el: scroll, axis: "x" }], follow);
  const onHeld = (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    edges.at(event.clientX, event.clientY);
  };
  const onLet = () => {
    pointer = null;
    edges.stop();
    removeEventListener("mousemove", onHeld);
    removeEventListener("mouseup", onLet);
  };
  const held = () => {
    addEventListener("mousemove", onHeld);
    addEventListener("mouseup", onLet);
  };
  // A press on the letters selects the column (Shift: to it), on the numbers the row, on the corner the sheet's cells; on a cell
  // the core's (the cell, a drag the range).
  stage.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    const head = event.target.closest?.(".sv-col, .sv-rownum, .sv-corner");
    const { rows, columns } = size();
    if (head) {
      event.preventDefault();
      scroll.focus({ preventScroll: true });
      const sel = control.selection();
      if (head.classList.contains("sv-corner")) return control.select({ r0: 0, c0: 0, r1: lastRow(), c1: lastPlace() }, { reveal: false });
      if (head.classList.contains("sv-col")) {
        const p = Number(head.dataset.p);
        if (!Number.isInteger(p)) return;
        return control.select(event.shiftKey && sel ? { r0: 0, c0: sel.c0, r1: rows - 1, c1: p } : { r0: 0, c0: p, r1: rows - 1, c1: p }, { reveal: false });
      }
      const d = Number(head.dataset.d);
      if (!Number.isInteger(d)) return;
      return control.select(event.shiftKey && sel ? { r0: sel.r0, c0: 0, r1: d, c1: columns - 1 } : { r0: d, c0: 0, r1: d, c1: columns - 1 }, { reveal: false });
    }
    if (!event.target.closest?.(".sv-pane")) return;
    control.press(event);
    if (event.defaultPrevented && !event.shiftKey) held();
  });
  stage.addEventListener("dblclick", (event) => {
    if (!event.target.closest?.(".sv-pane") || event.target.closest(".sv-col, .sv-rownum")) return;
    if (grid.surface.at(event.clientX, event.clientY)) model.openCard();
  });

  return {
    control,
    host,
    // Use the sheet's data extent, not the blank filler that covers the rest of the viewport.
    async copySheet() {
      const area = grownToMerges({ top: 0, left: 0, bottom: lastRow(), right: lastPlace() }, model.places());
      const count = cellCount(area);
      if (count > PASTE_CELLS_MOST) return { ok: false, message: t("一次最多复制 {0} 格，选中的有 {1} 格，没有复制", PASTE_CELLS_MOST.toLocaleString(), count.toLocaleString()) };
      const whole = count === 1 || isOneMerge(area);
      if (!model.areaRead(area, { whole }) && !await model.readArea(area, { whole })) return { ok: false, message: t("没能读到这些格子，没有复制") };
      const block = model.wordsOf(area, { whole });
      return { ok: true, text: whole ? block[0][0] : tsvOf(block) };
    },
    selection: () => control.selection(),
    select: (sel, options) => control.select(sel, options),
    drawn: () => control.drawn(),
    destroy() {
      root.removeEventListener("keydown", onKey, true);
      control.destroy();
      onLet();
    },
  };
}
