// The sideways scrollbar of a table or a board: the system's hidden, the kit's own drawn instead (./scrollbar.mjs, the one
// every scrollbar of the kit is). Two placings of it, one rail:
// - Under a database's table view and its board (createRail; database.css places it): it takes no room, lying along the
//   bottom of what scrolls (sticky), the spacer's height where nothing scrolls.
// - Along the bottom of a data file's table and a workbook's sheet (createRail with `over`: src/editor/page/data-view/,
//   sheet-view/, their style places it): a layer stuck at the scroller's top-left that takes no room (no height; as wide as
//   the scroller's inside), the rail in it at the view's bottom edge (`top`: the scroller's inside height less RAIL). While
//   it stands (the columns wider than the view) the owner keeps that band of the view for it alone (`onShow`; their
//   scroller's `under`: what they draw stops RAIL short of the view's bottom, the last row, a table's calculation row
//   standing over it), so that it never lies over a row nor takes a press meant for one, as the system's sideways bar
//   took a band of its own before it and a database's full page has its rail under its last row (the user's 2026-12-17
//   item 31, its check). A table frame's rails lie over it instead (render/kit/tables/scrollbars.js: a row there is
//   taller than the rail's band, which its padding takes).
// - Either of those over the whole view (`over`, or `under`: a database's table over the whole page) has the system's own bar
//   down its right, the Gallery document's (the user's 2026-12-18 item 87), its sideways one kept out of sight under the
//   element round the scroller (./sideways.mjs).
// Either way:
// - It shows while the pointer is over the area (the owner's stylesheet) or it scrolls.
// - It starts right of the columns that stay (`start()`: a table's frozen ones, a data file's row numbers with them) and runs
//   along what scrolls to the view's right edge; its thumb as long as the share of those that scroll shown.
// - Its thumb follows the scroll on the compositor (what scrolls names its timeline: the owner's stylesheet; a database's
//   frame hoists the name to the rail); what is placed here is placed when a size changes or the view is drawn, never as it
//   scrolls.
// - Its thumb drags; a press on its track moves the thumb there first.
// - Pushed on past either end, by the wheel or a drag of its thumb, the content does not move (it never bounces: the owner's
//   overscroll-behavior) and the thumb gives way instead, squeezed from the end it is pushed against, and springs back the
//   moment the pushing stops (./scroll-squeeze.mjs: the resistance, the touchpad's momentum told from a hand, the spring).
import { RAIL, createScrollbar, setStyle } from "./scrollbar.mjs";
import { h } from "../grid/dom.mjs";
import { keepSidewaysUnder } from "./sideways.mjs";
import { THUMB_LEAST } from "./style.mjs";

const MIN_THUMB = THUMB_LEAST;

/**
 * The rail of `target` (what scrolls sideways): { element, place(), node, rail, spacer, shows, destroy() }. `over`: along the
 * view's bottom in a layer of its own (`element`, put first in `target`), no spacer; `onShow(shows)` each time it comes to
 * stand or goes (`shows`: whether it stands now), the owner keeping its band clear. `content`: the element whose size is
 * how far it scrolls (watched: the rail placed again as it changes), else its first child. `under` (with `over` unless said):
 * the system's bar across kept out of sight under the element round `target` (./sideways.mjs), the one down its right the page's.
 */
export function createRail(target, { start = () => 0, over = false, under = over, onShow = null, content: contentOf = () => target.firstElementChild } = {}) {
  const bar = createScrollbar(target, "x", { least: MIN_THUMB });
  const rail = h("div", { class: "scroll-rail" }, bar.element);
  const spacer = over ? null : h("div", { class: "scroll-rail-spacer" });
  const element = over ? h("div", { class: "scroll-rail-layer", "aria-hidden": "true" }, rail) : h("div", { style: { display: "contents" } }, spacer);
  const kept = under ? keepSidewaysUnder(target) : null;
  let overflows = false;

  // Its track from the columns that stay to the right edge, its thumb as long as the columns shown of those that scroll; the
  // rail in place of the spacer while the content overflows, the spacer back where it does not (over: the rail hidden, and
  // at the view's bottom edge while it shows, its band the owner's to keep: onShow as that changes).
  function place() {
    const width = target.clientWidth;
    const total = target.scrollWidth;
    const was = overflows;
    overflows = total - width > 1;
    if (over) rail.hidden = !overflows;
    if (over && overflows !== was) onShow?.(overflows);
    if (!overflows) {
      if (!over && rail.isConnected) rail.replaceWith(spacer);
      return;
    }
    const from = start();
    const room = Math.max(0, width - from);
    const size = Math.min(room, Math.max(MIN_THUMB, (room * Math.max(0, width - from)) / Math.max(1, total - from)));
    if (over) setStyle(rail, "top", `${Math.max(0, target.clientHeight - RAIL)}px`);
    else if (spacer.isConnected) spacer.replaceWith(rail);
    setStyle(bar.element, "left", `${from}px`);
    bar.set({ track: room, size, range: total - width });
  }

  // Every sideways wheel event goes to the squeeze, at the end or not (it tells a hand from momentum by the run of
  // them); at the end, what the content could not take of it pushes the thumb.
  const onWheel = (event) => {
    if (!overflows || event.ctrlKey) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? target.clientWidth : 1;
    const delta = (event.deltaX || (event.shiftKey ? event.deltaY : 0)) * unit;
    if (!delta || (Math.abs(delta) < Math.abs(event.deltaY * unit) && !event.shiftKey)) return;
    bar.push(delta, { time: event.timeStamp || undefined, end: bar.atEnd(Math.sign(delta)) });
  };
  target.addEventListener("wheel", onWheel, { passive: true });

  const sizes = new ResizeObserver(place);
  sizes.observe(target);
  let watched = null;
  const watchContent = () => {
    const content = contentOf();
    if (content === watched) return;
    if (watched) sizes.unobserve(watched);
    watched = content;
    if (content) sizes.observe(content);
  };
  watchContent();

  return {
    element,
    /** Placed again (the content or its first column changed). */
    place() {
      watchContent();
      if (over ? element.isConnected : rail.isConnected || spacer.isConnected) place();
      else requestAnimationFrame(place);
    },
    /** The rail or the spacer, whichever stands now (put it in place of `element` where the drawing goes; over: the layer). */
    get node() { return over ? element : rail.isConnected ? rail : spacer; },
    rail,
    spacer,
    /** Whether it stands (the content wider than the view). */
    get shows() { return overflows; },
    destroy() {
      sizes.disconnect();
      kept?.destroy();
      target.removeEventListener("wheel", onWheel);
      bar.destroy();
    },
  };
}
