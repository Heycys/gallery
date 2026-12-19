// The data viewer's scroll (docs/folders.md "CSV and JSONL"): millions of rows in one scroller, a window of them drawn.
// The rows have a height each (`rowHeight`, a record opened into its tree more: `extra`), so where row n stands is n
// rows down plus the extra of the rows opened before it. The scroller holds a stage that stands still (sticky) and a
// spacer as tall as the rows; the rows are drawn in the stage where the scroll says. Past MAX_PX (a browser lays out no
// element much taller than 33 million px) the spacer is shorter than the rows and the scroll is read as a share of it:
// the wheel then moves the rows by its own pixels (so a wheel's turn is a few rows, whatever the file), the scrollbar's
// thumb by its share.

/** The tallest spacer drawn. */
export const MAX_PX = 8_000_000;

/**
 * The scroll of `scroller` (an element: its `.dv-stage` and `.dv-spacer` children): `rowHeight`; `head`: the height above
 * the rows (a table's header); `foot`: the height below them (新建一行); `cover`: the height at the view's bottom something
 * stands over (a table's calculation row: the rows' end scrolled up past it); `under`: the height kept at the view's bottom
 * for something under the stage (the sideways scrollbar of a data file's table and a workbook's sheet, a band of its own:
 * the stage that much shorter, nothing drawn in it, the rows' end and what covers them scrolled up over it); `draw(view)`
 * each time what shows changes (view: { first, last, topOf(row) (where a row's top stands in the stage), footAt (where the
 * foot's top stands), at (the rows' scroll, px) }). Returns { set({ count, rowHeight, head, foot, cover, under }),
 * extra(row, px), at, count, height (the stage's: the view's less `under`), scrollToRow(row), reveal(row), scrollToEnd(),
 * atEnd(), redraw(), rowAt(y), topOf(row), destroy() }.
 */
