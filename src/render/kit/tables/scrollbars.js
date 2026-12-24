// A table's frame scrolls with its own scrollbars hidden (styles/table.css), so a scrollbar never
// takes room from the columns, whatever the system draws. The kit draws thin ones over the frame
// instead (src/shared/scrollbar/scrollbar.mjs, the kit's one scrollbar; a sticky layer at the frame's top-left that takes
// no room holds them), each thumb a little in from its edge and running only along the part that
// scrolls: the vertical one down the right edge from below the header (which stays while the rows
// scroll) to above the bottom corner's curve, the horizontal one along the bottom edge from after a
// sticky first column or a header column (or the corner's curve) to before the other corner. Their
// thumbs follow the scroll on the compositor (a frame that scrolls names its timelines while its rails can show:
// styles/table.css): what is placed here is placed when a size changes and as the scroll comes to rest, never as the
// frame scrolls. They show while the pointer is
// over the frame or it scrolls. A thumb can be dragged; a press beside it on its rail first moves it
// there. The wheel, touch and keys scroll as before; a frame that scrolls down never bounces past its
// top or bottom (styles/table.css), the wheel there scrolling what is around it instead (passOn).
// Pushed on past an end where nothing else takes the push, a thumb gives way and springs back
// (squeeze). The same layer draws the frame's line, as big as the frame (as wide by the stylesheet, as
// tall by placeScrollbars): above everything in it, a header row or column that sticks too
// (styles/table.css), and a fading right edge while words lie past it (data-more), since the rails show
// only under the pointer. What the frame hides at rest, it says on itself (writeNotes).

import { tableHides } from "../../../shared/table-hides.mjs";
import { RAIL, SHOWN, activity, createScrollbar, railElement, setStyle } from "../../../shared/scrollbar/scrollbar.mjs";
import { fixedFirstCell } from "./sticky.js";

export { setStyle };

const global = globalThis;
const MIN_THUMB = 28; // px: the least of every thumb Gallery draws (src/shared/scrollbar/style.mjs THUMB_LEAST; 24 until 2026-12-17)
const scrollbars = new WeakMap(); // wrapper -> { node, table, frame, x, y, shown, axes, noted, reach, width, wide, queued, notes, waits }

// `notes: false`: what the frame hides is not said on it (writeNotes): a frame of a drawing whose columns scroll
// by design (a database's table view), which gallery qa reads as no table of the document's. With it, `table` may be
// any element whose size is what scrolls (a database's board, a row of columns): its right edge fades until its end.
// `waits()`: whether its table's first layout is put off, which places them then.
export function drawScrollbars(wrapper, table, {notes = true, waits = () => false} = {}) {
  if (scrollbars.has(wrapper)) return;
  // An exported view copy has none (ui.js); a layer left from an earlier run is taken over.
  let node = wrapper.querySelector(':scope > .doc-scrollbars');
  if (!node) {
    node = document.createElement('div');
    node.className = 'doc-scrollbars';
    node.setAttribute('aria-hidden', 'true');
    node.append(railElement('y'), railElement('x'));
    wrapper.prepend(node);
  }
  let frame = node.querySelector(':scope > .doc-scrollbars-frame');
  if (!frame) {
    frame = document.createElement('div');
    frame.className = 'doc-scrollbars-frame';
    node.prepend(frame);
  }
  frame.style.removeProperty('width'); // a width an earlier kit wrote: the line's is the stylesheet's
  // Both rails show while the frame scrolls along either axis or is pushed at an end: one mark, on the layer. As it
  // goes, the scroll at rest, each thumb is written where its timeline had it: the frame names its timelines only
  // while its rails can show (styles/table.css), and a rail fading out keeps its thumb where it was.
  const shown = activity(node, SHOWN, () => {
    bars.y.settle();
    bars.x.settle();
  });
  const rail = (axis) => {
    const found = node.querySelector(`:scope > .doc-scrollbar--${axis}`);
    const bar = createScrollbar(wrapper, axis, {rail:found, least:MIN_THUMB, shown:shown.touch});
    if (!found) node.append(bar.element);
    return bar;
  };
  const bars = {node, table, frame, y:rail('y'), x:rail('x'), shown, axes:{}, noted:'', reach:0, width:0, wide:false, queued:0, notes, waits};
  scrollbars.set(wrapper, bars);
  // As it scrolls, only whether its right edge still fades is said again (data-more), read once a frame; the
  // thumbs follow the scroll by themselves.
  wrapper.addEventListener('scroll', () => {
    if (!bars.wide || bars.queued) return;
    bars.queued = requestAnimationFrame(() => {
      bars.queued = 0;
      fade(wrapper, bars);
    });
  }, {passive:true});
  wrapper.addEventListener('wheel', event => squeeze(wrapper, event, passOn(wrapper, event)), {passive:true});
  // The frame's size and the table's (rows, widths, a Sheet or disclosure shown) set the thumbs. The
  // first layout places them (refreshLayout, which the table's mount queues), and the observer
  // does as it starts watching: nothing is placed before the table has its columns.
  for (const element of [wrapper, table]) {
    frameOf.set(element, wrapper);
    watchSizes().observe(element);
  }
}

