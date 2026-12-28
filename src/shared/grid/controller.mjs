// A table's cells under the reader's hands (a table's core: docs/render.md "A table's controls"): the selection (a press,
// a drag, Shift, the arrows, Tab, Ctrl/⌘+A), a cell opened (Enter, F2, a second press or the first as the table says, a
// key typed, an input method's word), Delete, Ctrl/⌘+D, Space, and the clipboard (copy, cut, paste: a block from the top
// left, rows put in past the last, one value over a range filling it). One table's, whatever draws it: a database's
// (render/kit/database/table.js) and a data file's (src/editor/page/data-view/surface.mjs) each give
//   - `surface`, the cells as drawn (a table's places, not its records): size() ({ rows, columns }), column(c) (its id,
//     name, type…), cell(r, c) (its element, null where it is not drawn), at(x, y, target) ({ r, c } of the cell under a
//     point of the window, a row not read yet too; null off the cells; `target` the event's, where the drawing may look
//     first), rowAt(y, target) (-1 off the rows), reveal(r, c) (brought into
//     sight, out from under the columns that stay), paint(sel) (the cells drawn now marked: ./select.mjs cellClass; those
//     drawn later mark themselves), ready(r) (its row is there to be read and written), waiting() and wait(r, c, request)
//     (a row not read yet: what the reader asks of it meanwhile handed on, { edit: words or null } a cell opened,
//     { words } an input method's, { key: event } a key pressed while one waits; true where the drawing took it);
//   - `host`, the table's data: editable(), text(r, c, use) (a cell's words, as copied: use "copy", or as filled down:
//     "fill"), write(cells, added) (cells [{ r, c, text }], `added` rows put after the last first, the cells past it
//     theirs; false: refused, the host said why, nothing said after it), addsRows() (a block may run past the last row),
//     toggle(r, c) (a box checked or not), open(r) (Space: its record), edit(r, c, init) (a cell's own editor, which
//     calls after(direction) once done), editing(), endEdit(), rowMenu(r, anchor), clickEdit() (单击格子先选中 off: a press
//     edits), say(words), and, optionally, formulaSaid() (what a formula's cell opened says, where the host words it
//     otherwise: a data file's) and pressAgain() (false: a second press on the cell selected edits nothing, a double click does: a
//     workbook's, as Excel);
//   - `focus`, the element whose focus, keys and clipboard are the table's (it holds a field of the controller's own, where
//     an input method composes: shared/type-catch.mjs), and `cells`, the element its cells are pressed in.
// The drawing hands on what is its own to tell apart (a press on a row's handle, a header, a cell's button) and calls
// drawn() as its cells are drawn again.
import { createTypeCatch, imeKey } from "../type-catch.mjs";
import { htmlOf, readPaste, readWords, tableClip, tsvOf } from "./clipboard.mjs";
import { toggle } from "./dom.mjs";
import { isInlineEditable } from "./editors.mjs";
import { allCells, areaOf, cellCount, clampSelection, keyStep, moveSelection, oneCell, pastePlan } from "./select.mjs";
import { alignOf } from "./types.mjs";
import { say } from "./words.mjs";

/** What a press outside the table that keeps its selection lands on: a card of its own, a + of its edges, its scrollbar. */
const KEEPS = ".popover, [data-keep-popovers], .edge-plus, .scroll-rail";

/**
 * The controls of a table drawn by `surface`, its data `host`, its focus on `focus`, its cells pressed in `cells`; `keeps`: what else
 * outside it a press leaves the selection on (a selector: the menu of the cells themselves).
 */
