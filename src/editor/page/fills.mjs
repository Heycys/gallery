import { IN_LAYER } from "../../shared/layers.mjs";
import { UNIT } from "./core.mjs";
import { clipOf, drawnBox, extentOf } from "./geometry.mjs";
import { deviceSize, drawOn, drawOver, fillRectOf, layerHostOf, layerOf, onDevice, ownBoxOf, reachOf, shapeOf } from "./overlay-layer.mjs";
import { own } from "./overlays.mjs";
import { addStyle, element } from "./ui.mjs";

// The fills laid over blocks (docs/editor.md, "Overlays"), one painter for all of them: the blocks
// selected (selection/), the blocks of the 批注 whose card shows (annotate/) and the blocks an Agent added
// or changed (changes/). There is one fill per
// block, in the editor's own layer for that block (overlay-layer.mjs), never inside it, and what it
// covers is the block's own to say: where it shows (a list item with its marker), the box it shows of its
// own, which its fill lies on with its corners as its gray under the pointer and its color do (overlay-layer.mjs
// ownBoxOf: a code block, a formula block, a file's row…), or, a block of text, how far the fill reaches past
// it (reachOf) and the room its neighbours leave (roomOf), and what cuts it. Only the colour is the caller's. The bars beside blocks (createBars) stand where a block's fill would, a
// little left of it. A formula of the text an Agent changed is filled whole (createFormulaFills): a box over its drawing.

const STYLE = `
  /* A block's fill, as a box selection's rectangle: blue for the blocks selected, warm for a 批注's, green for what an Agent added or changed (changes/), a fainter red for what it took out, on the page as it was before (changes/version.mjs). */
  .ge-halo, .ge-note-halo, .ge-diff-halo, .ge-diff-glow, .ge-diff-gone, .ge-diff-bar, .ge-diff-formula { position: absolute; left: 0; top: 0; z-index: ${IN_LAYER.halo}; pointer-events: none; }
  .ge-halo { background: var(--ge-halo); }
  .ge-note-halo { background: var(--ge-note); }
  .ge-diff-halo { background: var(--ge-diff-add-fill); }
  .ge-diff-gone { background: var(--ge-diff-del-fill); }
  .ge-diff-bar { width: 2px; border-radius: 1px; background: var(--ge-diff-add-line); }
  .ge-diff-bar.ge-diff-bar-del { background: var(--ge-diff-del-line); }
`;

/**
 * The fills of one colour. kind: what the overlays call them; className: the colour; stands(block):
 * whether a block's fill still stands for something, besides the block being on the page; made(block,
 * fill): told of each fill as it is made (changes/ marks an arrival's). Returns { paint(blocks), clear(),
 * count }: paint draws a fill on each of `blocks` that shows, where it is now, and takes away those of any
 * other block at once; clear takes every fill down; count is how many there are.
 */
export function createFills({ kind, className, stands, made = null }) {
  addStyle(STYLE);
  const fills = new Map(); // block -> its fill

  function paint(blocks) {
    const wanted = new Set(blocks);
    for (const [block, fill] of fills) {
      if (wanted.has(block)) continue;
      fill.remove();
      fills.delete(block);
    }
    for (const block of wanted) {
      const shape = shapeOf(block);
      let fill = fills.get(block);
      if (!shape) { // not shown now (another Sheet, a closed disclosure)
        fill?.remove();
        continue;
      }
      if (!fill) {
        const node = element("div", { class: className });
        own(node, kind, { owner: block, alive: () => fills.get(block) === node && block.isConnected && stands(block), expected: () => fillRectOf(block, true) });
        fills.set(block, node);
        fill = node;
        made?.(block, node);
      }
      const box = ownBoxOf(block);
      if (box) drawOn(fill, shape, box);
      else drawOver(fill, shape, reachOf(shape.radius, shape.reach, shape.room));
    }
  }

  function clear() {
    for (const fill of fills.values()) fill.remove();
    fills.clear();
  }

  return { paint, clear, get count() { return fills.size; } };
}

// A formula's drawing, a box a line it is laid out on (the kit lets a formula of the text break between its boxes:
// runtime/spacing.js), in client coordinates: KaTeX's boxes (.katex-base, whose struts reach as far as the drawing does;
// inside the padding the kit gives one to scroll in: geometry.mjs drawnBox)
// of each line together, or the formula's own boxes for one drawn otherwise.
function formulaLines(formula) {
  const bases = [...formula.querySelectorAll(".katex-base")].map(drawnBox).filter((rect) => rect.right > rect.left || rect.bottom > rect.top);
  const lines = [];
  for (const rect of bases.length ? bases : [...formula.getClientRects()]) {
    const line = lines.find((each) => rect.top < each.bottom - 1 && rect.bottom > each.top + 1);
    if (!line) lines.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
    else Object.assign(line, { left: Math.min(line.left, rect.left), top: Math.min(line.top, rect.top), right: Math.max(line.right, rect.right), bottom: Math.max(line.bottom, rect.bottom) });
  }
  return lines;
}

