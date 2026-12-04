import { atomOf, editable } from "./caret.mjs";
import { isHost, textEnd } from "./core.mjs";
import { drawnBox, layoutRatio } from "./geometry.mjs";
import { addStyle } from "./ui.mjs";
import { ZWSP } from "../../shared/inline-spacing.mjs";

// What fills a chip of the text (core.mjs: a formula, a link shown with its icon, a page block): one
// box around all of it, a chip being one whole, the same box for every fill it shows: its gray under
// the pointer (its component's --ge-chip-hover: a formula's, components/math/page.mjs, a page block's,
// links/), a formula's tint while its box is open, and the blue of a selection holding it whole (the
// browser's in a block, the page's across blocks: fillHeld), which the browser would paint on the
// pieces of the chip that hold text, in strips as broken as they are (so nothing is painted inside a
// chip). The box is as high as its line, the line the words selected beside it are painted on
// (lineBoxes): its top and bottom theirs, out to the drawing of a formula taller than the line (a
// fraction, a root) as the line itself is; across, the chip's place in the line, the hair of room at a
// formula's sides with it, where the words' strips stop. Its corners are round (4px) but where a
// selection goes on past it, there square, as the strip beside it is: under the pointer, with its box
// open or selected alone, one round box, and selected among words a piece of their strip. The user's,
// 2026-12-05: the blue over a formula stood a device pixel above the words' strip on its line and its
// gray was another box than its blue; the gray and the blue one box, on the line as the words are.
//   The box is a ::after of the chip behind its drawing, which takes a chip of any display and moves
// nothing, placed by its insets onto the line's very edges (in the layout's own units: lineBoxes, at),
// so that the browser rounds its edges to the screen's pixels as it rounds the line's. (A chip the line
// wraps fills its pieces instead, the formula's background on each line, out to its drawing.) How far
// it goes is known only by measuring, so it is measured for the chips that show a fill and written in a
// style sheet of the page's own, as is which chips those are, no attribute of theirs: nothing here
// enters a block's snapshots or the file, or reaches what the editor's observers watch, and a selection
// that holds no chip, and a caret moving, cost nothing but the look at it.

const STYLE = `
  [data-ge-editing] [data-ge-atom]::selection, [data-ge-editing] [data-ge-atom] ::selection { background-color: transparent; }
`;
const RADIUS = 4; // a chip's corners where nothing goes on past it

let sheet = null; // made as the page starts editing: the import reads the editor's modules with no page
let hovered = null; // the chip under the pointer, or the last one
let edited = null; // the formula whose box is open
let selected = []; // the chips the browser's selection holds whole
let selectedJoins = ""; // where it goes on past each of them (goesOn)
let held = []; // the chips the page's selection across blocks holds whole (text-select/)
let heldRanges = new Map(); // its text in each block it holds (text-select/: by block)

// How far up and down a formula's drawing goes (window px), or null for a chip with no drawing.
function drawingOf(chip) {
  const boxes = [...chip.querySelectorAll(".katex-base")].map(drawnBox);
  return boxes.length > 0 ? { top: Math.min(...boxes.map((box) => box.top)), bottom: Math.max(...boxes.map((box) => box.bottom)) } : null;
}

// An element's font size and line height (px; 0 for "normal"), read once a measuring.
function styles() {
  const known = new Map();
  return (element) => {
    if (!known.has(element)) {
      const style = getComputedStyle(element);
      known.set(element, { size: style.fontSize, high: parseFloat(style.lineHeight) || 0, inline: style.display === "inline" });
    }
    return known.get(element);
  };
}

// The box a line gives text whose letters stand at `rect` (a text's rect: its font's ascent and descent)
// in a line height of `high`: that high, the room above the letters half of what the letters leave of it,
// rounded down to a layout pixel (geometry.mjs layoutRatio), as Chrome splits it (its half-leading),
// the rest below. Split evenly it was up to a device pixel above where the browser paints the line selected
// (0.75 at 125%, a 26px line of letters 20px high), and a chip's fill taken from it stood a pixel above the
// words' strip: a row of the blue twice over at its top, a row of none under it.
function boxOf(rect, high) {
  if (!high) return { top: rect.top, bottom: rect.bottom };
  const ratio = layoutRatio();
  const above = Math.floor(((high - rect.height) * ratio) / 2 + 1e-3) / ratio;
  return { top: rect.top - above, bottom: rect.top - above + high };
}

