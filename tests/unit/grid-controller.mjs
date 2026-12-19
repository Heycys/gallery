import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

// A table's controls (src/shared/grid/controller.mjs; docs/render.md "A table's controls") on a data file's table: its
// surface (src/editor/page/data-view/surface.mjs) worked out from the columns' places and the data view's own scroller
// (scroller.mjs), so that a row not read yet is a row too. A press, a drag through rows not read, the arrows past the rows
// drawn, a key typed on a row not read (handed to the page to wait for it), the clipboard, the keys a database's table
// has had: what the controller does with a surface that is no database's, before a data file's page uses it.

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: false });
const { window } = dom;
const { document } = window;
// (Given back as they were once done: the other units of one run share them.)
const GLOBALS = ["window", "document", "Element", "Node", "HTMLElement", "DOMParser", "innerHeight", "innerWidth", "requestAnimationFrame", "cancelAnimationFrame", "ResizeObserver"];
const before = Object.fromEntries(GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
Object.assign(globalThis, { window, document, Element: window.Element, Node: window.Node, HTMLElement: window.HTMLElement, DOMParser: window.DOMParser, innerHeight: 800, innerWidth: 1200 });
// No layout here: the scroller's frames run when asked (flush), its size observer never.
let frames = [];
globalThis.requestAnimationFrame = (run) => frames.push(run);
globalThis.cancelAnimationFrame = () => {};
const flush = () => { const now = frames; frames = []; for (const run of now) run(0); };
globalThis.ResizeObserver = class { observe() {} disconnect() {} };

const { createScroller } = await import("../../src/editor/page/data-view/scroller.mjs");
const { createDataSurface } = await import("../../src/editor/page/data-view/surface.mjs");
const { createGridControl } = await import("../../src/shared/grid/controller.mjs");
const { tableClip } = await import("../../src/shared/grid/clipboard.mjs");

// The page: a frame, its scroll (at 100, 50 on the screen, 800 by 400 inside), the header 34px over rows of 34px.
const HEAD = 34;
const ROW = 34;
const frame = document.createElement("div");
const scroll = document.createElement("div");
scroll.tabIndex = 0;
scroll.innerHTML = '<div class="dv-stage"></div><div class="dv-spacer"></div>';
frame.append(scroll);
document.body.append(frame);
let across = 0;
Object.defineProperties(scroll, {
  clientWidth: { get: () => 800 },
  clientHeight: { get: () => 400 },
  clientLeft: { get: () => 0 },
  clientTop: { get: () => 0 },
  scrollLeft: { get: () => across, set: (x) => { across = Math.max(0, x); } },
});
scroll.getBoundingClientRect = () => ({ left: 100, top: 50, right: 900, bottom: 450, width: 800, height: 400, x: 100, y: 50 });

// Five columns of 150px, the first frozen, past 44px of row numbers; 1,000 rows, the first 30 read (the rest come later).
const columns = [{ id: "t", name: "任务", type: "title" }, { id: "n", name: "说明", type: "text" }, { id: "x", name: "估时", type: "number" }, { id: "d", name: "完成", type: "checkbox" }, { id: "f", name: "公式", type: "formula" }];
const xs = [0, 150, 300, 450, 600, 750];
const geo = { cols: columns, widths: columns.map(() => 150), xs, num: 44, frozen: 1, total: 750 };
let read = 30;
const values = new Map(); // "r,c" -> words
const words = (r, c) => values.get(`${r},${c}`) ?? (c === 3 ? "" : `${columns[c].name}${r}`);
let drawn = { first: 0, last: -1 };
const scroller = createScroller(scroll, { rowHeight: ROW, head: HEAD, draw: (view) => { drawn = view; } });
scroller.set({ count: 1000 });
flush();
// The cells drawn: those of the rows read and in sight.
const cellNodes = new Map();
const cellNode = (r, c) => {
  if (r >= read || r < drawn.first || r > drawn.last) return null;
  const key = `${r},${c}`;
  if (!cellNodes.has(key)) cellNodes.set(key, document.createElement("div"));
  return cellNodes.get(key);
};
let painted = null;
let waitingNow = false;
const waits = [];
const context = {
  scroll,
  scroller,
  geometry: () => geo,
  head: HEAD,
  rowHeight: ROW,
  column: (c) => columns[c],
  cellNode,
  rowOf: (r) => (r < read ? { r } : null),
  // index.mjs's: the least scroll across that brings it out from under the frozen ones and past the view's right.
  revealColumn: (c) => {
    if (c < geo.frozen) return;
    const left = xs[c] - xs[geo.frozen];
    const right = geo.num + xs[c + 1] - 800 + 8;
    if (across > left) across = left;
    else if (across < right) across = Math.min(left, right);
  },
  paint: (sel) => { painted = sel; },
  waiting: () => waitingNow,
  wait: (r, c, request) => { waits.push({ r, c, request }); return true; },
};
const surface = createDataSurface(context);

// The data file's host: what it writes, opens and says, recorded.
const did = [];
let editingNow = false;
let clickEdit = false;
const host = {
  editable: () => true,
  text: (r, c) => words(r, c),
  write: (cells, added) => did.push({ write: cells, added }),
  addsRows: () => true,
  toggle: (r, c) => did.push({ toggle: [r, c] }),
  open: (r) => did.push({ open: r }),
  edit: (r, c, init) => did.push({ edit: [r, c, init] }),
  editing: () => editingNow,
  endEdit: () => {},
  rowMenu: (r) => did.push({ rowMenu: r }),
  clickEdit: () => clickEdit,
  say: (said) => did.push({ say: said }),
};
const control = createGridControl({ surface, host, focus: scroll, cells: scroll });
scroll.addEventListener("mousedown", (event) => control.press(event));
const last = () => did[did.length - 1];

// A point on the screen over cell r, c (as the table is scrolled now).
const pointOf = (r, c) => {
  const box = surface.box(r, c);
  return { clientX: box.left + 5, clientY: box.top + 5 };
};
const mouse = (target, type, point, more = {}) => target.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...point, ...more }));
const key = (k, more = {}) => {
  const event = new window.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more });
  (document.activeElement && scroll.contains(document.activeElement) ? document.activeElement : scroll).dispatchEvent(event);
  return event;
};

