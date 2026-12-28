import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

// The page half of an Excel workbook's read-only promise (B1 of the plan; docs/folders.md "Excel workbooks"): the table's core
// (src/shared/grid/controller.mjs) on the sheet's host (src/editor/page/sheet-view/control.mjs readOnlyHost) and the sheet's own
// controls over it, drawn by the sheet's grid (grid.mjs) in jsdom. Delete, Backspace, Ctrl+D, a paste with words, Ctrl+X, a
// key typed, an input method's word, Enter, F2, Space, a double click on a cell, a right click on a row's number: the host's
// write() asked for nothing, each time (the core alone too, with no sheet's controls before it). And what the sheet's keys and
// clipboard are: a copy of the cells as they show (a merged area's words in its first cell, a formula with no result empty), a
// cut that copies and says it cut nothing, past 10,000 cells nothing, the arrows out of a merged area, Ctrl+arrows to the
// sheet's edges, Ctrl+A its cells, Ctrl+PageDown the next sheet, F2 and Esc the cell's card.

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: false });
const { window } = dom;
const { document } = window;
const GLOBALS = ["window", "document", "Element", "Node", "HTMLElement", "DOMParser", "innerHeight", "innerWidth", "requestAnimationFrame", "cancelAnimationFrame", "ResizeObserver", "getComputedStyle", "addEventListener", "removeEventListener", "KeyboardEvent", "MouseEvent", "Event"];
const before = Object.fromEntries(GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
Object.assign(globalThis, {
  window,
  document,
  Element: window.Element,
  Node: window.Node,
  HTMLElement: window.HTMLElement,
  DOMParser: window.DOMParser,
  innerHeight: 800,
  innerWidth: 1200,
  getComputedStyle: window.getComputedStyle.bind(window),
  addEventListener: window.addEventListener.bind(window),
  removeEventListener: window.removeEventListener.bind(window),
  KeyboardEvent: window.KeyboardEvent,
  MouseEvent: window.MouseEvent,
  Event: window.Event,
});
let frames = [];
globalThis.requestAnimationFrame = (run) => frames.push(run);
globalThis.cancelAnimationFrame = () => {};
const flush = () => { const now = frames; frames = []; for (const run of now) run(0); };
globalThis.ResizeObserver = class { observe() {} disconnect() {} };

const { createSheetGrid } = await import("../../src/editor/page/sheet-view/grid.mjs");
const { createSheetControl, readOnlyHost } = await import("../../src/editor/page/sheet-view/control.mjs");
const { layoutColumns, mergePlaces } = await import("../../src/editor/page/sheet-view/map.mjs");
const { createGridControl } = await import("../../src/shared/grid/controller.mjs");

// The page: a scroll at 100, 50 on the screen, 800 by 400 inside; a sheet of 40 rows, columns A to F (D hidden), A1:B1 merged
// (its words 合并), C3 a formula with no result; row numbers 44px wide.
const root = document.createElement("div");
const scroll = document.createElement("div");
scroll.tabIndex = 0;
const stage = document.createElement("div");
stage.className = "dv-stage";
const spacer = document.createElement("div");
spacer.className = "dv-spacer";
scroll.append(stage, spacer);
root.append(scroll);
document.body.append(root);
let across = 0;
Object.defineProperties(scroll, {
  clientWidth: { get: () => 800 },
  clientHeight: { get: () => 400 },
  clientLeft: { get: () => 0 },
  clientTop: { get: () => 0 },
  scrollLeft: { get: () => across, set: (x) => { across = Math.max(0, x); } },
});
scroll.getBoundingClientRect = () => ({ left: 100, top: 50, right: 900, bottom: 450, width: 800, height: 400, x: 100, y: 50 });

const cols = layoutColumns({ cols: [{ min: 3, max: 3, hidden: true }], defaultColWidth: 10 }, { extentCols: 6, view: 0 });
const geo = { ...cols, num: 44, fr: 0, fc: 0, fw: 0, fh: 0, rows: 40, shownRows: 40, extentRows: 40, extentPlaces: cols.list.length };
const merges = mergePlaces([{ area: [0, 0, 0, 1], rows: [0, 0], cell: { c: 0, t: "合并", y: "text" } }], cols.list);
const cellAt = (d, col) => {
  if (d === 2 && col === 2) return { c: 2, t: "", y: "empty", s: "uncalculated" };
  if (d === 0) return null;
  return { c: col, t: `${"ABCDEF"[col]}${d + 1}`, y: "text" };
};
const said = [];
const switched = [];
let bar = false;
const empty = document.createElement("div");
let control = null;
const grid = createSheetGrid({
  scroll,
  stage,
  spacer,
  model: {
    geometry: () => geo,
    cellOf: cellAt,
    groundOf: () => null,
    rowNumber: (d) => d,
    places: () => merges,
    hits: () => ({ has: () => false, now: null }),
    selection: () => control?.selection() ?? null,
    gen: () => 0,
    asked() {},
    empty,
  },
});
grid.layout();
flush();
const wordsOf = (area) => {
  const block = [];
  for (let d = area.top; d <= area.bottom; d++) {
    const line = [];
    for (let p = area.left; p <= area.right; p++) {
      const place = merges.find((one) => d >= one.top && d <= one.bottom && p >= one.left && p <= one.right);
      if (place) line.push(d === place.top && p === place.left ? place.cell.t : "");
      else {
        const cell = cellAt(d, cols.list[p]);
        line.push(!cell || cell.s === "uncalculated" ? "" : cell.t);
      }
    }
    block.push(line);
  }
  return block;
};
control = createSheetControl({
  root,
  scroll,
  stage,
  grid,
  model: {
    geometry: () => geo,
    places: () => merges,
    rowsShown: () => 40,
    extentPlaces: () => cols.list.length,
    areaRead: () => true,
    readArea: async () => true,
    wordsOf,
    switchSheet: (step) => switched.push(step),
    toStart() {},
    openCard: () => { bar = true; },
    closeCard: () => { const was = bar; bar = false; return was; },
    said: (words) => said.push(words),
  },
});
const host = control.host;

// ---------- the events ----------
const key = (name, mods = {}) => {
  const event = new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...mods });
  scroll.dispatchEvent(event);
  flush();
  return event;
};
const clipEvent = (kind, words = null) => {
  const data = new Map(words === null ? [] : [["text/plain", words]]);
  const event = new window.Event(kind, { bubbles: true, cancelable: true });
  event.clipboardData = { setData: (type, value) => data.set(type, value), getData: (type) => data.get(type) ?? "", types: [...data.keys()], items: [], files: [] };
  scroll.dispatchEvent(event);
  return { event, data };
};
// A cell's middle on the screen (place `d`, `p`).
const pointOf = (d, p) => ({ clientX: 100 + geo.num + geo.lefts[p] + 5, clientY: 50 + 26 + d * 26 + 5 });
const mouse = (kind, d, p, extra = {}) => {
  const target = stage.querySelector(`.sv-cell[data-at="${d}:${p}"]`) ?? stage;
  target.dispatchEvent(new window.MouseEvent(kind, { bubbles: true, cancelable: true, button: kind === "contextmenu" ? 2 : 0, ...pointOf(d, p), ...extra }));
  flush();
};
const noWrite = (what) => assert.equal(host.writes, 0, `${what}: nothing written`);

