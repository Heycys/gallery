// A data file's table under the reader's hands (docs/folders.md "The table's selection"; U8 of the table plan): the table
// core's controller (src/shared/grid/controller.mjs) on the page's surface (./surface.mjs: the cells where they stand, a row
// not read yet a row too), and what a data file's table adds to it:
//   - the selection: a press selects a cell (单击格子先选中, table.json's view.clickEdit: on unless the reader turned it off,
//     a press then edits at once), a second press or a key typed edits it (an input method's word too), a drag or Shift a
//     range, Ctrl/⌘+A all of it; the pointer dragged past the table's edges scrolls it, the range going on (the core's
//     edge-scroll.mjs); the keys the core has (the arrows, Tab, Enter, F2, Delete over a range, Ctrl/⌘+D, Esc) and the page's
//     (Ctrl/⌘ with an arrow to the end as far as the rows are counted, PageUp, PageDown, Home, End: the page's beforeKey),
//     Shift growing the range with any of them;
//   - the clipboard: a range copied as the file's own words (a date as the file writes it, a number as written) between tabs
//     and lines, and as a table of two columns or more; one cell its words alone (pasted back: that cell). Rows not read yet
//     are read first, a window at a time, the clipboard written once they are (navigator.clipboard.write with the words to
//     come, called in the copy's own event: the browser lets it): the rows selected, however the view changes meanwhile (those
//     read kept as they were, the rest read in that view, all of one reading; the columns as they were). 10,000 cells at most
//     (a paste's own limit). Cut: copied, then emptied as Delete empties (rows read later: those rows' cells by their
//     records, none once the file is read anew);
//   - a row's handle on its number as the pointer is over the row: its six dots (dragged: the row moved, the rows neither
//     sorted, filtered nor searched; pressed: its menu) and its ⋯ (its menu: 创建副本, 删除 — the rows selected, where it is
//     one of them);
//   - the + between two rows (in the room left of them) and between two columns (on the header): a row put in there, a
//     column (its kind chosen first: the core's insert.mjs);
//   - the header's (./column-head.mjs, the core's head.mjs): a column dragged by its header (moved), sized by its edge.
// `ctx` gives what the page has: scroll, stage, frame (what the + stand in), surface's context (./surface.mjs), host (the
// controller's: src/shared/grid/controller.mjs says), grid (grid-host.mjs's), beforeKey(event) (a key of the page's own:
// true, taken), wordsAt(row, c) (a cell's words as copied, its row read; `c` a column's place or the column), columnsNow()
// (the columns that show, as they are now), gen() (the file's generation), rowAt(r) (read, or null), rowsFor(seen,
// first, last) (paste.mjs's: the rows at places first..last, those of `seen` as they are, the rest read: a promise of
// Map(place -> row), or of null, said), copied(words) (one cell copied: pasted back as that cell), clear(area, named) (a
// range emptied: Delete's; `named` { rows, columns, gen } a cut's rows as copied), ownIn(area) (how many of its columns are
// formula columns of Gallery's own: a cut of them the page's), say(words, tone), rowMenu(r, anchor), canReorder(), moveRow(r, to, side), insertRow(r, side),
// busy() (no + now), layer (where a drag's ghost stands).
import { PASTE_CELLS_MOST, htmlOf, tableClip, tsvOf } from "../../../shared/grid/clipboard.mjs";
import { createGridControl } from "../../../shared/grid/controller.mjs";
import { dragRow } from "../../../shared/grid/drag.mjs";
import { edgeScroll } from "../../../shared/grid/edge-scroll.mjs";
import { icon } from "../../../shared/grid/icons.mjs";
import { createInsertTools } from "../../../shared/grid/insert.mjs";
import { areaOf, cellCount } from "../../../shared/grid/select.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { countSaid } from "./model.mjs";
import { createDataSurface } from "./surface.mjs";
import { el } from "./tree.mjs";