/**
 * The fills over formulas of the text (changes/: a formula an Agent added or changed, words.mjs formulaRanges), each one
 * whole: a box over all of its drawing on each line it stands on, 2px past it at its sides and 1px above and below, in
 * the layer of its block, never a highlight of the pieces of text KaTeX lays out inside it (the feedback of 2026-12-04).
 * kind, className, stands: as createFills. Returns { paint(formulas), clear(), count }.
 */
export function createFormulaFills({ kind, className, stands }) {
  addStyle(STYLE);
  const fills = new Map(); // a formula (.katex) -> its boxes

  function paint(formulas) {
    const wanted = new Set(formulas);
    for (const [formula, nodes] of fills) {
      if (wanted.has(formula)) continue;
      nodes.forEach((node) => node.remove());
      fills.delete(formula);
    }
    for (const formula of wanted) {
      const lines = formula.isConnected && extentOf(formula) ? formulaLines(formula) : [];
      const nodes = fills.get(formula) ?? [];
      while (nodes.length > lines.length) nodes.pop().remove();
      while (nodes.length < lines.length) {
        const node = element("div", { class: className });
        own(node, kind, { owner: formula, alive: () => Boolean(fills.get(formula)?.includes(node)) && formula.isConnected && stands(formula) });
        nodes.push(node);
      }
      if (nodes.length === 0) {
        fills.delete(formula);
        continue;
      }
      fills.set(formula, nodes);
      const layer = layerOf(formula);
      const origin = layer.getBoundingClientRect();
      const relative = (rect) => rect && { left: rect.left - origin.left, top: rect.top - origin.top, right: rect.right - origin.left, bottom: rect.bottom - origin.top };
      const clip = relative(clipOf(formula));
      lines.forEach((line, at) => drawOver(nodes[at], { layer, rect: relative(line), clip }, { x: 2, y: 1, radius: 3 }));
    }
  }

  function clear() {
    for (const nodes of fills.values()) nodes.forEach((node) => node.remove());
    fills.clear();
  }

  return { paint, clear, get count() { return fills.size; } };
}

// A bar: 2px wide, its right edge 8px left of the block's own edge (its words', a card's frame), whatever its
// fill reaches past it (2px for a text block, none for a box, its fill lying on it: overlay-layer.mjs ownBoxOf), so that the bars of a run of blocks, words
// and cards alike, stand on one line in the margin (2026-11-17: a card's stood 4px further out than its
// neighbours', 4px left of its own fill): 10 to 8px left of the block, clear of the grip's box (10px left of
// it: handle-sizes.mjs) and of every fill (6px from a text block's, 8 from a box's); as tall as that fill. On a
// scaled screen its edges are on device pixels and its width whole ones (overlay-layer.mjs onDevice, deviceSize:
// 2.4px at 125%), so that it is a crisp line there too, never three soft columns.
// The note bar of a block anchor's (annotate/index.mjs placeBar) stands on the same line, by SIDE_BAR (the owner's 2026-12-16:
// a note's bar on its blocks' left, as these are), but never on one of these: where a bar of these stands on its line beside
// its blocks (an Agent changed a block a note is about), the note's goes 2px inside it, its right edge `inner` (4px) left of the
// blocks, so that the two stand side by side, the green and the yellow each its own (the 2026-12-16 visual check: on one line the
// note's translucent yellow over the green read as one olive line, and the change could not be told).
export const SIDE_BAR = Object.freeze({ width: 2, off: 8, inner: 4 });
const BAR = SIDE_BAR.width;
const BAR_OFF = SIDE_BAR.off;

// The left edge (window coordinates) a bar beside `el` stands by, `left` its own (its fillExtentOf's): its own, or, where it
// stands in a box that draws its own left edge (a quote's border, a callout's or a panel's ground, a disclosure's frame: a
// background, a left border, a declared box) near that edge (64px: in its first column, not in a column further right of it),
// that box's, out to the outermost such box around it in the same surface, so that the bars of a block in a quote stand on the
// line of the blocks around the quote and never just inside the quote's border, where they read as a part of it (the 2026-12-16
// visual check: a note's bar 4px right of a quote's gray border, "‖"). The bars of an Agent's changes and of a note go by it alike.
const NEAR_EDGE = 64;
export function sideEdgeOf(el, left) {
  let edge = left;
  const host = layerHostOf(el); // never out of the dialog or the document's surface its bar is drawn in (a record's body)
  for (let box = el.parentElement?.closest(UNIT) ?? null; box; box = box.parentElement?.closest(UNIT) ?? null) {
    if (!host.contains(box)) break;
    if (!drawsLeftEdge(box)) continue;
    const at = box.getBoundingClientRect().left;
    if (!(at < edge) || edge - at > NEAR_EDGE) break;
    edge = at;
  }
  return edge;
}
function drawsLeftEdge(box) {
  const style = getComputedStyle(box);
  if (parseFloat(style.borderLeftWidth) > 0 && style.borderLeftStyle !== "none" && style.borderLeftStyle !== "hidden") return true;
  return Boolean(ownBoxOf(box));
}