// 1. The surface: a point's cell, the frozen column where it stays, the header and the row numbers none.
assert.deepEqual(surface.size(), { rows: 1000, columns: 5 });
assert.deepEqual(surface.at(100 + 44 + 10, 50 + HEAD + 2), { r: 0, c: 0 });
assert.deepEqual(surface.at(100 + 44 + 160, 50 + HEAD + ROW * 3 + 1), { r: 3, c: 1 });
assert.equal(surface.at(100 + 20, 50 + HEAD + 2), null, "the row numbers: no cell");
assert.equal(surface.at(100 + 100, 50 + 10), null, "the header: no cell");
across = 200;
assert.deepEqual(surface.at(100 + 44 + 10, 50 + HEAD + 2), { r: 0, c: 0 }, "scrolled across: the frozen column still under it");
assert.deepEqual(surface.at(100 + 44 + 160, 50 + HEAD + 2), { r: 0, c: 2 }, "and the others as they scrolled");
across = 0;
assert.equal(surface.rowAt(50 + HEAD + ROW * 5 + 3), 5);
assert.equal(surface.ready(5), true);
assert.equal(surface.ready(500), false, "a row not read: not ready");

// 2. A press selects its cell; a drag through rows not read selects to the one under the pointer, read or not.
mouse(scroll, "mousedown", pointOf(2, 1));
assert.deepEqual(control.selection(), { r0: 2, c0: 1, r1: 2, c1: 1 });
assert.deepEqual(painted, control.selection(), "painted as it is");
mouse(window, "mousemove", { clientX: 100 + 44 + 310, clientY: 50 + HEAD + ROW * 10 + 3 });
assert.deepEqual(control.selection(), { r0: 2, c0: 1, r1: 10, c1: 2 });
// Scrolled down past the rows read, the pointer still held: the rows under it are cells too.
scroller.scrollToRow(200);
flush();
mouse(window, "mousemove", { clientX: 100 + 44 + 310, clientY: 50 + HEAD + 3 });
assert.equal(control.selection().r1, 200, "a row not read yet");
mouse(window, "mouseup", {});
assert.equal(did.length, 0, "a drag opens nothing");
scroller.scrollToRow(0);
flush();

