import { t } from "../../../shared/i18n/index.mjs";
import { isMany } from "../../../shared/grid/select.mjs";
import { createScroller } from "../data-view/scroller.mjs";
import { groundNode, inkColour, saidOf } from "./colours.mjs";
import { createNumberFit } from "./fit.mjs";
import { SHOWN_MOST, heldBy, lettersOf, linesShown, mergeAt, placeAtX } from "./map.mjs";
import { HEAD, LINE, ROW } from "./style.mjs";

// An Excel workbook's sheet drawn (docs/folders.md "Excel workbooks"; index.mjs gives what it draws): one scroller both ways (the
// data viewer's scroller.mjs for the rows, the native scroll across), a stage standing still over a spacer as large as the sheet, and
// in it eight panes, each clipping its own part: the column letters and the row numbers, the cells, each of them twice where the file
// freezes rows or columns (those stand still, the others pass under them, Excel's frozen pane; its edges one line each, over the
// cells' own there: the last frozen row's and column's lines left out under it, edge-b and edge-r). Only what is in view is drawn: the
// rows the scroller says, the columns of the view and 480 px more each side (OVERDRAW: a sideways scroll within them moves the layers
// alone, nothing drawn again). On the cells, in this order: the grounds the file gives them (./colours.mjs: a run of cells on one colour
// one box, a merged area its own), the find's hits (a pale yellow, the one gone to darker; on a ground a frame of it), the cells (their
// shown text, as the server formatted it), each merged area as one cell over the cells it covers (none of those drawn), the selection
// (a pale blue over a range, merged areas grown into it, and the frame of the cell the keys are at: a merged area's whole). A
// cell's words of more lines than its height holds show those that fit whole as its file aligns it down (map.mjs linesShown: the
// bottom's last ones, Excel's default; the top's first ones; the center's middle ones), each a row's own room (INSET) from its
// top and bottom, marked `data-more` (the card has them all); a cell its file does not wrap shows its line breaks' lines joined
// on one line, as Excel does, marked so too; one line in a row stands where any row's does, whatever the file's vertical alignment
// (the row's height is Gallery's, the same for every row), and in a merged area, taller, at its top, middle or bottom as the
// file says, a row's own room from the edge. The empty cells the view's edges cut (past `reach`) are `sv-out`: the pointer
// over them no cell's (they are never gone to).
// The places (rows and columns as shown) are the controls' too: `surface` is what the table's core (src/shared/grid/controller.mjs)
// asks of it, worked out from the geometry (a row not read yet is a place too).
//
// `model` gives: geometry() (index.mjs's: { list, lefts, widths, total, content, num, fr, fc, fw, fh, rows, shownRows, extentRows,
// trim, reach }), cellOf(d,
// col) (a row's cell as the window sent it, or null), groundOf(d, col) (what it stands on, six hex digits or null), rowNumber(d) (the sheet's own row of place `d`, or null not read yet), places()
// (the merged areas as places: map.mjs mergePlaces), hits() ({ has(key "d:p"), now: key or null }), selection(), gen() (what is drawn
// changed: a window came, the hits), frames() (the cells an open formula says: [{ area, tone }], ./formula.mjs), asked(rows, places) (the windows of what is in view: [[d0, d1]…] and [p0, p1]), empty (the
// sentence over the grid of a sheet with no cells, kept on the stage), under() (px of the view's bottom kept for the sideways
// scrollbar while it stands, index.mjs's railRoom: the panes stop short of it, the last row scrolled up over it), grip(p) (the edge its
// width is drawn by, on the letter of place `p`, or null: ./widths.mjs).

/** px drawn past each side of the view across: a sideways scroll within it draws nothing again. */
export const OVERDRAW = 480;

/** px between one line and its row's top and bottom (a row's inner height, its line under it left out, less a line, halved). */
export const INSET = (ROW - 1 - LINE) / 2;

const PANES = ["hf", "hs", "nf", "ns", "ff", "fs", "sf", "ss"];