// One observer of every frame's size and its table's (0.5.4; each frame had one of its own): those whose sizes changed in
// one frame are all read before any is written, as the tables laid out in one frame are (measureScrollbars). A write between
// two reads had the browser lay the page out for each: 200 tables of a 300 KB Markdown file, 500 ms. One whose table waits for
// its first layout (layout.js putOff) is placed by that layout.
const frameOf = new WeakMap(); // the element watched -> its frame
let sizeObserver = null;
const watchSizes = () => sizeObserver ??= new ResizeObserver(entries => {
  const frames = new Set(entries.map(({target}) => frameOf.get(target)).filter(wrapper => wrapper && !scrollbars.get(wrapper).waits()));
  for (const place of [...frames].map(wrapper => measureScrollbars(wrapper))) place?.();
});

// Each overflowing axis's rail and thumb. The track runs along the part of the edge that
// scrolls: not the header row, a sticky first column or a header column (they stay), not the rounded corners, not the other
// rail. The thumb is as long as the rows (columns) shown, of those that scroll; where it is along its track is the
// scroll's own (src/shared/scrollbar/scrollbar.mjs). Sizes are the table's, not the frame's scroll size, which counts the rails too: a rail left
// where a taller frame had it would make the frame seem to scroll. Placed again when the table's
// content changes (index.js): a header row or header column switched on or off moves where the
// part that scrolls begins without changing any size. What the frame hides is said again when a size
// changed, and after every layout (`renote`: refreshLayout), where words may have moved within sizes
// that stayed.
export function placeScrollbars(wrapper, {renote = false} = {}) {
  measureScrollbars(wrapper, {renote})?.();
}

/**
 * placeScrollbars in two halves: what it reads of the frame, here, and what it writes, the function returned (null
 * for a frame without the kit's scrollbars). The tables laid out in one frame (layout.js, refreshLayouts) are all read
 * before any is written, so that the browser lays the page out once for all of them, not once or twice for each.
 */