/** The controls of the page's table (`ctx` above). Returns { surface, control, insert, rowHandle(num, r), destroy() }. */
export function createDataControl(ctx) {
  const { scroll, stage } = ctx;
  const surface = createDataSurface(ctx.surface);
  const control = createGridControl({ surface, host: ctx.host, focus: scroll, cells: stage, catchClass: "dv-type-catch" });

  // ---------- the page's own keys, before the core's ----------
  scroll.addEventListener("keydown", (event) => {
    if (ctx.beforeKey(event)) event.stopImmediatePropagation();
  }, true);

  // ---------- the pointer: a press, a drag past the edges ----------
  // The pointer held past the table's edges while it selects: the table scrolls (faster the further), the range following
  // the cell under it, held within the rows and columns that show.
  let pointer = null;
  const follow = () => {
    const sel = control.selection();
    if (!sel || !pointer) return;
    const view = scroll.getBoundingClientRect();
    const x = Math.max(view.left + 1, Math.min(view.right - 2, pointer.x));
    // To the bottom of what it shows (its box reaches past it by the sideways bar under its clip: shared/scrollbar/sideways.mjs).
    const y = Math.max(view.top + ctx.surface.head + 1, Math.min(view.top + scroll.clientTop + scroll.clientHeight - 2, pointer.y));
    const hit = surface.at(x, y);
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
  /** A press on a cell (the page's to hand on): the core's, the table scrolled as the pointer goes past its edges. */
  function press(event) {
    control.press(event);
    if (!event.defaultPrevented || event.shiftKey) return;
    addEventListener("mousemove", onHeld);
    addEventListener("mouseup", onLet);
  }

  // ---------- the clipboard ----------
  // Copied by the page where the core's own cannot: one cell (its words as they are, pasted back as that cell), a range of
  // rows not read yet (read first), past 10,000 cells (said, nothing copied). Else the core's (the words of rows read).
  const blockOf = (area, rows, columns) => {
    const block = [];
    for (let r = area.top; r <= area.bottom; r++) {
      const row = rows.get(r);
      const cells = [];
      for (let c = area.left; c <= area.right; c++) cells.push(row && columns[c] ? ctx.wordsAt(row, columns[c]) : "");
      block.push(cells);
    }
    return block;
  };
  function onCopy(event, cut) {
    if (ctx.host.editing() || !control.owns(event.target)) return;
    const sel = control.selection();
    if (!sel) return;
    const area = areaOf(sel);
    const count = cellCount(area);
    if (count > PASTE_CELLS_MOST) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return void ctx.say(t("一次最多复制 {0} 格，选中的有 {1} 格，没有复制", countSaid(PASTE_CELLS_MOST), countSaid(count)), "info");
    }
    const unread = [];
    for (let r = area.top; r <= area.bottom; r++) if (!ctx.rowAt(r)) unread.push(r);
    const one = count === 1;
    // A cut over formula columns of Gallery's own (their results copied, never emptied: index.mjs clearArea says how many
    // it skipped): the page's, its rows read or not.
    const own = cut && ctx.ownIn(area) > 0;
    if (!unread.length && !one && !own) {
      if (cut && ctx.held()) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      return; // the core's: copied as its words are now
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (cut && ctx.held()) return;
    if (!unread.length && !one) {
      // Its rows read, formula columns among its: copied as the core copies (the results as they show), the rest emptied.
      const rows = new Map();
      for (let r = area.top; r <= area.bottom; r++) rows.set(r, ctx.rowAt(r));
      const block = blockOf(area, rows, ctx.columnsNow());
      const words = tsvOf(block);
      event.clipboardData.setData("text/plain", words);
      if (area.right > area.left) event.clipboardData.setData("text/html", htmlOf(block));
      tableClip.last = words;
      ctx.clear(area);
      return;
    }
    if (!unread.length) {
      // One cell: its words alone, as they are (its line breaks, its tabs: pasted back, that one cell).
      const words = ctx.wordsAt(ctx.rowAt(area.top), area.left);
      event.clipboardData.setData("text/plain", words);
      tableClip.last = "";
      ctx.copied(words);
      if (cut) ctx.clear(area);
      return;
    }
    // Rows not read yet: read first (a window at a time), the clipboard written as they come. The browser lets a page
    // write it only in the reader's own event: the write asked now, its words to come. The rows and the columns are those
    // selected now (U8's review: a sort, a filter, a search or the file read anew before the rows come never puts another
    // row's words on the clipboard, nor empties another row's cells): those read kept, the rest read in this view.
    const seen = new Map();
    for (let r = area.top; r <= area.bottom; r++) {
      const row = ctx.rowAt(r);
      if (row) seen.set(r, row);
    }
    const columns = ctx.columnsNow();
    const gen = ctx.gen();
    let said = false;
    const reading = ctx.rowsFor(seen, area.top, area.bottom);
    const made = reading.then((rows) => {
      if (!rows) {
        said = true; // (rowsFor said why)
        throw new Error("not read");
      }
      return blockOf(area, rows, columns);
    });
    const text = made.then((block) => {
      const words = one ? block[0][0] : tsvOf(block);
      tableClip.last = one ? "" : words;
      if (one) ctx.copied(words);
      return new Blob([words], { type: "text/plain" });
    });
    const items = { "text/plain": text };
    if (area.right > area.left) items["text/html"] = made.then((block) => new Blob([htmlOf(block)], { type: "text/html" }));
    ctx.say(t("正在读取要复制的行…"), "info");
    let written;
    try {
      written = navigator.clipboard.write([new ClipboardItem(items)]);
    } catch (error) {
      written = Promise.reject(error);
    }
    written.then(() => {
      ctx.say(t("已复制 {0} 格", countSaid(count)), "info");
      if (cut) reading.then((rows) => rows && ctx.clear(area, { rows, columns, gen }));
    }, () => said || ctx.say(t("没能读到这些行，没有复制"), "error"));
  }
  scroll.addEventListener("copy", (event) => onCopy(event, false), true);
  scroll.addEventListener("cut", (event) => onCopy(event, true), true);

  // ---------- a row's handle ----------
  // Its host for the core's drag (src/shared/grid/drag.mjs): the row moved where the rows are in the file's own order.
  const dragHost = {
    get layer() {
      return ctx.layer();
    },
    closeMenus: () => ctx.closeMenus(),
    canReorder: () => ctx.canReorder(),
    moveRow: (key, to, side) => ctx.moveRow(key, to, side),
    rowMenu: (r, anchor) => ctx.rowMenu(r, anchor),
  };
  /** Row `r`'s handle on its number `num`: its six dots and its ⋯. */
  function rowHandle(num, r) {
    const grip = el("button", "dv-row-grip");
    grip.type = "button";
    grip.tabIndex = -1;
    grip.append(icon("grip", 14));
    grip.setAttribute("aria-label", t("拖动调整顺序，点击打开菜单"));
    grip.title = ctx.canReorder() ? t("拖动调整顺序，点击打开菜单") : t("点击打开菜单；排序、筛选或搜索时不能拖动");
    grip.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      if (!ctx.canReorder()) {
        // No drag here: pressed, its menu.
        event.preventDefault();
        event.stopPropagation();
        return void addEventListener("mouseup", () => ctx.rowMenu(r, grip, { pick: true }), { once: true });
      }
      dragRow(event, r, grip, { surface, host: dragHost, control });
    });
    const more = el("button", "dv-row-more");
    more.type = "button";
    more.tabIndex = -1;
    more.append(icon("more", 16));
    more.title = t("这一行的菜单");
    more.setAttribute("aria-label", more.title);
    more.addEventListener("mousedown", (event) => event.stopPropagation());
    more.addEventListener("click", (event) => {
      event.stopPropagation();
      ctx.rowMenu(r, more);
    });
    num.append(grip, more);
  }

  // ---------- the + between rows and columns ----------
  const insert = ctx.grid ? createInsertTools({ surface, host: ctx.grid.host, openMenu: () => {} }) : null;

  return {
    surface,
    control,
    insert,
    press,
    rowHandle,
    destroy() {
      control.destroy();
      insert?.destroy();
      onLet();
    },
  };
}
