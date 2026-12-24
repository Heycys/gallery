import { cancelOnEscape, endsGesture } from "./gesture.mjs";
import { hideTooltip } from "./tooltip.mjs";
import { addStyle, still } from "./ui.mjs";

// A button lifted and dragged into another place of its card, the others giving way: what the format bar's buttons
// (format-bar/reorder.mjs) and the icons of the types (type-grid.mjs) do alike, written once, so that both feel the same. Each
// says where its button lands and how its card is laid out; here is the press that becomes a drag (createLift), the others'
// slide (createGlide), the dragged one's settling into its place (settle) and the look of its copy that follows the pointer (LIFTED).

const DRAG_PAST = 4; // px the pointer moves pressed before a button is lifted (a Sheet's tab's, a database's view tab's)
/** ms each place slides in (a 选项卡 block's tabs, the workbench's tabs: transform .18s), and how: the card's change of rows too (format-bar/bar.mjs). */
export const SLIDE = 180;
export const EASE = "cubic-bezier(.2, 0, 0, 1)";
/** px round the places within which the one dragged still lands there; further, it is dimmed (`data-away`) and goes back where it was lifted. */
export const NEAR = 16;
/** The mark of the empty place where it would land. */
export const PLACE = "data-ge-place";
/** The class of the copy that follows the pointer. */
export const LIFTED = "ge-lifted";

const STYLE = `
  /* The copy that follows the pointer: lifted on a card's fill and shadow. */
  .${LIFTED} { left: 0; top: 0; box-sizing: border-box; border-radius: var(--ge-r-ctl); background: var(--ge-bg); box-shadow: var(--ge-shadow-card); color: var(--ge-ico); pointer-events: none; will-change: transform; transition: opacity .12s ease-out; }
  /* Too far from its card to land: let go there, it goes back. */
  .${LIFTED}[data-away] { opacity: .45; }
`;

/**
 * Presses that may become a drag. A press (the main button) moved past DRAG_PAST lifts what it is on: the pointer is held by
 * `holder` (press's), `attribute` stands on the document element (gestureLock's, the caller's sheet), any tooltip goes; then
 * every move is followed until it is let go (end(true), the click it ends with doing nothing) or given up (end(false)): Esc,
 * the window losing the focus, the page hidden, the capture lost, or `holder` gone from the page (its card closed by a
 * scroll). A press let go before that is a click, as ever.
 * lift(item, point): it is lifted (`item` press's, `point` { x, y } where it was pressed); follow(x, y): the pointer is there;
 * end(keep): it is over. Returns { press(event, item, holder): whether the press is taken, get active(), cancel() }.
 */
export function createLift({ attribute, lift, follow, end }) {
  addStyle(STYLE);
  let press = null; // { item, holder, x, y, pointer }
  let lifted = false;

  function onMove(event) {
    if (!press || event.pointerId !== press.pointer) return;
    if (!lifted) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) <= DRAG_PAST) return;
      lifted = true;
      hideTooltip();
      lift(press.item, { x: press.x, y: press.y });
      try { press.holder.setPointerCapture(event.pointerId); } catch {}
      document.documentElement.setAttribute(attribute, "");
      requestAnimationFrame(watch);
    }
    follow(event.clientX, event.clientY);
  }
  function onUp(event) {
    if (!press || event.pointerId !== press.pointer) return;
    if (lifted) eatClick(press.holder);
    finish(true);
  }
  // Its card gone meanwhile: the capture's loss is said to no node of it.
  function watch() {
    if (!lifted) return;
    if (press.holder.isConnected) requestAnimationFrame(watch);
    else finish(false);
  }
  // The click a drag ends with comes right after it, on what held the pointer.
  function eatClick(node) {
    const eat = (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    node.addEventListener("click", eat, true);
    setTimeout(() => node.removeEventListener("click", eat, true), 0);
  }
  // The press is over, and the drag it became.
  function finish(keep) {
    const dragged = lifted;
    press = null;
    lifted = false;
    removeEventListener("pointermove", onMove, true);
    removeEventListener("pointerup", onUp, true);
    if (!dragged) return;
    document.documentElement.removeAttribute(attribute);
    end(keep);
  }
  cancelOnEscape({ active: () => lifted, cancel: () => finish(false) });
  endsGesture({ active: () => lifted, cancel: () => finish(false), owns: (event) => event.target === press?.holder });

  return {
    press(event, item, holder) {
      if (event.button !== 0 || lifted) return false;
      finish(false);
      press = { item, holder, x: event.clientX, y: event.clientY, pointer: event.pointerId };
      addEventListener("pointermove", onMove, true);
      addEventListener("pointerup", onUp, true);
      return true;
    },
    get active() { return lifted; },
    cancel: () => finish(false),
  };
}

/**
 * A card laid out again with each of its nodes sliding from where it stood to where it is now (FLIP); under reduced motion
 * they stand there at once. `nodes()`: those in place, read before the change and after it; the empty place (PLACE) never
 * slides. `others({ before, now, first })`: slides of the caller's own for the nodes there on one side of the change alone
 * (`first` a Map of each node's rect before it), as [node, the transform it starts from, its opacity then or null].
 * Returns glide(change).
 */
export function createGlide({ nodes, others = () => [] }) {
  const touched = new Set();
  let runs = 0;
  return (change) => {
    const before = nodes();
    const first = new Map(before.map((node) => [node, node.getBoundingClientRect()]));
    change();
    if (still()) return;
    const now = nodes();
    for (const node of now) {
      touched.add(node);
      node.style.transition = "none";
      node.style.transform = "";
      node.style.opacity = "";
    }
    const moves = [];
    for (const node of now) {
      const was = first.get(node);
      if (!was || node.hasAttribute(PLACE) || !node.getClientRects().length) continue;
      const last = node.getBoundingClientRect();
      const [dx, dy] = [was.left - last.left, was.top - last.top];
      if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) moves.push([node, `translate(${dx}px, ${dy}px)`, null]);
    }
    moves.push(...others({ before, now, first }));
    for (const [node, from, opacity] of moves) {
      node.style.transform = from;
      if (opacity !== null) node.style.opacity = opacity;
    }
    if (moves.length > 0) void moves[0][0].offsetWidth; // laid out from there
    for (const [node, , opacity] of moves) {
      node.style.transition = `transform ${SLIDE}ms ${EASE}${opacity !== null ? `, opacity ${SLIDE}ms ${EASE}` : ""}`;
      node.style.transform = "";
      if (opacity !== null) node.style.opacity = "";
    }
    const run = ++runs;
    setTimeout(() => {
      if (run !== runs) return;
      for (const node of touched) {
        for (const name of ["transition", "transform", "opacity"]) node.style.removeProperty(name);
        if (node.getAttribute("style") === "") node.removeAttribute("style");
      }
      touched.clear();
    }, SLIDE + 40);
  };
}

/**
 * The copy that followed the pointer (`ghost`) goes by `frames` (its keyframes, from where it is into its place; null: it is
 * there) and is taken away, then `done()`, once; at once under reduced motion. Returns what ends it at once.
 */
export function settle(ghost, frames, done) {
  let over = false;
  const finish = () => {
    if (over) return;
    over = true;
    ghost.remove();
    done();
  };
  const animation = frames && !still() ? ghost.animate?.(frames, { duration: SLIDE, easing: EASE, fill: "forwards" }) : null;
  if (animation) {
    animation.onfinish = finish;
    setTimeout(finish, SLIDE + 200); // a page hidden meanwhile runs no animation
  } else finish();
  return finish;
}
