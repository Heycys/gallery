import { BAR_PLACES, moved } from "./order.mjs";
import { cancelOnEscape, endsGesture, gestureLock } from "../gesture.mjs";
import { hideTooltip } from "../tooltip.mjs";
import { addStyle, element, still } from "../ui.mjs";

// Dragging the format bar's buttons into another place (docs/editor.md "The format bar's order"; the user's 2026-12-16: 按住按钮
// 然后拖动排序…能采用挤压移动的那动画效果更好，支持把更多的拖出来，或外面的拖进更多选项卡里面). A button of the bar or a row of its 更多,
// pressed and moved past DRAG_PAST, is lifted: a copy of it (the ghost, a card's fill and shadow) follows the pointer, a button's
// shape over the bar and a row's over the open 更多, and where it would land shows as an empty place, the others giving way
// (each slides from where it stood: FLIP, SLIDE). Where it lands goes by the ghost's middle, never by the pointer, over places
// that do not move while it is dragged: the bar's rows of four (更多 always the last place of the last; the bar gains a row
// while a button is dragged and loses none until it is let go: bar.mjs) and the list's rows of one height. Over 更多 it goes
// first into the list, which opens after MORE_DELAY if it is closed (a folder opening as a file is held over it); into a bar
// that is full it pushes the last button but 更多 first into 更多 (the user's 挤进「更多」), which slides into 更多 as it goes
// and back out if the one dragged leaves again. The bar's last button stays on it: held over 更多 or its list it keeps its
// place on the bar, and let go there it goes back (the bar says why). Taken further than NEAR from the bar and the list, it
// is dimmed and its place goes back to where it was lifted, the others sliding back: let go there, nothing moves. Let go
// elsewhere, it is put where it shows (keep: the reader's order, for every document); Esc, the window losing the focus or
// the page hidden give it up and each slides back. A press with no move is a click as before; the click a drag ends with
// does nothing.
// Where the reader asks for reduced motion nothing slides: the places change at once, the ghost still follows the pointer.

const DRAG_PAST = 4; // px the pointer moves pressed before a button is lifted (a Sheet's tab's, a database's view tab's)
const MORE_DELAY = 150; // held over 更多 this long, its list opens (resting on it opens it as long)
/** ms each place slides in (a 选项卡 block's tabs, the workbench's tabs: transform .18s), and how: the card's change of rows too (bar.mjs). */
export const SLIDE = 180;
export const EASE = "cubic-bezier(.2, 0, 0, 1)";
const NEAR = 16; // px round the bar within which the ghost still is over it
const CELL = { width: 32, height: 28, gap: 4 }; // a place of the bar (bar.mjs .ge-tool, .ge-format-row)
const ROW = 28; // a row of 更多 (bar.mjs .ge-more-item)

const STYLE = `
  ${gestureLock("data-ge-bar-drag", { cursor: "grabbing", select: true, holder: ".ge-format" })}
  /* The copy that follows the pointer: lifted on a card's fill and shadow, a button's shape over the bar, a row's over 更多. */
  .ge-format-ghost { position: absolute; left: 0; top: 0; z-index: 3; display: flex; align-items: center; gap: 8px; box-sizing: border-box; height: 28px; border-radius: var(--ge-r-ctl); background: var(--ge-bg); box-shadow: var(--ge-shadow-card); color: var(--ge-ico); white-space: nowrap; pointer-events: none; will-change: transform; }
  .ge-format-ghost[data-shape="tile"] { width: 32px; justify-content: center; padding: 6px; }
  .ge-format-ghost[data-shape="tile"] > span:not(.ge-ink-sample) { display: none; }
  .ge-format-ghost[data-shape="row"] { min-width: 120px; padding: 0 14px 0 7px; border-radius: var(--ge-r-row); color: var(--ge-tx); }
  /* Too far from the bar and its list to land: let go there, it goes back. */
  .ge-format-ghost { transition: opacity .12s ease-out; }
  .ge-format-ghost[data-away] { opacity: .45; }
  .ge-format-ghost svg { display: block; width: 20px; height: 20px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.25; stroke-linecap: round; stroke-linejoin: round; color: var(--ge-ico); }
  .ge-format-ghost svg .ge-heavy { stroke-width: 1.7; }
  /* Where it would land: an empty place, faintly filled. */
  .ge-format :is(.ge-tool, .ge-more-item)[data-ge-place] { background: var(--ge-hover-row); }
  .ge-format :is(.ge-tool, .ge-more-item)[data-ge-place] > * { visibility: hidden; }
  /* 更多 while what is dragged would go into it, its list not open yet. */
  .ge-format .ge-tool[data-ge-into] { background: var(--ge-hover); }
`;

