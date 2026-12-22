import { Z } from "../../shared/layers.mjs";
import { own } from "./overlays.mjs";
import { addStyle, element, mount } from "./ui.mjs";

// The pale field over what is typed for a menu that filters by it (--ge-field, with no outline: a
// 5.5px outline of the same color round it, which Chrome rounds to 6px corners, covered the characters
// beside what is typed and reached over the lines above and below, the user's of 2026-11-20): the "@" menu's (at-menu/) and
// the "/" menu's (slash-menu/), one look for both. A box for each line what is typed runs over, as high
// as the line it stands in (its line-height: room above and below the text, none in the lines beside), as
// wide as the text and PAD more on each side where there is room: up to the character before it on its
// line, the character after it, the block's edge, none where a character stands right beside (the user's
// of 2026-12-04: a box wrapped tight round the text looked cramped; of 2026-11-20: it covered no
// character beside what is typed). Its corners 6px round as the menus' fields are (a square box was a user's
// 2026-12-04 report; 0.5px until then), its gray --ge-hover (--ge-field, 3%, was too pale, 2026-12-04), and
// on the last one, where asked, a hint after it in the tertiary gray
// (链接到页面或文件…, 输入以搜索), dropped where it would pass the block's right edge. It is drawn over the
// text, not in it: the block holds the characters typed and nothing else, so that an input method,
// offsets, undo and a commit know nothing of it. Painted again with nothing moved it writes nothing: in
// a detail card it stands among what the page's mutations are read from (frames.mjs).

const STYLE = `
  .ge-typed { position: fixed; left: 0; top: 0; z-index: ${Z.mark}; box-sizing: border-box; pointer-events: none; white-space: nowrap;
    border-radius: 6px; background: var(--ge-hover); color: var(--ge-tx3); }
  /* What is typed at a block's very start stands PAD in while the field is drawn, so that the field's room before it
     stays inside the block (the user's of 2026-12-04: rather than reaching past the block's left edge). */
  [data-ge-editing] [data-ge-typed-lead] { text-indent: 6px; }
`;
const PAD = 6; // the room the box leaves either side of what is typed, where nothing stands there

// Whether a stretch of a block cloned (`held`) holds a chip or a picture.
const chipOrPicture = (held) => Boolean(held.querySelector("[data-ge-atom], img"));

// Whether a stretch cloned holds a line break.
function holdsBreak(held) {
  const walker = document.createTreeWalker(held, NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.nodeName === "BR") return true;
  return false;
}

// Whether nothing stands before `range` in `host` (no words, no chip, no picture, no line break): typed at its very start.
function atStart(range, host) {
  const before = document.createRange();
  before.selectNodeContents(host);
  before.setEnd(range.startContainer, range.startOffset);
  const held = before.cloneContents();
  return held.textContent.replaceAll(String.fromCharCode(0x200b), "").trim() === "" && !chipOrPicture(held) && !holdsBreak(held);
}

// The room on `rect`'s line before (or after) `range` in `host`, up to PAD: to the nearest character's box
// on that line (none there: PAD, past the block's edge as a field's padding may go).
function room(range, host, rect, after) {
  const rest = document.createRange();
  rest.selectNodeContents(host);
  if (after) rest.setStart(range.endContainer, range.endOffset);
  else rest.setEnd(range.startContainer, range.startOffset);
  const sameLine = (other) => other.width > 0 && other.bottom > rect.top + 1 && other.top < rect.bottom - 1;
  const gaps = [...rest.getClientRects()].filter(sameLine).map((other) => (after ? other.left - rect.right : rect.left - other.right));
  return Math.max(0, Math.min(PAD, ...gaps));
}

/**
 * name: the class of its boxes (beside ge-typed: ge-at, ge-slash); kind: what owns them (overlays.mjs).
 * paint(range, host, hint): the field over `range` of `host`, `hint` (words, or null) after its last line;
 * returns the boxes of the range's lines (none: an empty list). clear(): nothing drawn. drawn: what it shows, as a key. nodes: its boxes.
 */
export function createTypedField(name, kind) {
  addStyle(STYLE);
  const marks = [];
  let drawn = ""; // what the field shows, as a key
  let led = null; // the block whose start stands PAD in for the field (data-ge-typed-lead)

  function lead(host) {
    if (led === host) return;
    led?.removeAttribute("data-ge-typed-lead");
    led = host;
    led?.setAttribute("data-ge-typed-lead", "");
  }

  function clear() {
    marks.splice(0).forEach((mark) => mark.remove());
    drawn = "";
    lead(null);
  }

  function paint(range, host, hint = null) {
    lead(atStart(range, host) ? host : null); // before measuring: the text stands in by then
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
    const { right, left: hostLeft } = host.getBoundingClientRect();
    const hostStyle = getComputedStyle(host);
    const inner = hostLeft + parseFloat(hostStyle.borderLeftWidth) + parseFloat(hostStyle.paddingLeft); // where the block's text may start
    const key = JSON.stringify([rects.map(({ left, top, width, height }) => [left, top, width, height]), hint, right]);
    if (key === drawn) return rects;
    marks.splice(0).forEach((mark) => mark.remove()); // the boxes only: the block's start stays in (lead, above)
    drawn = key;
    const { font } = getComputedStyle(host);
    // A line's own height: what its text's element sets (a text's box is its font's, which a tight line-height is under).
    const owner = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const line = parseFloat(getComputedStyle(owner ?? host).lineHeight); // "normal": NaN, the text's box stands
    rects.forEach((rect, index) => {
      const high = line > 0 ? line : rect.height;
      const top = rect.top + (rect.height - high) / 2;
      // Room either side: before the first line's start, after the last line's end (a line the text wraps over runs to the edge).
      // Never past the block's left edge (a line the text wraps to starts at it; the block's start stands in, above).
      const before = index === 0 ? Math.min(room(range, host, rect, false), Math.max(0, rect.left - inner)) : 0;
      const after = index === rects.length - 1 ? room(range, host, rect, true) : 0;
      const mark = mount(own(element("div", { class: `ge-typed ${name}` }), kind, { alive: () => marks.includes(mark) }));
      const tight = { transform: `translate(${rect.left - before}px, ${top}px)`, height: `${high}px`, width: `${rect.width + before + after}px`, paddingLeft: "", paddingRight: "" };
      Object.assign(mark.style, tight);
      if (hint && index === rects.length - 1) {
        Object.assign(mark.style, { font, lineHeight: `${high}px`, paddingLeft: `${before + rect.width}px`, paddingRight: `${PAD}px`, width: "" });
        mark.textContent = hint;
        if (rect.left - before + mark.offsetWidth > right + PAD) {
          mark.textContent = "";
          Object.assign(mark.style, tight);
        }
      }
      marks.push(mark);
    });
    return rects;
  }

  return {
    paint, clear,
    /** What it shows, as a key: changed when it was drawn anew. */
    get drawn() { return drawn; },
    /** Its boxes, to keep in the top layer when a dialog opens. */
    get nodes() { return [...marks]; },
  };
}

/** Whether nothing follows `typed` in `host` (no words, no chip, no picture): only then is there room for a hint. */
export function nothingAfter(host, typed) {
  const rest = document.createRange();
  rest.selectNodeContents(host);
  rest.setStart(typed.endContainer, typed.endOffset);
  const held = rest.cloneContents();
  return held.textContent.trim() === "" && !chipOrPicture(held);
}