// A press on B3 selects it.
mouse("mousedown", 2, 1);
window.dispatchEvent(new window.MouseEvent("mouseup", { bubbles: true }));
assert.deepEqual(control.selection(), { r0: 2, c0: 1, r1: 2, c1: 1 }, "a press: that cell");
noWrite("a press");

for (const [name, mods] of [["Delete"], ["Backspace"], ["d", { ctrlKey: true }], ["x"], ["5"], [" "], ["Enter"], ["F2"], ["Escape"], ["Tab"]]) {
  key(name, mods);
  noWrite(`${mods?.ctrlKey ? "Ctrl+" : ""}${name === " " ? "Space" : name}`);
}
assert.ok(said.some((words) => words.includes("只能看")), "a key that would write: the reader told the workbook is read only");
const pasted = clipEvent("paste", "甲\t乙\n丙\t丁");
assert.ok(pasted.event.defaultPrevented, "a paste: taken, nothing put in");
noWrite("a paste with words");
// An input method's word, as the core's field would take it (none here: a read-only table holds no field of its own).
assert.equal(scroll.querySelector(".type-catch"), null, "no field of the core's own in a table that edits nothing");
mouse("dblclick", 4, 2);
noWrite("a double click");
assert.ok(bar, "a double click on a cell opens its card");
mouse("contextmenu", 4, 0);
noWrite("a right click");