export function measureScrollbars(wrapper, {renote = false} = {}) {
  const bars = scrollbars.get(wrapper);
  if (!bars) return null;
  const {table} = bars;
  // The frame and its table measured, then the frame's line made as tall as the frame: a height it
  // kept from a taller frame would reach past the table and make the frame scroll into nothing. Its
  // width is the stylesheet's (styles/table.css: the layer as wide as the frame's inside, the line
  // as the layer), laid out with the frame's own in the same pass, never a width read here that a
  // frame resized since could disagree with; its height is the frame's to the sub-pixel (its
  // computed height, as the layout has it; offsetHeight is whole pixels). The line (out of the flow,
  // in a layer that takes no room) changes no size read here, only how far the frame scrolls, and
  // what else is written (the notes, data-more: no rule lays anything out by them; the rails, in that
  // layer) changes none either; so everything is read before anything is written, and the browser
  // lays the page out once for it, not once for each write (a layout after each word typed in a
  // cell). What is written is written only when it changes (setStyle).
  const {clientWidth:width, clientHeight:height} = wrapper;
  const style = getComputedStyle(wrapper);
  const content = {width:Math.max(width, table.offsetWidth), height:Math.max(height, table.offsetHeight)};
  const frameHeight = outerHeight(wrapper, style);
  const x = content.width - width > 1, y = content.height - height > 1;
  const sizes = `${width}x${height}:${content.width}x${content.height}`;
  const renoting = width > 0 && (renote || sizes !== bars.noted);
  const hides = renoting && (bars.notes || table.rows) ? tableHides(wrapper, table) : null;
  const reach = !renoting ? null : hides ? hides.reach : table.offsetWidth;
  const scrolled = wrapper.scrollLeft; // where the frame is along, for its fading edge (fade) and its thumbs at rest
  const scrolledDown = wrapper.scrollTop;
  // How far a rounded corner's curve reaches in from the frame's inner edge.
  const corner = (radius, border) => Math.max(0, (parseFloat(style[radius]) || 0) - (parseFloat(style[border]) || 0));
  const corners = {
    top: corner('borderTopRightRadius', 'borderTopWidth'), bottomDown: corner('borderBottomRightRadius', 'borderBottomWidth'),
    left: corner('borderBottomLeftRadius', 'borderLeftWidth'), bottomAcross: corner('borderBottomRightRadius', 'borderRightWidth'),
  };
  const header = table.tHead?.getBoundingClientRect().height || 0;
  const first = fixedFirstCell(table)?.getBoundingClientRect().width || 0;
  // The rails are placed against the frame's inside to the sub-pixel, as the line is: clientWidth and
  // clientHeight are rounded, and a rail placed by them on a frame 1052.83px high (a zoom, a font size that
  // gives rows heights between pixels) ended 0.17px below the frame and made a frame that scrolls only
  // sideways scroll down 1px too, its rows under the header row that stays, the wheel caught there (the
  // user's 2026-11-23).
  const inside = insideOf(wrapper, style);
  return () => {
    setStyle(bars.frame, 'height', `${frameHeight}px`);
    if (renoting) {
      bars.noted = sizes;
      bars.reach = bars.notes ? writeNotes(wrapper, hides) : reach;
    }
    bars.width = width;
    bars.wide = x;
    fade(wrapper, bars, scrolled);
    const place = (bar, start, end, fixed, view, total, at) => {
      const track = Math.max(0, end - start);
      const size = Math.min(track, Math.max(MIN_THUMB, track * Math.max(0, view - fixed) / (total - fixed)));
      bar.set({track, size, range:total - view, at});
      return bar.geometry;
    };
    bars.node.toggleAttribute('data-x', x);
    bars.node.toggleAttribute('data-y', y);
    if (y) {
      const start = Math.max(header, corners.top);
      const end = inside.height - Math.max(corners.bottomDown, x ? RAIL : 0);
      setStyle(bars.y.element, 'left', `${inside.width - RAIL}px`);
      setStyle(bars.y.element, 'top', `${start}px`);
      bars.axes.y = place(bars.y, start, end, header, height, content.height, scrolledDown);
    }
    if (x) {
      const start = Math.max(first, corners.left);
      const end = inside.width - Math.max(corners.bottomAcross, y ? RAIL : 0);
      setStyle(bars.x.element, 'left', `${start}px`);
      setStyle(bars.x.element, 'top', `${inside.height - RAIL}px`);
      bars.axes.x = place(bars.x, start, end, first, width, content.width, scrolled);
    }
  };
}

// The right edge fades while words lie past it (to where the words past the frame's edge at rest
// end, as the note measures them): never over the padding of a table a few pixels wider than its
// frame, nor over cells past the edge with nothing written there, where the words it covers would
// seem cut with nothing more to see. Said when the frame is placed and, as it scrolls, once a frame
// (the scroll's place read, the attribute written only when it changes).
function fade(wrapper, bars, scrolled = wrapper.scrollLeft) {
  bars.node.toggleAttribute('data-more', bars.wide && scrolled + bars.width < bars.reach - 1);
}

// An element's inside (its padding box, what clientWidth and clientHeight round), px to the sub-pixel: its
// border box (outerSize) less its borders, where that is within a pixel of its client size (what rounding
// makes of it); its client size where its style gives no length, or one that is not its laid-out size (a
// layout of no browser's, a DOM of a test).
function insideOf(element, style) {
  const borders = (names) => names.reduce((sum, name) => sum + (parseFloat(style[name]) || 0), 0);
  const fine = (outer, edges, client) => (outer !== null && Math.abs(outer - borders(edges) - client) < 1 ? outer - borders(edges) : client);
  return {
    width: fine(outerSize(element, style, 'width'), ['borderLeftWidth', 'borderRightWidth'], element.clientWidth),
    height: fine(outerSize(element, style, 'height'), ['borderTopWidth', 'borderBottomWidth'], element.clientHeight),
  };
}

// An element's border box width or height, px to the sub-pixel: its computed length (the layout's own, not
// rounded) with its padding and borders, unless it is a border box's already; null where it has none.
function outerSize(element, style, side) {
  const length = parseFloat(style[side]);
  if (!Number.isFinite(length)) return null;
  if (style.boxSizing === 'border-box') return length;
  const edges = side === 'width' ? ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'] : ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'];
  return length + edges.reduce((sum, name) => sum + (parseFloat(style[name]) || 0), 0);
}

// An element's border box height, px to the sub-pixel: its computed height (the layout's own, not
// rounded) with its padding and borders, unless it is a border box's already; its offsetHeight where
// it has none.
function outerHeight(element, style) {
  const height = parseFloat(style.height);
  if (!Number.isFinite(height)) return element.offsetHeight;
  if (style.boxSizing === 'border-box') return height;
  return height + ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'].reduce((sum, name) => sum + (parseFloat(style[name]) || 0), 0);
}

