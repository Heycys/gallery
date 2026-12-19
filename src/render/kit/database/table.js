// The table view of a database: a grid of the records' values (.tbl: a row per record, a cell per column shown),
// the room at its left (.gut) holding each row's handle, its first columns staying as the others scroll sideways (固定列:
// the view's `frozen`, 1 unless it says, shared/grid/freeze.mjs; none where the frame leaves the others too little room),
// its own thin scrollbar under it (src/shared/scrollbar/rail.mjs).
//
// What the reader does on it is a table's core's (src/shared/grid/: docs/render.md "A table's controls"), the same a data
// file's table does: the selection, the keys, an input method's first letter and the clipboard (controller.mjs), the
// header (head.mjs: its name edited where it stands, its kind, its sort, a column dragged or sized), a row dragged by its
// handle (drag.mjs), the + points of a row or a column put in (insert.mjs) and the calculation row's menu (calc-row.mjs).
// This file draws (the rows as the page scrolls them, grouped or not, wrapped or not) and tells the core where its cells
// are (`surface`) and what they hold and how they change (`host`: the store's, gridHost's and the view's).
// What a change of the records redraws is its row alone (`update`), every other row kept as it is; a long view
// draws the rows in the window's sight and a screen's worth around them.
import { frozenOf } from "../../../shared/database.mjs";
import { frozenCount, frozenEdge, frozenFits, frozenLefts } from "../../../shared/grid/freeze.mjs";
import { calc, calcLabel } from "../../../shared/grid/query.mjs";
import { groupRows } from "./data/query.js";
import { gridHost } from "./grid-host.js";
import { alignOf, barWhole, editText, exactText, getValue, isRowDone, safeHref } from "../../../shared/grid/types.mjs";
import { openEditor } from "../../../shared/grid/editors.mjs";
import { createGridControl } from "../../../shared/grid/controller.mjs";
import { createHead, fillHead, makeHead } from "../../../shared/grid/head.mjs";
import { createInsertTools } from "../../../shared/grid/insert.mjs";
import { dragRow } from "../../../shared/grid/drag.mjs";
import { calcMenu, calcOn, calcWords } from "../../../shared/grid/calc-row.mjs";
import { closeAt } from "../../../shared/grid/menu.mjs";
import { areaOf, cellClass, isMany } from "../../../shared/grid/select.mjs";
import { attr, h, toggle, kids } from "../../../shared/grid/dom.mjs";
import { icon } from "../../../shared/grid/icons.mjs";
import { createRail } from "../../../shared/scrollbar/rail.mjs";
import { pill, valueView } from "../../../shared/grid/values.mjs";
import { w } from "./words.js";

const widthOf = (prop) => prop.width || (prop.type === "title" ? 240 : 160);
/** The room left of the rows: their handles and the + that puts a row in, still as the table scrolls sideways. */
const GUTTER = 32;
/** Each row's line runs on a little past the last column (to the right edge where the table is narrower than its frame). */
const FILL = 40;

/**
 * The width a table view `view` of the store's database takes past the text's left edge (its columns' widths and
 * the room past the last, its rows' gutter left of the text), whether it is shown or not: what 宽多维表格 places every
 * view of the database by (app.js `place`, across.js). The columns it shows are those drawn (`compute`): the title
 * and those it does not hide, notes never.
 */
export const tableWidthOf = (store, view) => store.doc.props.filter((prop) => !prop.notes && (prop.type === "title" || !(view.hidden ?? []).includes(prop.id))).reduce((sum, prop) => sum + widthOf(prop), 0) + FILL;
const EMPTY = "__empty";
// Whether nodes drawn anew (`next`) are what a cell holds already (`now`): the same markup, by isEqualNode.
const sameNodes = (now, next) => now.length === next.length && next.every((node, at) => node.isEqualNode(now[at]));

