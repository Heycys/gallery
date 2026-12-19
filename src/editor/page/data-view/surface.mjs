// A data file's table as a table's core sees it (src/shared/grid/controller.mjs; docs/render.md "A table's controls"): the
// cells of its band where they stand, worked out from its columns' places and its scroll rather than found on the page, so
// that a cell of a row not read yet (none drawn there, a gray row at most) is a cell too: pressed, dragged over, moved to by
// the keys, waited for. The page (index.mjs) hands its keys and its pointer to the core through this (grid-control.mjs: the
// selection, the clipboard, a row's handle, a column dragged or sized, the + between rows and columns);
// tests/unit/grid-controller.mjs drives the core's controller through it on the data view's own scroller.
//
// `context` gives what the page has: `scroll` (the element that scrolls across: the header and the rows' stage in it, the
// rows' scroll the scroller's), `scroller` (./scroller.mjs: count, at, rowAt(y), topOf(row), reveal(row)), `geometry()`
// (index.mjs's geo: { cols, xs, num, frozen, total }), `head` (the header's height), `rowHeight`, `column(c)` (a column as
// the core sees it: { id, name, type }), `cellNode(r, c)` (a cell drawn, else null), `rowOf(r)` (its row read, else null),
// `revealColumn(c)`, `paint(sel)`, `waiting()` and `wait(r, c, request)` (index.mjs's pendingOpen and waitOpen); and, for
// the core's drags and its + (./grid-control.mjs: src/shared/grid/drag.mjs, resize.mjs, insert.mjs say what they read), where
// the page has them: `on()` (a table drawn: none in a JSONL's records), `headCell(c)` (a column's header drawn, else null),
// `frame()` (what the + and a column's drop line stand in), `drawnRows()` ([{ r, node }] drawn, in order), `frozenRoom()`,
// `after` (px of the header's + past the last column), `dragging(on)`, `busy()`.

/** The surface of a data file's table drawn with `context`. */
export function createDataSurface(context) {
  const { scroll, scroller } = context;
  const geo = () => context.geometry();
  // The scroll's inside, on the screen: where its columns and its rows are measured from.
  const inside = () => {
    const box = scroll.getBoundingClientRect();
    return { left: box.left + scroll.clientLeft, top: box.top + scroll.clientTop, width: scroll.clientWidth, height: scroll.clientHeight };
  };

  // The column whose box holds `x` px past where the columns start (`from` the first it may be, `to` the last).
  const columnIn = (xs, x, from, to) => {
    let lo = from;
    let hi = to;
    while (lo < hi) {
      const middle = (lo + hi + 1) >> 1;
      if (xs[middle] <= x) lo = middle;
      else hi = middle - 1;
    }
    return lo;
  };
  // The column under the point `x` of the window (the frozen ones where they stand still), -1 off the columns.
  function columnAtX(x) {
    const { xs, num, frozen } = geo();
    const count = xs.length - 1;
    const local = x - inside().left - num;
    if (local < 0 || !count) return -1;
    if (frozen && local < xs[frozen]) return columnIn(xs, local, 0, frozen - 1);
    const across = local + scroll.scrollLeft;
    if (across >= xs[count]) return -1;
    return columnIn(xs, across, frozen, count - 1);
  }
  // The row under the point `y` of the window, read or not, -1 off the rows (the header above them, the room past the last).
  function rowAtY(y) {
    const down = y - inside().top - context.head;
    if (down < 0 || !scroller.count) return -1;
    const rows = down + scroller.at;
    if (rows >= scroller.topOf(scroller.count)) return -1;
    return scroller.rowAt(rows);
  }
  // Where column `c` stands on the screen ({ left, right }): a frozen one where it stays, the others as the table is scrolled.
  function columnX(c) {
    const { xs, num, frozen } = geo();
    const left = inside().left + num + xs[c] - (c < frozen ? 0 : scroll.scrollLeft);
    return { left, right: left + xs[c + 1] - xs[c] };
  }
  // Where row `r` stands on the screen ({ top, bottom }).
  function rowY(r) {
    const top = inside().top + context.head + scroller.topOf(r) - scroller.at;
    return { top, bottom: top + context.rowHeight };
  }
  const rect = ({ left, right }, { top, bottom }) => ({ left, right, top, bottom, x: left, y: top, width: right - left, height: bottom - top });

  const on = () => context.on?.() ?? true;
  // Column `c`'s header: drawn, or where it stands (a column out of the band: a drag measures every column's).
  function head(c) {
    const drawn = context.headCell?.(c) ?? null;
    if (drawn) return drawn;
    if (c < 0 || c >= geo().cols.length) return null;
    return { getBoundingClientRect: () => rect(columnX(c), { top: inside().top, bottom: inside().top + context.head }) };
  }
  const end = () => inside().left + geo().num + geo().total - scroll.scrollLeft;
  const drawnRows = () => (context.drawnRows?.() ?? []).map(({ r, node }) => ({ r, key: r, node }));

  return {
    size: () => (on() ? { rows: scroller.count, columns: geo().cols.length } : { rows: 0, columns: 0 }),
    column: (c) => context.column(c),
    cell: (r, c) => context.cellNode(r, c),
    head,
    at(x, y) {
      const r = rowAtY(y);
      const c = r < 0 ? -1 : columnAtX(x);
      return r < 0 || c < 0 ? null : { r, c };
    },
    rowAt: (y) => rowAtY(y),
    box: (r, c) => rect(columnX(c), rowY(r)),
    columnBox: (c) => rect(columnX(c), { top: inside().top, bottom: inside().top + context.head }),
    rowBox(r) {
      const { num, total } = geo();
      const left = inside().left;
      return rect({ left, right: left + num + total - scroll.scrollLeft }, rowY(r));
    },
    reveal(r, c) {
      scroller.reveal(r);
      context.revealColumn(c);
    },
    paint: (sel) => context.paint(sel),
    ready: (r) => Boolean(context.rowOf(r)),
    waiting: () => context.waiting(),
    wait: (r, c, request) => context.wait(r, c, request),
    scrollBox: () => scroll,
    frozen: () => geo().frozen,
    lead: () => inside().left + geo().num,
    end,
    right: () => end() + (context.after ?? 0),
    top: () => inside().top,
    widthOf: (c) => geo().widths[c] ?? 0,
    frozenRoom: () => context.frozenRoom?.() ?? { widths: geo().widths, lead: geo().num, room: scroll.clientWidth },
    frame: () => context.frame?.() ?? scroll.parentElement,
    drawnRows,
    rowCells: (node) => [...node.querySelectorAll(":scope > .dv-cell")],
    columnCells: (c) => drawnRows().map(({ r }) => context.cellNode(r, c)).filter(Boolean),
    dragging: (now) => context.dragging?.(now),
    busy: () => Boolean(context.busy?.()),
  };
}
