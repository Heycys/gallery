import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

// The desktop app's two kinds of windows, the main process's decisions that need no Electron (0.5.2; desktop/main/windows.cjs,
// docs/desktop.md "The small window"): which window a file the system hands over goes to (routeOf), by the setting and the way it came;
// the order the windows were last used in; how often a page may ask for a window; where a window opened at a point goes, on a screen
// whatever the point. The address a page may give (rules.cjs workbenchAddress) is desktop-paths.mjs's; the app itself, desktop/tests/windows.mjs.

const require = createRequire(import.meta.url);
const windows = require("../../desktop/main/windows.cjs");
const rules = require("../../desktop/main/rules.cjs");

// ---------- the kinds and the setting ----------
assert.deepEqual(windows.KINDS, ["main", "mini"]);
for (const [value, kind] of [["mini", "mini"], ["main", "main"], [undefined, "main"], ["MINI", "main"], [null, "main"], [1, "main"]]) assert.equal(windows.kindOf(value), kind, `kindOf(${value})`);
assert.deepEqual(windows.OPENED_FILES, ["tab", "mini"]);
for (const [value, way] of [["mini", "mini"], ["tab", "tab"], [undefined, "tab"], ["window", "tab"], [null, "tab"], [{}, "tab"]]) assert.equal(windows.openedFilesOf(value), way, `openedFilesOf(${JSON.stringify(value)}): the default is a tab of the main window, as before 0.5.2`);
assert.deepEqual(windows.SYSTEM_WAYS, ["second start", "Finder", "command line", "command line or Finder"], "the ways the system hands a file over");

// ---------- where a file the system hands over goes (routeOf) ----------
{
  const route = (options) => windows.routeOf(options);
  const main = (id) => ({ id, kind: "main" });
  const mini = (id) => ({ id, kind: "mini" });
  // A tab of the main window (the default): the window that holds it whatever its kind, else the main window used last, else one.
  for (const how of windows.SYSTEM_WAYS) {
    assert.deepEqual(route({ how, way: "tab", holding: [mini(5), main(1)], mains: [1, 2], minis: [5] }), { window: 5, holder: true }, `${how}, tab: the window that holds it, a small one too`);
    assert.deepEqual(route({ how, way: "tab", holding: [], mains: [2, 1], minis: [5] }), { window: 2, holder: false }, `${how}, tab: the main window used last, never the small one in front`);
    assert.deepEqual(route({ how, way: "tab", holding: [], mains: [], minis: [5] }), { create: "main" }, `${how}, tab, only a small window open: a main one (the session's, else new)`);
    assert.deepEqual(route({ how, way: "tab" }), { create: "main" }, `${how}, tab, no window: a main one`);
  }
  // The small window: the small window that holds it, else the small window, else a new one; never a main window, even one that holds it.
  for (const how of windows.SYSTEM_WAYS) {
    assert.deepEqual(route({ how, way: "mini", holding: [main(1), mini(5)], mains: [1], minis: [6, 5] }), { window: 5, holder: true }, `${how}, mini: the small window that holds it`);
    assert.deepEqual(route({ how, way: "mini", holding: [main(1)], mains: [1], minis: [6, 5] }), { window: 6, holder: false }, `${how}, mini: a main window holds it: the small window used last (the main window stays as it was)`);
    assert.deepEqual(route({ how, way: "mini", holding: [main(1)], mains: [1], minis: [] }), { create: "mini" }, `${how}, mini, no small window: a new one`);
    assert.deepEqual(route({ how, way: "mini" }), { create: "mini" }, `${how}, mini, no window at all: a small one`);
  }
  // 文件 › 打开文件… and a drop are the person's in a window (index.cjs gives them their window; routeOf, asked, goes as for a tab)
  for (const how of ["menu", "drop", "open", undefined]) {
    assert.deepEqual(route({ how, way: "mini", holding: [], mains: [3], minis: [5] }), { window: 3, holder: false }, `${how}: not the setting's`);
  }
  // Holders that are none are left out
  assert.deepEqual(route({ how: "Finder", way: "tab", holding: [null, { id: "x" }, { kind: "main" }], mains: [4] }), { window: 4, holder: false });
  assert.deepEqual(route({ how: "Finder", way: "mini", holding: [{ id: 9 }], mains: [], minis: [7] }), { window: 7, holder: false }, "a holder of no kind is a main window");
  assert.deepEqual(route({ how: "Finder", way: "mini", holding: "x", minis: [7] }), { window: 7, holder: false });
}

