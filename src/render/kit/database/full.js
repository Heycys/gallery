// 整页打开 (docs/render.md "A database over the whole page"): a database's drawing over the whole of the page's window,
// its head the bar at the window's top (its views' tabs and tools, 退出整页 among them the way back; in a workbench the
// workbench's top bar gives way to it) and its view under it scrolling in it (database.css .is-full), the page under it
// standing still. A reader's own way of looking, never the file's nor an address's. What is drawn stands fixed over the
// page at the editor's level `full` (src/shared/layers.mjs: over the page and all the editor draws on it, under what stands
// at the page's bottom, its notices and every menu; a record's details, the kit's menus and its words of a moment are in
// the top layer, over it); the drawing keeps its room in the page meanwhile (its height as it was: nothing of the page
// moves), and the page does not scroll: the root's class, its scrollbar out of sight and its room the page's padding on
// its right, as a record's details at the side have it (peek.js). One database at a time: another one shown so puts this
// one back. Going back puts the page where the reader was (reading-place.mjs: by the element at the window's top).
//
// A database drawn anew while it is shown so (the page took in a write that made its block anew) stays so: what goes
// waits a moment (`orphan`) for a drawing of the same block (its data-block-id) to take it over.
import { Z } from "../../../shared/layers.mjs";
import { goBackTo, placeIn } from "../../../shared/reading-place.mjs";

const ROOT = "doc-database-full";
const GUTTER = "doc-database-gutter";
const ADOPT = 400; // ms a database shown over the page and drawn anew waits for its new drawing

let current = null; // the drawing shown over the whole page: { app, key, place, leave }
let orphan = null; // one whose drawing went while it was: { key, place, timer }
let sheet = null;

const keyOf = (host) => host.getAttribute("data-block-id") || null;

// The page standing still under the drawing: it does not scroll, its scrollbar out of sight, and its padding on its right
// while that is so (--doc-page-bar: what is fixed against the window's right side stands where it was), in a sheet the
// document adopts (none of it in the markup, nor in database.css, which sets nothing of the page's root).
function writeRoom(room) {
  try {
    if (!sheet) {
      sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
    sheet.replaceSync(`@media screen { :root.${ROOT} { overflow: hidden; scrollbar-width: none; } :root.${ROOT}::-webkit-scrollbar { display: none; } :root.${ROOT}.${GUTTER} { padding-right: ${room}px; --doc-page-bar: ${room}px; } }`);
  } catch {}
}

function pageStill(on) {
  const root = document.documentElement;
  if (on && !root.classList.contains(ROOT)) {
    const room = Math.max(0, innerWidth - root.clientWidth);
    writeRoom(room);
    root.classList.add(ROOT);
    root.classList.toggle(GUTTER, room > 0);
  } else if (!on) root.classList.remove(ROOT, GUTTER);
}

// The page's selection, where it is in the page under the drawing (none of the database's, its record's body
// among them): taken away, so that nothing of the page editor's stands for it over the drawing (its format bar).
function letGoOfPage(host) {
  const active = document.activeElement;
  if (active && active !== document.body && !host.contains(active) && active.closest?.("main")) active.blur?.();
  const selection = getSelection();
  if (selection?.rangeCount && !host.contains(selection.anchorNode)) selection.removeAllRanges();
}

/** The database `host` whose drawing is `app` (the view in it: `view`) shown over the whole page; `leave()` puts it back. */
export function showFull(host, app, view, { left = () => {} } = {}) {
  if (current?.app === app) return current;
  current?.leave();
  const key = keyOf(host);
  const taken = orphan && orphan.key === key ? orphan : null;
  if (orphan) {
    clearTimeout(orphan.timer);
    if (!taken) settle(orphan.place);
    orphan = null;
  }
  const place = taken?.place ?? placeIn(window);
  app.style.minHeight = `${app.offsetHeight}px`;
  pageStill(true);
  letGoOfPage(host);
  app.classList.add("is-full");
  view.style.zIndex = String(Z.full);
  // Its head slides as the workbench's button at the top left comes or goes (database.css .is-settled), not as it comes itself.
  let settling = requestAnimationFrame(() => {
    settling = requestAnimationFrame(() => {
      settling = 0;
      if (current === mine) app.classList.add("is-settled");
    });
  });
  const mine = {
    app,
    key,
    place,
    /** Back in the page (`gone`: its drawing went, which another of its block may take over). */
    leave({ gone = false } = {}) {
      if (current !== mine) return;
      current = null;
      cancelAnimationFrame(settling);
      app.classList.remove("is-full", "is-settled");
      app.style.removeProperty("min-height");
      view.style.removeProperty("z-index");
      if (app.getAttribute("style") === "") app.removeAttribute("style");
      if (view.getAttribute("style") === "") view.removeAttribute("style");
      if (gone && key) {
        orphan = { key, place, timer: setTimeout(() => {
          orphan = null;
          settle(place);
        }, ADOPT) };
      } else settle(place);
      left();
    },
  };
  current = mine;
  return mine;
}

// The page back as it was: it scrolls again, where the reader was.
function settle(place) {
  if (current) return;
  pageStill(false);
  goBackTo(window, place);
}

/** Whether a drawing of database `host` that went while it was shown over the page waits for this one to take it over. */
export const waitsFor = (host) => Boolean(orphan && keyOf(host) && orphan.key === keyOf(host));
