import { MARK_DRAWN, drawMarkDone } from "../../shared/mark-done.mjs";
import { MARKS_OUT, still } from "./ui.mjs";

// 标为已完成 pressed on a note's card: its check is drawn, then the card and what marks its words fade out together (docs/editor.md "Cards
// in the margin", "Where each stands"). One for every card of a note: a document's (annotate/), a plain page's (web-notes.mjs), a
// Markdown's source view's (text-view/notes.mjs).

/** What goes fades over this long: as 确认's marks do (ui.mjs MARKS_OUT, 160ms). */
export const FADE = MARKS_OUT;

/**
 * The check drawn in `card`'s 标为已完成 (shared/mark-done.mjs), as what it says is done, before the card fades: only where it shows
 * (in the margin at rest it does not). Returns { after, back }: how long that takes, in ms (0 where it does not show), and a
 * function that empties the square again.
 */
export function tickOff(card) {
  const node = card?.node;
  if (!node?.isConnected || card.tick.hidden || getComputedStyle(card.tick).opacity === "0") return { after: 0, back: () => {} };
  node.setAttribute("data-ticked", "");
  const empty = drawMarkDone(card.tick.firstElementChild, { still: still() });
  return {
    after: MARK_DRAWN,
    back: () => {
      node.removeAttribute("data-ticked");
      empty();
    },
  };
}

/** How long what goes is on the page, from the press: its check drawn (`after`: tickOff), then the fade; no fade where nothing may move. */
export const goesIn = (after = 0) => after + (still() ? 0 : FADE);

/**
 * What goes as 标为已完成 is pressed (the user's 2026-12-17: “点击已完成就直接淡出消失就好”): `nodes` (its card, its marker, its bar, its
 * blocks' fill) and its words' mark (annotate/card.mjs GOING, by --ge-note-fade on `words`, the element holding them) fade out
 * together over FADE, once its check is drawn (`after`, ms), each left at 0 until its owner takes it away; at once then where
 * nothing may move (still). Returns a function that brings them back.
 */
export function fadeGoing(nodes, { words = null, after = 0 } = {}) {
  const motion = still() ? { duration: 0, delay: after, fill: "forwards" } : { duration: FADE, delay: after, easing: "ease-out", fill: "forwards" };
  const runs = nodes.filter(Boolean).map((node) => node.animate([{ opacity: 1 }, { opacity: 0 }], motion));
  if (words) runs.push(words.animate([{ "--ge-note-fade": 1 }, { "--ge-note-fade": 0 }], motion));
  return () => { for (const run of runs) run.cancel(); };
}
