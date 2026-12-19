// A table's rows and columns dragged (a table's core: docs/render.md "A table's controls"): a copy of what is held follows
// the pointer along the drag's axis (the ghost), a line or a row's edge says where it lands, which goes by the copy and
// never the pointer (its leading edge past a neighbour's middle: src/shared/drag-place.mjs). `surface` (./controller.mjs
// says what a drawing gives) gives besides its cells: head(c) (a column's header), columnCells(c) (its cells drawn),
// drawnRows() ([{ r, key, node }] in order, r -1 for a row that is no record's: an empty table's), frame() (where the
// line stands), scrollBox(), lead() (where the columns start, px of the window), end() (where the last ends), right()
// (where the table ends, its room past the last column too), frozen(), dragging(on) (a drag begun or over: the drawing's
// own marks). `host`: layer (where the ghost stands), closeMenus(), canReorder(), moveRow(key, to, side), moveColumn(id, at),
// rowMenu(r, anchor); `control` the table's controller (a row's handle pressed picks its row).
import { along, beforeIndex, placeInRow } from "../drag-place.mjs";
import { h } from "./dom.mjs";

const DRAG = 5; // px a press moves before it drags

/**
 * What follows the pointer as a row or a column is dragged: a copy of its cells in sight as they are, with a soft shadow and
 * no frame or handles, moving along the drag's axis alone and never out of the table's sight; in `layer`, taken off as the
 * drag ends. `box` the copy's place, `pointer` where the press was along the axis, `bounds` ({ min, max }) how far it goes.
 */