export function createGridControl({ surface, host, focus: box, cells: area, catchClass = "type-catch", keeps = "" }) {
  const doc = box.ownerDocument;
  const view = doc.defaultView;
  let sel = null; // ./select.mjs: { r0, c0, r1, c1, row? }
  let press = null; // a press on a cell: { r, c, was, moved }
  const editable = () => host.editable();
  const size = () => surface.size();

  // The table's focus while it edits (shared/type-catch.mjs): an input method composes there, drawn over the framed cell;
  // the word chosen opens the cell with it. In the table only while it edits (ownCatch): one read only holds no field.
  const catcher = createTypeCatch(doc, { className: catchClass, start: () => placeCatch(true), typed: (words) => typedIn(words) });
  catcher.element.setAttribute("aria-label", say("单元格"));
  const ownCatch = () => {
    if (catcher.element.parentNode !== box) {
      box.append(catcher.element);
      placeCatch(false);
    }
    return catcher;
  };
  // The table's focus: the field of its own while it edits (an input method on), else the table itself. In a frame that has not the
  // keyboard (a press on a cell, its default kept from moving the focus: pressCell; a split window's other pane typed in last) the
  // window is focused first: a field that is already its document's focus would take nothing, the keys going on to the other pane.
  const focus = () => {
    try {
      if (view && view !== view.top && !doc.hasFocus()) view.focus();
    } catch {}
    return editable() ? ownCatch().focus() : box.focus({ preventScroll: true });
  };
  const owns = (node) => node === box || node === catcher.element;

  // The field over the cell the keys are at: where an input method's window opens, and, as it composes (`shown`), drawn there
  // as the cell's editor is, the cell's own alignment; unseen where that cell takes no words (a box, a formula) or the table
  // edits nothing.
  function placeCatch(shown) {
    const field = catcher.element;
    if (!editable() && field.isConnected && !catcher.composing()) field.remove(); // the table edits nothing now: no field of its own
    if (!field.isConnected) return;
    const td = sel ? surface.cell(sel.r1, sel.c1) : null;
    const column = sel ? surface.column(sel.c1) : null;
    const takes = Boolean(td && column && isInlineEditable(column) && editable());
    toggle(field, "is-shown", shown && takes);
    if (!td) return;
    const cell = td.getBoundingClientRect();
    const base = field.offsetParent ?? box;
    const from = base.getBoundingClientRect();
    const align = alignOf(column);
    field.style.left = `${cell.left - from.left - base.clientLeft + base.scrollLeft}px`;
    field.style.top = `${cell.top - from.top - base.clientTop + base.scrollTop}px`;
    field.style.width = `${cell.width}px`;
    field.style.minHeight = `${cell.height}px`;
    field.style.textAlign = align === "left" ? "" : align;
  }

  // What an input method put in the table's field (the word chosen, a Chinese comma): the framed cell edited starting with it.
  function typedIn(words) {
    if (host.editing() || !sel || !editable()) return;
    if (surface.waiting()) return void surface.wait(sel.r1, sel.c1, { words });
    const column = surface.column(sel.c1);
    if (!column || !isInlineEditable(column)) return;
    edit(sel.r1, sel.c1, words);
  }

  // The selection painted as the cells are now (the field placed over the cell the keys are at).
  function drawn() {
    surface.paint(sel);
    if (!catcher.composing()) placeCatch(false);
  }

  function select(next, { reveal = true } = {}) {
    sel = next;
    // Cells selected with the focus on the table itself (Tab brought it there, an arrow selected the first): its own field.
    if (sel && doc.activeElement === box && editable()) ownCatch().focus();
    drawn();
    if (reveal && sel) surface.reveal(sel.r1, sel.c1);
  }

  function move(dr, dc, extend = false) {
    const { rows, columns } = size();
    if (!rows || !columns) return;
    select(moveSelection(sel, dr, dc, extend, rows, columns));
  }

  // ---------- a cell opened ----------
  // A formula's said, a box checked, a row not read yet waited for, anything else edited where it stands (the host's editor).
  function edit(r, c, init) {
    const column = surface.column(c);
    if (!column || r < 0 || r >= size().rows || !editable()) return;
    if (column.type === "formula") return void host.say(host.formulaSaid?.() ?? say("公式列由公式算出，点列标题可以修改公式"));
    if (column.type === "checkbox") return void host.toggle(r, c);
    if (!surface.ready(r)) return void surface.wait(r, c, { edit: init ?? null });
    host.edit(r, c, init);
  }

  // ---------- the cells changed ----------
  function clearRange() {
    const range = areaOf(sel);
    if (!range || !editable()) return;
    const cells = [];
    for (let r = range.top; r <= range.bottom; r++) for (let c = range.left; c <= range.right; c++) if (surface.column(c).type !== "formula") cells.push({ r, c, text: "" });
    if (cells.length) host.write(cells, 0);
  }

  function fillDown() {
    const range = areaOf(sel);
    if (!range || range.bottom === range.top || !editable()) return;
    const cells = [];
    for (let c = range.left; c <= range.right; c++) {
      const source = host.text(range.top, c, "fill");
      for (let r = range.top + 1; r <= range.bottom; r++) cells.push({ r, c, text: source });
    }
    if (host.write(cells, 0) === false) return; // refused (the host said why)
    host.say(say("已向下填充 {0} 行", range.bottom - range.top));
  }

  // The selection's cells as words, row by row.
  function selectionBlock() {
    const range = areaOf(sel);
    const block = [];
    for (let r = range.top; r <= range.bottom; r++) {
      const cells = [];
      for (let c = range.left; c <= range.right; c++) cells.push(host.text(r, c, "copy"));
      block.push(cells);
    }
    return block;
  }

  /** A block of cells (rows of words) pasted: from `at` (a cell being edited), else the selection's top left. */
  function paste(block, at) {
    if (!block || !editable()) return;
    const { rows, columns } = size();
    const plan = pastePlan(block, { sel, at, rows, columns, addRows: host.addsRows() });
    if (!plan) return;
    if (host.write(plan.cells, plan.added) === false) return;
    const { start, tall, wide } = plan;
    select({ r0: start.r, c0: start.c, r1: Math.min(start.r + tall - 1, size().rows - 1), c1: start.c + Math.max(0, wide - 1) });
    host.say(plan.added ? say("已粘贴 {0} 格，新增 {1} 行", plan.cells.length, plan.added) : say("已粘贴 {0} 格", plan.cells.length));
  }

  // ---------- the keys ----------
  const onKey = (event) => {
    if (host.editing() || !owns(event.target)) return;
    if (imeKey(event)) return; // the input method's: it composes in the table's field (typedIn once it is over)
    const mod = event.metaKey || event.ctrlKey;
    if (!sel) {
      if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter", "Tab"].includes(event.key) && size().rows) {
        event.preventDefault();
        select(oneCell(0, 0));
      }
      return;
    }
    // A cell waiting for its row (a data file's): every key meanwhile its, in order.
    if (surface.waiting()) {
      if (surface.wait(sel.r1, sel.c1, { key: event })) event.preventDefault();
      return;
    }
    const step = keyStep(event.key, { mod, shift: event.shiftKey });
    if (step) {
      event.preventDefault();
      return move(step.dr, step.dc, step.extend);
    }
    switch (event.key) {
      case "Enter": case "F2": event.preventDefault(); return edit(sel.r1, sel.c1);
      case "Delete": case "Backspace": event.preventDefault(); return clearRange();
      case "Escape": select(null); return;
      case " ":
        event.preventDefault();
        if (surface.column(sel.c1)?.type === "checkbox") return edit(sel.r1, sel.c1);
        return host.open(sel.r1);
    }
    if (mod && event.key.toLowerCase() === "d") { event.preventDefault(); return fillDown(); }
    if (mod && event.key.toLowerCase() === "a") {
      event.preventDefault();
      const { rows, columns } = size();
      return select(allCells(rows, columns), { reveal: false });
    }
    if (!mod && !event.altKey && event.key.length === 1) {
      // Nothing goes into the table's field: a key typed is the cell's first, where the cell takes words.
      event.preventDefault();
      const column = surface.column(sel.c1);
      if (column && isInlineEditable(column)) edit(sel.r1, sel.c1, event.key);
    }
  };
  box.addEventListener("keydown", onKey);
  // Tab, a script or the browser put the focus on the table itself while it edits: its own field.
  box.addEventListener("focus", (event) => { if (event.target === box && sel && editable()) ownCatch().focus(); });

  // ---------- the clipboard ----------
  // Copied as words between tabs and lines, each cell's words as the host copies them, and, two columns or more, as a table
  // too (what a spreadsheet or a document pastes as cells). A cell or a column alone is its words alone: pasted in a page's
  // text it is lines of words, as it always was, never a table of one column (which a page's paste takes apart into its
  // cells with a divider after each).
  const copySelection = (event) => {
    event.preventDefault();
    const block = selectionBlock();
    const words = tsvOf(block);
    tableClip.last = words;
    event.clipboardData.setData("text/plain", words);
    if (block[0].length > 1) event.clipboardData.setData("text/html", htmlOf(block));
    host.say(say("已复制 {0} 格", cellCount(areaOf(sel))));
  };
  box.addEventListener("copy", (event) => {
    if (host.editing() || !sel || !owns(event.target)) return;
    copySelection(event);
  });
  box.addEventListener("cut", (event) => {
    if (host.editing() || !sel || !owns(event.target)) return;
    copySelection(event);
    clearRange();
  });
  box.addEventListener("paste", (event) => {
    if (host.editing() || !owns(event.target) || !editable()) return;
    event.preventDefault();
    paste(readPaste(event.clipboardData));
  });

  // ---------- the pointer on the cells ----------
  // A press on a cell (the drawing's to hand on: none on a row's handle, a header, a cell's own button): it selects that
  // cell (Shift: the range to it); let go where it was, a second press on it (or a first, 单击格子先选中 off) edits it.
  function pressCell(event) {
    const hit = surface.at(event.clientX, event.clientY, event.target);
    if (!hit) return;
    event.preventDefault();
    focus();
    const { r, c } = hit;
    if (event.shiftKey && sel) return void select({ ...sel, r1: r, c1: c }, { reveal: false });
    const range = areaOf(sel);
    const was = Boolean(sel) && range.top === range.bottom && range.left === range.right && sel.r0 === r && sel.c0 === c;
    host.endEdit();
    select(oneCell(r, c), { reveal: false });
    press = { r, c, was, moved: false };
    view.addEventListener("mousemove", onDrag);
  }
  // Dragged on: the range to the cell under the pointer.
  const onDrag = (event) => {
    if (!press) return;
    const hit = surface.at(event.clientX, event.clientY, event.target);
    if (!hit) return;
    const { r, c } = hit;
    if (r !== press.r || c !== press.c) press.moved = true;
    if (sel && (sel.r1 !== r || sel.c1 !== c)) select({ ...sel, r1: r, c1: c }, { reveal: false });
  };
  area.addEventListener("mouseover", onDrag);
  const onUp = () => {
    const done = press;
    press = null;
    view.removeEventListener("mousemove", onDrag);
    if (!done || done.moved) return;
    const column = surface.column(done.c);
    if (column?.type === "checkbox") {
      if (done.r < size().rows && editable()) host.toggle(done.r, done.c);
      return;
    }
    if (host.clickEdit() || (done.was && host.pressAgain?.() !== false)) edit(done.r, done.c);
  };
  view.addEventListener("mouseup", onUp);
  // Selected or not, nothing between: a press outside the table clears the selection, leaving no pale frame of a lost focus.
  const onOutside = (event) => {
    const target = event.target;
    if (!target || typeof target.nodeType !== "number" || box.contains(target)) return;
    if (target.nodeType === 1 && target.closest(keeps ? `${KEEPS}, ${keeps}` : KEEPS)) return;
    if (sel) select(null);
  };
  doc.addEventListener("mousedown", onOutside, true);

  return {
    /** The selection now (./select.mjs), or null. */
    selection: () => sel,
    /** The selection made `next` (null: none); `reveal` (as the keys move it) its cell brought into sight. */
    select,
    /** The selection kept within the rows and columns drawn now. */
    clamp() {
      const { rows, columns } = size();
      sel = clampSelection(sel, rows, columns);
    },
    /** The cells drawn again: the selection painted on them. */
    drawn,
    /** The focus on the table (its own field while it edits). */
    focus,
    /** Whether `node` is the table's own focus (it, or its field). */
    owns,
    /** A press on the cells, the drawing's to hand on. */
    press: pressCell,
    /** A double click on the cells (the drawing's to hand on): the cell under it edited. */
    doubleClick(event) {
      const hit = surface.at(event.clientX, event.clientY, event.target);
      if (hit && !host.editing()) edit(hit.r, hit.c);
    },
    /** A right click on a row (the drawing's to hand on): its menu, the row selected unless the selection holds it. */
    rowMenu(event) {
      const r = surface.rowAt(event.clientY, event.target);
      if (r < 0 || !editable()) return false;
      event.preventDefault();
      const range = areaOf(sel);
      const c = sel?.c1 ?? 0;
      if (!range || r < range.top || r > range.bottom || c < range.left || c > range.right) select({ r0: r, c0: 0, r1: r, c1: size().columns - 1 }, { reveal: false });
      host.rowMenu(r, { left: event.clientX, top: event.clientY, right: event.clientX, bottom: event.clientY });
      return true;
    },
    /** Row `r` picked by its handle: its cells lit across, none framed. */
    pickRow(r) {
      const { columns } = size();
      if (r < 0 || !columns) return;
      host.endEdit();
      select({ r0: r, c0: 0, r1: r, c1: columns - 1, row: true }, { reveal: false });
    },
    /** Cell r, c opened (Enter's): a formula said, a box checked, else the host's editor; `init` the words it starts with. */
    edit,
    /** The host's editor done: the focus back on the table, the keys moved as it says ("down", "right", "left" or none). */
    after(direction) {
      focus();
      if (direction === "down") move(1, 0);
      else if (direction === "right") move(0, 1);
      else if (direction === "left") move(0, -1);
      else drawn();
    },
    /** Cells pasted in the editor of cell r, c (`data` the paste's DataTransfer, else its words `words` alone): from that cell on. */
    pasteAt(words, data, r, c) {
      select(oneCell(r, c));
      focus();
      paste(data ? readPaste(data) : readWords(words), { r, c });
    },
    destroy() {
      box.removeEventListener("keydown", onKey);
      view.removeEventListener("mouseup", onUp);
      view.removeEventListener("mousemove", onDrag);
      doc.removeEventListener("mousedown", onOutside, true);
    },
  };
}
