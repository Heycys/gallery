"use strict";
// Gallery's two kinds of windows (0.5.2; docs/desktop.md "The small window"): the main windows, which have the sidebar, and the small
// window, where the files the system hands over go when 设置's 「从资源管理器打开的文件」 (macOS 「从访达打开的文件」) says so. The
// decisions here need no Electron, so that tests/unit/desktop-windows.mjs can hold them: which window a file goes to, how often a page
// may ask for a window, where a window opened at a point goes, and the order the windows were last used in.

/** The kinds: "main" (the first, those of the session, those a page opens) and "mini" (the small window). */
const KINDS = Object.freeze(["main", "mini"]);
/** A kind as the main process keeps it: "mini", else "main". */
const kindOf = (value) => (value === "mini" ? "mini" : "main");

/**
 * How a file came (open.cjs `how`) when the system handed it over: a second start's command line (Explorer's 打开方式, a double-click),
 * Finder's open-file, the first start's own command line. Only these go by the setting; 文件 › 打开文件… ("menu") and a drop ("drop")
 * are the person's in a window, and stay in it.
 */
const SYSTEM_WAYS = Object.freeze(["second start", "Finder", "command line", "command line or Finder"]);
/** Where the files the system hands over open (desktop.json `openedFiles`): "tab" (a tab of the main window, as before 0.5.2) or "mini". */
const OPENED_FILES = Object.freeze(["tab", "mini"]);
const openedFilesOf = (value) => (value === "mini" ? "mini" : "tab");

/**
 * Which window a file the system handed over goes to: `how` the way it came (SYSTEM_WAYS, else it is no setting's), `way` the setting
 * (OPENED_FILES), `holding` the windows whose tabs hold the file already, best first ([{ id, kind }]: the one whose page listens and is
 * in front first; index.cjs holdersOf), `mains` and `minis` the open windows of each kind, the most recently used first (ids).
 *   - "mini" (and a way the system's): the small window that holds it, else the small window, else a new one ({ create: "mini" }). A
 *     main window that holds it is not gone to: the main window stays as it was (the spec's 4.3; one file open in two windows is as
 *     the workbench has always allowed).
 *   - "tab" (or a way that is not the system's): the window that holds it, of either kind, else the main window most recently used,
 *     else one ({ create: "main" }: the main window kept in the session, opened again, or a new one).
 * Returns { window: id, holder: boolean } or { create: "main" | "mini" }.
 */
function routeOf({ how, way, holding = [], mains = [], minis = [] } = {}) {
  const held = Array.isArray(holding) ? holding.filter((each) => each && Number.isInteger(each.id)) : [];
  if (openedFilesOf(way) === "mini" && SYSTEM_WAYS.includes(how)) {
    const mini = held.find((each) => kindOf(each.kind) === "mini");
    if (mini) return { window: mini.id, holder: true };
    if (minis.length) return { window: minis[0], holder: false };
    return { create: "mini" };
  }
  if (held.length) return { window: held[0].id, holder: true };
  if (mains.length) return { window: mains[0], holder: false };
  return { create: "main" };
}

/**
 * Whether a start opens the small window alone (0.5.4): Gallery was not running, `files` files came with the start (a double-click in
 * Explorer or Finder) and the setting `way` sends them there. The last start's main windows are not opened (they were, until 0.5.4,
 * behind the small window: a second workbench loading beside the one the person waits for); the session holds them (session.cjs hold).
 */
const startsSmall = ({ files = 0, way } = {}) => Number.isInteger(files) && files > 0 && openedFilesOf(way) === "mini";

/**
 * The windows' order of use: `add(id)` a window made (it is in front: a new window is shown and focused; a hidden window of the
 * tests is never focused, and so the last made is in front, as Electron's own list has it), `use(id)` one focused, `remove(id)` one
 * closed, `order()` the ids, the most recent first.
 */
function createRecent() {
  let order = [];
  const use = (id) => {
    order = [id, ...order.filter((each) => each !== id)];
  };
  return {
    add: use,
    use,
    remove(id) {
      order = order.filter((each) => each !== id);
    },
    order: () => [...order],
  };
}