/** The table view of the store's database for `db` (the drawing's: the view, its records, its changes). */
export function createTable(store, db) {
  const headRow = h("div", { class: "tr th-row" }, h("div", { class: "gut" }));
  const calcRow = h("div", { class: "tr calc-row" });
  const tbl = h("div", { class: "tbl" }, headRow);
  const wrap = h("div", { class: "tbl-wrap no-native-scrollbar", tabindex: "0" }, tbl);
  // What scrolls sits alone in .tbl-clip: over the whole page the system's bar across lies out of sight under it, the one down
  // the right the page's (database.css, src/shared/scrollbar/sideways.mjs: `under`); in a document it is no box at all.
  const element = h("div", { class: "tbl-frame" }, h("div", { class: "tbl-clip" }, wrap));
  const rail = createRail(wrap, { start: () => frozenAt, under: true });
  element.append(rail.element);
  // Its right edge fades while columns lie past it (database.css: .tbl-wrap.more-end), said again as it scrolls and as
  // it or its columns change size; columns scrolled under the frozen ones, the last frozen one's edge a darker line
  // (.is-scrolled: at rest it is the line every column has).
  const edge = () => {
    toggle(wrap, "more-end", wrap.scrollWidth - wrap.clientWidth > 1 && wrap.scrollLeft < wrap.scrollWidth - wrap.clientWidth - 1);
    toggle(wrap, "is-scrolled", wrap.scrollLeft >= 1);
  };
  wrap.addEventListener("scroll", edge, { passive: true });
  // Its frame resized (the window narrowed): the frozen columns said again (none where they leave the others too little
  // room; the view's again where they do), drawn in the next frame (not in the observer's: a table drawn there sizes again).
  let refreezing = 0;
  const edgeSizes = new ResizeObserver(() => {
    edge();
    if (refreezing || !cols.length || frozenNow() === frozen) return;
    refreezing = requestAnimationFrame(() => {
      refreezing = 0;
      if (wrap.isConnected && frozenNow() !== frozen) draw();
    });
  });
  edgeSizes.observe(wrap);
  edgeSizes.observe(tbl);
  // The header's end past the last column (its + a new column: fillAdd below).
  const endHead = h("div", { class: "th fill" });

  let cols = [];
  let nav = []; // the records shown, in order (a folded group's left out)
  let prefillOf = new Map(); // a record put in beside another is of its group
  let maxes = {};
  let calcCols = []; // the columns the calculations row was drawn of
  let editing = null; // { rowId, propId, handle }
  let collapsed = new Set();
  let colsKey = "";
  let dragging = false; // a row or a column dragged: no + points, no end's +
  let heads = []; // the header's cell of each column, by its place
  const rowCache = new Map(); // a record's id -> { tr, row, sig, r }
  // The rows drawn: those in the window's sight and a screen's worth around them, spacers standing for the others
  // (a long view is a few dozen rows in the page, not hundreds: switching to it, typing in it and the editor's work
  // on the page around it stay quick). Each row's height as measured once drawn, the others the usual one's.
  let items = []; // what the body shows, in order: { kind: "row" | "group" | "empty", ... }
  let itemOfRow = []; // a record's place in nav -> its place in items
  const heights = new Map(); // an item's key -> its height as drawn (its margin too)
  let rowHeight = 35;
  let shown = [0, -1]; // the items drawn
  const topSpace = h("div", { class: "tr-space", "aria-hidden": "true" });
  const bottomSpace = h("div", { class: "tr-space", "aria-hidden": "true" });
  let tableWidth = 0; // px: its columns' widths and the room past the last
  // The columns that stay as the others scroll sideways (固定列): how many (the first of cols), where each sticks (its
  // left from the frame's, past the row handles' room), and how far they reach (what the scroll's padding at the left keeps
  // clear: a cell brought into view by the keys comes out from under them).
  let frozen = 0;
  let lefts = [];
  let frozenAt = GUTTER;

  const view = () => db.view();
  const editable = () => store.editable;
  // How many columns the view freezes (1 unless it says) and how many of them stand still in the frame as it is now.
  const frozenWanted = () => frozenOf(view().frozen);
  const frozenRoom = () => ({ widths: cols.map(widthOf), lead: GUTTER, room: wrap.clientWidth });
  const frozenNow = () => frozenCount(frozenWanted(), frozenRoom());
  const cellAt = (r, c) => tbl.querySelector(`[data-cell="${r}-${c}"]`);
  const app = () => element.closest(".doc-database-app");
  const canReorder = () => !view().sorts.length && !view().groupBy;
  const rowsDrawn = () => [...tbl.querySelectorAll(":scope > [data-rowid]")];

  // ---------- the table as its core sees it ----------
  // Where its cells are (docs/render.md "A table's controls" lists what a drawing gives): the places of nav and cols.
  let painted = [];
  const surface = {
    size: () => ({ rows: nav.length, columns: cols.length }),
    column: (c) => cols[c],
    widthOf: (c) => widthOf(cols[c]),
    cell: cellAt,
    head: (c) => heads[c] ?? null,
    columnCells: (c) => [...tbl.querySelectorAll(`[data-cell$="-${c}"]`)],
    rowCells: (tr) => [...tr.querySelectorAll(":scope > .td")],
    drawnRows: () => rowsDrawn().map((node) => ({ node, key: node.dataset.rowid, r: rowCache.get(node.dataset.rowid)?.r ?? -1 })),
    // The cell under a point: the one the event is on, else the one the page shows there (its records are all read).
    at(x, y, target) {
      const node = target instanceof Element && tbl.contains(target) ? target : document.elementFromPoint(x, y);
      const td = node instanceof Element ? node.closest(".td[data-cell]") : null;
      if (!td || !tbl.contains(td)) return null;
      const [r, c] = td.dataset.cell.split("-").map(Number);
      return { r, c };
    },
    rowAt(y, target) {
      const own = target instanceof Element ? target.closest(".tr[data-rowid]") : null;
      const node = own && tbl.contains(own) ? own : rowsDrawn().find((each) => {
        const box = each.getBoundingClientRect();
        return y >= box.top && y < box.bottom;
      });
      return !node || node.dataset.rowid === EMPTY ? -1 : rowCache.get(node.dataset.rowid)?.r ?? -1;
    },
    box: (r, c) => cellAt(r, c)?.getBoundingClientRect() ?? null,
    columnBox: (c) => heads[c]?.getBoundingClientRect() ?? null,
    rowBox: (r) => {
      const tr = rowCache.get(nav[r]?.id)?.tr;
      return tr?.isConnected ? tr.getBoundingClientRect() : null;
    },
    reveal(r, c) {
      bring(itemOfRow[r]);
      revealCell(r, c);
    },
    // The cell the keys are at framed (cursor), the others of a range of several lit (in-sel): those drawn now (a row drawn
    // later takes its own: fillRow). A row picked by its handle (sel.row) is its fill alone: no cell of it framed.
    paint(sel) {
      for (const td of painted) td.classList.remove("in-sel", "cursor");
      painted = [];
      const area = areaOf(sel);
      if (!area) return;
      if (isMany(area)) {
        for (let r = area.top; r <= area.bottom; r++) {
          const at = itemOfRow[r];
          if (at === undefined || at < shown[0] || at > shown[1]) continue;
          for (let c = area.left; c <= area.right; c++) {
            const td = cellAt(r, c);
            if (!td) continue;
            td.classList.add("in-sel");
            painted.push(td);
          }
        }
      }
      const cursor = sel.row ? null : cellAt(sel.r1, sel.c1);
      if (cursor) {
        cursor.classList.add("cursor");
        painted.push(cursor);
      }
    },
    // A database's records are all read: nothing waits.
    ready: () => true,
    waiting: () => false,
    wait: () => false,
    scrollBox: () => wrap,
    frame: () => element,
    lead: () => headRow.firstElementChild.getBoundingClientRect().right,
    end: () => tbl.getBoundingClientRect().right - FILL,
    right: () => tbl.getBoundingClientRect().right,
    top: () => tbl.getBoundingClientRect().top,
    frozen: () => frozen,
    frozenRoom,
    // A drag under way: no + points, no end's +, the frame's cursor the grabbing hand (the whole drawing's: is-dragging).
    dragging(on) {
      const shell = app();
      if (shell) toggle(shell, "is-dragging", on);
      dragging = on;
      if (on) {
        tools.hide();
        wrap.classList.add("dragging");
        fillAdd.remove();
      } else {
        wrap.classList.remove("dragging");
        if (editable() && cols.length) endHead.append(fillAdd);
      }
    },
    busy: () => dragging || Boolean(app()?.classList.contains("is-dragging")) || Boolean(element.querySelector(".cell-editor")),
  };

  // What its cells hold and how they change: the store's, through the host its column menus and editors use (grid-host.js).
  const host = Object.assign(gridHost(store, db), {
    editable,
    // A cell's words: as copied (exactly, a box 是 or nothing), or as filled down (as its editor shows them).
    text(r, c, use) {
      const prop = cols[c];
      const row = nav[r];
      if (use === "fill") return editText(getValue(row, prop, store.byId), prop);
      return prop.type === "checkbox" ? (row.values[prop.id] === true ? w("是") : "") : exactText(getValue(row, prop, store.byId), prop);
    },
    write(cells, added) {
      const newRows = [];
      for (let at = 0; at < added; at++) newRows.push(store.newRow());
      store.writeCells(cells.map(({ r, c, text }) => ({ rowId: (nav[r] ?? newRows[r - nav.length]).id, propId: cols[c].id, text })), newRows);
    },
    addsRows: () => !view().groupBy,
    toggle(r, c) {
      const row = nav[r];
      const prop = cols[c];
      if (row && prop) store.setCell(row.id, prop.id, row.values[prop.id] !== true);
    },
    open: (r) => db.openRow(nav[r].id),
    edit: startEdit,
    editing: () => Boolean(editing),
    endEdit,
    rowMenu: (r, anchor) => nav[r] && db.openRowMenu(nav[r].id, anchor),
    clickEdit: () => Boolean(view().clickEdit),
    say: (words) => store.snack(words),
    closeMenus: () => db.closeMenus(),
    canReorder,
    moveRow: (id, to, side) => store.moveRow(id, to, side),
    // A column dragged to `target` (its place among those shown): put before the one there, or after the last; never before the title.
    moveColumn(id, target) {
      const before = cols[target]?.id;
      store.commit((d) => {
        const props = d.props.filter((each) => each.id !== id);
        let at = before ? props.findIndex((each) => each.id === before) : props.length;
        if (!before) {
          const last = cols[cols.length - 1];
          at = last.id === id ? props.length : props.findIndex((each) => each.id === last.id) + 1;
        }
        props.splice(Math.max(1, at), 0, d.props.find((each) => each.id === id));
        return { ...d, props };
      });
    },
    insertRow(rowId, side) {
      if (rowId === EMPTY) { db.addRow({}, { focus: true }); return; }
      db.addRow(prefillOf.get(rowId) || {}, side === "before" ? { before: rowId, focus: true } : { after: rowId, focus: true });
    },
    hiddenColumns: () => view().hidden.filter((id) => store.byId[id] && !store.byId[id].notes && store.byId[id].type !== "title"),
    cycleSort: (id) => db.cycleSort(id),
    filterBy: (prop) => db.filterBy(prop),
    freezeOf: (c) => ({ at: c, wanted: Math.min(frozenWanted(), cols.length), fits: (count) => frozenFits(count, frozenRoom()), set: (count) => db.updateView({ frozen: count }) }),
  });

  const control = createGridControl({ surface, host, focus: wrap, cells: tbl });
  const tools = createInsertTools({ surface, host, openMenu: (id) => head.openById(id) });
  const head = createHead({ surface, host, newColumn: (anchor, at) => tools.newColumn(anchor, at) });

  // ---------- drawing ----------
  function compute() {
    const now = view();
    cols = store.doc.props.filter((prop) => !prop.notes && (prop.type === "title" || !now.hidden.includes(prop.id)));
    const room = frozenRoom();
    frozen = frozenCount(frozenOf(now.frozen), room);
    lefts = frozenLefts(frozen, room);
    frozenAt = frozenEdge(frozen, room);
    const padding = `${frozenAt}px`;
    if (wrap.style.scrollPaddingLeft !== padding) wrap.style.scrollPaddingLeft = padding;
    const { rows, stale } = store.rowsOf(now);
    const group = now.groupBy ? store.byId[now.groupBy] : null;
    items = [];
    nav = [];
    prefillOf = new Map();
    if (group) {
      for (const each of groupRows(rows, group, store.byId)) {
        const key = `${group.id}:${each.key}`;
        items.push({ kind: "group", key, group: each });
        const prefill = each.key === "" || !["select", "multi", "checkbox"].includes(group.type) ? {} : { [group.id]: group.type === "multi" ? [each.key] : group.type === "checkbox" ? each.key === "yes" : each.key };
        if (!collapsed.has(key)) for (const row of each.rows) { items.push({ kind: "row", row, r: nav.length }); nav.push(row); prefillOf.set(row.id, prefill); }
      }
    } else for (const row of rows) { items.push({ kind: "row", row, r: nav.length }); nav.push(row); }
    if (!nav.length && !group) items.push({ kind: "empty" });
    itemOfRow = [];
    items.forEach((entry, at) => { if (entry.kind === "row") itemOfRow[entry.r] = at; });
    maxes = {};
    for (const prop of cols) if ((prop.type === "number" || prop.type === "formula") && prop.numberFormat?.display === "bar" && prop.numberFormat.format !== "percent") maxes[prop.id] = barWhole(store, prop);
    return { items, stale, group, rows };
  }

  function draw() {
    const now = view();
    const { rows } = compute();
    // What every row's cells depend on besides their record: the columns, their kinds and looks, the bars' wholes.
    const key = JSON.stringify([cols.map((prop) => [prop.id, prop.type, prop.options, prop.numberFormat, prop.align, prop.formula, widthOf(prop)]), maxes, store.doc.props.length, editable(), Boolean(now.wrap), now.open, now.sorts.length > 0 || Boolean(now.groupBy), frozen]);
    if (key !== colsKey) {
      colsKey = key;
      rowCache.clear();
    }
    toggle(wrap, "wrap-text", Boolean(now.wrap));
    drawHead(now);
    drawCalc(now, rows);
    drawRows(true);
    const ids = new Set(nav.map((row) => row.id));
    for (const id of [...rowCache.keys()]) if (!ids.has(id)) rowCache.delete(id);
    control.clamp();
    control.drawn();
    placeEditor();
    rail.place();
    edge();
  }

  const keyOf = (entry) => (entry.kind === "row" ? `r:${entry.row.id}` : entry.kind === "group" ? `g:${entry.key}` : "empty");
  const heightOf = (entry) => heights.get(keyOf(entry)) ?? (entry.kind === "group" ? rowHeight + 14 : rowHeight);
  const ALL = 60; // a view of this many rows or fewer is drawn whole
  const AROUND = 720; // px drawn above and below what the window shows

  // The items to draw: those within AROUND of what the window shows (all of a short view); `keep`, an item that
  // must be among them (the keys moved to it).
  function windowOf(keep = -1) {
    if (items.length <= ALL) return [0, items.length - 1];
    const sight = innerHeight || 800;
    // Where the first item stands on the screen: under the header as the table lays it out, not where the header stands
    // (over the whole page it stays at the top as the rows scroll under it: full.js).
    const start = tbl.getBoundingClientRect().top + headRow.offsetHeight;
    const top = -AROUND - start;
    const bottom = sight + AROUND - start;
    let y = 0;
    let first = 0;
    let last = items.length - 1;
    for (let at = 0; at < items.length; at++) {
      const tall = heightOf(items[at]);
      if (y + tall <= top) first = at + 1;
      if (y > bottom) { last = at - 1; break; }
      y += tall;
    }
    first = Math.min(first, items.length - 1);
    last = Math.max(last, first);
    if (keep >= 0 && (keep < first || keep > last)) {
      const span = Math.max(20, last - first);
      first = Math.max(0, Math.min(keep - Math.floor(span / 2), items.length - 1 - span));
      last = Math.min(items.length - 1, first + span);
    }
    return [first, last];
  }

  /** The rows in sight drawn (`fresh`: the items changed, every row looked at again). */
  function drawRows(fresh = false, keep = -1) {
    const now = view();
    const span = windowOf(keep);
    if (!fresh && span[0] === shown[0] && span[1] === shown[1]) return false;
    shown = span;
    const { stale } = store.rowsOf(now);
    const group = now.groupBy ? store.byId[now.groupBy] : null;
    const nodes = [headRow];
    let above = 0;
    let below = 0;
    const drawn = [];
    items.forEach((entry, at) => {
      if (at < span[0]) above += heightOf(entry);
      else if (at > span[1]) below += heightOf(entry);
      else if (entry.kind === "group") drawn.push(groupRow(entry.key, entry.group, group, now));
      else if (entry.kind === "empty") drawn.push(emptyRow());
      else drawn.push(dataRow(entry.row, entry.r, stale.has(entry.row.id)));
    });
    topSpace.style.height = `${above}px`;
    bottomSpace.style.height = `${below}px`;
    if (above > 0) nodes.push(topSpace);
    nodes.push(...drawn);
    if (below > 0) nodes.push(bottomSpace);
    if (now.showCalc) nodes.push(calcRow);
    const keepNodes = new Set(nodes);
    for (const child of [...tbl.children]) if (!keepNodes.has(child)) child.remove();
    let at = tbl.firstElementChild;
    for (const node of nodes) {
      if (node !== at) tbl.insertBefore(node, at);
      else at = at.nextElementSibling;
    }
    if (items.length > ALL) measureSoon();
    return true;
  }

  // The rows drawn measured in the next frame: their heights the spacers count by from then on.
  let measuring = 0;
  function measureSoon() {
    if (measuring) return;
    measuring = requestAnimationFrame(() => {
      measuring = 0;
      if (!wrap.isConnected) return;
      let changed = false;
      for (const node of tbl.children) {
        if (node === headRow || node === calcRow || node.classList.contains("tr-space")) continue;
        const key = node.dataset.rowid && node.dataset.rowid !== EMPTY ? `r:${node.dataset.rowid}` : node.dataset.group ? `g:${node.dataset.group}` : null;
        if (!key) continue;
        const tall = node.getBoundingClientRect().height + parseFloat(getComputedStyle(node).marginTop || "0");
        if (Math.abs((heights.get(key) ?? -1) - tall) > 0.5) changed = true;
        heights.set(key, tall);
        if (key.startsWith("r:")) rowHeight = tall;
      }
      if (changed) {
        drawRows(true);
        control.drawn();
      }
    });
  }

  // The window scrolled: the rows now in sight drawn (once a frame).
  let scrolling = 0;
  const onPageScroll = () => {
    if (scrolling || items.length <= ALL) return;
    scrolling = requestAnimationFrame(() => {
      scrolling = 0;
      if (!wrap.isConnected) return;
      if (drawRows()) {
        placeEditor();
        control.drawn();
      }
    });
  };
  addEventListener("scroll", onPageScroll, { passive: true, capture: true });

  /** The item at `at` drawn (a long view's), so that it can be brought into sight. */
  function bring(at) {
    if (items.length <= ALL || at === undefined || at < 0) return;
    if (at >= shown[0] && at <= shown[1]) return;
    if (drawRows(true, at)) {
      placeEditor();
      control.drawn();
    }
  }

  // The cell at r, c brought into sight: out from under the frozen columns (the scroll's padding at the left is what they
  // cover) and past the frame's edges. A frozen one is in sight across wherever the table is scrolled: its row alone is
  // brought into sight (as wide as the table, it moves the table across not at all).
  function revealCell(r, c) {
    const td = cellAt(r, c);
    (c < frozen ? td?.closest(".tr") : td)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function drawHead(now) {
    const widths = cols.map(widthOf);
    const total = widths.reduce((sum, width) => sum + width, 0);
    tableWidth = total + FILL;
    tbl.style.width = `${GUTTER + total + FILL}px`;
    heads = [];
    for (const [c, prop] of cols.entries()) {
      let th = headRow.querySelector(`:scope > [data-head="${CSS.escape(prop.id)}"]`);
      if (!th) th = makeHead(prop.id);
      fillHeadCell(th, prop, c, now);
      heads.push(th);
    }
    const nodes = [headRow.firstElementChild, ...heads, endHead];
    const addShown = editable() && !dragging && cols.length > 0;
    if (addShown && !fillAdd.isConnected) endHead.append(fillAdd);
    else if (!addShown && fillAdd.isConnected) fillAdd.remove();
    const keep = new Set(nodes);
    for (const child of [...headRow.children]) if (!keep.has(child)) child.remove();
    let at = headRow.firstElementChild;
    for (const node of nodes) {
      if (node !== at) headRow.insertBefore(node, at);
      else at = at.nextElementSibling;
    }
  }

  function fillHeadCell(th, prop, c, now) {
    const sortAt = now.sorts.findIndex((sort) => sort.prop === prop.id);
    const sort = sortAt >= 0 ? now.sorts[sortAt] : null;
    const moving = th.classList.contains("moving");
    const renaming = head.renaming() === prop.id;
    const className = `th${stuck(c)}${alignClass(prop)}${sort ? " sorted" : ""}${moving ? " moving" : ""}${renaming ? " head-edit" : ""}`;
    if (th.className !== className) th.className = className;
    th.style.width = `${widthOf(prop)}px`;
    stick(th, c);
    fillHead(th, prop, { fixed: prop.type === "title" || !editable(), renaming, sort, order: sort && now.sorts.length > 1 ? sortAt + 1 : 0, editable: editable() });
  }

  // The end past the last column: its header shows a + while the pointer is in it, a new column at the end.
  const fillAdd = h("button", { type: "button", class: "fill-add", "aria-label": w("新建属性"), "data-doc-tip": w("新建属性") }, icon("plus", 15));
  fillAdd.addEventListener("mousedown", (event) => event.stopPropagation());
  fillAdd.addEventListener("click", () => tools.newColumn(fillAdd, undefined, fillAdd));

  const alignClass = (prop) => (alignOf(prop) === "left" ? "" : ` al-${alignOf(prop)}`);
  // A cell of the column at `c`: frozen (sticky, the last of them its edge), at its place as it sticks.
  const stuck = (c) => (c < frozen ? ` sticky${c === frozen - 1 ? " frozen-edge" : ""}` : "");
  function stick(node, c) {
    const left = c < frozen ? `${lefts[c]}px` : "";
    if (node.style.left !== left) node.style.left = left;
  }

  function dataRow(row, r, stale) {
    const done = isRowDone(row, store.doc.props);
    const sig = `${stale}|${done}|${store.ui.peek === row.id}`;
    const cached = rowCache.get(row.id);
    if (cached && cached.row === row && cached.sig === sig) {
      if (cached.r !== r) {
        cached.r = r;
        cellsOf(cached.tr).forEach((td, c) => { td.dataset.cell = `${r}-${c}`; });
      }
      return cached.tr;
    }
    const tr = cached?.tr ?? makeRow(row.id);
    fillRow(tr, row, r, stale, done);
    rowCache.set(row.id, { tr, row, sig, r });
    return tr;
  }

  const cellsOf = (tr) => [...tr.children].filter((node) => node.dataset.cell !== undefined);

  function makeRow(id) {
    return h("div", { class: "tr", "data-rowid": id }, h("div", { class: "gut" }), h("div", { class: "td fill" }));
  }

  function fillRow(tr, row, r, stale, done) {
    toggle(tr, "stale", stale);
    attr(tr, "data-doc-tip", stale ? w("这条记录已不符合当前筛选，切换视图后会隐藏") : null);
    const gut = tr.firstElementChild;
    let handle = gut.firstElementChild;
    if (editable() && !handle) gut.append(handle = h("button", { type: "button", class: "row-handle" }, icon("grip", 14)));
    else if (!editable() && handle) handle.remove();
    if (editable()) attr(handle, "data-doc-tip", canReorder() ? w("拖动调整顺序，点击打开菜单") : w("点击打开菜单"));
    const fill = tr.lastElementChild;
    const cells = cellsOf(tr);
    const editingHere = editing && editing.rowId === row.id ? editing.propId : null;
    const sel = control.selection();
    cols.forEach((prop, c) => {
      let td = cells[c];
      if (!td) {
        td = h("div", { class: "td" });
        tr.insertBefore(td, fill);
        cells.push(td);
      }
      td.dataset.cell = `${r}-${c}`;
      td.dataset.prop = prop.id;
      const width = `${widthOf(prop)}px`;
      if (td.style.width !== width) td.style.width = width;
      const isEditing = editingHere === prop.id;
      const className = `td${stuck(c)}${alignClass(prop)}${cellClass(sel, r, c)}${prop.type === "title" && done ? " done" : ""}${isEditing ? " editing" : ""} t-${prop.type}`;
      if (td.className !== className) td.className = className;
      stick(td, c);
      if (isEditing && td.querySelector(":scope > .cell-editor")) return; // the editor stays, the cell drawn once it is done
      const extra = [];
      if (prop.type === "title") {
        const open = store.ui.peek === row.id;
        extra.push(h("span", { class: `cell-act open-btn${open ? " on" : ""}`, "data-doc-tip": open ? w("关闭详情") : null }, icon(view().open === "center" ? "center" : "open", 13), w("打开")));
      }
      if (prop.type === "url" && safeHref(row.values[prop.id])) extra.push(h("a", { class: "cell-act url-open", href: safeHref(row.values[prop.id]), target: "_blank", rel: "noreferrer", "data-doc-tip": w("在新标签页打开") }, icon("arrowUpRight", 13)));
      // A cell drawn as it is drawn already stays (a cell's words typed beside it): a cell put in anew has the
      // browser lay out the whole table again, tens of rows of it, at every character.
      const next = kids(valueView(store, row, prop, "table"), ...extra);
      if (!sameNodes(td.childNodes, next)) td.replaceChildren(...next);
    });
    for (const extra of cells.slice(cols.length)) extra.remove();
  }

  function groupRow(key, group, prop, now) {
    const folded = collapsed.has(key);
    const option = prop.type === "select" || prop.type === "multi" ? prop.options?.find((each) => each.id === group.key) : undefined;
    const groupHead = h("div", { class: `td group-head${stuck(0)}`, style: { width: `${widthOf(cols[0])}px` }, on: { click: () => { if (collapsed.has(key)) collapsed.delete(key); else collapsed.add(key); collapsed = new Set(collapsed); draw(); } } },
      icon(folded ? "chevronRight" : "chevronDown", 14, { cls: "group-tog" }), option ? pill(option) : h("span", { class: "group-label" }, group.label), h("span", { class: "group-n" }, String(group.rows.length)));
    stick(groupHead, 0);
    return h("div", { class: "tr group-row", "data-group": key }, h("div", { class: "gut" }), groupHead, ...cols.slice(1).map((each, at) => {
      const kind = now.calc[each.id];
      const td = h("div", { class: `td group-calc${stuck(at + 1)}${alignClass(each)}`, style: { width: `${widthOf(each)}px` } }, ...(now.showCalc && kind && kind !== "none" ? [h("span", { class: "calc-k" }, calcLabel(kind)), calc(group.rows, each, kind, store.byId)] : []));
      stick(td, at + 1);
      return td;
    }), h("div", { class: "td fill group-calc" }));
  }

  function emptyRow() {
    const cells = cols.map((prop, c) => {
      const td = h("div", { class: `td${stuck(c)}${c === 0 ? " empty-cell" : ""}`, style: { width: `${widthOf(prop)}px` } }, c === 0 ? w("还没有记录") : null);
      stick(td, c);
      return td;
    });
    return h("div", { class: "tr empty-row", "data-rowid": EMPTY }, h("div", { class: "gut" }), ...cells, h("div", { class: "td fill" }));
  }

  // The calculation row: under each column what it works out of the records shown, a click on its cell choosing (calc-row.mjs).
  function drawCalc(now, rows) {
    if (!now.showCalc) {
      calcCols = [];
      return;
    }
    const has = cols.some((prop) => calcOn(now.calc[prop.id]));
    const cells = [h("div", { class: "gut" }), ...cols.map((prop, c) => {
      const kind = now.calc[prop.id];
      const on = calcOn(kind);
      const td = h("div", { class: `td calc-cell${on ? " on" : ""}${stuck(c)}${alignClass(prop)}`, style: { width: `${widthOf(prop)}px`, ...(c < frozen ? { left: `${lefts[c]}px` } : {}) } },
        ...calcWords(kind, on ? calc(rows, prop, kind, store.byId) : null));
      td.addEventListener("click", () => closeAt(td) || calcMenu(store.layer, td, prop, () => view().calc[prop.id], (choice) => db.updateView({ calc: { ...view().calc, [prop.id]: choice } })));
      return td;
    }), h("div", { class: "td fill calc-cell" })];
    toggle(calcRow, "has", has);
    // The same row of the same columns stays (its cells' menus are of those columns): a row put in anew lays the table out again.
    if (calcCols.length === cols.length && calcCols.every((prop, at) => prop === cols[at]) && sameNodes(calcRow.childNodes, cells)) return;
    calcCols = [...cols];
    calcRow.replaceChildren(...cells);
  }

  // ---------- a cell edited (the core's editors.mjs, opened by its controller) ----------
  function startEdit(r, c, init) {
    const prop = cols[c];
    const row = nav[r];
    endEdit();
    bring(itemOfRow[r]);
    const td = cellAt(r, c);
    if (!td) return;
    td.classList.add("editing");
    editing = { rowId: row.id, propId: prop.id, handle: null };
    tools.hide();
    let handle = null;
    handle = openEditor(host, {
      row,
      prop,
      place: td,
      surface: "table",
      init,
      onDone: (direction) => {
        if (editing?.handle && handle && editing.handle !== handle) return;
        editing = null;
        for (const each of tbl.querySelectorAll(".td.editing")) each.classList.remove("editing");
        redrawRow(row.id);
        control.after(direction);
      },
      onGridPaste: (words, data) => {
        editing = null;
        control.pasteAt(words, data, r, c);
      },
    });
    if (!handle) { editing = null; td.classList.remove("editing"); return; }
    editing.handle = handle;
  }

  function endEdit() {
    editing?.handle?.close();
    editing = null;
  }

  // The editor stays in its cell as the rows are drawn again around it (its record's change, someone else's write).
  function placeEditor() {
    if (!editing?.handle) return;
    const r = nav.findIndex((row) => row.id === editing.rowId);
    const c = cols.findIndex((prop) => prop.id === editing.propId);
    const td = r >= 0 && c >= 0 ? cellAt(r, c) : null;
    if (!td) { endEdit(); return; }
    if (!td.contains(editing.handle.element)) {
      const focused = document.activeElement;
      td.replaceChildren(...kids(editing.handle.element));
      td.classList.add("editing");
      if (editing.handle.element.contains(focused)) focused.focus({ preventScroll: true });
    }
  }

  function redrawRow(id) {
    const cached = rowCache.get(id);
    if (!cached) return;
    const { stale } = store.rowsOf(view());
    const row = store.doc.rows.find((each) => each.id === id);
    if (!row) return;
    fillRow(cached.tr, row, cached.r, stale.has(id), isRowDone(row, store.doc.props));
    cached.row = row;
  }

  // ---------- the pointer: what is the drawing's own told apart, the rest the core's ----------
  // The pointer in the room past the last column (of any row): the header's + shows (database.css).
  tbl.addEventListener("mouseover", (event) => toggle(tbl, "fill-hover", event.target instanceof Element && Boolean(event.target.closest(".fill"))));
  tbl.addEventListener("mouseleave", () => toggle(tbl, "fill-hover", false));
  tbl.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const handle = target.closest(".row-handle");
    if (handle) return dragRow(event, rowCache.get(handle.closest("[data-rowid]").dataset.rowid)?.r ?? -1, handle, { surface, host, control });
    if (target.closest(".th[data-head]")) return head.down(event, target);
    // A press on a cell's button is the button's (its click below): no cell selected or edited by it.
    if (target.closest(".cell-act, .cell-editor")) {
      if (target.closest(".cell-act")) event.stopPropagation();
      return;
    }
    control.press(event);
  });
  // 打开: the record's details (the selection goes to its title's cell); on the record open in them, they close.
  tbl.addEventListener("click", (event) => {
    const open = event.target instanceof Element ? event.target.closest(".open-btn") : null;
    if (!open) return;
    const td = open.closest(".td[data-cell]");
    if (!td) return;
    const [r, c] = td.dataset.cell.split("-").map(Number);
    const row = nav[r];
    if (!row) return;
    endEdit();
    control.select({ r0: r, c0: c, r1: r, c1: c }, { reveal: false });
    control.focus();
    db.pressRow(row.id);
  });
  tbl.addEventListener("dblclick", (event) => {
    if (!(event.target instanceof Element) || event.target.closest(".cell-editor, .cell-act")) return;
    control.doubleClick(event);
  });
  tbl.addEventListener("contextmenu", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const th = target?.closest(".th[data-head]");
    if (th) return void head.context(event, th);
    if (!target?.closest(".tr[data-rowid]") || target.closest(".cell-editor")) return;
    control.rowMenu(event);
  });
  tbl.addEventListener("click", (event) => head.click(event));

  return {
    element,
    /** Draw as the store is now (a change heard: `change`, or none: everything). */
    update(change) {
      if (change && change.rows instanceof Set && change.rows.size > 0 && !change.views && !change.props && !change.ui) {
        // Values of some records changed: their rows alone, where the records shown and their order stay.
        const before = nav.map((row) => row.id).join(",");
        const now = view();
        const { rows } = store.rowsOf(now);
        const group = now.groupBy;
        const ids = rows.map((row) => row.id).join(",");
        if (!group && ids === before) {
          const maxesBefore = JSON.stringify(maxes);
          compute();
          if (JSON.stringify(maxes) === maxesBefore) {
            for (const id of change.rows) redrawRow(id);
            drawCalc(now, rows);
            return;
          }
        }
      }
      draw();
    },
    /** A record just made: its title's cell selected and edited. */
    focusRow(id) {
      const r = nav.findIndex((row) => row.id === id);
      if (r < 0) return false;
      const c = Math.max(0, cols.findIndex((prop) => prop.type === "title"));
      control.select({ r0: r, c0: c, r1: r, c1: c });
      control.edit(r, c);
      return true;
    },
    /** The width its columns take past the text's left edge (宽多维表格 places the drawing by it: across.js). */
    width: () => tableWidth,
    /** The header of a column (a new formula's menu opens on it). */
    headOf: (id) => headRow.querySelector(`[data-head="${CSS.escape(id)}"]`),
    /** Whether the first `count` columns shown could stand still in the frame as wide as it is (固定列's choices). */
    frozenFits: (count) => frozenFits(count, frozenRoom()),
    destroy() {
      endEdit();
      head.end();
      tools.destroy();
      rail.destroy();
      edgeSizes.disconnect();
      cancelAnimationFrame(refreezing);
      control.destroy();
      removeEventListener("scroll", onPageScroll, { capture: true });
      cancelAnimationFrame(measuring);
      cancelAnimationFrame(scrolling);
    },
  };
}
