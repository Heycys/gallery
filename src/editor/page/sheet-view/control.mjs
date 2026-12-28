import { t } from "../../../shared/i18n/index.mjs";
import { PASTE_CELLS_MOST, htmlOf, readPaste, tableClip, tsvOf } from "../../../shared/grid/clipboard.mjs";
import { createGridControl } from "../../../shared/grid/controller.mjs";
import { edgeScroll } from "../../../shared/grid/edge-scroll.mjs";
import { areaOf, cellCount, oneCell } from "../../../shared/grid/select.mjs";
import { imeKey } from "../../../shared/type-catch.mjs";
import { lookKey } from "./looks.mjs";
import { firstOwn, grownToMerges, heldBy, isMerged, mergeAt, stepFrom } from "./map.mjs";
import { HEAD } from "./style.mjs";

// An Excel workbook's sheet under the reader's hands (docs/folders.md "Excel workbooks"): the table's core (src/shared/grid/
// controller.mjs: a press, a drag, Shift, the arrows, Tab) on a host the core never writes through (`sheetHost`: its write() counted,
// never called: tests/unit/sheet-readonly-page.mjs), and, before the core, the keys and the clipboard a sheet's are (Excel's, where
// they differ from a table's). What changes cells is ./acts.mjs's, and only where the workbook may be edited (model.editable()):
//   - the arrows step out of a merged area whole and onto the first cell of one (a merge is one cell); Ctrl+arrows to the
//     sheet's edges (its last row, its last column: where its cells end, not the grid drawn past them); Ctrl+A the sheet's
//     cells; Ctrl+Home, Ctrl+End; PageUp, PageDown a screen; Home the row's first; Enter, Shift+Enter down and up (as Excel
//     moves with nothing to edit; after Tab, down to the column Tab set out from); Ctrl+PageUp, Ctrl+PageDown the sheet before and after;
//   - a key typed, an input method's word (the core's own field, where it composes) starts the cell anew, F2 or a double click opens
//     what it holds; Delete and Backspace empty the cells selected; Ctrl+B and Ctrl+I make them bold and italic, or no more; Ctrl+D
//     fills down, Ctrl+R right; a paste, a cut;
//   - in a workbook that is not edited: F2 or a double click opens the cell's card (cellcard.mjs: what it holds, whole), Esc closes it;
//     a key that would write (Delete, Backspace, a letter, a paste, Ctrl+D) writes nothing and says, once in a while, why (the core's
//     every way to a write ends at editable()); a cut copies, says it was not cut;
//   - a letter or a number pressed: that column's or row's cells, whatever is merged across them (map.mjs heldBy), the keys at its first
//     own cell; where cells are typed into, Esc leaves the cell chosen, and a key typed with none chosen says so;
//   - a copy: the selection (grown to the merged areas it meets), as words between tabs and lines (and a table, two columns or
//     more), each cell as it shows (a merged area's words in its first cell, the cells it covers empty; a formula with no
//     result, a string not read: empty), past PASTE_CELLS_MOST cells nothing and said why; rows not read yet read first (the
//     clipboard written as they come: ClipboardItem's promise, asked in the reader's own event); one cell its words alone;
//   - the pointer held past the view's edges while it selects: the sheet scrolls, the range following.
// `model` (index.mjs): geometry(), places() (the merged areas: map.mjs mergePlaces), rowsShown() (the sheet's rows as shown:
// the rows past them the grid's alone), extentPlaces() (its columns' places), areaRead(area) (its cells here), readArea(area)
// (they read: a promise of true, or false where they do not), wordsOf(area) (rows of words, as copied), switchSheet(step),
// openCard(), closeCard() (false: it was not open), toStart() (scrolled to the sheet's start), said(words, tone); and, where the workbook may be edited, editable(), readOnlySaid()
// (why it may not), editing() (a cell's field is open), endEdit(), edit(r, c, words) (words null: what the cell holds), clear(area),
// look(area, change) (looks.mjs), lookNow(area, d, p), choose() (its list opened: choices.mjs; false: it has none), fill(area, down), paste(block, text, area), copied(area, words), cut(area).

/** ms between two sentences that the workbook is read only (a reader typing a word is told once). */
const READ_ONLY_SAID = 4000;