// Where a chip stands on its lines (window px), a band for each line: the box its line gives it (boxOf, of
// its own text's rect: an inline chip's), a formula's own (KaTeX's line height, its .katex-html) and all
// of its drawing there (KaTeX's boxes, the struts of its lines, inside their padding: geometry.mjs
// drawnBox); one of the page's own boxes (placeholder.mjs) stands at the line's top, a line high at the
// least. A chip the line wraps stands on each line it is on with the piece there, never on one band as
// high as all of them: that one took the lines it spans for one, and every chip selected on them was
// filled as high as two lines, over the words of the line below (a formula ending a line, a reader's on
// 0.4.1, 2026-12-04).
function bandsOf(chip, styleOf = styles()) {
  const own = styleOf(chip);
  if (!own.inline) {
    const { top, bottom } = chip.getBoundingClientRect();
    return [{ top, bottom: Math.max(bottom, top + styleOf(chip.parentElement).high) }];
  }
  const pieces = [...chip.getClientRects()].filter((rect) => rect.width > 0 || rect.height > 0);
  const lines = pieces.length > 0 ? pieces : [chip.getBoundingClientRect()];
  const html = chip.querySelector(".katex-html");
  const inner = html ? [...html.getClientRects()].map((rect) => boxOf(rect, styleOf(html).high)) : [];
  const drawn = [...chip.querySelectorAll(".katex-base")].map(drawnBox);
  return lines.map((piece) => {
    const band = boxOf(piece, own.high);
    const middle = (piece.top + piece.bottom) / 2;
    const on = (box) => lines.length === 1 || ((box.top + box.bottom) / 2 >= piece.top - 1 && (box.top + box.bottom) / 2 <= piece.bottom + 1) || (middle >= box.top && middle <= box.bottom);
    for (const box of [...inner, ...drawn].filter(on)) {
      band.top = Math.min(band.top, box.top);
      band.bottom = Math.max(band.bottom, box.bottom);
    }
    return band;
  });
}

/** Where a chip of the text shows, all of it (window px): its drawing and its fill (bandsOf, its line). What stands by a formula stands clear of this. */
export function chipBox(chip) {
  const { left, right, top, bottom, width } = chip.getBoundingClientRect();
  const host = editable(chip.parentElement) ?? chip.parentElement;
  const [band] = bandsOf(chip);
  const line = lineAt(lineBoxes(host), band.top, band.bottom);
  const drawing = drawingOf(chip) ?? { top, bottom };
  const box = { top: Math.min(top, drawing.top, line.top), bottom: Math.max(bottom, drawing.bottom, line.bottom) };
  return { left, right, width, ...box, height: box.bottom - box.top };
}

/**
 * The lines of text block `host` as the browser lays them out (its line boxes; window px, top to
 * bottom), which the browser paints a selection on them as high as: each the boxes of what stands on it
 * joined, as a line box holds them: of every piece of its text (boxOf: each in its own size and line
 * height, inline code too) and line break, and each chip's (bandsOf); a line of nothing but text of
 * another size than the block's (inline code alone) a line high around that besides (the block's own
 * line height, which the line's strut takes). Two lines one after the other meet, as line boxes stack.
 * Not the text of a block it holds (a list item's lists).
 */
export function lineBoxes(host) {
  const styleOf = styles();
  const own = styleOf(host);
  const heldBlocks = [...host.childNodes].slice(textEnd(host)); // a list item's lists (none in other blocks)
  const bands = []; // { top, bottom, own: of text in the block's own size, or a chip }
  const struts = []; // around text of another size, the block's line height
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) => {
    if (node.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
    if (node.hasAttribute("data-ge-atom")) {
      bands.push(...bandsOf(node, styleOf).map((band) => ({ ...band, own: true })));
      return NodeFilter.FILTER_REJECT;
    }
    if (heldBlocks.includes(node) || (isHost(node) && node.getAttribute("contenteditable") === "true")) return NodeFilter.FILTER_REJECT;
    return node.localName === "br" ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
  });
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === 3) range.selectNodeContents(node);
    else range.selectNode(node);
    const style = styleOf(node.parentElement);
    const ownSize = style.size === own.size;
    for (const rect of range.getClientRects()) {
      if (rect.height === 0) continue;
      bands.push({ ...boxOf(rect, style.high || own.high), own: ownSize });
      if (!ownSize) {
        const middle = (rect.top + rect.bottom) / 2;
        const half = (own.high || rect.height) / 2;
        struts.push({ top: middle - half, bottom: middle + half });
      }
    }
  }
  const lines = [];
  const join = (band) => {
    const line = lines.find((each) => band.top < each.bottom - 1 && band.bottom > each.top + 1);
    if (!line) return lines.push({ top: band.top, bottom: band.bottom, own: band.own });
    line.top = Math.min(line.top, band.top);
    line.bottom = Math.max(line.bottom, band.bottom);
    line.own ||= band.own;
  };
  for (const band of bands.sort((a, b) => a.top - b.top)) join(band);
  for (const strut of struts) {
    const middle = (strut.top + strut.bottom) / 2;
    const line = lines.find((each) => middle >= each.top && middle <= each.bottom);
    if (line && !line.own) {
      line.top = Math.min(line.top, strut.top);
      line.bottom = Math.max(line.bottom, strut.bottom);
    }
  }
  lines.sort((a, b) => a.top - b.top);
  for (let index = 1; index < lines.length; index++) {
    const above = lines[index - 1];
    const below = lines[index];
    if (below.top !== above.bottom && Math.abs(below.top - above.bottom) < (own.high || below.bottom - below.top) / 2) above.bottom = below.top = (above.bottom + below.top) / 2;
  }
  return lines.map(({ top, bottom }) => ({ top, bottom }));
}

