// The rows of a table going to their places as a column is sorted. Gallery draws them where they belong at once (src/editor/page/data-view/), and the eye loses every one of them; here
// each is seen on its way there. Run in a table's page (./shim.mjs), for the visitor's press on the arrow in a column's head as for an act's: nothing of Gallery's waits for it.
const GROUND = { backgroundColor: "var(--dv-page)" }; // (what goes over something else hides it: two rows' words over each other are neither's)
const MOVE = { duration: 390, easing: "cubic-bezier(.3, 0, .1, 1)" };
const DOWN = { duration: 200, easing: "cubic-bezier(.2, 0, 0, 1)" };
const WATCHED = 1200; // ms after the press in which the rows may come in their new order
// Gallery says that a sort or a filter is under way from its first moment on (the rows pale, a line at the foot). In a file as small as these it is over within a tenth of a second,
// and that would be a flicker: said once it lasts.
const STYLE = `.dv-pending .dv-row, .dv-pending .dv-rec { animation: site-pale .15s .4s both; }
.dv-status.on:not(.action) { animation: site-said .15s .4s both; }
@keyframes site-pale { from { opacity: 1; } }
@keyframes site-said { from { opacity: 0; } }`;

/** `quiet()`: whether nobody sees the page yet (an act gets it ready behind another). */
export function followRows(window, { quiet = () => false } = {}) {
  const { document } = window;
  const sheet = new window.CSSStyleSheet();
  sheet.replaceSync(STYLE);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const areaNow = () => document.querySelector(".dv-body-area");
  const topOf = (element) => element.getBoundingClientRect().top;
  /** Where each row stands in the table, by its number in the file. */
  const places = () => {
    const top = topOf(areaNow() ?? document.body);
    const rows = [...document.querySelectorAll(".dv-row")].map((row) => [row.querySelector(".dv-num-words")?.textContent.trim(), row]).filter(([number]) => number);
    return new Map(rows.map(([number, row]) => [number, { row, top: topOf(row) - top }]));
  };
  let going = []; // the rows' ways there
  let over = null; // ends the watch of the press before
  document.addEventListener("click", (event) => {
    if (still.matches || quiet() || !event.target.closest?.(".th-sort-btn")) return;
    over?.();
    const was = places();
    let head = areaNow()?.offsetTop ?? 0;
    const look = () => {
      const area = areaNow();
      if (!area) return;
      // The line that says what the table is sorted by comes over it: the table goes down for it, not in a jump.
      if (area.offsetTop !== head) {
        area.animate([{ translate: `0 ${head - area.offsetTop}px`, ...GROUND }, { translate: "0 0", ...GROUND }], DOWN);
        head = area.offsetTop;
      }
      const order = [...places().keys()];
      if (!order.length || order.join() === [...was.keys()].join()) return;
      over?.();
      for (const way of going) way.cancel();
      going = [];
      const tops = [...was.values()].map((each) => each.top);
      const [first, last] = [Math.min(...tops), Math.max(...tops)];
      for (const [number, { row, top }] of places()) {
        const from = was.get(number)?.top ?? (top > (first + last) / 2 ? last + 34 : first - 34);
        if (Math.abs(from - top) < 1) continue;
        const layer = { ...GROUND, zIndex: from > top ? 2 : 1 }; // (those that come up go over those that go down)
        going.push(row.animate([{ translate: `0 ${from - top}px`, ...layer }, { translate: "0 0", ...layer }], MOVE));
      }
    };
    const watch = new window.MutationObserver(look);
    watch.observe(document.body, { childList: true, subtree: true });
    const late = setTimeout(() => over?.(), WATCHED);
    over = () => { clearTimeout(late); watch.disconnect(); over = null; };
  }, true);
}