export function makeGhost(layer, axis, cells, box, pointer, bounds) {
  const el = h("div", { class: "tghost", "data-axis": axis });
  const inner = h("div", { class: "tghost-cells" });
  // The cells of the columns that stay last, drawn on top (as in the table, over what slides under them).
  const ordered = [...cells].sort((a, b) => Number(a.classList.contains("sticky")) - Number(b.classList.contains("sticky")));
  for (const cell of ordered) {
    const r = cell.getBoundingClientRect();
    if (r.right <= box.left || r.left >= box.left + box.width || r.bottom <= box.top || r.top >= box.top + box.height) continue;
    const copy = cell.cloneNode(true);
    copy.classList.remove("cursor", "in-sel", "editing", "moving", "moving-col", "head-edit");
    copy.removeAttribute("data-cell");
    copy.removeAttribute("data-head");
    copy.querySelectorAll(".cell-act, .resizer").forEach((node) => node.remove());
    Object.assign(copy.style, { position: "absolute", left: `${r.left - box.left}px`, top: `${r.top - box.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: "0", zIndex: "auto" });
    inner.append(copy);
  }
  el.append(inner);
  Object.assign(el.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
  layer.append(el);
  return { el, grab: pointer - (axis === "col" ? box.left : box.top), box, bounds, axis };
}

/** The ghost moved with the pointer at `pointer` along its axis, within its bounds. */
export function moveGhost(ghost, pointer) {
  const size = ghost.axis === "col" ? ghost.box.width : ghost.box.height;
  const at = Math.max(ghost.bounds.min, Math.min(pointer - ghost.grab, Math.max(ghost.bounds.min, ghost.bounds.max - size)));
  if (ghost.axis === "col") ghost.el.style.left = `${at}px`;
  else ghost.el.style.top = `${at}px`;
}

// The bottom of the last row drawn (or `or`).
const rowsBottom = (surface, or) => {
  const rows = surface.drawnRows();
  return rows.length ? rows[rows.length - 1].node.getBoundingClientRect().bottom : or;
};
// The column a table keeps first (a database's title): none moves before it, it never moves.
const pinnedOf = (surface) => (surface.column(0)?.type === "title" ? 1 : 0);

/**
 * Row `r`'s handle (`handle`) pressed: dragged, the row moves (where the host says the rows may be reordered); pressed and
 * let go, the row picked and its menu opened.
 */
export function dragRow(event, r, handle, { surface, host, control }) {
  event.preventDefault();
  event.stopPropagation();
  const y0 = event.clientY;
  let moving = false;
  let ghost = null;
  let drop = null;
  const own = surface.drawnRows().find((each) => each.r === r);
  const tr = own?.node;
  const key = own?.key;
  const onMove = (moved) => {
    if (!moving && Math.abs(moved.clientY - y0) < DRAG) return;
    if (!host.canReorder() || !tr) return;
    if (!moving) {
      moving = true;
      host.closeMenus();
      surface.dragging(true);
      // Its ghost: what is in sight of the row, from where the columns start to the frame's right.
      const box = surface.scrollBox().getBoundingClientRect();
      const row = tr.getBoundingClientRect();
      const head = surface.head(0).getBoundingClientRect();
      const start = surface.lead();
      const right = Math.min(box.right, surface.right());
      ghost = makeGhost(host.layer, "row", surface.rowCells(tr), { left: start, top: row.top, width: right - start, height: row.height }, y0, { min: head.bottom, max: Math.min(innerHeight, rowsBottom(surface, row.bottom)) });
      tr.classList.add("moving");
    }
    moveGhost(ghost, moved.clientY);
    const rows = surface.drawnRows().filter((each) => each.r >= 0);
    // Where it lands goes by its copy, as a column's: a row gives way as the copy's leading edge passes its middle.
    const from = rows.findIndex((each) => each.node === tr);
    const copy = ghost.el.getBoundingClientRect();
    const place = from < 0 ? -1 : placeInRow(rows.map((each) => along(each.node.getBoundingClientRect(), "y")), from, { start: copy.top, end: copy.bottom });
    const next = place < 0 ? null : place === from ? { key, side: "before", node: tr } : { key: rows[place].key, side: place < from ? "before" : "after", node: rows[place].node };
    if (drop?.node !== next?.node || drop?.side !== next?.side) {
      drop?.node.classList.remove("drop-before", "drop-after");
      next?.node.classList.add(`drop-${next.side}`);
    }
    drop = next;
  };
  const up = () => {
    removeEventListener("mousemove", onMove);
    removeEventListener("mouseup", up);
    if (!moving) {
      // A click on the handle picks the row, its cells lit across (no cell framed), and opens its menu.
      control.pickRow(r);
      host.rowMenu(r, handle);
      return;
    }
    ghost?.el.remove();
    tr.classList.remove("moving");
    drop?.node.classList.remove("drop-before", "drop-after");
    surface.dragging(false);
    if (drop && drop.key !== key) host.moveRow(key, drop.key, drop.side);
  };
  addEventListener("mousemove", onMove);
  addEventListener("mouseup", up);
}

/**
 * Column `c`'s header (`th`) pressed: dragged, the column moves (never before the one the table keeps first, a column that
 * scrolls never among the frozen ones); pressed and let go where it was, `click()` (its menu).
 */
export function dragColumn(event, c, th, { surface, host, click }) {
  const x0 = event.clientX;
  let moving = false;
  let ghost = null;
  let target = -1;
  const pinned = pinnedOf(surface);
  let lowest = pinned; // the first place it may land: past the one kept first, and past the frozen ones for one that scrolls
  const heads = () => {
    const all = [];
    for (let at = 0; at < surface.size().columns; at++) all.push(surface.head(at));
    return all;
  };
  const line = h("div", { class: "col-drop" });
  const onMove = (moved) => {
    if (!moving && Math.abs(moved.clientX - x0) < DRAG) return;
    if (c < pinned) return;
    const frozen = surface.frozen();
    if (!moving) {
      moving = true;
      host.closeMenus();
      surface.dragging(true);
      // Its ghost: the column's cells in sight, from its header to the bottom of the window.
      const box = surface.scrollBox().getBoundingClientRect();
      const head = th.getBoundingClientRect();
      const cells = [th, ...surface.columnCells(c)];
      const bottom = Math.min(innerHeight - 4, rowsBottom(surface, head.bottom));
      // Never before the column kept first, nor over the room left of the columns; a column that scrolls never into the
      // frozen ones (they stay the columns they are), a frozen one among them and past them.
      lowest = Math.max(pinned, c < frozen ? pinned : frozen);
      const stop = c < frozen ? pinned - 1 : Math.max(frozen, pinned) - 1;
      const least = Math.max(surface.lead(), stop >= 0 ? heads()[stop].getBoundingClientRect().right : -Infinity);
      ghost = makeGhost(host.layer, "col", cells, { left: head.left, top: head.top, width: head.width, height: bottom - head.top }, x0, { min: least, max: Math.min(box.right, surface.end()) });
      th.classList.add("moving");
      for (const td of surface.columnCells(c)) td.classList.add("moving-col");
      surface.frame().append(line);
    }
    moveGhost(ghost, moved.clientX);
    const all = heads();
    // Where it lands goes by its copy: a column gives way as the copy's leading edge passes its middle. Among the columns
    // as they show: the frozen ones where they stay, and those that scroll but the ones under them (scrolled out of sight
    // there: a column dropped right of the frozen ones goes before the first that shows, where it was let go).
    const stay = frozen ? all[frozen - 1].getBoundingClientRect().right : surface.lead();
    const seen = all.map((each, at) => ({ at, box: each.getBoundingClientRect() })).filter((each) => each.at < frozen || each.box.right > stay + 1);
    const from = seen.findIndex((each) => all[each.at] === th);
    const copy = ghost.el.getBoundingClientRect();
    const before = from < 0 ? -1 : beforeIndex(from, placeInRow(seen.map((each) => along(each.box, "x")), from, { start: copy.left, end: copy.right }));
    // Its own place (before it or the one after it as they show): where it is, whatever lies under the frozen ones between.
    const own = before < 0 || before === from || before === from + 1;
    target = Math.max(lowest, own ? all.indexOf(th) : before < seen.length ? seen[before].at : seen[seen.length - 1].at + 1);
    // Where it lands: placed by the frame (no scroll moves it), at the right of the columns that stay where they cover it.
    const frame = surface.frame().getBoundingClientRect();
    const x = all[target] ? all[target].getBoundingClientRect().left : all[all.length - 1].getBoundingClientRect().right;
    const top = all[0].getBoundingClientRect().top - frame.top;
    const wrap = surface.scrollBox();
    Object.assign(line.style, { left: `${(target < frozen ? x : Math.max(x, stay)) - frame.left}px`, top: `${top}px`, height: `${wrap.offsetTop + wrap.clientHeight - top}px` });
  };
  const up = () => {
    removeEventListener("mousemove", onMove);
    removeEventListener("mouseup", up);
    if (!moving) return void click();
    ghost?.el.remove();
    line.remove();
    th.classList.remove("moving");
    for (const td of surface.frame().querySelectorAll(".moving-col")) td.classList.remove("moving-col");
    surface.dragging(false);
    const id = surface.column(c)?.id;
    if (surface.column(target)?.id === id || surface.column(target - 1)?.id === id) return;
    host.moveColumn(id, target);
  };
  addEventListener("mousemove", onMove);
  addEventListener("mouseup", up);
}