/** The core's host of a sheet that is read only: it writes nothing. */
export const readOnlyHost = ({ say } = {}) => sheetHost({ say });
/** The core's host of a sheet's: what it types goes to `model` (none: nothing does), and nothing is ever written through it. */
export function sheetHost({ say = () => {}, model = null } = {}) {
  let writes = 0;
  return {
    editable: () => model?.editable?.() ?? false,
    text: () => "",
    write: () => {
      writes += 1;
      return false;
    },
    addsRows: () => false,
    toggle() {},
    open() {},
    edit: (r, c, words) => model?.edit?.(r, c, words ?? null),
    editing: () => model?.editing?.() ?? false,
    endEdit: () => model?.endEdit?.(),
    rowMenu() {},
    clickEdit: () => false,
    pressAgain: () => false,
    say,
    formulaSaid: () => "",
    /** How many writes the core asked of it (none ever: the read-only page's proof). */
    get writes() {
      return writes;
    },
  };
}

export function createSheetControl({ root, scroll, stage, grid, model, menuOpen = () => false }) {
  // What the selection holds (places): map.mjs heldBy.
  const holds = (sel) => heldBy(sel, model.places(), size());
  const host = sheetHost({ say: (words) => model.said(words, "info"), model });
  const control = createGridControl({ surface: grid.surface, host, focus: scroll, cells: stage, catchClass: "sv-type-catch", keeps: ".ge-pop, .sv-tabbar" });
  const editable = () => host.editable();
  let saidAt = -Infinity;
  const readOnly = () => {
    const now = performance.now();
    if (now - saidAt < READ_ONLY_SAID) return;
    saidAt = now;
    // (One that is edited, no cell chosen yet: that is what is missing.)
    model.said(editable() ? t("先选中要改的格子") : model.readOnlySaid?.() ?? t("这个工作簿只能看，不能改"), "info");
  };
  // The columns `from` to `c` whole, the rows `from` to `r`: the keys at the first cell that is the last pressed one's own, so that what
  // is typed next goes there, in view (as Excel's at C1, at A6).
  const wholeCols = (from, c) => ({ r0: size().rows - 1, c0: from, r1: firstOwn(model.places(), { c }, lastRow() + 1), c1: c, whole: "cols" });
  const wholeRows = (from, r) => ({ r0: from, c0: size().columns - 1, r1: r, c1: firstOwn(model.places(), { r }, lastPlace() + 1), whole: "rows" });

  const size = () => grid.surface.size();
  const lastRow = () => Math.max(0, Math.min(size().rows, model.rowsShown() || size().rows) - 1);
  const lastPlace = () => Math.max(0, Math.min(size().columns, model.extentPlaces() || size().columns) - 1);
  const go = (r, c, { extend = false } = {}) => {
    const sel = control.selection();
    if (extend && sel) control.select({ ...sel, r1: r, c1: c });
    else control.select(oneCell(r, c));
  };
  // Tab goes on along the row, and Enter after it down to the column it set out from (Excel's): `tabbed` where Tab last put the keys.
  let tabbed = null; // { r, c, from }
  function step(kind, [dr, dc]) {
    const { rows, columns } = size();
    const sel = control.selection();
    if (!sel || !rows || !columns) return;
    const places = model.places();
    const along = tabbed && tabbed.r === sel.r1 && tabbed.c === sel.c1 ? tabbed.from : null;
    const next = stepFrom(sel.r1, sel.c1, dr, dc, { places, rows, columns });
    if (kind === "enter" && along !== null && dr > 0) {
      const down = mergeAt(places, next.r, along);
      tabbed = null;
      return go(down ? down.top : next.r, down ? down.left : along);
    }
    tabbed = kind === "tab" ? { ...next, from: along ?? sel.c1 } : null;
    go(next.r, next.c);
  }

  // ---------- the keys before the core's ----------
  const onKey = (event) => {
    if (!control.owns(event.target) || model.editing?.()) return;
    if (menuOpen() || event.defaultPrevented) return void event.stopPropagation(); // the menu's keys (cards.mjs took them, the one that closed it too): the core's selection stays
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
      return editable() ? model.edit(at.r1, at.c1, null) : model.openCard();
    }
    if (key === "ArrowDown" && event.altKey && !mod && editable() && model.choose?.()) return stop(); // (the cell's list)
    if (key === "Escape" && (model.closeCard() || (sel && editable()))) return stop(); // (where cells are typed into, one stays chosen)
    if (key === "Enter" && !mod) {
      stop();
      if (!sel) return control.select(oneCell(0, 0));
      return step(editable() ? "enter" : "", [event.shiftKey ? -1 : 1, 0]);
    }
    if (key === "Tab" && !mod && sel && editable()) {
      stop();
      return step("tab", [0, event.shiftKey ? -1 : 1]);
    }
    if (mod && !event.altKey && key.toLowerCase() === "a") {
      stop();
      return control.select({ r0: 0, c0: 0, r1: lastRow(), c1: lastPlace() }, { reveal: false });
    }
    if (mod && (key === "Home" || key === "End")) {
      stop();
      if (key === "Home") model.toStart(); // (a cell of the frozen pane shows wherever the rest is scrolled to)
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
    if (editable() && sel && !event.altKey) {
      const area = holds(sel);
      if (key === "Delete" || key === "Backspace") {
        stop();
        return model.clear(area);
      }
      const look = lookKey(event);
      if (look) {
        stop();
        return model.look(area, look);
      }
      if (mod && !event.shiftKey && (key.toLowerCase() === "d" || key.toLowerCase() === "r")) {
        stop();
        return model.fill(area, key.toLowerCase() === "d");
      }
      if (!mod && [...key].length === 1) {
        stop();
        return model.edit(at.r1, at.c1, key);
      }
      return;
    }
    // What would write: nothing written (the core's ways end at editable()), the reader told.
    if (!event.altKey && (key === "Delete" || key === "Backspace" || (mod && ["b", "d", "i"].includes(key.toLowerCase())) || (!mod && key.length === 1 && key !== " "))) {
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
    const area = holds(sel);
    const count = cellCount(area);
    if (count > PASTE_CELLS_MOST) return void model.said(t("一次最多复制 {0} 格，选中的有 {1} 格，没有复制", PASTE_CELLS_MOST.toLocaleString(), count.toLocaleString()), "info");
    const one = count === 1 || isOneMerge(area);
    const done = (words) => {
      if (editable()) {
        model.copied(area, words);
        if (cut) return void model.cut(area);
      }
      model.said(cut ? t("工作簿只读，没有剪切；已复制 {0} 格", count.toLocaleString()) : t("已复制 {0} 格", count.toLocaleString()), "info");
    };
    if (model.areaRead(area, { whole: one })) {
      const block = model.wordsOf(area);
      const words = one ? block[0][0] : tsvOf(block);
      event.clipboardData.setData("text/plain", words);
      if (!one && area.right > area.left) event.clipboardData.setData("text/html", htmlOf(block));
      tableClip.last = one ? "" : words;
      return done(words);
    }
    // Not read yet (rows far from the view, a cell's whole words): read first, the clipboard written as they come.
    const made = model.readArea(area, { whole: one }).then((read) => {
      if (!read) throw new Error("not read");
      return model.wordsOf(area, { whole: one });
    });
    let words = "";
    const items = {
      "text/plain": made.then((block) => {
        words = one ? block[0][0] : tsvOf(block);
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
    written.then(() => done(words), () => model.said(t("没能读到这些格子，没有复制"), "error"));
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
    if (!editable()) return readOnly();
    pasteNow(event.clipboardData);
  }, true);
  // (A copy asked for by a menu, not by its key: the browser hands on the event only where this says there is something to copy.)
  for (const kind of ["beforecopy", "beforecut"]) {
    root.addEventListener(kind, (event) => {
      if (control.owns(event.target) && control.selection() && !model.editing?.()) event.preventDefault();
    });
  }
  // An input method composing in the sheet's own field: as wide as its words, as the cell's own field is.
  root.addEventListener("input", (event) => {
    const { target } = event;
    if (!target.classList?.contains("sv-type-catch") || !target.classList.contains("is-composing")) return;
    const wide = scroll.getBoundingClientRect().left + scroll.clientLeft + scroll.clientWidth - target.getBoundingClientRect().left;
    if (target.scrollWidth > target.clientWidth) target.style.width = `${Math.min(target.scrollWidth + 8, Math.max(target.clientWidth, wide))}px`;
  });
  function pasteNow(data) {
    const sel = control.selection();
    // (cells that show nothing copied, a formula's too: there is text, and it is empty)
    if (sel) void model.paste(readPaste(data), data.types.includes("text/plain") ? data.getData("text/plain") : null, sel.whole ? holds(sel) : areaOf(sel));
  }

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
    if (head) {
      event.preventDefault();
      model.endEdit?.();
      control.focus();
      const sel = control.selection();
      if (head.classList.contains("sv-corner")) return control.select({ r0: 0, c0: 0, r1: lastRow(), c1: lastPlace() }, { reveal: false });
      if (head.classList.contains("sv-col")) {
        const p = Number(head.dataset.p);
        if (!Number.isInteger(p)) return;
        return control.select(wholeCols(event.shiftKey && sel ? sel.c0 : p, p), { reveal: false });
      }
      const d = Number(head.dataset.d);
      if (!Number.isInteger(d)) return;
      return control.select(wholeRows(event.shiftKey && sel ? sel.r0 : d, d), { reveal: false });
    }
    if (!event.target.closest?.(".sv-pane")) return;
    // (Shift after a letter or a number: from the cell the keys are at to the one pressed, no whole columns any more.)
    const from = control.selection();
    if (event.shiftKey && from?.whole) control.select({ r0: from.r1, c0: from.whole === "cols" ? from.c0 : from.c1, r1: from.r1, c1: from.c1 }, { reveal: false });
    control.press(event);
    if (event.defaultPrevented && !event.shiftKey) held();
  });
  stage.addEventListener("dblclick", (event) => {
    if (!event.target.closest?.(".sv-pane") || event.target.closest(".sv-col, .sv-rownum")) return;
    const hit = grid.surface.at(event.clientX, event.clientY);
    if (!hit) return;
    if (editable()) model.edit(hit.r, hit.c, null);
    else model.openCard();
  });
  // What the menu of the cells asks (menu.mjs): what is under the pointer selected unless the selection holds it (its letter, its number:
  // that column, that row).
  function selectAt({ clientX, clientY }) {
    const head = document.elementFromPoint(clientX, clientY)?.closest?.(".sv-col, .sv-rownum, .sv-corner");
    const hit = head ? null : grid.surface.at(clientX, clientY);
    const sel = control.selection();
    const area = holds(sel);
    if (head?.classList.contains("sv-corner")) control.select({ r0: 0, c0: 0, r1: lastRow(), c1: lastPlace() }, { reveal: false });
    else if (head?.classList.contains("sv-col")) {
      const p = Number(head.dataset.p);
      if (!(sel?.whole === "cols" && p >= area.left && p <= area.right)) control.select(wholeCols(p, p), { reveal: false });
    } else if (head) {
      const d = Number(head.dataset.d);
      if (!(sel?.whole === "rows" && d >= area.top && d <= area.bottom)) control.select(wholeRows(d, d), { reveal: false });
    } else if (!hit) return false;
    else if (!area || hit.r < area.top || hit.r > area.bottom || hit.c < area.left || hit.c > area.right) control.select(oneCell(hit.r, hit.c), { reveal: false });
    control.focus();
    return true;
  }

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
    focus: () => control.focus(),
    /** The keys go on from the cell they are at, its field done (`kind` "enter", "tab", "arrow"; `move` [dr, dc]). */
    advance: step,
    selectAt,
    paste: pasteNow,
    /** Whether the focus is the sheet's. */
    focused: () => control.owns(document.activeElement),
    /** What the selection holds copied or cut from a menu (`kind`), as by its key (the listeners below hear the browser's own event). */
    clip: (kind) => {
      control.focus();
      try {
        document.execCommand(kind);
      } catch {}
    },
    /** The selection emptied. */
    clear: () => {
      control.focus();
      const area = holds(control.selection());
      if (area) model.clear(area);
    },
    /** The look of the selection changed, and how it looks now. */
    look: (change) => {
      control.focus();
      const area = holds(control.selection());
      if (area) model.look(area, change);
    },
    lookNow: () => {
      const sel = control.selection();
      return sel ? model.lookNow(holds(sel), sel.r1, sel.c1) : { bold: false, italic: false, number: null };
    },
    drawn: () => control.drawn(),
    destroy() {
      root.removeEventListener("keydown", onKey, true);
      control.destroy();
      onLet();
    },
  };
}