/** A page may ask for a window (desktop:open-window, desktop:to-main) once every OPEN_EVERY ms; at most MOST_WINDOWS Gallery windows in all (session.cjs keeps as many). */
const OPEN_EVERY = 500;
const MOST_WINDOWS = 20;
/** `take(key)`: whether `key` (a page's web contents id) may ask now; at most once every `every` ms. `forget(key)`: its page gone. */
function createLimiter({ every = OPEN_EVERY, clock = Date.now } = {}) {
  const last = new Map();
  return {
    take(key) {
      const now = clock();
      const was = last.get(key);
      if (was !== undefined && now - was < every) return false;
      last.set(key, now);
      return true;
    },
    forget(key) {
      last.delete(key);
    },
  };
}

/** The small window the first time: 880 by 760, centred on the screen the pointer is on (window.cjs createWindowState `home`). */
const MINI_FIRST = Object.freeze({ width: 880, height: 760 });
/**
 * A window opened at a point (a tab let go outside its window: `openWindow(address, at)`): its top left this much up and left of the
 * point, so that the pointer is on its top bar, about where the tab would be (half a tab's width in, half the top bar's 44 down).
 */
const AT_POINT = Object.freeze({ x: 100, y: 22 });
const clamp = (value, least, most) => Math.max(least, Math.min(most, value));
/**
 * A point the page gave ({ x, y } in its CSS pixels: a pointer's screenX and screenY) in the screen's (DIPs): times the page's zoom
 * (`zoom`, webContents.getZoomFactor()). Null when it is no point (missing, not finite numbers, or a zoom that is not one).
 */
function pointOf(at, zoom = 1) {
  if (!at || typeof at !== "object") return null;
  const factor = typeof zoom === "number" && Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const x = Number(at.x) * factor;
  const y = Number(at.y) * factor;
  return Number.isFinite(x) && Number.isFinite(y) ? { x: Math.round(x), y: Math.round(y) } : null;
}
/**
 * Where a window opened at `point` (pointOf's) goes: `size` ({ width, height }: the main window's as window.json has it), `displays`
 * the screens' work areas. The screen the point is on (else the nearest), the size no larger than it, the top left AT_POINT up and
 * left of the point and then moved as little as it takes to be wholly on that screen: a point far off any screen (a page's odd value)
 * still gives a window on one. Never maximized or full screen. Null when there is no screen.
 */
function placeAtPoint(point, size, displays) {
  const areas = (Array.isArray(displays) ? displays : []).filter((area) => area && [area.x, area.y, area.width, area.height].every(Number.isFinite) && area.width > 0 && area.height > 0);
  if (!point || !areas.length) return null;
  const distance = (area) => {
    const dx = Math.max(area.x - point.x, 0, point.x - (area.x + area.width));
    const dy = Math.max(area.y - point.y, 0, point.y - (area.y + area.height));
    return Math.hypot(dx, dy);
  };
  const area = areas.reduce((best, each) => (distance(each) < distance(best) ? each : best), areas[0]);
  const wanted = { width: Math.round(Number(size?.width)), height: Math.round(Number(size?.height)) };
  const width = Math.min(Number.isFinite(wanted.width) && wanted.width >= 480 ? wanted.width : 1280, area.width);
  const height = Math.min(Number.isFinite(wanted.height) && wanted.height >= 360 ? wanted.height : 860, area.height);
  return {
    x: clamp(point.x - AT_POINT.x, area.x, area.x + area.width - width),
    y: clamp(point.y - AT_POINT.y, area.y, area.y + area.height - height),
    width,
    height,
    maximized: false,
    fullScreen: false,
  };
}

/**
 * The address of a main window made ready for a tab (index.cjs readyWindow): the workbench's, saying that it waits (?waiting=…, the page
 * that asked gives it): the workbench then opens nothing by itself (src/workbench/app/windowKind.ts waitingWindow). `waitsAs(address)`:
 * what it waits as (each tab's its own), null for any other address; `waits(address)`: whether it says so; `openingAddress(address)`:
 * the same address opened as any other, for a window that is the person's by now and has to load it again (the server went as its page
 * was on its way).
 */
const waitsAs = (address) => (URL.canParse(address) ? new URL(address).searchParams.get("waiting") : null);
const waits = (address) => waitsAs(address) !== null;
function openingAddress(address) {
  if (!waits(address)) return address;
  const url = new URL(address);
  url.searchParams.delete("waiting");
  return url.href;
}

module.exports = { waitsAs, waits, openingAddress, KINDS, kindOf, SYSTEM_WAYS, OPENED_FILES, openedFilesOf, routeOf, startsSmall, createRecent, OPEN_EVERY, MOST_WINDOWS, createLimiter, MINI_FIRST, AT_POINT, pointOf, placeAtPoint };