// ---------- the clipboard ----------
control.select({ r0: 0, c0: 0, r1: 2, c1: 2 });
const copied = clipEvent("copy");
assert.ok(copied.event.defaultPrevented);
assert.equal(copied.data.get("text/plain"), "合并\t\t\nA2\tB2\tC2\nA3\tB3\t", "the cells as they show: the merged area's words in its first cell, a formula with no result empty");
assert.ok(copied.data.get("text/html")?.startsWith("<table>"), "and as a table, three columns");
const cut = clipEvent("cut");
assert.equal(cut.data.get("text/plain"), "合并\t\t\nA2\tB2\tC2\nA3\tB3\t", "a cut: copied");
assert.ok(said.at(-1).includes("没有剪切"), "and said it cut nothing", said.at(-1));
noWrite("a cut");
control.select({ r0: 1, c0: 1, r1: 1, c1: 1 });
const one = clipEvent("copy");
assert.equal(one.data.get("text/plain"), "B2", "one cell: its words alone");
assert.equal(one.data.get("text/html"), undefined, "no table of one cell");
control.select({ r0: 0, c0: 1, r1: 1, c1: 1 });
assert.equal(clipEvent("copy").data.get("text/plain"), "合并\t\nA2\tB2", "a range meeting a merged area copies it whole");
// Past 10,000 cells: nothing, said why (a sheet of 5,000 rows by 5 columns, all selected).
const bigRoot = document.createElement("div");
const bigScroll = document.createElement("div");
bigScroll.tabIndex = 0;
const bigStage = document.createElement("div");
bigScroll.append(bigStage);
bigRoot.append(bigScroll);
document.body.append(bigRoot);
const bigSurface = { size: () => ({ rows: 5000, columns: 5 }), column: () => ({ id: "cell", name: "", type: "text" }), cell: () => null, at: () => null, rowAt: () => -1, reveal() {}, paint() {}, ready: () => true, waiting: () => false, wait: () => false };
let wordsAsked = 0;
const big = createSheetControl({ root: bigRoot, scroll: bigScroll, stage: bigStage, grid: { surface: bigSurface, pageRows: () => 10 }, model: { geometry: () => ({ ...geo, rows: 5000, shownRows: 5000 }), places: () => [], rowsShown: () => 5000, extentPlaces: () => 5, areaRead: () => true, readArea: async () => true, wordsOf: () => { wordsAsked += 1; return [[""]]; }, switchSheet() {}, openCard() {}, closeCard: () => false, said: (words) => said.push(words) } });
big.select({ r0: 0, c0: 0, r1: 4999, c1: 4 }, { reveal: false });
{
  const data = new Map();
  const event = new window.Event("copy", { bubbles: true, cancelable: true });
  event.clipboardData = { setData: (type, value) => data.set(type, value) };
  bigScroll.dispatchEvent(event);
  assert.ok(event.defaultPrevented && data.size === 0 && wordsAsked === 0, "25,000 cells: nothing copied");
  assert.ok(said.at(-1).includes("一次最多复制") && said.at(-1).includes("25,000"), "said why", said.at(-1));
}

