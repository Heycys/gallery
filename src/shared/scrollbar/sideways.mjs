// The system's sideways scrollbar of a scroller that has the page's bar down its right and the drawn rail along its bottom
// (./style.mjs railOverStyle, ./rail.mjs: a data file's table, a workbook's sheet, a database's table over the whole page),
// kept out of sight. Chrome hides a bar of one axis alone by nothing but ::-webkit-scrollbar rules, and those draw the other
// one too (no longer the system's: the Gallery document's look gone from it). So the scroller has both of its own
// (overflow-x: scroll, the one across always there, so that the one down always ends above it), and is made as much taller
// as the one across is thick (a negative margin under it: --doc-sideways-bar), the element round it, which holds it alone,
// clipping that much off its bottom (its owner's stylesheet). What it shows, its clientHeight, its scroll and the bar down its
// right are where they were to the pixel; its box (getBoundingClientRect) reaches that much past the view's bottom, so what
// works out where the view ends reads clientHeight.
// - The thickness is read off the scroller itself (its height less its clientHeight) as it is laid out and each time its size
//   changes (a zoom, a screen of another scale: the bar's CSS pixels change with them), and written only when it changed.
// - Where the system's bars lie over what scrolls and take no room (macOS's, by its setting): read as none, the scroller marked
//   "overlay" for good, its owner's stylesheet drawing the bar down by its rules and none across, as before 2026-12-18.
// - Its owner's stylesheet decides when it is under (overflow-x: scroll on [data-sideways="under"]): read only then (a
//   database's table in its document scrolls across alone, under no clip).
// - A browser with no ::-webkit-scrollbar (Firefox) is left as it is: both bars its own, no rail (its owner's stylesheet).

/** Whether this browser takes ::-webkit-scrollbar rules (Chrome, Edge, Safari): the one way it hides a bar is theirs. */
export const webkitBars = () => Boolean(globalThis.CSS?.supports?.("selector(::-webkit-scrollbar)"));

/**
 * The sideways bar of `scroller` kept under the element round it (above): { measure() (read again now), destroy() }.
 */
export function keepSidewaysUnder(scroller) {
  if (!webkitBars()) return { measure() {}, destroy() {} };
  scroller.dataset.sideways = "under";
  let bar = -1;
  function measure() {
    if (scroller.dataset.sideways !== "under" || !scroller.isConnected) return;
    const style = getComputedStyle(scroller);
    if (style.overflowX !== "scroll") return;
    const height = scroller.offsetHeight;
    if (!height) return; // not laid out yet: its size, as it comes, says again
    const now = Math.max(0, height - scroller.clientHeight - (parseFloat(style.borderTopWidth) || 0) - (parseFloat(style.borderBottomWidth) || 0));
    if (!now) {
      scroller.dataset.sideways = "overlay";
      scroller.style.removeProperty("--doc-sideways-bar");
      return;
    }
    if (now === bar) return;
    bar = now;
    scroller.style.setProperty("--doc-sideways-bar", `${now}px`);
  }
  const sizes = new ResizeObserver(measure);
  sizes.observe(scroller);
  measure();
  return { measure, destroy: () => sizes.disconnect() };
}