export function createScroller(scroller, { rowHeight, head = 0, foot: footHeight = 0, cover: covered = 0, under: kept = 0, draw }) {
  const stage = scroller.querySelector(".dv-stage");
  const spacer = scroller.querySelector(".dv-spacer");
  let count = 0;
  let height = rowHeight;
  let top = head;
  let foot = footHeight;
  let cover = covered;
  let under = kept;
  let at = 0; // the rows' scroll: px down the rows (not the spacer)
  const extras = new Map(); // row -> its height past `height`
  let opened = []; // the rows of extras, in order
  let extraSum = 0;
  let expect = null; // a scrollTop set here, whose scroll event is no reader's
  let frame = 0;

  const tall = () => Math.max(0, scroller.clientHeight - under); // the stage's height
  const view = () => Math.max(0, tall() - top - cover);
  const whole = () => count * height + extraSum + foot;
  const drawn = () => Math.min(whole(), MAX_PX);
  // px of the rows per px of the spacer's scroll
  const ratio = () => {
    const rows = whole() - view();
    const space = drawn() - view();
    return rows > 0 && space > 0 ? rows / space : 1;
  };
  const clamp = (y) => Math.max(0, Math.min(y, Math.max(0, whole() - view())));

  /** The row whose box holds `y` (px down the rows). */
  function rowAt(y) {
    let before = 0;
    for (const row of opened) {
      const start = row * height + before;
      if (y < start) break;
      if (y < start + height + extras.get(row)) return row;
      before += extras.get(row);
    }
    return Math.max(0, Math.min(count - 1, Math.floor((y - before) / height)));
  }
  /** Where row `row`'s top is, px down the rows. */
  function topOf(row) {
    let before = 0;
    for (const each of opened) {
      if (each >= row) break;
      before += extras.get(each);
    }
    return row * height + before;
  }

  function place() {
    const viewHeight = tall();
    stage.style.height = `${viewHeight}px`;
    spacer.style.height = `${top + drawn() + cover + under}px`;
    spacer.style.marginTop = `${-viewHeight}px`;
  }
  function scrollTo(y) {
    at = clamp(y);
    const want = Math.round(at / ratio());
    if (Math.abs(scroller.scrollTop - want) >= 1) {
      expect = want;
      scroller.scrollTop = want;
    }
    schedule();
  }
  function paint() {
    frame = 0;
    const footAt = top + count * height + extraSum - at;
    if (!count) return draw({ first: 0, last: -1, topOf: () => 0, footAt, at });
    const first = rowAt(at);
    let last = first;
    const bottom = at + view();
    while (last + 1 < count && topOf(last + 1) < bottom) last++;
    draw({ first, last, topOf: (row) => top + topOf(row) - at, footAt, at });
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(paint);
  }

  const onScroll = () => {
    if (expect !== null && Math.abs(scroller.scrollTop - expect) < 1.5) {
      expect = null;
      return;
    }
    expect = null;
    at = clamp(scroller.scrollTop * ratio());
    schedule();
  };
  // Past MAX_PX: the wheel moves the rows by its own pixels (lines and pages made pixels), the spacer by its share.
  const onWheel = (event) => {
    if (whole() <= MAX_PX || event.ctrlKey || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
    event.preventDefault();
    const step = event.deltaMode === 1 ? height : event.deltaMode === 2 ? view() : 1;
    scrollTo(at + event.deltaY * step);
  };
  scroller.addEventListener("scroll", onScroll, { passive: true });
  scroller.addEventListener("wheel", onWheel, { passive: false });
  const resized = new ResizeObserver(() => {
    place();
    scrollTo(at);
  });
  resized.observe(scroller);
  place();

  return {
    /** The rows changed: how many, how tall, the head above them; where the reader is stays (at most the new end). */
    set(next = {}) {
      if (next.count !== undefined) count = Math.max(0, next.count);
      if (next.rowHeight !== undefined) height = next.rowHeight;
      if (next.head !== undefined) top = next.head;
      if (next.foot !== undefined) foot = next.foot;
      if (next.cover !== undefined) cover = next.cover;
      if (next.under !== undefined) under = Math.max(0, next.under);
      for (const row of opened) if (row >= count) extras.delete(row);
      opened = [...extras.keys()].sort((a, b) => a - b);
      extraSum = opened.reduce((sum, row) => sum + extras.get(row), 0);
      place();
      scrollTo(at);
    },
    /** Row `row` is `px` taller than a row (a record opened; 0: closed again), the rows below it moved, the top row kept. */
    extra(row, px) {
      const keep = rowAt(at);
      const offset = at - topOf(keep);
      if (px > 0) extras.set(row, px);
      else extras.delete(row);
      opened = [...extras.keys()].sort((a, b) => a - b);
      extraSum = opened.reduce((sum, each) => sum + extras.get(each), 0);
      place();
      scrollTo(keep <= row ? at : topOf(keep) + offset);
    },
    /** Every opened row closed. */
    clearExtras() {
      extras.clear();
      opened = [];
      extraSum = 0;
      place();
      scrollTo(at);
    },
    get at() {
      return at;
    },
    get count() {
      return count;
    },
    /** The stage's height: the view's less what is kept under it. */
    get height() {
      return tall();
    },
    /** The row at the top of the window. */
    topRow: () => (count ? rowAt(at) : 0),
    scrollToRow(row) {
      scrollTo(topOf(Math.max(0, Math.min(row, count - 1))));
    },
    scrollToAt(y) {
      scrollTo(y);
    },
    /** Row `row` brought into the window (the cell the keys moved to), the least scroll that does it. */
    reveal(row) {
      const y = topOf(Math.max(0, Math.min(row, count - 1)));
      const bottom = y + height + (extras.get(row) ?? 0);
      if (y < at) scrollTo(y);
      else if (bottom > at + view()) scrollTo(bottom - view());
    },
    scrollToEnd() {
      scrollTo(whole());
    },
    /** Whether the window is at the rows' end (a log followed). */
    atEnd: () => at >= whole() - view() - 2,
    redraw: schedule,
    rowAt,
    /** Where row `row`'s top is, px down the rows (`count`: where the last ends). */
    topOf,
    destroy() {
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("wheel", onWheel);
      resized.disconnect();
      cancelAnimationFrame(frame);
    },
  };
}