// ---------- the keys ----------
control.select({ r0: 0, c0: 1, r1: 0, c1: 1 });
key("ArrowDown");
assert.deepEqual(control.selection(), { r0: 1, c0: 0, r1: 1, c1: 0 }, "↓ out of A1:B1 from its first column");
key("ArrowUp");
assert.deepEqual(control.selection(), { r0: 0, c0: 0, r1: 0, c1: 0 }, "↑ onto A1:B1: its first cell");
key("ArrowRight");
assert.deepEqual(control.selection(), { r0: 0, c0: 2, r1: 0, c1: 2 }, "→ out of A1:B1 whole");
key("ArrowDown", { ctrlKey: true });
assert.equal(control.selection().r1, 39, "Ctrl+↓: the sheet's last row");
key("ArrowRight", { ctrlKey: true });
assert.equal(control.selection().c1, cols.list.length - 1, "Ctrl+→: its last column");
key("Home", { ctrlKey: true });
assert.deepEqual(control.selection(), { r0: 0, c0: 0, r1: 0, c1: 0 }, "Ctrl+Home");
key("End", { ctrlKey: true });
assert.deepEqual([control.selection().r1, control.selection().c1], [39, cols.list.length - 1], "Ctrl+End: the sheet's last cell");
key("Home");
assert.equal(control.selection().c1, 0, "Home: the row's first");
key("a", { ctrlKey: true });
assert.deepEqual(control.selection(), { r0: 0, c0: 0, r1: 39, c1: cols.list.length - 1 }, "Ctrl+A: the sheet's cells");
control.select({ r0: 3, c0: 1, r1: 3, c1: 1 });
key("PageDown");
assert.ok(control.selection().r1 > 3, "PageDown: a screen down");
key("Enter");
key("Enter", { shiftKey: true });
key("Enter", { shiftKey: true });
assert.equal(control.selection().r1 >= 0, true);
key("PageDown", { ctrlKey: true });
key("PageUp", { ctrlKey: true });
assert.deepEqual(switched, [1, -1], "Ctrl+PageDown, Ctrl+PageUp: the sheet after, the one before");
bar = false;
key("F2");
assert.ok(bar, "F2: the cell's card");
key("Escape");
assert.ok(!bar, "Esc: closed");
noWrite("every key");

// ---------- the core alone, with the sheet's host: every write ends at editable() ----------
{
  const box = document.createElement("div");
  box.tabIndex = 0;
  const cells = document.createElement("div");
  box.append(cells);
  document.body.append(box);
  const plain = readOnlyHost();
  const surface = { size: () => ({ rows: 10, columns: 4 }), column: () => ({ id: "c", name: "", type: "text" }), cell: () => null, at: () => ({ r: 1, c: 1 }), rowAt: () => 1, reveal() {}, paint() {}, ready: () => true, waiting: () => false, wait: () => false };
  const core = createGridControl({ surface, host: plain, focus: box, cells });
  core.select({ r0: 0, c0: 0, r1: 2, c1: 2 });
  const down = (name, mods = {}) => box.dispatchEvent(new window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...mods }));
  for (const [name, mods] of [["Delete"], ["Backspace"], ["d", { ctrlKey: true }], ["x"], ["Enter"], ["F2"], [" "]]) down(name, mods);
  const paste = new window.Event("paste", { bubbles: true, cancelable: true });
  paste.clipboardData = { getData: (type) => (type === "text/plain" ? "甲\t乙" : ""), types: ["text/plain"], items: [], files: [] };
  box.dispatchEvent(paste);
  const cutEvent = new window.Event("cut", { bubbles: true, cancelable: true });
  cutEvent.clipboardData = { setData() {} };
  box.dispatchEvent(cutEvent);
  core.edit(1, 1, "words");
  core.pasteAt("甲", null, 1, 1);
  core.doubleClick({ clientX: 0, clientY: 0, target: cells });
  assert.equal(core.rowMenu({ clientX: 0, clientY: 0, target: cells, preventDefault() {} }), false, "a row's menu: none (it would write)");
  assert.equal(plain.writes, 0, "the core with the sheet's host: nothing written, whatever it is asked");
  core.destroy();
}

control.destroy();
big.destroy();
for (const [name, descriptor] of Object.entries(before)) {
  if (descriptor) Object.defineProperty(globalThis, name, descriptor);
  else delete globalThis[name];
}
console.log("Checked an Excel workbook's page writes nothing: Delete, Backspace, Ctrl+D, keys typed, Space, Enter, F2, Esc, Tab, a paste with words, a cut, a double click, a right click — the host's write() never asked, the core alone with the sheet's host too; a copy of the cells as they show (a merged area's words in its first cell, a formula with no result empty; one cell its words alone), a cut copying and saying it cut nothing, the arrows out of and onto a merged area, Ctrl+arrows, Ctrl+Home, Ctrl+End, Home, Ctrl+A, PageDown, Ctrl+PageDown/Up, F2 and Esc.");
