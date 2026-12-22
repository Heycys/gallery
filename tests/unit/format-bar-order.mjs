// The format bar's order (src/editor/page/format-bar/order.mjs; docs/editor.md "The format bar's order"; the user's 2026-12-16):
// each kind's default (a Gallery document's, a Markdown page's), the kept text read back whatever it holds, a move on the
// bar, into 更多 and out of it (a full bar pushing its last button into 更多), what a page without some buttons keeps of
// the rest, and the preference it is kept as (one for every document).
import assert from "node:assert/strict";
import { BAR_PLACES, ORDERS, barRows, defaultOrder, keepOrder, merged, moved, orderText, parseOrder, readOrder, sameOrder, shownOrder } from "../../src/editor/page/format-bar/order.mjs";
import { FROM_SELECTION } from "../../src/editor/components/registry.mjs";
import { PREFERENCES, preference } from "../../src/shared/preferences.mjs";

const text = (order) => `${order.bar.join()} | ${order.more.join()}`;

// The defaults, as the user listed them (2026-12-16) and swapped back (2026-12-18: 链接 and 代码, 批注 and 公式 change places): a
// Gallery document's bar brush, color, bold, underline / clear, 代码, 公式 (更多 the eighth place), its 更多 复制为富文本, 链接, 批注,
// 删除线, 斜体, 脚注, 详情卡片; a Markdown page's brush, bold, italic, strike / clear, 代码, 公式, its 更多 链接, 批注 (and since
// 052-md-marks 文字颜色 and 下划线 last: the bar the user's as it was).
assert.deepEqual(FROM_SELECTION.map(({ type }) => type), ["mdFootnote", "dialog"], "脚注 before 详情卡片 (their rank)");
assert.equal(text(defaultOrder("gallery")), "brush,color,bold,underline,clear,code,formula | rich,link,annotate,strike,italic,mdFootnote,dialog");
// (高亮 first in 更多: an Obsidian vault's page alone has it, bar.mjs `has`; the bar the user's seven.)
assert.equal(text(defaultOrder("markdown")), "brush,bold,italic,strike,clear,code,formula | highlight,link,annotate,color,underline");
assert.equal(BAR_PLACES, 7, "two rows of four, 更多 the last");
assert.equal(PREFERENCES[ORDERS.gallery.key], "", "kept as a preference, the default an empty word");
assert.equal(PREFERENCES[ORDERS.markdown.key], "");
assert.notEqual(ORDERS.gallery.key, ORDERS.markdown.key, "one order for each kind");

// Kept as text, "" for the default; read back as it was.
assert.equal(orderText("gallery", defaultOrder("gallery")), "");
// The default of 2026-12-16 is a reader's own order now: one who never dragged kept "" (the new default theirs), one who did
// kept what he left, which reads back so.
const before = { bar: ["brush", "color", "bold", "underline", "clear", "link", "annotate"], more: ["rich", "code", "formula", "strike", "italic", "mdFootnote", "dialog"] };
assert.equal(orderText("gallery", before), "brush,color,bold,underline,clear,link,annotate|rich,code,formula,strike,italic,mdFootnote,dialog");
assert.ok(sameOrder(parseOrder("gallery", orderText("gallery", before)), before), "a reader's order kept as he left it");
assert.equal(text(parseOrder("markdown", "brush,bold,italic,strike,clear,link,annotate|highlight,code,formula")), "brush,bold,italic,strike,clear,link,annotate | highlight,code,formula,color,underline", "a reader's order of before 052-md-marks: 文字颜色 and 下划线 at its 更多's end");
const mine = { bar: ["bold", "brush", "color", "underline", "italic", "link", "annotate"], more: ["clear", "rich", "code", "formula", "strike", "mdFootnote", "dialog"] };
assert.equal(orderText("gallery", mine), "bold,brush,color,underline,italic,link,annotate|clear,rich,code,formula,strike,mdFootnote,dialog");
assert.ok(sameOrder(parseOrder("gallery", orderText("gallery", mine)), mine), "read back as kept");
// What it does not know is left out, a button twice counts once, one it misses (a later version's) goes to its default
// part's end, the bar full: first in 更多; nothing it knows: the default.
assert.equal(text(parseOrder("gallery", "bold,nope,bold,brush|code")), "bold,brush,color,underline,clear,formula | code,rich,link,annotate,strike,italic,mdFootnote,dialog");
assert.equal(text(parseOrder("gallery", "bold,brush,italic,strike,code,formula,rich|")), "bold,brush,italic,strike,code,formula,rich | color,underline,clear,link,annotate,mdFootnote,dialog");
for (const junk of ["", "|", "nonsense", "a,b|c", null, undefined, 12]) assert.ok(sameOrder(parseOrder("gallery", junk), defaultOrder("gallery")), `the default for ${JSON.stringify(junk)}`);
// A Markdown page's order knows no block of selected text (its color and underline since 052-md-marks, where the reader put them).
assert.equal(text(parseOrder("markdown", "color,bold,underline|dialog,code")), "color,bold,underline,brush,italic,strike,clear | code,formula,highlight,link,annotate");
// More than seven on the bar: the rest first in 更多.
assert.equal(text(parseOrder("markdown", "brush,bold,italic,strike,clear,link,annotate,code|formula")), "brush,bold,italic,strike,clear,link,annotate | code,formula,highlight,color,underline");