/** The line of `lines` (lineBoxes) a box from `top` to `bottom` stands on: the one holding its middle, else the nearest. */
export function lineAt(lines, top, bottom) {
  const middle = (top + bottom) / 2;
  let best = null;
  let distance = Infinity;
  for (const line of lines) {
    const off = middle < line.top ? line.top - middle : middle > line.bottom ? middle - line.bottom : 0;
    if (off < distance) {
      best = line;
      distance = off;
    }
  }
  return best ?? { top, bottom };
}

// The lines the chips `chosen` stand on, by chip: as the browser fills a line for the words selected
// on it, its line box (`known`: lines of blocks measured already, by block).
function linesOf(chosen, known = new Map()) {
  const lines = new Map();
  const styleOf = styles();
  for (const chip of chosen) {
    const host = editable(chip.parentElement) ?? chip.parentElement;
    if (!known.has(host)) known.set(host, lineBoxes(host));
    const [band] = bandsOf(chip, styleOf);
    lines.set(chip, lineAt(known.get(host), band.top, band.bottom));
  }
  return lines;
}

// Whether selection `range` goes on past `chip` (`after` it, else before it): holds something shown
// there, words (a space too), another chip or a line break, on its line or another one.
function goesOn(range, chip, after) {
  if (!range) return false;
  const rest = document.createRange();
  try {
    if (after) {
      rest.setStartAfter(chip);
      rest.setEnd(range.endContainer, range.endOffset);
    } else {
      rest.setStart(range.startContainer, range.startOffset);
      rest.setEndBefore(chip);
    }
  } catch {
    return false;
  }
  if (rest.collapsed) return false;
  if (rest.toString().replaceAll(ZWSP, "") !== "") return true;
  const host = editable(chip.parentElement) ?? chip.parentElement;
  return [...host.querySelectorAll("[data-ge-atom], br")].some((node) => node !== chip && rest.intersectsNode(node));
}

// An inset that puts an edge of the chip's fill `value` px from its own edge in the layout's own units:
// its line's edge exactly, not a sixty-fourth of a layout pixel short of it, which the browser may round
// to another row of pixels than the line's (a line ending half into one, at 125%).
const at = (value) => (Math.abs(value) < 1e-6 ? "0px" : `${value + Math.sign(value) * 0.002}px`);

// The rules of one chip (on `line`): its fill's box and the fill it shows (`fill`: "select", "edit" or
// none; `hover`: it takes its gray under the pointer; `joins`: the sides where a selection goes on past
// it). Its name stands three times, for its rules to outweigh the looks it has under the pointer and of
// its own.
function rulesOf(chip, line, { fill, hover, joins }) {
  const name = `[data-ge-editing] ${`[data-ge-atom="${chip.getAttribute("data-ge-atom")}"]`.repeat(3)}`;
  const formula = chip.querySelector(".katex");
  const rules = [];
  if (chip.getClientRects().length > 1) {
    // Wrapped: the formula's background on each of its pieces, as tall as its drawing there, by a
    // padding above and below, which moves nothing (a padding of an inline box counts for no line).
    const drawing = drawingOf(chip);
    if (drawing && formula) {
      const inner = chip.querySelector(".katex-html").getBoundingClientRect();
      const reach = { top: Math.min(inner.top, drawing.top), bottom: Math.max(inner.bottom, drawing.bottom) };
      if (reach.top < inner.top || reach.bottom > inner.bottom) rules.push(`${name} .katex { padding-block: ${inner.top - reach.top}px ${reach.bottom - inner.bottom}px; }`);
    }
    if (fill === "select") rules.push(`${name}${formula ? " .katex" : ""} { background: var(--ge-select); border-radius: 0; }`);
    return rules;
  }
  const box = chip.getBoundingClientRect(); // where the insets of its ::after start (an inline's own box)
  const style = getComputedStyle(chip);
  const corner = (joined) => (joined ? "0" : `${RADIUS}px`);
  const left = corner(joins.left);
  const right = corner(joins.right);
  rules.push(`${name} { position: relative; isolation: isolate; }`);
  rules.push(`${name}::after { content: ""; position: absolute; inset: ${at(line.top - box.top)} ${at(-(parseFloat(style.marginRight) || 0))} ${at(box.bottom - line.bottom)} ${at(-(parseFloat(style.marginLeft) || 0))}; z-index: -1; border-radius: ${left} ${right} ${right} ${left}; background: transparent; pointer-events: none; }`);
  const own = `${name}${formula ? `, ${name} .katex` : ""}`;
  if (fill) {
    rules.push(`${own} { background: transparent; box-shadow: none; }`);
    rules.push(`${name}::after { background: var(${fill === "select" ? "--ge-select" : "--ge-fill"}); }`);
  } else if (hover) {
    rules.push(`${name}:hover${formula ? `, ${name}:hover .katex` : ""} { background: transparent; box-shadow: none; }`);
    rules.push(`${name}:hover::after { background: var(--ge-chip-hover, transparent); }`);
  }
  return rules;
}