/**
 * host: { root (the bar's node: it holds the pointer, the ghost goes in it), rows() (the bar's two rows), moreTile() (更多's
 * button), list() (更多's list, open or not), listOpen(), openList(), shown() (the order the bar shows), lay(order, place) (the
 * bar laid out as `order`, `place` { id, part } drawn as its empty place, null none), nodes() (every button and row in place
 * now), visible(id) (whether its row shows in 更多 for this selection), lifting() (a drag begins: the panels but 更多 go),
 * done(order, point, { dragged, refused }) (the drag is over, its ghost in its place: `order` the one to keep, null when given
 * up; `point` where the pointer let it go; `dragged` its id; `refused`: let go over 更多 or its list as the bar's last button,
 * which stays) }.
 * Returns { press(event, item): a press on a button or row ({ id, part, node }), get active(): whether one is dragged,
 * cancel(), slide(change): `change` lays the bar out again, each button sliding to its place }. `host.tail()`, when given: what
 * stands below 更多's rows (the separator and the hint with its reset icon), which slides with them as a row comes into the list or goes.
 */
export function createReorder(host) {
  addStyle(STYLE);
  let press = null; // { id, part, node, x, y, pointer }
  let drag = null; // { id, origin, target, zone, ghost, offset: the pointer from the icon's middle, timer, pushed }
  let swallow = false; // the click a drag ends with

  host.root.addEventListener("click", (event) => {
    if (!swallow) return;
    swallow = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  cancelOnEscape({ active: () => Boolean(drag), cancel: () => end(false) });
  endsGesture({ active: () => Boolean(drag), cancel: () => end(false), owns: (event) => event.target === host.root });

  function onMove(event) {
    if (!press || event.pointerId !== press.pointer) return;
    if (drag) return follow(event.clientX, event.clientY);
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) <= DRAG_PAST) return;
    lift(event);
  }
  function onUp(event) {
    if (!press || event.pointerId !== press.pointer) return;
    const dragged = Boolean(drag);
    if (dragged) {
      swallow = true;
      setTimeout(() => { swallow = false; }, 0); // a click it ends with comes before this
      end(true);
    }
    letGo();
  }
  function letGo() {
    press = null;
    removeEventListener("pointermove", onMove, true);
    removeEventListener("pointerup", onUp, true);
  }

  // The icon's middle in a node: a button's middle, a row's icon at its start (7px in, 20px wide).
  const iconOf = (node) => {
    const rect = node.getBoundingClientRect();
    return node.classList.contains("ge-more-item") ? { x: rect.left + 17, y: rect.top + rect.height / 2 } : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };

  // The press becomes a drag: the pointer held by the bar, the ghost where the button stands, its place empty.
  function lift(event) {
    const { id, part, node } = press;
    host.lifting();
    hideTooltip();
    const icon = iconOf(node);
    const origin = host.shown();
    // The ghost held where the button was pressed (not where the pointer has gone since): the point grabbed stays under the pointer.
    const home = { part, at: origin[part].indexOf(id) };
    drag = { id, origin, home, target: home, zone: part === "more" ? "rows" : "bar", refused: false, offset: { x: press.x - icon.x, y: press.y - icon.y }, timer: 0, ghost: ghostOf(node) };
    try { host.root.setPointerCapture(event.pointerId); } catch {}
    document.documentElement.setAttribute("data-ge-bar-drag", "");
    host.root.append(drag.ghost);
    slide(() => host.lay(drag.origin, { id, part }));
    follow(event.clientX, event.clientY);
  }

  // The ghost: the button's icon (the "A" of the colors as it shows now) and its name, a button's shape or a row's.
  function ghostOf(node) {
    const ghost = element("div", { class: "ge-format-ghost", "aria-hidden": "true", "data-shape": "tile" });
    const icon = node.querySelector(":scope > svg, :scope > .ge-ink-sample");
    if (icon) ghost.append(icon.cloneNode(true));
    // Blue while what it stands for is on, as the button shows it (bar.mjs draws it: the button's look is the bar's).
    ghost.dataset.ghostOf = node.dataset.tool ?? "";
    if (node.getAttribute("aria-pressed") === "true") ghost.setAttribute("data-pressed", "");
    ghost.append(element("span", { text: node.getAttribute("aria-label") ?? "" }));
    const ink = node.style.getPropertyValue("--ge-line-ink");
    if (ink) ghost.style.setProperty("--ge-line-ink", ink);
    return ghost;
  }

  // The ghost at the pointer, its icon's middle where it was under the pointer; where it lands, by that middle.
  function follow(x, y) {
    drag.point = { x, y };
    const middle = { x: x - drag.offset.x, y: y - drag.offset.y };
    const landed = landing(middle);
    const { zone, refused = false } = landed;
    const target = landed.target ?? drag.home; // off the bar and the list: back where it was lifted, the ghost dimmed (let go there, nothing moves)
    drag.zone = zone;
    drag.refused = refused;
    drag.ghost.toggleAttribute("data-away", zone === null);
    const shape = zone === "rows" ? "row" : zone === null ? drag.ghost.dataset.shape : "tile";
    drag.ghost.dataset.shape = shape;
    const root = host.root.getBoundingClientRect();
    const iconX = shape === "row" ? 17 : 16;
    drag.ghost.style.transform = `translate(${Math.round(middle.x - iconX - root.left)}px, ${Math.round(middle.y - 14 - root.top)}px)`;
    // Over 更多 with its list closed: it opens in a moment.
    const intoMore = zone === "more";
    host.moreTile().toggleAttribute("data-ge-into", intoMore && !host.listOpen());
    if (intoMore && !host.listOpen()) {
      if (!drag.timer) drag.timer = setTimeout(() => {
        drag.timer = 0;
        if (drag?.zone === "more" && !host.listOpen()) {
          host.moreTile().removeAttribute("data-ge-into");
          host.openList();
        }
      }, MORE_DELAY);
    } else {
      clearTimeout(drag.timer);
      drag.timer = 0;
    }
    if (target && (target.part !== drag.target.part || target.at !== drag.target.at)) {
      drag.target = target;
      const order = moved(drag.origin, drag.id, target);
      slide(() => host.lay(order, { id: drag.id, part: target.part }));
    }
  }

  // Where the ghost's middle lands: { zone: "rows" (更多's list) | "more" | "bar" | null, target: { part, at } or null (too far:
  // where it was lifted) }; the bar's last button held over 更多 or its list keeps its place on the bar (`refused`).
  function landing(middle) {
    const where = over(middle);
    const { id, origin } = drag;
    if (where.target?.part === "more" && origin.bar.length === 1 && origin.bar[0] === id) return { zone: "bar", target: drag.home, refused: true };
    return where;
  }
  function over({ x, y }) {
    const { id, origin } = drag;
    const list = host.list();
    if (host.listOpen()) {
      const rect = list.getBoundingClientRect();
      if (x >= rect.left - 4 && x <= rect.right + 4 && y >= rect.top - 4 && y <= rect.bottom + 4) {
        // The rows that show but the one dragged, in order; the one under the middle, by the rows' one height.
        const others = origin.more.filter((each) => each !== id);
        const seen = others.filter(host.visible);
        const top = rect.top + (parseFloat(getComputedStyle(list).paddingTop) || 0);
        const slot = Math.max(0, Math.min(seen.length, Math.floor((y - top) / ROW)));
        const at = slot < seen.length ? others.indexOf(seen[slot]) : seen.length > 0 ? others.indexOf(seen.at(-1)) + 1 : others.length;
        return { zone: "rows", target: { part: "more", at } };
      }
    }
    // The rows the bar shows now (one, or two), 更多 the last place of the last.
    const shown = host.rows().filter((row) => !row.hidden).map((row) => row.getBoundingClientRect());
    const [first, last] = [shown[0], shown.at(-1)];
    if (x < first.left - NEAR || x > first.left + 4 * CELL.width + 3 * CELL.gap + NEAR || y < first.top - NEAR || y > last.bottom + NEAR) return { zone: null, target: null };
    const line = shown.length === 1 || y < (first.bottom + last.top) / 2 ? 0 : 1;
    const column = Math.max(0, Math.min(3, Math.floor((x - first.left + CELL.gap / 2) / (CELL.width + CELL.gap))));
    const place = line * 4 + column;
    if (place === shown.length * 4 - 1) return { zone: "more", target: { part: "more", at: 0 } }; // 更多's own place: first in its list
    const count = origin.bar.filter((each) => each !== id).length;
    return { zone: "bar", target: { part: "bar", at: Math.min(place, count, BAR_PLACES - 1) } };
  }

  // Let go (`keep`) or given up: the order kept, or the one before; the ghost settles into its place, each slides there.
  function end(keep) {
    if (!drag) return;
    const { id, origin, target, ghost, timer, point, refused } = drag;
    clearTimeout(timer);
    drag = null;
    document.documentElement.removeAttribute("data-ge-bar-drag");
    host.moreTile().removeAttribute("data-ge-into");
    const order = keep ? moved(origin, id, target) : origin;
    const part = order.bar.includes(id) ? "bar" : "more";
    slide(() => host.lay(order, { id, part }));
    const place = host.nodes().find((node) => node.hasAttribute("data-ge-place"));
    let over = false;
    const finish = () => {
      if (over) return;
      over = true;
      settling = null;
      ghost.remove();
      host.done(keep ? order : null, point, { dragged: id, refused: keep && refused });
    };
    settling = finish;
    const root = host.root.getBoundingClientRect();
    // Into 更多 with its list closed: the ghost goes into 更多's button, smaller and fading; else into its place, the place's shape.
    const closed = part === "more" && !host.listOpen();
    if (still() || (!closed && !place?.getClientRects().length)) return finish();
    let frames;
    if (closed) {
      const more = host.moreTile().getBoundingClientRect();
      frames = [{ transform: ghost.style.transform, opacity: 1 }, { transform: `translate(${Math.round(more.left - root.left)}px, ${Math.round(more.top - root.top)}px) scale(.6)`, opacity: 0 }];
    } else {
      const rect = place.getBoundingClientRect();
      ghost.dataset.shape = part === "more" ? "row" : "tile";
      if (part === "more") ghost.style.minWidth = `${rect.width}px`;
      frames = [{ transform: ghost.style.transform }, { transform: `translate(${Math.round(rect.left - root.left)}px, ${Math.round(rect.top - root.top)}px)` }];
    }
    const animation = ghost.animate?.(frames, { duration: SLIDE, easing: EASE, fill: "forwards" });
    if (!animation) return finish();
    animation.onfinish = finish;
    setTimeout(finish, SLIDE + 200); // a page hidden meanwhile runs no animation
  }
  let settling = null; // a ghost settling into its place: what puts it there at once

  // `change` lays the bar out again; each button and row slides from where it stood to where it is now (from where its
  // other self stood, one gone over from the bar to 更多 or back: from 更多's button into the bar, a row fading in).
  function slide(change) {
    // 更多 too: it moves as the bar gains a row or loses one; and what stands below 更多's rows (its line, its last words), which
    // a row come into the list or gone moves (the user's 2026-12-18 拖拽可自定义位置 stands there while a button is dragged).
    const tail = () => (host.tail?.() ?? []).filter((node) => node.isConnected && node.getClientRects().length > 0);
    const nodes = [...host.nodes(), host.moreTile(), ...tail()];
    const first = new Map(nodes.map((node) => [node, node.getBoundingClientRect()]));
    const firstOf = new Map(nodes.map((node) => [node.dataset.tool, node]));
    change();
    if (still()) return;
    const now = [...host.nodes(), host.moreTile(), ...tail()];
    for (const node of now) {
      node.style.transition = "none";
      node.style.transform = "";
      node.style.opacity = "";
    }
    const more = host.moreTile().getBoundingClientRect();
    const moves = [];
    for (const node of now) {
      if (node.hasAttribute("data-ge-place") || !node.getClientRects().length) continue;
      const last = node.getBoundingClientRect();
      const was = first.get(node);
      if (was) {
        const [dx, dy] = [was.left - last.left, was.top - last.top];
        if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) moves.push([node, `translate(${dx}px, ${dy}px)`, null]);
        continue;
      }
      if (!node.dataset.tool) continue; // below 更多's rows, not there before: where it is at once
      const other = firstOf.get(node.dataset.tool);
      if (!other || other.hasAttribute("data-ge-place")) continue;
      if (node.classList.contains("ge-tool")) moves.push([node, `translate(${more.left - last.left}px, ${more.top - last.top}px) scale(.6)`, "0"]); // out of 更多
      else moves.push([node, "translateY(-6px)", "0"]); // a row come from the bar
    }
    // The buttons that went from the bar into 更多 (pushed, or dragged out of a full bar's neighbour): into 更多's button.
    for (const node of nodes) {
      if (now.includes(node) || !node.classList.contains("ge-tool") || !first.get(node)) continue;
      const counterpart = now.find((each) => each.dataset.tool === node.dataset.tool);
      if (!counterpart || counterpart.hasAttribute("data-ge-place")) continue;
      flyInto(node, first.get(node), more);
    }
    if (moves.length === 0) return;
    for (const [node, from, opacity] of moves) {
      node.style.transform = from;
      if (opacity !== null) node.style.opacity = opacity;
    }
    void host.root.offsetWidth;
    for (const [node, , opacity] of moves) {
      node.style.transition = `transform ${SLIDE}ms ${EASE}${opacity !== null ? `, opacity ${SLIDE}ms ${EASE}` : ""}`;
      node.style.transform = "";
      if (opacity !== null) node.style.opacity = "";
    }
    const run = ++slides;
    setTimeout(() => {
      if (run !== slides) return;
      for (const node of [...host.nodes(), host.moreTile(), ...(host.tail?.() ?? [])]) {
        node.style.removeProperty("transition");
        node.style.removeProperty("transform");
        node.style.removeProperty("opacity");
        if (node.getAttribute("style") === "") node.removeAttribute("style");
      }
    }, SLIDE + 40);
  }
  let slides = 0;

  // A button gone from the bar into 更多: a picture of it where it stood goes into 更多's button, smaller and fading.
  function flyInto(node, from, more) {
    const root = host.root.getBoundingClientRect();
    const copy = node.cloneNode(true);
    copy.removeAttribute("data-ge-place");
    copy.setAttribute("aria-hidden", "true");
    copy.inert = true;
    copy.style.cssText = `position: absolute; left: 0; top: 0; z-index: 2; margin: 0; pointer-events: none; transform: translate(${from.left - root.left}px, ${from.top - root.top}px)`;
    host.root.append(copy);
    const to = `translate(${more.left - root.left}px, ${more.top - root.top}px) scale(.6)`;
    const animation = copy.animate?.([{ transform: copy.style.transform, opacity: 1 }, { transform: to, opacity: 0 }], { duration: SLIDE, easing: EASE, fill: "forwards" });
    if (animation) animation.onfinish = () => copy.remove();
    setTimeout(() => copy.remove(), SLIDE + 200);
  }

  return {
    /** A press (the main button) on a button of the bar or a row of 更多 ({ id, part, node }) that may become a drag. */
    press(event, item) {
      if (event.button !== 0 || drag) return;
      settling?.();
      letGo();
      press = { ...item, x: event.clientX, y: event.clientY, pointer: event.pointerId };
      addEventListener("pointermove", onMove, true);
      addEventListener("pointerup", onUp, true);
    },
    get active() { return Boolean(drag); },
    slide,
    /** Give a drag up at once (the bar hidden). */
    cancel() {
      if (drag) end(false);
      letGo();
    },
  };
}