// Moves, from the 2026-12-16 default (批注 on the bar, which a page of its own has not: what follows needs it there). On the bar:
// the others give way.
const start = before;
assert.equal(text(moved(start, "bold", { part: "bar", at: 0 })), "bold,brush,color,underline,clear,link,annotate | rich,code,formula,strike,italic,mdFootnote,dialog");
assert.equal(text(moved(start, "brush", { part: "bar", at: 6 })), "color,bold,underline,clear,link,annotate,brush | rich,code,formula,strike,italic,mdFootnote,dialog");
// Into 更多: the bar one shorter (its place before 更多 empty), the button where it was put in the list.
assert.equal(text(moved(start, "link", { part: "more", at: 0 })), "brush,color,bold,underline,clear,annotate | link,rich,code,formula,strike,italic,mdFootnote,dialog");
// Out of 更多 onto a full bar: the bar's last but 更多 pushed first into 更多.
assert.equal(text(moved(start, "code", { part: "bar", at: 2 })), "brush,color,code,bold,underline,clear,link | annotate,rich,formula,strike,italic,mdFootnote,dialog");
// Onto a bar with room: none pushed.
const short = moved(start, "link", { part: "more", at: 3 });
assert.equal(text(moved(short, "italic", { part: "bar", at: 6 })), "brush,color,bold,underline,clear,annotate,italic | rich,code,formula,link,strike,mdFootnote,dialog");
// Within 更多, and past either end: at its ends.
assert.equal(text(moved(start, "dialog", { part: "more", at: 0 })), "brush,color,bold,underline,clear,link,annotate | dialog,rich,code,formula,strike,italic,mdFootnote");
assert.equal(text(moved(start, "rich", { part: "more", at: 99 })), "brush,color,bold,underline,clear,link,annotate | code,formula,strike,italic,mdFootnote,dialog,rich");
assert.equal(text(moved(start, "bold", { part: "bar", at: -3 })), "bold,brush,color,underline,clear,link,annotate | rich,code,formula,strike,italic,mdFootnote,dialog");
// Every button once, whatever was moved where.
for (const id of [...start.bar, ...start.more]) for (const part of ["bar", "more"]) for (const at of [0, 3, 7]) {
  const after = moved(start, id, { part, at });
  assert.equal([...after.bar, ...after.more].sort().join(), [...start.bar, ...start.more].sort().join(), `${id} to ${part}@${at}: each once`);
  assert.ok(after.bar.length <= BAR_PLACES, `${id} to ${part}@${at}: at most seven on the bar`);
}