// 3. Pressed once more where it was: edited; 单击格子先选中 off: the first press edits.
mouse(scroll, "mousedown", pointOf(4, 1));
mouse(window, "mouseup", {});
assert.equal(did.length, 0, "the first press selects");
mouse(scroll, "mousedown", pointOf(4, 1));
mouse(window, "mouseup", {});
assert.deepEqual(last(), { edit: [4, 1, undefined] }, "the second edits");
clickEdit = true;
mouse(scroll, "mousedown", pointOf(6, 2));
mouse(window, "mouseup", {});
assert.deepEqual(last(), { edit: [6, 2, undefined] });
clickEdit = false;
// A box is checked by a press, a formula says where it is worked out.
mouse(scroll, "mousedown", pointOf(1, 3));
mouse(window, "mouseup", {});
assert.deepEqual(last(), { toggle: [1, 3] });
control.select({ r0: 1, c0: 4, r1: 1, c1: 4 });
key("Enter");
assert.match(last().say, /公式列由公式算出/);

// 4. The arrows past the rows read: the cell goes on down, the scroller brought to it.
control.select({ r0: 28, c0: 1, r1: 28, c1: 1 });
for (let at = 0; at < 5; at++) assert.equal(key("ArrowDown").defaultPrevented, true);
assert.deepEqual(control.selection(), { r0: 33, c0: 1, r1: 33, c1: 1 });
flush();
assert.ok(drawn.last >= 33, `the scroller brought row 33 into sight (rows ${drawn.first}–${drawn.last})`);
key("ArrowDown", { ctrlKey: true, shiftKey: true });
assert.deepEqual(control.selection(), { r0: 33, c0: 1, r1: 999, c1: 1 }, "Ctrl+Shift+↓: to the last row");
key("Tab");
assert.deepEqual(control.selection(), { r0: 999, c0: 2, r1: 999, c1: 2 });
key("ArrowRight", { ctrlKey: true });
assert.equal(control.selection().c1, 4);
assert.ok(across > 0, "scrolled across to the last column");
key("ArrowLeft", { ctrlKey: true });
assert.equal(control.selection().c1, 0);

// 5. A key typed on a row not read: handed to the page to wait for it (nothing edited yet); the keys meanwhile its.
did.length = 0;
control.select({ r0: 500, c0: 1, r1: 500, c1: 1 });
key("x");
assert.deepEqual(waits.pop(), { r: 500, c: 1, request: { edit: "x" } });
assert.equal(did.length, 0, "nothing edited before its row comes");
waitingNow = true;
const pressed = key("y");
const kept = waits.pop();
assert.equal(kept.request.key.key, "y", "a key while it waits: the page's");
assert.equal(pressed.defaultPrevented, true);
waitingNow = false;
// Enter on such a row: waited for too, its own words.
key("Enter");
assert.deepEqual(waits.pop(), { r: 500, c: 1, request: { edit: null } });
// On a row read: the host's editor, at once, the key its first.
control.select({ r0: 3, c0: 1, r1: 3, c1: 1 });
key("q");
assert.deepEqual(last(), { edit: [3, 1, "q"] });
key(" ");
assert.deepEqual(last(), { open: 3 }, "Space: its record");