// What one chip shows: selected (by the browser in a block or the page across blocks), its box open, or
// its gray under the pointer; and where the selection holding it goes on past it.
function lookOf(chip, filled) {
  if (filled.has(chip)) {
    const range = held.includes(chip) ? heldRanges.get(editable(chip.parentElement) ?? chip.parentElement) : (getSelection().rangeCount ? getSelection().getRangeAt(0) : null);
    return { fill: "select", joins: { left: goesOn(range, chip, false), right: goesOn(range, chip, true) } };
  }
  if (chip === edited && chip.getAttribute("data-ge-formula-edit") === "") return { fill: "edit", joins: {} };
  return { fill: null, hover: !chip.matches("[data-ge-empty], [data-ge-own], [data-ge-formula-edit]"), joins: {} };
}

// A sheet written anew is looked at against the whole page (10ms on a page of a thousand blocks): only
// when it changes. `known`: lines of blocks measured just now (lineBoxes, by block, in the window), not
// measured again; none kept for a later write (the page may have scrolled by then).
let written = "";
function write(known = new Map()) {
  const filled = new Set([...selected, ...held].filter((chip) => chip.isConnected));
  // Not a formula block's chip: its block takes its fill (components/math/page.mjs).
  const chips = [...new Set([hovered, edited, ...filled])].filter((chip) => chip?.isConnected && !chip.classList.contains("ge-math-chip"));
  const lines = linesOf(chips, known);
  const rules = chips.flatMap((chip) => rulesOf(chip, lines.get(chip), lookOf(chip, filled))).join("\n");
  if (rules !== written) sheet?.replaceSync((written = rules));
}

/** The formula whose box is open, drawn anew by what is typed (null: none). */
export function fillEdited(chip) {
  edited = chip;
  write();
}

/**
 * The chips the page's selection across blocks holds whole (text-select/; [] when it is let go),
 * filled as those the browser's selection holds in a block are; `lines`: their blocks' lines measured
 * already (lineBoxes, by block), else measured here; `ranges`: its text in each block (by block), where
 * it goes on past a chip.
 */
export function fillHeld(chips, lines = new Map(), ranges = new Map()) {
  held = chips;
  heldRanges = ranges;
  write(lines);
}

/** Start following the pointer and the selection on the page (`isEditing`: the page edits). */
export function connectChipFills(isEditing) {
  addStyle(STYLE);
  sheet = new CSSStyleSheet();
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  // A chip entered from outside it is measured again (the text may have moved since), not as the
  // pointer goes over the boxes inside it.
  document.addEventListener("mouseover", (event) => {
    const chip = isEditing() ? atomOf(event.target) : null;
    if (!chip || (chip === hovered && chip.contains(event.relatedTarget))) return;
    hovered = chip;
    write();
  }, true);
  document.addEventListener("selectionchange", () => {
    const selection = getSelection();
    const around = isEditing() && selection.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0).commonAncestorContainer : null;
    const chips = around ? [...(around.nodeType === 1 ? around : around.parentElement).querySelectorAll("[data-ge-atom]")].filter((chip) => selection.containsNode(chip)) : [];
    // Drawn again when the chips it holds change, or where it goes on past one of them (its ends moved).
    const range = chips.length > 0 ? selection.getRangeAt(0) : null;
    const joins = chips.map((chip) => `${goesOn(range, chip, false)} ${goesOn(range, chip, true)}`).join();
    if (chips.length === selected.length && chips.every((chip, index) => chip === selected[index]) && joins === selectedJoins) return;
    selected = chips;
    selectedJoins = joins;
    write();
  });
}