// Every bar beside a block standing now, of every set of them (createBars): where each should be in the window (sideBarsNow),
// for a note's bar to keep off them, and a word to those listening (onSideBars) when a block gains one or loses it.
const barSets = new Set();
const barListeners = new Set();
let barsTold = false;
function barsChanged() {
  if (barsTold || barListeners.size === 0) return;
  barsTold = true;
  queueMicrotask(() => {
    barsTold = false;
    for (const listener of barListeners) listener();
  });
}
/** Where every bar beside a block (createBars) should stand now: [{ left, top, right, bottom }] in window coordinates. */
export function sideBarsNow() {
  const rects = [];
  for (const set of barSets) {
    for (const block of set.blocks()) {
      const rect = block.isConnected ? set.expected(block) : null;
      if (rect) rects.push(rect);
    }
  }
  return rects;
}
/** `listener()` once (a microtask later) after a block gained a bar beside it or lost it. Returns what stops it. */
export function onSideBars(listener) {
  barListeners.add(listener);
  return () => barListeners.delete(listener);
}

// Where a bar beside a block measured as `shape` (shapeOf) stands, relative to its layer: { left, top, width,
// height, cutTop, cutBottom }, beside the box drawing its own left edge it stands in (sideEdgeOf), cut above and below where the
// block is (a box that scrolls by itself), never at its sides (the bar is in the margin, outside whatever box cuts the block across).
function barOf(shape) {
  const own = ownBoxOf(shape.target);
  const { top: above, bottom: below } = own ? { top: own.outset, bottom: own.outset } : reachOf(shape.radius, shape.reach, shape.room);
  const { rect, clip, origin } = shape;
  const across = (value) => onDevice(value, origin.left);
  const down = (value) => onDevice(value, origin.top);
  const width = deviceSize(BAR);
  const edge = sideEdgeOf(shape.target, rect.left + origin.left) - origin.left;
  const left = across(Math.round(edge) - BAR_OFF) - width;
  const top = down(Math.round(rect.top - above));
  const height = down(Math.round(rect.bottom + below)) - top;
  const cutTop = clip ? Math.max(0, down(clip.top) - top) : 0;
  const cutBottom = clip ? Math.max(0, top + height - down(clip.bottom)) : 0;
  return { left, top, width, height, cutTop, cutBottom };
}

/**
 * The bars beside blocks, in the left margin (changes/: one beside every block an Agent added or changed,
 * docs/editor.md "Agent's changes"), each its own node in the block's layer, so that nothing cutting the
 * block's fill (a clip-path) cuts it. kind, className, stands: as createFills. Returns { paint(blocks),
 * clear(), count }.
 */
export function createBars({ kind, className, stands }) {
  addStyle(STYLE);
  const bars = new Map(); // block -> its bar

  // Where a block's bar should be now (client coordinates), for the overlays' audit.
  const expected = (block) => {
    const shape = shapeOf(block);
    if (!shape) return null;
    const { left, top, width, height } = barOf(shape);
    return { left: shape.origin.left + left, top: shape.origin.top + top, right: shape.origin.left + left + width, bottom: shape.origin.top + top + height };
  };

  // Those standing now, for a note's bar to keep off them (sideBarsNow).
  barSets.add({ blocks: () => bars.keys(), expected });

  function paint(blocks) {
    const wanted = new Set(blocks);
    let changed = false;
    for (const [block, bar] of bars) {
      if (wanted.has(block)) continue;
      bar.remove();
      bars.delete(block);
      changed = true;
    }
    for (const block of wanted) {
      const shape = shapeOf(block);
      let bar = bars.get(block);
      if (!shape) {
        bar?.remove();
        continue;
      }
      if (!bar) {
        const node = element("div", { class: className });
        own(node, kind, { owner: block, alive: () => bars.get(block) === node && block.isConnected && stands(block), expected: () => expected(block) });
        bars.set(block, node);
        bar = node;
        changed = true;
      }
      if (bar.parentNode !== shape.layer) shape.layer.append(bar);
      const { left, top, width, height, cutTop, cutBottom } = barOf(shape);
      Object.assign(bar.style, {
        transform: `translate(${left}px, ${top}px)`, width: `${width}px`, height: `${height}px`,
        clipPath: cutTop || cutBottom ? `inset(${cutTop}px 0px ${cutBottom}px 0px)` : "",
        display: cutTop + cutBottom >= height ? "none" : "",
      });
    }
    if (changed) barsChanged();
  }

  function clear() {
    if (bars.size > 0) barsChanged();
    for (const bar of bars.values()) bar.remove();
    bars.clear();
  }

  return { paint, clear, get count() { return bars.size; } };
}