// 6. Copied: TSV and a table; cut empties it (but a formula); Delete; Ctrl+D; Ctrl+A.
control.select({ r0: 0, c0: 0, r1: 1, c1: 1 });
values.set("1,1", "两行\n说明");
const data = new Map();
const copy = new window.Event("copy", { bubbles: true, cancelable: true });
copy.clipboardData = { setData: (kind, words) => data.set(kind, words), getData: (kind) => data.get(kind) ?? "", types: [] };
scroll.dispatchEvent(copy);
assert.equal(data.get("text/plain"), '任务0\t说明0\n任务1\t"两行\n说明"');
assert.match(data.get("text/html"), /<table><tbody><tr><td[^>]*>任务0<\/td><td[^>]*>说明0<\/td><\/tr>/);
assert.equal(tableClip.last, data.get("text/plain"));
assert.match(last().say, /已复制 4 格/);
// A column alone (a cell too): its words alone, no table (a page pasted into takes lines of words, not a table of one column).
for (const one of [{ r0: 0, c0: 1, r1: 2, c1: 1 }, { r0: 3, c0: 2, r1: 3, c1: 2 }]) {
  control.select(one);
  data.clear();
  const again = new window.Event("copy", { bubbles: true, cancelable: true });
  again.clipboardData = copy.clipboardData;
  scroll.dispatchEvent(again);
  assert.ok(data.has("text/plain") && !data.has("text/html"), `one column: words alone (${JSON.stringify(one)})`);
}
assert.equal(data.get("text/plain"), "估时3");
control.select({ r0: 0, c0: 3, r1: 1, c1: 4 });
key("Delete");
assert.deepEqual(last().write, [{ r: 0, c: 3, text: "" }, { r: 1, c: 3, text: "" }], "a formula's cells left as they are");
control.select({ r0: 2, c0: 1, r1: 4, c1: 1 });
key("d", { ctrlKey: true });
const filled = did[did.length - 2];
assert.deepEqual(filled.write, [{ r: 3, c: 1, text: "说明2" }, { r: 4, c: 1, text: "说明2" }]);
assert.match(last().say, /已向下填充 2 行/);
// A write the host refuses (false: it said why itself, a data file's page while its file is rewritten): no 已向下填充 after
// it (U8's review).
{
  const own = host.write;
  host.write = (cells, added) => {
    did.push({ write: cells, added, refused: true });
    return false;
  };
  key("d", { ctrlKey: true });
  assert.ok(last().refused, "Ctrl+D refused by the host: nothing said after it");
  host.write = own;
}
key("a", { ctrlKey: true });
assert.deepEqual(control.selection(), { r0: 0, c0: 0, r1: 999, c1: 4 });

// 7. Pasted: a web page's table with merged cells from the top left, rows put in past the last.
control.select({ r0: 998, c0: 1, r1: 998, c1: 1 });
const paste = new window.Event("paste", { bubbles: true, cancelable: true });
paste.clipboardData = { types: ["text/plain", "text/html"], getData: (kind) => ({ "text/plain": "a\tb\nc", "text/html": '<table><tr><td rowspan="3">一期</td><td>写</td></tr><tr><td>测</td></tr><tr><td>发</td></tr></table>' })[kind] ?? "" };
scroll.dispatchEvent(paste);
const pasted = did[did.length - 2];
assert.equal(pasted.added, 1, "one row past the last");
assert.deepEqual(pasted.write.map((cell) => [cell.r, cell.c, cell.text]), [[998, 1, "一期"], [998, 2, "写"], [999, 1, ""], [999, 2, "测"], [1000, 1, ""], [1000, 2, "发"]]);
assert.match(last().say, /已粘贴 6 格，新增 1 行/);
assert.deepEqual(control.selection(), { r0: 998, c0: 1, r1: 999, c1: 2 }, "what was pasted selected (as far as the rows go now)");
// Pasted in a cell being edited: from that cell on.
control.pasteAt("1\t2", null, 7, 2);
assert.deepEqual(did[did.length - 2].write, [{ r: 7, c: 2, text: "1" }, { r: 7, c: 3, text: "2" }]);