// What the frame hides at rest (scrolled to its start, `hides`: read with the frame, measureScrollbars), as layout notes on it (data-doc-layout,
// "<kind>: <message>" each, which the preview and the QA tool read; docs/render.md, "Table layout
// internals"), measured as gallery qa measures a table (tableHides, src/shared/table-hides.mjs): the
// columns whose words lie past its right edge, in whole or in part, header or body (a first column
// that stays never does), the rows whose words lie below its bottom edge (the rows shown, not those a
// filter hides). A cell's words start its padding in from the cell's edge, so a table a few pixels
// wider or taller than its frame hides nothing, and a column whose cells reach past the edge with
// nothing written there hides nothing either. Written again when the frame or its table changes size
// and after every layout, gone when it hides nothing. Returns how far from the table's left edge the
// words past the frame's edge end (0 when none is past it): the fading edge shows until it is reached.
function writeNotes(wrapper, hides) {
  const notes = [];
  if (hides.said) notes.push(`columns-hidden: ${hides.said} (scroll sideways)`);
  if (hides.shown < hides.rows) notes.push(`rows-hidden: the frame shows ${hides.shown} of ${hides.rows} rows (scroll down)`);
  // Written only when it changes: a layout says it again, and what watches the attribute hears no news.
  const said = notes.join('\n');
  if (said && wrapper.getAttribute('data-doc-layout') !== said) wrapper.setAttribute('data-doc-layout', said);
  else if (!said && wrapper.hasAttribute('data-doc-layout')) wrapper.removeAttribute('data-doc-layout');
  return hides.reach;
}

// The wheel over a frame (its thumbs giving way past an end: src/shared/scrollbar/scroll-squeeze.mjs; pushed on past an end, by the
// wheel or a touchpad's swipe or by a drag of the thumb, the frame does not bounce, styles/table.css, its thumb is
// squeezed from the end it is pushed against instead and springs back the moment the pushing stops: the user's
// 2026-11-23): every event along an axis that has a rail goes to that rail, at the end or not (it tells a hand from a
// touchpad's momentum by the run of them); at the end, what the frame could not take of it pushes the thumb. Sideways
// when its sideways part is the larger or Shift turns it sideways, the bottom thumb taking the push at either end;
// down otherwise, where the frame's down axis is the page's at its ends (passOn): the right thumb takes the wheel's
// push only where nothing around the frame could take it (`passed`: false, nothing moved; null, the frame's own).
function squeeze(wrapper, event, passed) {
  const bars = scrollbars.get(wrapper);
  if (!bars || event.ctrlKey) return;
  const unit = (page) => (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? page : 1);
  const sideways = (event.deltaX || (event.shiftKey ? event.deltaY : 0)) * unit(wrapper.clientWidth);
  const down = event.shiftKey ? 0 : event.deltaY * unit(wrapper.clientHeight);
  const axis = sideways && (Math.abs(sideways) >= Math.abs(down) || event.shiftKey) ? 'x' : down ? 'y' : null;
  if (!axis || !bars.node.hasAttribute(`data-${axis}`)) return;
  const delta = axis === 'x' ? sideways : down;
  const bar = bars[axis];
  bar.push(delta, {time:event.timeStamp || undefined, end:bar.atEnd(Math.sign(delta)) && (axis === 'x' || passed === false)});
}

// The wheel at a frame's top or bottom, where it scrolls down but must not bounce (no scroll goes
// on from it: overscroll-behavior-block none, styles/table.css): what is around it scrolls by it,
// as the browser would have, the page or a scrolling box it stands in. Returns whether that moved
// (false where it was at its end too), or null where the frame takes the wheel itself.
function passOn(wrapper, event) {
  if (event.ctrlKey || !event.deltaY || getComputedStyle(wrapper).overscrollBehaviorBlock !== 'none') return null;
  const atTop = wrapper.scrollTop <= 0;
  const atBottom = wrapper.scrollTop + wrapper.clientHeight >= wrapper.scrollHeight - 1;
  if (!(event.deltaY < 0 ? atTop : atBottom)) return null;
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1);
  for (let node = wrapper.parentElement; node && node !== document.body; node = node.parentElement) {
    const {overflowY} = getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight + 1) {
      const was = node.scrollTop;
      node.scrollBy({top:delta, behavior:'instant'});
      return node.scrollTop !== was;
    }
  }
  const was = global.scrollY;
  global.scrollBy({top:delta, behavior:'instant'});
  return global.scrollY !== was;
}