// ---------- the order the windows were last used in ----------
{
  const recent = windows.createRecent();
  assert.deepEqual(recent.order(), []);
  recent.add(1);
  recent.add(2);
  recent.add(3);
  assert.deepEqual(recent.order(), [3, 2, 1], "the last made in front");
  recent.use(1);
  assert.deepEqual(recent.order(), [1, 3, 2], "focused: in front");
  recent.use(1);
  assert.deepEqual(recent.order(), [1, 3, 2], "once each");
  recent.remove(3);
  recent.remove(42);
  assert.deepEqual(recent.order(), [1, 2], "closed: gone; one never there, nothing");
  const copy = recent.order();
  copy.push(9);
  assert.deepEqual(recent.order(), [1, 2], "a copy handed out");
}

// ---------- how often a page may ask for a window ----------
{
  let now = 1000;
  const limiter = windows.createLimiter({ clock: () => now });
  assert.equal(windows.OPEN_EVERY, 500);
  assert.equal(windows.MOST_WINDOWS, 20);
  assert.equal(limiter.take(7), true, "the first");
  now += 499;
  assert.equal(limiter.take(7), false, "again within half a second");
  assert.equal(limiter.take(8), true, "another page");
  now += 1;
  assert.equal(limiter.take(7), true, "half a second after the first");
  assert.equal(limiter.take(7), false);
  limiter.forget(7);
  assert.equal(limiter.take(7), true, "its page gone, forgotten");
}

// ---------- where a window opened at a point goes ----------
{
  assert.deepEqual(windows.pointOf({ x: 100, y: 50 }), { x: 100, y: 50 });
  assert.deepEqual(windows.pointOf({ x: 100, y: 50 }, 1.25), { x: 125, y: 63 }, "the page's CSS pixels times its zoom");
  assert.deepEqual(windows.pointOf({ x: "100", y: "50" }, 2), { x: 200, y: 100 }, "numbers as text, read");
  for (const zoom of [0, -1, NaN, Infinity, "2", null]) assert.deepEqual(windows.pointOf({ x: 10, y: 20 }, zoom), { x: 10, y: 20 }, `a zoom that is none (${zoom}): 1`);
  for (const at of [null, undefined, 5, "x", {}, { x: 1 }, { x: NaN, y: 0 }, { x: Infinity, y: 0 }, { x: 0, y: -Infinity }, { x: 1e308, y: 1e308 }]) {
    assert.equal(windows.pointOf(at, 2), null, `no point: ${JSON.stringify(at)}`);
  }

  const primary = { x: 0, y: 0, width: 1920, height: 1040 };
  const second = { x: 1920, y: -200, width: 2560, height: 1400 };
  const displays = [primary, second];
  const size = { width: 1280, height: 860 };
  const onScreen = (placed, area) => placed.x >= area.x && placed.y >= area.y && placed.x + placed.width <= area.x + area.width && placed.y + placed.height <= area.y + area.height;
  const at = (x, y) => windows.placeAtPoint({ x, y }, size, displays);
  assert.deepEqual(at(400, 100), { x: 300, y: 78, width: 1280, height: 860, maximized: false, fullScreen: false }, "up and left of the point by AT_POINT");
  assert.deepEqual(windows.AT_POINT, { x: 100, y: 22 });
  const nearEdge = at(1900, 1000);
  assert.ok(onScreen(nearEdge, primary), `near the primary screen's corner: moved onto it (${JSON.stringify(nearEdge)})`);
  assert.deepEqual([nearEdge.x, nearEdge.y], [640, 180]);
  const onSecond = at(2500, 100);
  assert.ok(onScreen(onSecond, second), `a point on the second screen: on it (${JSON.stringify(onSecond)})`);
  assert.equal(onSecond.x, 2400);
  // Odd points (a page's): still wholly on a screen
  for (const [x, y] of [[-50000, -50000], [99999999, 5], [5, 99999999], [1919, -150], [-1, -1], [1e15, -1e15]]) {
    const placed = at(x, y);
    assert.ok(displays.some((area) => onScreen(placed, area)), `(${x}, ${y}) gives a window on a screen (${JSON.stringify(placed)})`);
  }
  // A size larger than the screen, or none: made to fit, or the first size
  const big = windows.placeAtPoint({ x: 10, y: 10 }, { width: 5000, height: 4000 }, [primary]);
  assert.deepEqual([big.width, big.height, big.x, big.y], [1920, 1040, 0, 0], "no larger than its screen");
  const none = windows.placeAtPoint({ x: 500, y: 500 }, null, [primary]);
  assert.deepEqual([none.width, none.height], [1280, 860], "no size: 1280 by 860");
  const tiny = windows.placeAtPoint({ x: 500, y: 500 }, { width: 10, height: 10 }, [primary]);
  assert.deepEqual([tiny.width, tiny.height], [1280, 860], "a size under the window's least: 1280 by 860");
  assert.equal(windows.placeAtPoint({ x: 1, y: 1 }, size, []), null, "no screen: none");
  assert.equal(windows.placeAtPoint(null, size, displays), null, "no point: none");
  assert.equal(windows.placeAtPoint({ x: 1, y: 1 }, size, [{ x: 0, y: 0, width: 0, height: 0 }, null, { x: NaN }]), null, "screens that are none: none");
}

