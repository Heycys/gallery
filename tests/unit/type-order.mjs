// The order of the types' icons (src/editor/page/type-order.mjs; docs/editor.md "The order of the types' icons"; the user's
// 2026-12-22): the places there are and the default, the kept text read back whatever it holds, a drag on a grid that shows
// them all and on one that shows a part of them, the preference it is kept as (a Gallery document's, a Markdown page's), and
// what a block's handle never offers (标题 5, 标题 6).
import assert from "node:assert/strict";
import { DEFAULT_PLACES, ORDER_KEYS, dragged, keepPlaces, parsePlaces, placeOf, placesText, readPlaces, sorted } from "../../src/editor/page/type-order.mjs";
import { BLOCK_TYPES, OFF_HANDLE, TURN_INTO } from "../../src/editor/components/registry.mjs";
import { PREFERENCES, preference } from "../../src/shared/preferences.mjs";

const SHIPPED = "paragraph,heading1,heading2,heading3,heading4,heading5,heading6,bullets,numbers,todo,details,flowchart,highlight,callout,quote,code,math";
assert.equal(DEFAULT_PLACES.join(), SHIPPED, "the types' own order, a place for each but 小字 and a vault's 提示块");
// 小字 goes with 文本, in whose corner it is; a vault's 提示块 stands where every other page's does.
assert.deepEqual(["note", "obsidianCallout", "code"].map(placeOf), ["paragraph", "callout", "code"]);
for (const type of TURN_INTO) assert.ok(DEFAULT_PLACES.includes(placeOf(type)), `${type} has a place`);
// The user's 2026-12-22 (去掉H5H6按钮): off a block's handle, and these two alone.
assert.deepEqual([...OFF_HANDLE], ["heading5", "heading6"]);
assert.ok(["heading5", "heading6"].every((type) => BLOCK_TYPES[type].menu && BLOCK_TYPES[type].markdown.length === 1), "\"/\" and their Markdown as ever");

// Kept as text, "" for the default; read back as it was.
assert.equal(placesText([...DEFAULT_PLACES]), "");
const mine = ["code", ...DEFAULT_PLACES.filter((place) => place !== "code")];
assert.equal(parsePlaces(placesText(mine)).join(), mine.join(), "read back as kept");
for (const junk of ["", ",", "nonsense", "a,b", null, undefined, 12]) assert.equal(parsePlaces(junk).join(), SHIPPED, `the default for ${JSON.stringify(junk)}`);
// A type gone since is left out, one twice counts once; one come since goes right after the one before it by default.
assert.equal(parsePlaces(["gone", "code", "code", ...DEFAULT_PLACES].join()).join(), mine.join());
const older = (missing, order = mine) => parsePlaces(order.filter((place) => !missing.includes(place)).join()).join();
assert.equal(older(["callout"]), mine.join(), "提示块 come since: after 高亮块, as by default");
assert.equal(older(["heading5", "heading6"]), mine.join(), "two in a row, in their order");
assert.equal(older(["paragraph"], [...DEFAULT_PLACES].reverse()).split(",")[0], "paragraph", "the default's first: first");
assert.equal(older(["math"]), ["code", "math", ...mine.filter((place) => !["code", "math"].includes(place))].join(), "公式块 come since: after 代码块, wherever the reader has it");
assert.equal(parsePlaces("math").length, DEFAULT_PLACES.length, "every place once");

// What a grid shows, in the reader's order.
assert.deepEqual(sorted(["paragraph", "quote", "code"], mine), ["code", "paragraph", "quote"]);
assert.deepEqual(sorted(["nowhere", "paragraph", "code"], mine), ["code", "paragraph", "nowhere"], "what the order does not name: last");

// Dragged on a grid that shows them all: where it was let go.
const all = [...DEFAULT_PLACES];
assert.equal(dragged(all, all, "code", 0).join(), mine.join());
assert.equal(dragged(all, all, "paragraph", all.length - 1).at(-1), "paragraph", "to the end");
assert.equal(dragged(all, all, "quote", all.indexOf("quote")), all, "let go where it was: the order as it was");
for (const place of all) for (const at of [0, 5, 9, all.length - 1]) {
  const after = dragged(all, all, place, at);
  assert.equal(after.indexOf(place), at, `${place} to ${at}`);
  assert.deepEqual(after.filter((each) => each !== place), all.filter((each) => each !== place), `${place} to ${at}: the others as they were`);
}
// On a grid that shows a part (a Markdown page's handle without 标题 5 and 标题 6; what a list turns into): the grid as the
// reader left it, the places it does not show as they were among the others, and no further than it was dragged.
const grids = {
  handle: all.filter((place) => !["heading5", "heading6", "flowchart"].includes(place)),
  list: ["paragraph", "bullets", "numbers", "todo", "details", "highlight", "callout"],
  two: ["flowchart", "highlight"],
};
for (const [name, shown] of Object.entries(grids)) for (const start of [all, mine]) {
  const grid = sorted(shown, start);
  for (const place of grid) for (let at = 0; at < grid.length; at++) {
    const after = dragged(start, grid, place, at);
    const left = grid.filter((each) => each !== place);
    left.splice(at, 0, place);
    assert.equal(sorted(shown, after).join(), left.join(), `${name}: ${place} to ${at}, shown again as it was left`);
    assert.deepEqual(after.filter((each) => each !== place), start.filter((each) => each !== place), `${name}: ${place} to ${at}, the others as they were`);
  }
}
assert.equal(dragged(all, grids.two, "flowchart", 1).join(), all.join().replace("flowchart,highlight", "highlight,flowchart"), "past the one next to it, not to the end of all");
assert.equal(dragged(all, grids.handle, "code", 5).join(), all.join().replace(",code", "").replace("heading6,", "heading6,code,"), "after 标题 4 on the handle: 标题 5 and 6 stay by it");

// Kept as the preference: one for each kind, read by every page, "" again once it is the default.
assert.deepEqual(Object.values(ORDER_KEYS).map((key) => PREFERENCES[key]), ["", ""]);
const store = new Map();
const saved = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: (key) => store.delete(key) } });
try {
  assert.equal(readPlaces("gallery").join(), SHIPPED, "nothing kept: the default");
  keepPlaces("markdown", mine);
  assert.equal(preference(ORDER_KEYS.markdown), mine.join());
  assert.equal(readPlaces("markdown").join(), mine.join());
  assert.equal(readPlaces("gallery").join(), SHIPPED, "the other kind's its own");
  keepPlaces("markdown", [...DEFAULT_PLACES]);
  assert.equal(preference(ORDER_KEYS.markdown), "", "put back by hand: the default again");
} finally {
  if (saved) Object.defineProperty(globalThis, "localStorage", saved);
  else delete globalThis.localStorage;
}

console.log("Checked the order of the types' icons: the places and the default, 标题 5 and 6 off a block's handle, the kept text read back, drags on a whole grid and on a part of it, the preference of each kind.");
