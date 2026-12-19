// How a press gesture ends besides the pointer coming up (docs/editor.md, "Overlays"): resizing a
// card, dragging a gap between columns, drawing a box selection and selecting text across blocks
// all end the same ways, written once here. Each keeps its own state machine and what it does on
// letting go; only the ways of giving up are shared, and every one of them is idempotent.

/**
 * The page locked while a gesture is under way, the tool having set `attribute` (a name, or
 * name="value") on the document element: the cursor it asks for (`cursor`) shows wherever the
 * pointer goes, and, with `select`, nothing gets selected. Returns the CSS; `select` is a listener.
 *
 * Neither restyles the page. A rule for "everything while this happens" (`html[attribute] *`) did,
 * whole, as the attribute came and went: on a page of 42,000 elements (750 formulas, the user's of
 * 2026-12-07) 600ms as a box selection or a drag began and again as it ended, the pointer held still
 * meanwhile; so did the cursor or user-select on the root alone, each inherited by every element
 * (60ms). So: the cursor is the element's that holds the pointer capture (`holder`, a selector; the
 * document element when none is said), as Chrome shows that element's cursor while it holds it and
 * none of those under the pointer (event_handler.cc GetMouseEventTarget: the capture target stands for
 * the hit test, for the cursor and the hover alike); the root's cursor is not handed down (its body's
 * `auto`, the root's own before), so the root alone is restyled. !important, as the holder has a rule
 * of its own for its cursor (a grip's grab, a table's resize bar). And no selection starts while the
 * attribute is on (its `selectstart` cancelled, Chrome's way into a selection, by a press as by a
 * drag: selection_controller.cc), where the rule made every element unselectable; a selection made
 * before the gesture is let go by the tool as it starts (a box selection, a drag, a table's cells).
 * `whole`: the rule over the whole page as it was, for a lock that is on while the pointer only rests
 * by what it would take, no capture held yet, the cursor the element's under the pointer (an edge that
 * resizes, resize/; a gap between columns, columns/), for a gesture that holds no capture (a Sheet's tab
 * dragged along its row) and for one that must hold off a selection the browser goes on making
 * (text-select/'s hold, which Chrome never needs).
 */
export function gestureLock(attribute, { cursor = null, select = false, holder = null, whole = false } = {}) {
  const on = `html[${attribute}]`;
  if (whole) return `${on}, ${on} * { ${cursor ? `cursor: ${cursor} !important; ` : ""}${select ? "-webkit-user-select: none !important; user-select: none !important; " : ""}}`;
  if (select) unselectable(on);
  if (!cursor) return "";
  return holder ? `${on} :is(${holder}) { cursor: ${cursor} !important; }` : `${on} { cursor: ${cursor} !important; } ${on} > body { cursor: auto; }`;
}

// The roots of the gestures under way during which nothing gets selected (gestureLock's `select`),
// and the one listener that keeps a selection from starting then.
const UNSELECTABLE = [];
function unselectable(on) {
  if (UNSELECTABLE.includes(on)) return;
  UNSELECTABLE.push(on);
  if (UNSELECTABLE.length > 1 || typeof document === "undefined") return;
  document.addEventListener("selectstart", (event) => {
    if (document.documentElement.matches(UNSELECTABLE.join(", "))) event.preventDefault();
  }, true);
}

/**
 * The gesture is over, cancelled (what it took is let go, nothing is written), when the browser
 * cancels the pointer (a touch it took), the capture is lost any other way (after pointerup the
 * gesture is over already), the window loses the focus, or the page is hidden. `active()`: whether
 * the gesture is under way; `cancel()`: give it up. `owns(event)`: whether a lost capture is the
 * gesture's, by default the document element's, where the tools hold the pointer.
 */
export function endsGesture({ active, cancel, owns = (event) => event.target === document.documentElement }) {
  addEventListener("pointercancel", () => { if (active()) cancel(); }, true);
  document.documentElement.addEventListener("lostpointercapture", (event) => { if (active() && owns(event)) cancel(); });
  addEventListener("blur", () => { if (active()) cancel(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && active()) cancel(); });
}

/**
 * Esc while the gesture is under way gives it up, and nothing else sees the key (`cancel` may say
 * so on the status line).
 */
export function cancelOnEscape({ active, cancel }) {
  addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !active()) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }, true);
}