export function createSheetGrid({ scroll, stage, spacer, model }) {
  const fit = createNumberFit(scroll);
  const panes = {};
  for (const name of PANES) {
    const pane = document.createElement("div");
    pane.className = `sv-pane sv-p-${name}`;
    const layer = document.createElement("div");
    layer.className = "sv-layer";
    pane.append(layer);
    panes[name] = { pane, layer, sel: [] };
  }
  const corner = document.createElement("div");
  corner.className = "sv-corner";
  const freezeV = document.createElement("div");
  freezeV.className = "sv-freeze sv-freeze-v";
  const freezeH = document.createElement("div");
  freezeH.className = "sv-freeze sv-freeze-h";
  // The row numbers' column behind what scrolls, down to the tabs: it shows beside the sideways scrollbar, whose band the panes stop over.
  const numEnd = document.createElement("div");
  numEnd.className = "sv-numend";
  scroll.before(numEnd);
  stage.replaceChildren(...PANES.map((name) => panes[name].pane), corner, freezeV, freezeH, model.empty);

  let last = null; // what was drawn: { first, last, at, gen, x0, x1, geo }
  let coloured = false; // whether a cell drawn stands on a ground: a range has a line round it then
  let heads = []; // [{ node, kind: "col" | "row", at }] the letters and numbers drawn (lit where the selection is)
  const scroller = createScroller(scroll, { rowHeight: ROW, head: HEAD, draw });

  const geo = () => model.geometry();
  // The view's height the cells have: the scroller's less the sideways scrollbar's band while it stands.
  const tall = () => Math.max(0, scroll.clientHeight - (model.under?.() ?? 0));
  const room = (g = geo()) => ({ width: Math.max(0, scroll.clientWidth - g.num - g.fw), height: Math.max(0, tall() - HEAD - g.fh) });

  /** The sheet laid out again (its columns, its frozen pane, its rows): the scroll's size and the scroller's rows. */
  function layout() {
    const g = geo();
    // How far it scrolls: down the sheet's own rows (the empty ones under them drawn to the view's bottom edge, never scrolled to:
    // the scroller's foot `trim`, ≤ 0), across its own columns, at least the view (its width read once the rows are set: a
    // scrollbar down the right come or gone with them).
    // (The stage as wide as the view now too: drawn later, its old width held the scroll wider and the rail on.)
    scroller.set({ count: Math.max(0, g.rows - g.fr), head: HEAD + g.fh, under: model.under?.() ?? 0, foot: g.trim ?? 0 });
    stage.style.width = `${scroll.clientWidth}px`;
    spacer.style.width = `${Math.max(g.num + (g.content ?? g.total), scroll.clientWidth)}px`;
    last = null;
    scroller.redraw();
  }

  // ---------- where a place stands ----------
  // A row's top within its pane: a frozen one's from the pane's top, another's as the scroller has it.
  const yOf = (d, g, frozen) => (frozen ? d * ROW : (d - g.fr) * ROW - scroller.at);
  // A column's left within its pane's layer (a layer of columns that scroll is moved by the scroll across: translateX).
  const xOf = (p, g, frozen) => (frozen ? g.lefts[p] : g.lefts[p] - g.fw);

  function placePanes(g) {
    const width = scroll.clientWidth;
    const height = tall();
    const across = Math.max(0, width - g.num - g.fw);
    const down = Math.max(0, height - HEAD - g.fh);
    const box = (name, left, top, w, h) => {
      const { pane } = panes[name];
      pane.style.cssText = `left:${left}px;top:${top}px;width:${w}px;height:${h}px`;
      pane.hidden = !w || !h;
    };
    box("hf", g.num, 0, g.fw, HEAD);
    box("hs", g.num + g.fw, 0, across, HEAD);
    box("nf", 0, HEAD, g.num, g.fh);
    box("ns", 0, HEAD + g.fh, g.num, down);
    box("ff", g.num, HEAD, g.fw, g.fh);
    box("fs", g.num + g.fw, HEAD, across, g.fh);
    box("sf", g.num, HEAD + g.fh, g.fw, down);
    box("ss", g.num + g.fw, HEAD + g.fh, across, down);
    corner.style.cssText = `width:${g.num}px;height:${HEAD}px`;
    numEnd.style.width = `${g.num}px`;
    freezeV.hidden = !g.fc;
    freezeV.style.cssText = `left:${g.num + g.fw - 1}px;top:0;height:${height}px`;
    freezeH.hidden = !g.fr;
    freezeH.style.cssText = `top:${HEAD + g.fh - 1}px;left:0;width:${width}px`;
  }
  function slide() {
    const x = -scroll.scrollLeft;
    for (const name of ["hs", "fs", "ss"]) panes[name].layer.style.transform = `translateX(${x}px)`;
  }

  // ---------- drawing ----------
  function cellNode(cell, at, top, left, width, height = ROW, ground = null) {
    const node = document.createElement("div");
    node.className = "sv-cell";
    node.dataset.at = at; // its place ("row:column", as shown): a merged area's its first cell's
    node.style.cssText = `top:${top}px;left:${left}px;width:${width}px;height:${height}px`;
    if (!cell) return node;
    node.classList.add(`al-${cell.a ?? "left"}`, `y-${cell.y}`);
    if (cell.b) node.classList.add("b");
    if (cell.i) node.classList.add("i");
    if (cell.s) node.classList.add(`s-${cell.s}`);
    const ink = inkColour(ground, cell.k ?? null, saidOf(cell));
    if (ink) node.style.color = ink;
    const span = document.createElement("span");
    // A formula the file keeps no result of: a gray mark, never 0 nor blank as if empty (its card says why).
    const said = cell.s === "uncalculated" ? t("未计算") : cell.t;
    // A number (a date's kind too) that does not fit: `####`, its first digits alone being another number.
    const fits = !cell.s && cell.y === "number" && cell.t ? fit(cell.t, width, Boolean(cell.b)) : null;
    const words = fits?.words ?? said;
    if (fits?.tight) node.classList.add("tight");
    if (fits?.hashed) node.dataset.hashed = "1";
    if (height > ROW || words.includes("\n")) {
      // Its lines as many as fit whole with a row's own room (INSET) from its top and its bottom, where its file aligns them down
      // (one line in a row in the middle as any row's; the bottom's last line on the line of a one-line cell's beside it, the room
      // never squeezed to fit one more: sheet-bits' check of 2026-12-17); a cell its file does not wrap (no `w`) its line breaks
      // left out, its words on one line as Excel shows them (before that check its last line alone showed: an address of two
      // lines only its second).
      const inner = height - 1;
      const down = cell.v === "center" ? "center" : cell.v ? "top" : "bottom";
      const shown = linesShown(words, { height: inner - 2 * INSET, line: LINE, valign: cell.v ?? "bottom", wrap: Boolean(cell.w), partial: words.length >= SHOWN_MOST });
      const lines = shown.text.split("\n").length;
      const room = Math.max(0, Math.min(INSET, (inner - lines * LINE) / 2));
      node.classList.add(`v-${down}`);
      if (down !== "center") node.style.setProperty(down === "top" ? "padding-top" : "padding-bottom", `${room}px`);
      if (shown.more) node.dataset.more = "1";
      span.textContent = shown.text;
    } else span.textContent = words;
    node.append(span);
    return node;
  }
  function draw(view) {
    const g = geo();
    const width = scroll.clientWidth;
    stage.style.width = `${width}px`;
    const across = Math.max(0, width - g.num - g.fw);
    const left = scroll.scrollLeft;
    const gen = model.gen();
    // A sideways scroll within what was drawn: the layers moved, nothing drawn again.
    // (The windows of what shows asked for again all the same: one asked while the sheet was being read is asked anew.)
    if (last && last.geo === g && last.gen === gen && last.first === view.first && last.last === view.last && last.at === view.at && left >= last.x0 && left + across <= last.x1) {
      slide();
      model.asked(last.wanted, last.cols);
      return;
    }
    placePanes(g);
    const n = g.list.length;
    // The columns that scroll drawn: those of the view and OVERDRAW each side.
    const x0 = Math.max(0, left - OVERDRAW);
    const x1 = left + across + OVERDRAW;
    const p0 = n > g.fc ? placeAtX(g.lefts, g.widths, g.fw + x0, g.fc, n - 1) : n;
    let p1 = p0;
    while (p1 + 1 < n && g.lefts[p1 + 1] - g.fw < x1) p1++;
    const frozenRows = [0, g.fr - 1];
    const scrolledRows = view.last >= view.first ? [g.fr + view.first, g.fr + view.last] : [g.fr, g.fr - 1];
    const frozenCols = [0, g.fc - 1];
    const scrolledCols = p0 < n ? [p0, p1] : [p0, p0 - 1];
    const places = model.places();
    const hits = model.hits();
    const sheetCols = g.list;
    const out = reach(g);
    // The cells a merged area covers (none drawn: the area is drawn as one over them).
    const covered = new Set();
    const inRange = (place, rows, cols) => place.bottom >= rows[0] && place.top <= rows[1] && place.right >= cols[0] && place.left <= cols[1];
    for (const place of places) {
      for (const rows of [frozenRows, scrolledRows]) {
        for (const cols of [frozenCols, scrolledCols]) {
          if (!inRange(place, rows, cols)) continue;
          for (let d = Math.max(place.top, rows[0]); d <= Math.min(place.bottom, rows[1]); d++) for (let p = Math.max(place.left, cols[0]); p <= Math.min(place.right, cols[1]); p++) covered.add(`${d}:${p}`);
        }
      }
    }
    // A frozen cell (or merged area: its last row and column) at the frozen pane's edge: its own line there left to the edge's.
    const edged = (node, top, left, bottom, right, rowsFrozen, colsFrozen) => {
      if (colsFrozen && g.fc && left <= g.fc - 1 && right >= g.fc - 1) node.classList.add("edge-r");
      if (rowsFrozen && g.fr && top <= g.fr - 1 && bottom >= g.fr - 1) node.classList.add("edge-b");
    };
    coloured = false;
    const pane = (name, rows, cols, rowsFrozen, colsFrozen) => {
      const nodes = [];
      const marks = [];
      const grounds = [];
      for (let d = rows[0]; d <= rows[1]; d++) {
        const top = yOf(d, g, rowsFrozen);
        let run = null; // the cells side by side on one ground: { ground, left, width }
        for (let p = cols[0]; p <= cols[1]; p++) {
          const key = `${d}:${p}`;
          const ground = covered.has(key) ? null : model.groundOf(d, sheetCols[p]);
          if (run && ground === run.ground) run.width += g.widths[p];
          else {
            if (run) grounds.push(groundNode({ top, height: ROW, ...run }, run.ground));
            run = ground ? { ground, left: xOf(p, g, colsFrozen), width: g.widths[p] } : null;
          }
          if (hits.has(key)) {
            const place = mergeAt(places, d, p);
            const box = place ? boxOf(place, g, rowsFrozen, colsFrozen) : { top, left: xOf(p, g, colsFrozen), width: g.widths[p], height: ROW };
            const hit = document.createElement("div");
            hit.className = `sv-hit${hits.now === key ? " now" : ""}${place?.ground || ground ? " over" : ""}`;
            hit.style.cssText = `top:${box.top}px;left:${box.left}px;width:${box.width}px;height:${box.height}px`;
            marks.push(hit);
          }
          if (covered.has(key)) continue;
          const node = cellNode(model.cellOf(d, sheetCols[p]), key, top, xOf(p, g, colsFrozen), g.widths[p], ROW, ground);
          if (d >= out.rows || p >= out.columns) node.classList.add("sv-out"); // the empty one the view's edge cuts: never gone to
          edged(node, d, p, d, p, rowsFrozen, colsFrozen);
          nodes.push(node);
        }
        if (run) grounds.push(groundNode({ top, height: ROW, ...run }, run.ground));
      }
      for (const place of places) {
        if (!inRange(place, rows, cols)) continue;
        const box = boxOf(place, g, rowsFrozen, colsFrozen);
        if (place.ground) grounds.push(groundNode(box, place.ground));
        const node = cellNode(place.cell, `${place.top}:${place.left}`, box.top, box.left, box.width, box.height, place.ground);
        node.classList.add("sv-merge");
        edged(node, place.top, place.left, place.bottom, place.right, rowsFrozen, colsFrozen);
        nodes.push(node);
      }
      coloured ||= grounds.length > 0;
      const layer = panes[name].layer;
      panes[name].sel = [];
      layer.replaceChildren(...grounds, ...marks, ...nodes);
    };
    pane("ff", frozenRows, frozenCols, true, true);
    pane("fs", frozenRows, scrolledCols, true, false);
    pane("sf", scrolledRows, frozenCols, false, true);
    pane("ss", scrolledRows, scrolledCols, false, false);
    // The letters and the numbers.
    heads = [];
    const letters = (name, cols, frozen) => {
      const nodes = [];
      for (let p = cols[0]; p <= cols[1]; p++) {
        const node = document.createElement("div");
        node.className = "sv-col";
        node.textContent = lettersOf(sheetCols[p]);
        node.dataset.p = String(p);
        node.style.cssText = `left:${xOf(p, g, frozen)}px;width:${g.widths[p]}px`;
        if (frozen && p === g.fc - 1) node.classList.add("edge-r");
        // Hidden columns before it: its line at their place darker, one line (1 px, over the line before it: its left a pixel
        // over, its width a pixel more), its tip how many.
        if (p > 0 && sheetCols[p] - sheetCols[p - 1] > 1) {
          node.classList.add("after-hidden");
          node.style.cssText = `left:${xOf(p, g, frozen) - 1}px;width:${g.widths[p] + 1}px`;
          node.title = t("左边隐藏了 {0} 列", sheetCols[p] - sheetCols[p - 1] - 1);
        }
        const grip = model.grip?.(p);
        if (grip) node.append(grip);
        heads.push({ node, kind: "col", at: p });
        nodes.push(node);
      }
      panes[name].layer.replaceChildren(...nodes);
    };
    letters("hf", frozenCols, true);
    letters("hs", scrolledCols, false);
    const numbers = (name, rows, frozen) => {
      const nodes = [];
      for (let d = rows[0]; d <= rows[1]; d++) {
        const number = model.rowNumber(d);
        const node = document.createElement("div");
        node.className = "sv-rownum";
        node.textContent = number === null ? "" : String(number + 1);
        node.dataset.d = String(d);
        node.style.cssText = `top:${yOf(d, g, frozen)}px;width:${g.num}px`;
        if (frozen && d === g.fr - 1) node.classList.add("edge-b");
        // Hidden rows before it (the numbers skip): the line over it darker, one line as the columns' (its top a pixel up, its
        // height a pixel more: over the line of the number before it, never a second line under that one), its tip how many.
        if (d > 0 && number !== null) {
          const before = model.rowNumber(d - 1);
          if (before !== null && number - before > 1) {
            node.classList.add("after-hidden");
            node.style.cssText = `top:${yOf(d, g, frozen) - 1}px;width:${g.num}px;height:${ROW + 1}px`;
            node.title = t("上面隐藏了 {0} 行", number - before - 1);
          }
        }
        heads.push({ node, kind: "row", at: d });
        nodes.push(node);
      }
      panes[name].layer.replaceChildren(...nodes);
    };
    numbers("nf", frozenRows, true);
    numbers("ns", scrolledRows, false);
    slide();
    // The windows of what shows (the frozen rows and columns with them).
    const wanted = [];
    if (g.fr) wanted.push([0, Math.min(g.fr, g.shownRows) - 1]);
    if (scrolledRows[1] >= scrolledRows[0]) wanted.push([scrolledRows[0], Math.min(scrolledRows[1], g.shownRows - 1)]);
    const cols = [];
    if (g.fc) cols.push(frozenCols);
    if (scrolledCols[1] >= scrolledCols[0]) cols.push(scrolledCols);
    last = { geo: g, gen, first: view.first, last: view.last, at: view.at, x0, x1, wanted: wanted.filter(([a, b]) => b >= a), cols };
    paintSelection();
    model.asked(last.wanted, cols);
  }
  // The box of merged area (or area: { top, bottom, left, right }) `place` in a pane (its own coordinates; parts out of the pane
  // clipped by it), held within a little past the pane's height (an area of a million rows is no element of 26 million px).
  function boxOf(place, g, rowsFrozen, colsFrozen) {
    const top = yOf(place.top, g, rowsFrozen);
    const bottom = yOf(place.bottom, g, rowsFrozen) + ROW;
    const left = xOf(place.left, g, colsFrozen);
    const right = xOf(place.right, g, colsFrozen) + g.widths[place.right];
    const most = tall() + ROW * 2;
    const clippedTop = Math.max(top, -ROW * 2);
    const clippedBottom = Math.min(bottom, most);
    return { top: clippedTop, left, width: right - left, height: Math.max(0, clippedBottom - clippedTop) };
  }

  // ---------- the selection ----------
  /** The selection drawn as it is now (the cells left as they are): a range lit, the cell the keys are at framed, their letters and numbers lit. */
  function paintSelection() {
    const g = geo();
    for (const name of ["ff", "fs", "sf", "ss"]) {
      for (const node of panes[name].sel) node.remove();
      panes[name].sel = [];
    }
    const sel = model.selection();
    const places = model.places();
    const area = heldBy(sel, places, { rows: g.rows, columns: g.list.length });
    for (const head of heads) head.node.classList.toggle("on", Boolean(area) && (head.kind === "col" ? head.at >= area.left && head.at <= area.right : head.at >= area.top && head.at <= area.bottom));
    if (!sel || !area || !last) return;
    const cursor = mergeAt(places, sel.r1, sel.c1) ?? { top: sel.r1, bottom: sel.r1, left: sel.c1, right: sel.c1 };
    const many = Boolean(sel.row) || isMany(area);
    const frames = model.frames?.() ?? [];
    const parts = [
      ["ff", true, true],
      ["fs", true, false],
      ["sf", false, true],
      ["ss", false, false],
    ];
    for (const [name, rowsFrozen, colsFrozen] of parts) {
      const clip = (box) => {
        const top = rowsFrozen ? box.top : Math.max(box.top, g.fr);
        const bottom = rowsFrozen ? Math.min(box.bottom, g.fr - 1) : box.bottom;
        const leftAt = colsFrozen ? box.left : Math.max(box.left, g.fc);
        const rightAt = colsFrozen ? Math.min(box.right, g.fc - 1) : box.right;
        return top > bottom || leftAt > rightAt ? null : { top, bottom, left: leftAt, right: rightAt };
      };
      const add = (box, className) => {
        if (!box) return;
        const at = boxOf(box, g, rowsFrozen, colsFrozen);
        if (!at.height || !at.width) return;
        const node = document.createElement("div");
        node.className = className;
        node.style.cssText = `top:${at.top}px;left:${at.left}px;width:${at.width}px;height:${at.height}px`;
        panes[name].layer.append(node);
        panes[name].sel.push(node);
      };
      // A box's own edges where it is clipped by the frozen line: the frame's line there left out (it goes on in the next pane).
      const frame = (whole, className) => {
        const framed = clip(whole);
        if (framed) add(framed, `${className}${["top", "bottom", "left", "right"].filter((edge) => framed[edge] !== whole[edge]).map((edge) => ` open-${edge}`).join("")}`);
      };
      if (many) frame(area, `sv-sel${coloured ? " over" : ""}`);
      // (the cells an open formula says, each in its colour: ./formula.mjs)
      for (const { area: said, tone } of frames) frame(said, `sv-ref sv-tone-${tone}`);
      frame(cursor, "sv-cursor");
    }
  }

  /**
   * The window's box of what the selection draws (`kind` "cursor": the frame of the cell the keys are at; "range": a range's pale
   * blue), each part cut by its pane (a part out of the view's none), the parts joined; null where none of it shows.
   */
  function selectionBox(kind) {
    const which = kind === "cursor" ? "sv-cursor" : "sv-sel";
    let box = null;
    for (const name of ["ff", "fs", "sf", "ss"]) {
      const { pane, sel } = panes[name];
      if (pane.hidden || !sel.length) continue;
      const clip = pane.getBoundingClientRect();
      for (const node of sel) {
        if (!node.classList.contains(which)) continue;
        const at = node.getBoundingClientRect();
        const left = Math.max(at.left, clip.left);
        const right = Math.min(at.right, clip.right);
        const top = Math.max(at.top, clip.top);
        const bottom = Math.min(at.bottom, clip.bottom);
        if (right - left < 1 || bottom - top < 1) continue;
        box = box ? { left: Math.min(box.left, left), top: Math.min(box.top, top), right: Math.max(box.right, right), bottom: Math.max(box.bottom, bottom) } : { left, top, right, bottom };
      }
    }
    return box;
  }

  // ---------- the controls' surface (the table's core asks it: src/shared/grid/controller.mjs) ----------
  const inside = () => {
    const box = scroll.getBoundingClientRect();
    return { left: box.left + scroll.clientLeft, top: box.top + scroll.clientTop, width: scroll.clientWidth, height: scroll.clientHeight };
  };
  /** The row (place) at `y` of the window, read or not, -1 off the rows. */
  function rowAtY(y) {
    const g = geo();
    const down = y - inside().top - HEAD;
    if (down < 0) return -1;
    if (down < g.fh) return Math.floor(down / ROW);
    const along = down - g.fh + scroller.at;
    if (along >= (g.rows - g.fr) * ROW) return -1;
    return g.fr + scroller.rowAt(along);
  }
  /** The column (place) at `x` of the window, -1 off the columns. */
  function columnAtX(x) {
    const g = geo();
    const n = g.list.length;
    const across = x - inside().left - g.num;
    if (across < 0 || !n) return -1;
    if (across < g.fw) return placeAtX(g.lefts, g.widths, across, 0, g.fc - 1);
    const along = across + scroll.scrollLeft;
    if (along >= g.total || g.fc >= n) return -1;
    return placeAtX(g.lefts, g.widths, along, g.fc, n - 1);
  }
  /** Column `p` brought into view past the frozen ones (the least scroll across that does it). */
  function revealColumn(p) {
    const g = geo();
    if (p < g.fc || p >= g.list.length) return;
    const left = g.lefts[p] - g.fw;
    const right = left + g.widths[p];
    const across = room(g).width;
    if (scroll.scrollLeft > left) scroll.scrollLeft = left;
    else if (scroll.scrollLeft + across < right) scroll.scrollLeft = Math.min(left, right - across);
  }
  // The places the keys and the pointer go to (index.mjs `reach`): the sheet's own and the empty ones the view shows whole; the
  // one its edge cuts is drawn and never gone to (nothing scrolls to show more of it: a cell framed there showed a sliver).
  const reach = (g = geo()) => g.reach ?? { rows: g.rows, columns: g.list.length };
  /**
   * Where the cell at place `r`, `c` (a merged area's whole) stands in the window, drawn or not: { left, top, right, bottom, width,
   * height, clip (its pane's box: the frozen part's, or what scrolls) }; null where there is no such place.
   */
  function placeBox(r, c) {
    const g = geo();
    const place = mergeAt(model.places(), r, c) ?? { top: r, bottom: r, left: c, right: c };
    if (place.right >= g.list.length || place.bottom >= g.rows) return null;
    const box = inside();
    const [still, stands] = [place.top < g.fr, place.left < g.fc];
    const top = box.top + HEAD + (still ? place.top * ROW : g.fh + (place.top - g.fr) * ROW - scroller.at);
    const left = box.left + g.num + g.lefts[place.left] - (stands ? 0 : scroll.scrollLeft);
    const width = g.lefts[place.right] + g.widths[place.right] - g.lefts[place.left];
    const height = (place.bottom - place.top + 1) * ROW;
    return {
      left, top, width, height, right: left + width, bottom: top + height,
      clip: { left: box.left + g.num + (stands ? 0 : g.fw), top: box.top + HEAD + (still ? 0 : g.fh), right: box.left + box.width, bottom: box.top + tall() },
    };
  }
  const surface = {
    size: () => reach(),
    column: () => ({ id: "cell", name: "", type: "text" }),
    // Its box alone: where the table's own field stands (an input method's window opens there), the cell drawn or not.
    cell(r, c) {
      const box = placeBox(r, c);
      return box ? { getBoundingClientRect: () => box } : null;
    },
    at(x, y) {
      const r = rowAtY(y);
      const c = r < 0 ? -1 : columnAtX(x);
      const { rows, columns } = reach();
      return r < 0 || c < 0 || r >= rows || c >= columns ? null : { r, c };
    },
    rowAt: (y) => {
      const r = rowAtY(y);
      return r < reach().rows ? r : -1;
    },
    reveal(r, c) {
      const g = geo();
      if (r >= g.fr) scroller.reveal(r - g.fr);
      revealColumn(c);
    },
    paint: () => paintSelection(),
    ready: () => true,
    waiting: () => false,
    wait: () => false,
  };

  return {
    scroller,
    surface,
    layout,
    paintSelection,
    selectionBox,
    placeBox,
    /** The rows and columns in view as they were last asked for ({ rows: [[d0, d1]…], cols: [[p0, p1]…] }), or null. */
    wanted: () => (last ? { rows: last.wanted, cols: last.cols } : null),
    revealColumn,
    /** Drawn again on the next frame (whatever changed: the gen says what to draw anew). */
    redraw: () => scroller.redraw(),
    /** The rows of a screen, less one (the one the eye kept), at least one. */
    pageRows: () => Math.max(1, Math.floor(room().height / ROW) - 1),
    /** The view's room for the cells that scroll ({ width, height }: px). */
    room,
    /** The view's height the cells have (the sideways scrollbar's band left out). */
    viewHeight: tall,
    /** Where place `d`'s row stands in the rows that scroll (px down them), for keeping it in view. */
    rowAtY,
    columnAtX,
    /** px of words in a cell of the grid (`bold`). */
    widthOf: fit.widthOf,
  };
}
