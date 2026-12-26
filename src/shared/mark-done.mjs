import { UI_ICONS } from "./ui-icons.mjs";

// 标为已完成's mark and the check drawn in it as it is pressed (the user's 2026-12-26: “建议这个图标换成圆角矩形，然后点一下里面有一个
// 打钩的动画，勾的末尾段是可以延伸一点和圆角矩形线条重叠了，当然矩形的那部分线条要消失，这种比较清晰”): at rest an empty rounded square
// (UI_ICONS.markDone), never a check, which read as "confirm"; pressed, the check goes from its lower left out through the square's
// upper right corner, and the square's line gives way there as it comes, a gap with two round ends (docs/editor.md "Cards in the
// margin"). One mark for the one action wherever it is: a card's button (src/editor/page/annotate/card.mjs, the text view's
// text-view/notes.mjs) and the workbench's list (features/annotate/StagedList.tsx).

/** How long the check takes, in ms: what goes with it (the card's fade, the menu's closing) waits for it. */
export const MARK_DRAWN = 240;

// The square as one line round from where the check crosses it (its corner's arc) and back, and the check, on the 20 grid. The gap
// takes GAP.after of the line's way past the crossing and GAP.before of it before: 3.5 to either side of the check, square to it.
const SQUARE = "M15.58 4.86A3 3 0 0 1 16.25 6.75v6.5a3 3 0 0 1-3 3h-6.5a3 3 0 0 1-3-3v-6.5a3 3 0 0 1 3-3h6.5a3 3 0 0 1 2.33 1.11";
const ROUND = 44.85;
const GAP = { after: 4.76, before: 4 };
const CHECK = "M6.9 9.9l2.35 2.35L17 3.2";
const LONG = 15.24;
const NEAR = 10.2; // the check this far along (3 short of the square's line): the line begins to give way

const STEPS = 12;
/** What is drawn at `time` (0 to 1): how much of the check, and how much of the gap is open. */
export function markAt(time) {
  const check = (1 - Math.cos(Math.PI * time ** 0.8)) / 2; // a hand's: off at once, slower into its end
  const past = Math.min(1, Math.max(0, (check * LONG - NEAR) / (LONG - NEAR)));
  return { check, gap: past * past * (3 - 2 * past) };
}
const squareAt = (gap) => {
  const drawn = ROUND - gap * (GAP.after + GAP.before);
  return { strokeDasharray: `${drawn.toFixed(3)} ${(ROUND - drawn).toFixed(3)}`, strokeDashoffset: `${(-gap * GAP.after).toFixed(3)}` };
};

/**
 * The check drawn in `svg` (the mark's own <svg>) over MARK_DRAWN, there at once with `still` (nothing may move). Returns a function
 * that makes it the empty square again (what was pressed was not done).
 */
export function drawMarkDone(svg, { still = false } = {}) {
  if (!svg) return () => {};
  const doc = svg.ownerDocument;
  const path = (d, length) => {
    const node = doc.createElementNS("http://www.w3.org/2000/svg", "path");
    node.setAttribute("d", d);
    node.setAttribute("pathLength", String(length));
    return node;
  };
  const square = path(SQUARE, ROUND);
  const check = path(CHECK, LONG);
  svg.replaceChildren(square, check);
  svg.setAttribute("data-drawn", "");
  // As it ends up; the animations below bring it there.
  Object.assign(square.style, squareAt(1));
  if (!still && square.animate) {
    const times = Array.from({ length: STEPS + 1 }, (_, step) => step / STEPS);
    square.animate(times.map((time) => squareAt(markAt(time).gap)), { duration: MARK_DRAWN });
    // (The gap after its part drawn longer than all of it: no round end of the next one at its foot.)
    check.animate(times.map((time) => ({ strokeDasharray: `${(markAt(time).check * LONG).toFixed(3)} ${LONG * 2}` })), { duration: MARK_DRAWN });
  }
  return () => {
    svg.innerHTML = UI_ICONS.markDone.body;
    svg.removeAttribute("data-drawn");
  };
}