// A page without some buttons (a page of its own in a frame: no 批注, no 复制为富文本) shows the rest; in the place of the bar's
// one it has not, the first row of 更多 it has (lent: no empty place on its bar); a move there keeps the others where they
// were, the one lent back in 更多 unless it was the one moved, and the page, shown again, shows what the reader left.
const has = (id) => id !== "annotate" && id !== "rich";
// The default has neither on the bar: nothing lent, its 更多 without them.
assert.equal(text(shownOrder(defaultOrder("gallery"), has)), "brush,color,bold,underline,clear,code,formula | link,strike,italic,mdFootnote,dialog", "the default on a page of its own: its bar whole");
assert.deepEqual(shownOrder(defaultOrder("gallery"), has).lent, []);
const shown = shownOrder(start, has);
assert.equal(text(shown), "brush,color,bold,underline,clear,link,code | formula,strike,italic,mdFootnote,dialog", "代码 lent to the bar in 批注's place");
assert.deepEqual(shown.lent, ["code"]);
const again = (order) => text(shownOrder(order, has));
// Bold to the first place: 代码 back in 更多 (after 复制为富文本, where it is kept), 批注 in its place.
const boldFirst = merged(start, moved(shown, "bold", { part: "bar", at: 0 }), { lent: shown.lent, dragged: "bold" });
assert.equal(text(boldFirst), "bold,brush,color,underline,clear,link,annotate | rich,code,formula,strike,italic,mdFootnote,dialog");
assert.equal(again(boldFirst), text(moved(shown, "bold", { part: "bar", at: 0 })), "shown again as the reader left it");
// 代码 itself moved to the first place: the reader's on the bar now; 链接 the last, pushed into 更多, lent again.
const codeFirst = moved(shown, "code", { part: "bar", at: 0 });
assert.equal(text(codeFirst), "code,brush,color,bold,underline,clear,link | formula,strike,italic,mdFootnote,dialog");
const kept1 = merged(start, codeFirst, { lent: shown.lent, dragged: "code" });
assert.equal(text(kept1), "code,brush,color,bold,underline,clear,annotate | link,rich,formula,strike,italic,mdFootnote,dialog", "批注 keeps its place, 链接 first in 更多");
assert.equal(again(kept1), text(codeFirst), "shown again as the reader left it");
// 删除线 onto the full bar there: 代码 (lent) pushed into 更多, 链接 lent again in 批注's place.
const strikeIn = moved(shown, "strike", { part: "bar", at: 2 });
assert.equal(again(merged(start, strikeIn, { lent: shown.lent, dragged: "strike" })), text(strikeIn), "删除线 onto the bar: shown again as left");
// 链接 into 更多: the bar one short where the reader keeps it so; 代码 still lent.
const linkOut = moved(shown, "link", { part: "more", at: 1 });
const kept2 = merged(start, linkOut, { lent: shown.lent, dragged: "link" });
assert.equal(text(kept2), "brush,color,bold,underline,clear,annotate | rich,code,formula,link,strike,italic,mdFootnote,dialog");
assert.equal(again(kept2), text(linkOut), "链接 into 更多: shown again as left");
// Every move on that page, shown again as the reader left it, each button once.
for (const id of [...shown.bar, ...shown.more]) for (const part of ["bar", "more"]) for (const at of [0, 2, 6]) {
  const next = moved(shown, id, { part, at });
  if (next.bar.length === 0) continue;
  const keptNext = merged(start, next, { lent: shown.lent, dragged: id });
  assert.equal([...keptNext.bar, ...keptNext.more].sort().join(), [...start.bar, ...start.more].sort().join(), `${id} to ${part}@${at} there: each once`);
  assert.equal(again(keptNext), text(next), `${id} to ${part}@${at} there: shown again as left`);
}
// None on the bar is never shown, nor read back: the first of 更多 stands there.
assert.equal(text(shownOrder({ bar: [], more: ["code", "bold"] }, () => true)), "code | bold");
assert.equal(text(parseOrder("markdown", "|bold,brush,italic,strike,clear,link,annotate,code,formula")), "bold | brush,italic,strike,clear,link,annotate,code,formula,highlight,color,underline");
// The bar's rows by its buttons: one of four (更多 its last) for three or fewer, two from four.
assert.deepEqual([1, 2, 3, 4, 5, 7].map(barRows), [1, 1, 1, 2, 2, 2]);

// Kept as the preference: read by every page, "" again once it is the default.
const store = new Map();
const saved = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: (key) => store.delete(key) } });
try {
  assert.ok(sameOrder(readOrder("gallery"), defaultOrder("gallery")), "nothing kept: the default");
  keepOrder("gallery", defaultOrder("gallery"));
  assert.equal(preference(ORDERS.gallery.key), "", "the default kept as \"\"");
  keepOrder("gallery", moved(start, "bold", { part: "more", at: 1 }));
  assert.equal(preference(ORDERS.gallery.key), "brush,color,underline,clear,link,annotate|rich,bold,code,formula,strike,italic,mdFootnote,dialog");
  assert.equal(text(readOrder("gallery")), "brush,color,underline,clear,link,annotate | rich,bold,code,formula,strike,italic,mdFootnote,dialog");
  assert.ok(sameOrder(readOrder("markdown"), defaultOrder("markdown")), "the other kind's its own");
  keepOrder("gallery", defaultOrder("gallery"));
  assert.equal(preference(ORDERS.gallery.key), "", "restored: the default again");
} finally {
  if (saved) Object.defineProperty(globalThis, "localStorage", saved);
  else delete globalThis.localStorage;
}

console.log("Checked the format bar's order: both kinds' defaults (代码, 公式 on the bar; 链接, 批注 in 更多), a reader's order of before kept, the kept text read back, moves on the bar, into 更多 and out of it, a page without some buttons (rows of 更多 lent to its bar), never a bar of none, its rows by its buttons, the preference.");
