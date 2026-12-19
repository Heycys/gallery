// A row or a column put in where the pointer says (a table's core: docs/render.md "A table's controls"). With the pointer on
// the header row (or a little above it), a dot at the top of the column edge nearest it; in the room left of the columns, a
// dot at the left of the row edge nearest it; on the dot a +, a line along the edge saying where, a press putting the row or
// the column in (a column's kind chosen first, the + and its line staying meanwhile). It hears the pointer itself: the table
// is not drawn again for it. And a new column's menu (the header's + past the last, a column menu's 在左侧插入 and 在右侧插入).
// `surface` (./drag.mjs lists what it gives) besides: busy() (no dot now: a drag, a cell edited); `host`: the table's (its
// column menus' host: ./column-menu.mjs) and editable(), closeMenus(), insertRow(key, side), hiddenColumns() (those a new
// column's menu offers again first); `openMenu(id)` a column's menu opened (a new formula's, its formula's editor).
import { h } from "./dom.mjs";
import { icon } from "./icons.mjs";
import { newPropMenu } from "./column-menu.mjs";
import { say } from "./words.mjs";

/** The + points of a table drawn by `surface`; returns { hide(), newColumn(anchor, at, button), destroy() }. */
export function createInsertTools({ surface, host, openMenu }) {
  const frame = surface.frame();
  let points = [];
  let pointsKey = "";
  let held = null; // a column's + pressed: it and its line stay while the new column's kind is chosen
  let atEnd = null; // { button, menu }: the end's + pressed, its new column's menu open

  const onPointer = (event) => {
    if (held) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest(".edge-plus")) return;
    // No dot while the pointer is on a header's button (its kind, its arrow, the end's +): two things never crowd one place.
    const onButton = target?.closest(".th-sort-btn, .th-type:not(.fixed), .fill-add");
    if (onButton || event.buttons || !host.editable() || surface.busy()) return hide();
    show(pointsAt(event.clientX, event.clientY));
  };
  frame.addEventListener("mousemove", onPointer);
  frame.addEventListener("mouseleave", () => hide());
  surface.scrollBox().addEventListener("scroll", () => hide(), { passive: true });

  function pointsAt(x, y) {
    const box = frame.getBoundingClientRect();
    const view = surface.scrollBox().getBoundingClientRect();
    const columns = surface.size().columns;
    if (!columns) return [];
    const edgeOf = (c) => surface.columnBox(c).right;
    const head = surface.columnBox(0); // the header of the first column (its top and bottom the header row's)
    const start = surface.lead(); // where the columns start: past the room at their left, which stays
    const right = Math.min(view.right, surface.right());
    const rows = surface.drawnRows();
    // (No lower than what scrolls shows: over the whole page the rows go on under the window's bottom.)
    // (What it shows ends at its clientHeight: a scroller whose sideways bar lies under its clip reaches past it, shared/scrollbar/sideways.mjs.)
    const shown = surface.scrollBox();
    const bottom = Math.min(rows.length ? rows[rows.length - 1].node.getBoundingClientRect().bottom : head.bottom, Math.max(head.bottom, view.top + shown.clientTop + shown.clientHeight));
    const frozen = surface.frozen();
    const stay = frozen ? edgeOf(frozen - 1) : start; // the right of the columns that stay
    // A column: the pointer on the header row (or 14px above it), one dot at the top of the column edge within 20px.
    if (y >= head.top - 14 && y <= head.bottom && x >= start - 4 && x <= right + 10) {
      let best = null;
      let nearest = 20;
      for (let b = 1; b <= columns; b++) {
        const edge = edgeOf(b - 1);
        // Between two frozen columns, always; the last frozen one's right edge only while nothing scrolls sideways (else
        // another column than the one after it stands there); none covered by the columns that stay or out of sight.
        if (b < frozen ? false : b === frozen ? surface.scrollBox().scrollLeft >= 1 : edge < stay + 1 || edge > view.right + 1) continue;
        // The last edge from the column's side alone: the end past it has a + of its own.
        if (b === columns && x > edge + 3) continue;
        const distance = Math.abs(x - edge);
        if (distance <= nearest) { nearest = distance; best = { b, edge }; }
      }
      if (!best) return [];
      return [{ key: `c${best.b}`, axis: "col", after: surface.column(best.b - 1).id, x: best.edge - box.left, y: head.top - box.top, line: { x: best.edge - box.left - 1, y: head.top - box.top, w: 2, h: bottom - head.top } }];
    }
    // A row: the pointer in the room at the left, one dot at the left of the row edge within 10px.
    if (x >= box.left && x <= start + 10 && y > head.bottom - 4 && y <= bottom + 10) {
      let best = null;
      let nearest = 10;
      for (const row of rows) {
        const r = row.node.getBoundingClientRect();
        // Its top edge puts the row before it, its bottom edge after it (of its group, where the table is grouped); the edge between two rows is after the one above.
        for (const [edge, side] of [[r.top, "before"], [r.bottom, "after"]]) {
          const distance = Math.abs(y - edge);
          if (distance < nearest || (distance === nearest && side === "after")) { nearest = distance; best = { edge, key: row.key, side }; }
        }
      }
      if (!best) return [];
      return [{ key: `r${Math.round(best.edge - surface.top())}`, axis: "row", row: { key: best.key, side: best.side }, x: start - box.left, y: best.edge - box.top, line: { x: start - box.left, y: best.edge - box.top - 1, w: right - start, h: 2 } }];
    }
    return [];
  }

  function show(next) {
    const key = next.map((point) => `${point.key}:${point.x}:${point.y}`).join("|");
    if (key === pointsKey) return;
    hide();
    pointsKey = key;
    points = next.map((point) => {
      const line = h("div", { class: "edge-line", hidden: true, style: { left: `${point.line.x}px`, top: `${point.line.y}px`, width: `${point.line.w}px`, height: `${point.line.h}px` } });
      const plus = h("div", { class: "edge-plus", role: "button", style: { left: `${point.x - 9}px`, top: `${point.y - 9}px` }, "aria-label": point.axis === "col" ? say("在这里插入一列") : say("在这里插入一行"), "data-doc-tip": point.axis === "col" ? say("在这里插入属性") : say("在这里插入一行") }, h("i", null, icon("plus", 11, { bold: 2.4 })));
      plus.addEventListener("mouseenter", () => { plus.classList.add("hot"); line.hidden = false; });
      plus.addEventListener("mouseleave", () => { if (held?.plus === plus) return; plus.classList.remove("hot"); line.hidden = true; });
      plus.addEventListener("mousedown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (point.axis === "col") {
          // While its kind is chosen, the + and the line stay where the new column goes.
          held = { plus, line };
          plus.classList.add("hot");
          line.hidden = false;
          plus.style.pointerEvents = "none";
          newPropMenu(host, {
            anchor: plus.getBoundingClientRect(),
            at: { side: "right", of: point.after },
            title: say("在这里插入属性"),
            onClose: () => { held = null; hide(); },
            onCreated: (id, type) => {
              // A formula column opens its formula's editor as it is made.
              if (type === "formula") setTimeout(() => openMenu(id), 30);
            },
          });
        } else {
          hide();
          host.insertRow(point.row.key, point.row.side);
        }
      });
      frame.append(line, plus);
      return { line, plus };
    });
  }

  function hide() {
    if (held || !points.length) return;
    pointsKey = "";
    for (const { line, plus } of points) { line.remove(); plus.remove(); }
    points = [];
  }

  /**
   * A new column's menu over `anchor`: beside a column (`at`: { side, of }), else at the end (`button`, the header's + past
   * the last, marked meanwhile; the columns the view hides offered first; the table scrolled to its end once it is made).
   */
  function newColumn(anchor, at, button = null) {
    // The end's + pressed again while its menu is open: the menu closed (a second press closes what the first opened: the
    // user's of 2026-12-16; the press outside leaves a card's own anchor to its click).
    if (button && atEnd?.button === button && atEnd.menu.open) return void atEnd.menu.close();
    host.closeMenus();
    const end = !at;
    const hidden = end ? host.hiddenColumns() : [];
    if (end) button?.classList.add("on");
    const columns = surface.size().columns;
    const menu = newPropMenu(host, {
      anchor,
      at: at ?? (columns ? { side: "right", of: surface.column(columns - 1).id } : undefined),
      title: at ? say("在这里插入属性") : say("新建属性"),
      hidden,
      onClose: () => {
        if (end) button?.classList.remove("on");
        if (atEnd?.menu === menu) atEnd = null;
      },
      onCreated: (id, type, shown) => {
        const scroll = surface.scrollBox();
        if (end && !shown) requestAnimationFrame(() => scroll.scrollTo({ left: scroll.scrollWidth }));
        // A formula column opens its formula's editor as it is made.
        if (type === "formula" && !shown) setTimeout(() => openMenu(id), 30);
      },
    });
    atEnd = button && menu.open ? { button, menu } : null;
  }

  return {
    hide,
    newColumn,
    /** Whether a column's + is held (its menu open). */
    held: () => Boolean(held),
    destroy() {
      held = null;
      hide();
    },
  };
}
