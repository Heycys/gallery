import { ZWSP, blank } from "../../../shared/inline-spacing.mjs";
import { atomOf, editable, select } from "../caret.mjs";

// Line breaks beside a chip of the text (a formula, a link shown with its icon, a page block). Chrome
// takes a place right before a formula for the start of a line with nothing on it (KaTeX's MathML,
// out of the flow, starts the chip), and gives such a line a <br> of its own: a deletion that took the
// last character between two chips put one between them, and Shift+Enter right before a formula put
// two, a line left empty between. Each was a line break of the text, saved as one, and the formula
// stood at the start of the next line with room for it above (a reader's on 0.4.1, 2026-12-04, after
// Backspace in front of a formula). So a <br> the browser's edit added right before a chip, more than
// the edit asked for (a deletion none, a line break one), goes as the edit's input comes (`breaksAfter`,
// what stood before it taken at its beforeinput, `breaksBefore`), in the edit's undo step. And a <br>
// right before a chip, there already (written so, or made before this), goes with Backspace at the
// start of that chip's line (`takeBreak`, on the key's keydown): Chrome puts that caret at the end of
// the line above, and deleted the character before the break instead, the formula never coming up.

// The node right before (or after) the caret place (node, offset), empty text and pads skipped; null
// with text in between.
function beside(node, offset, after) {
  let from;
  if (node.nodeType === 3) {
    const rest = after ? node.data.slice(offset) : node.data.slice(0, offset);
    if (rest.replaceAll(ZWSP, "") !== "") return null;
    from = after ? node.nextSibling : node.previousSibling;
  } else from = after ? node.childNodes[offset] : node.childNodes[offset - 1];
  while (from && blank(from)) from = after ? from.nextSibling : from.previousSibling;
  return from ?? null;
}

// Whether `node` is a line break standing right before a chip of the text.
const beforeChip = (node) => node?.nodeName === "BR" && Boolean(atomOf(beside(node.parentNode, [...node.parentNode.childNodes].indexOf(node) + 1, true)));

let before = null; // { host, breaks }: the line breaks a text block held as the browser's edit began

/** The browser's edit of `host` about to happen (its beforeinput): the line breaks it holds, for breaksAfter. */
export function breaksBefore(host) {
  before = { host, breaks: new Set(host.querySelectorAll("br")) };
}

/**
 * The browser's edit of `host` done (its input, of `type`): a line break it added right before a chip,
 * past what the edit asked for (insertLineBreak one, a deletion none), goes. Whether one went.
 */
export function breaksAfter(host, type) {
  const had = before?.host === host ? before.breaks : null;
  before = null;
  if (!had) return false;
  const added = [...host.querySelectorAll("br")].filter((node) => !had.has(node) && editable(node) === host);
  let extra = added.length - (type === "insertLineBreak" ? 1 : 0);
  let went = false;
  for (const node of added.reverse()) {
    if (extra <= 0) break;
    if (!beforeChip(node)) continue;
    node.remove();
    extra--;
    went = true;
  }
  return went;
}

/**
 * Backspace with the caret right after a line break that stands right before a chip (the start of the
 * chip's line): the break goes, the caret before the chip. Whether it went (the key's then, editor.mjs
 * records the step).
 */
export function takeBreak(host) {
  const selection = getSelection();
  if (!selection.rangeCount || !selection.isCollapsed) return false;
  const { startContainer: node, startOffset: offset } = selection.getRangeAt(0);
  if (!host.contains(node)) return false;
  const lineBreak = beside(node, offset, false);
  if (!beforeChip(lineBreak) || editable(lineBreak) !== host) return false;
  const chip = beside(lineBreak.parentNode, [...lineBreak.parentNode.childNodes].indexOf(lineBreak) + 1, true);
  lineBreak.remove();
  const caret = host.ownerDocument.createRange();
  caret.setStartBefore(chip);
  caret.collapse(true);
  select(caret);
  return true;
}