// ---------- a start that opens the small window alone (startsSmall, 0.5.4) ----------
for (const [files, way, alone] of [[1, "mini", true], [20, "mini", true], [0, "mini", false], [1, "tab", false], [1, undefined, false], [undefined, "mini", false]]) {
  assert.equal(windows.startsSmall({ files, way }), alone, `${files} file(s) at the start, ${way}`);
}
assert.equal(windows.startsSmall(), false);

// ---------- the small window's first place (rules.cjs placeWindow with windows.cjs MINI_FIRST) ----------
{
  assert.deepEqual(windows.MINI_FIRST, { width: 880, height: 760 });
  const pointerScreen = { x: 1920, y: 0, width: 1600, height: 1000 };
  const first = rules.placeWindow(null, [{ x: 0, y: 0, width: 1920, height: 1040 }, pointerScreen], pointerScreen, windows.MINI_FIRST);
  assert.deepEqual(first, { x: 1920 + 360, y: 120, width: 880, height: 760, maximized: false, fullScreen: false }, "880 by 760, centred on the screen given (the pointer's)");
  const saved = rules.placeWindow({ bounds: { x: 100, y: 100, width: 700, height: 500 } }, [{ x: 0, y: 0, width: 1920, height: 1040 }], pointerScreen, windows.MINI_FIRST);
  assert.deepEqual([saved.x, saved.y, saved.width, saved.height], [100, 100, 700, 500], "where the last small window was");
  const main = rules.placeWindow(null, [{ x: 0, y: 0, width: 1920, height: 1040 }], { x: 0, y: 0, width: 1920, height: 1040 });
  assert.deepEqual([main.width, main.height], [1280, 860], "the main window's first size as before");
}

// ---------- the address of a main window made ready for a tab ----------
{
  const waiting = "http://127.0.0.1:8080/?waiting=abc#~fp-x/y";
  assert.deepEqual([windows.waits(waiting), windows.waits("http://127.0.0.1:8080/?handoff=abc#x"), windows.waits("http://127.0.0.1:8080/#?waiting=1"), windows.waits("not one"), windows.waits(null)], [true, false, false, false, false]);
  assert.deepEqual([windows.waitsAs(waiting), windows.waitsAs("http://127.0.0.1:8080/?waiting=#x"), windows.waitsAs("http://127.0.0.1:8080/#x"), windows.waitsAs("not one")], ["abc", "", null, null], "which one is on its way (index.cjs loadOver)");
  assert.equal(windows.openingAddress(waiting), "http://127.0.0.1:8080/#~fp-x/y", "loaded again as the person's: it waits for nothing");
  assert.equal(windows.openingAddress("http://127.0.0.1:8080/?present=1&waiting=1#a"), "http://127.0.0.1:8080/?present=1#a");
  assert.equal(windows.openingAddress("http://127.0.0.1:8080/#a"), "http://127.0.0.1:8080/#a");
}

console.log("desktop-windows: ok");