// 8. A row picked by its handle: lit across, none framed; its menu by a right click on it.
scroller.scrollToRow(0);
flush();
control.pickRow(5);
assert.deepEqual(control.selection(), { r0: 5, c0: 0, r1: 5, c1: 4, row: true });
const menu = new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100 + 200, clientY: 50 + HEAD + ROW * 2 + 4 });
assert.equal(control.rowMenu(menu), true);
assert.deepEqual(last(), { rowMenu: 2 });
assert.deepEqual(control.selection(), { r0: 2, c0: 0, r1: 2, c1: 4 }, "the row selected (the selection held it not)");

// 9. A press outside the table: no selection; on a card of its own (a menu): kept.
const card = document.createElement("div");
card.className = "popover";
document.body.append(card);
mouse(card, "mousedown", { clientX: 5, clientY: 5 });
assert.notEqual(control.selection(), null);
mouse(document.body, "mousedown", { clientX: 5, clientY: 5 });
assert.equal(control.selection(), null);

// 10. While a cell is edited the keys are its editor's.
control.select({ r0: 1, c0: 1, r1: 1, c1: 1 });
editingNow = true;
const count = did.length;
key("Delete");
assert.equal(did.length, count);
editingNow = false;
control.destroy();
scroller.destroy();

// 11. A header's name typed where it stands (src/shared/grid/name-field.mjs, head.mjs's `rename`): a data file's written once
// (Enter, or the field left), nothing as it is typed, nothing where Esc gives it up, it is empty, another column's or the
// name it had; a database's a character at a time, one step of undo.
const { headNameInput } = await import("../../src/shared/grid/name-field.mjs");
const named = [];
const heads = [{ id: "a", name: "订单号" }, { id: "b", name: "金额" }];
const grid = { byId: Object.fromEntries(heads.map((column) => [column.id, column])), columns: () => heads, setColumn: (id, patch, merge) => named.push([id, patch.name, merge]), flush: () => {} };
const typeIn = (field, words) => {
  field.input.value = words;
  field.input.dispatchEvent(new window.InputEvent("input", { bubbles: true }));
};
let field = headNameInput(grid, heads[0], { typed: false, onEnter: () => named.push("enter") });
typeIn(field, "编");
typeIn(field, "编号");
assert.deepEqual(named, [], "written once: nothing as it is typed");
field.input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
field.end();
assert.deepEqual(named, [["a", "编号", undefined], "enter"], "at Enter, one write of no merge, not again as it ends");
named.length = 0;
for (const [words, keep, said] of [["编号", false, "Esc"], ["金额", true, "another column's name"], ["  ", true, "empty"], [" 订单号 ", true, "the name it had"]]) {
  field = headNameInput(grid, heads[0], { typed: false });
  typeIn(field, words);
  field.end({ keep });
  assert.deepEqual(named, [], `${said}: nothing written`);
}
field = headNameInput(grid, heads[0], { typed: false });
typeIn(field, "单号 ");
field.end();
field.end();
assert.deepEqual(named, [["a", "单号", undefined]], "the field left: written once, trimmed");
named.length = 0;
field = headNameInput(grid, heads[0], {});
typeIn(field, "编");
typeIn(field, "编号");
field.end({ keep: false });
assert.deepEqual(named, [["a", "编", "rename-a"], ["a", "编号", "rename-a"]], "a database's: a character at a time, one step (Esc keeps what is written)");

for (const name of GLOBALS) {
  if (before[name]) Object.defineProperty(globalThis, name, before[name]);
  else delete globalThis[name];
}
window.close();

console.log("Checked a table's controls on a data file's surface: a drag through rows not read, the arrows past the rows drawn, a key on a row not read waited for, the clipboard, the keys; a header's name written once or as it is typed.");
