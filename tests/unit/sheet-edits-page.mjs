import assert from "node:assert/strict";

// The changes a reader makes to a workbook's cells, on the page until they are in the file (docs/folders.md "The page's edits";
// src/editor/page/sheet-view/edit.mjs, kept.mjs), against a server of this file's own: what a change goes by (the version and the row
// marks of the moment it was typed, moved on by the page's own writes alone, an empty row's with the row over it), the order, several as
// one write, a file held by another program (and let go of with nothing left to write), a lost answer asked again under its own id,
// refusals and conflicts (a row that moved, one that is not found), undo and redo, what is kept as the page goes and made again by the
// next one, what stands on a card with it; a sheet called another name meanwhile, and all of this going on by that.

const bodies = [];
let answers = [];
let gate = null; // a promise an answer waits for
globalThis.fetch = async (url, init) => {
  assert.equal(url, "/base/__gallery/folder/sheet-edit");
  const { slug, op } = JSON.parse(init.body);
  assert.equal(slug, "book");
  bodies.push(op);
  if (gate) await gate;
  const next = answers.shift();
  const answer = typeof next === "function" ? next(op) : next;
  if (answer instanceof Error) throw answer;
  return { json: async () => answer };
};
const { createSheetEdits, renewedMarks } = await import("../../src/editor/page/sheet-view/edit.mjs");
const { createKeptEdits } = await import("../../src/editor/page/sheet-view/kept.mjs");
const { inSteps } = await import("../../src/editor/page/sheet-view/map.mjs");

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (test, what) => {
  for (let at = 0; at < 400; at++) {
    if (test()) return;
    await pause(10);
  }
  assert.fail(what);
};
function makePage({ version = "v1" } = {}) {
  const said = [];
  const written = [];
  const locked = [];
  const cards = {
    list: [],
    add(entry) { this.list.push(entry); },
    drop(test) { this.list = this.list.filter((entry) => !test(entry)); },
    get count() { return this.list.length; },
  };
  const page = { version, said, written, locked, cards, went: [], opened: [], unmade: [], of: null, names: ["一月", "二月"] };
  page.edits = createSheetEdits({
    base: "/base", slug: "book", token: "t", view: "view-1", order: "ymd", version: () => page.version,
    written: (answer, how) => {
      written.push({ answer, ...how });
      page.version = answer.version;
      if (!answer.renamed) return; // (index.mjs follow)
      page.names = page.names.map((name) => (name === answer.renamed.from ? answer.renamed.to : name));
      page.edits.renamed(answer.renamed.from, answer.renamed.to);
    },
    named: (index) => page.names[index] ?? null, locked: (answer, sheet) => locked.push([answer.reason, sheet]),
    say: (words) => said.push(words), unmade: (name, words, of) => { page.unmade.push([name, words]); page.of = of; }, goTo: (at) => page.went.push(at), edit: (at) => page.opened.push(at), cards,
  });
  return page;
}
const ok = (was, version, extra = {}) => ({ ok: true, version, was, back: `undo-${version}`, sheet: 0, cells: [], changed: [], more: false, uncalculated: { count: 0, first: null }, manual: false, marks: {}, ...extra });
const typed = (page, r, c, text, { version = page.version, marks = { [r]: `m${r}` }, sheet = "一月" } = {}) => page.edits.add({ kind: "typed", base: { sheet, version, marks }, cells: [{ r, c, text }] });
const idle = (page) => until(() => !page.edits.pending, "nothing waits any more");
const start = (...list) => { bodies.length = 0; answers = list; };

// ---------- one change: what goes, and what it goes by ----------
{
  const page = makePage();
  start((op) => ok("v1", "v2", { marks: { 3: "n3" }, cells: op.cells.map(({ r, c }) => ({ r, c, cell: null })) }));
  typed(page, 3, 1, "1500");
  assert.equal(page.edits.shown("一月").get("3:1").text, "1500", "drawn from the moment it is made");
  await idle(page);
  const [op] = bodies;
  assert.deepEqual({ ...op, request: typeof op.request }, { kind: "cells", request: "string", sheet: "一月", version: "v1", marks: { 3: "m3" }, order: "ymd", view: "view-1", cells: [{ r: 3, c: 1, text: "1500" }] });
  assert.equal(page.edits.shown("一月"), null, "nothing drawn over the cells once it is in the windows");
  assert.equal(page.written[0].own, true, "the answer stands on the page's version: its cells may be put in");
}

// ---------- a version the page has only heard of is never sent; its own writes move a base on ----------
{
  const page = makePage();
  const field = { sheet: "一月", version: "v1", marks: { 5: "m5" } }; // a cell open since v1
  page.edits.track(field);
  start(ok("v1", "v2", { marks: { 5: "n5" } }));
  typed(page, 5, 0, "甲");
  await idle(page);
  assert.deepEqual(field, { sheet: "一月", version: "v2", marks: { 5: "n5" } }, "the open field's base: the version and the row's mark this page's own write left");
  page.version = "x9"; // another program's, heard of by the stream
  start(ok("x9", "v3", { marks: { 5: "p5" } }));
  page.edits.add({ kind: "typed", base: field, cells: [{ r: 5, c: 1, text: "乙" }] });
  await idle(page);
  assert.deepEqual([bodies[0].version, bodies[0].marks], ["v2", { 5: "n5" }], "sent: what it was typed on, not the version heard of since");
}
{
  // Another program saved between two changes of one row: the second goes by the mark the first left, never in conflict with itself.
  const page = makePage();
  let open;
  gate = new Promise((resolve) => { open = resolve; });
  start(ok("x5", "v6", { marks: { 2: "n2" } }), ok("v6", "v7"));
  typed(page, 2, 0, "一");
  typed(page, 2, 1, "二");
  typed(page, 9, 1, "九");
  open();
  gate = null;
  await until(() => bodies.length >= 2, "the second goes");
  assert.deepEqual([bodies[0].version, bodies[1].version, bodies[1].marks], ["v1", "v1", { 2: "n2" }], "written over another program's version: the base keeps its version, the row its new mark");
  answers.push(ok("v7", "v8"));
  await idle(page);
  assert.deepEqual(bodies[2].marks, { 9: "m9" }, "another row's mark as it was");
}

// ---------- an empty row's mark names the row above it: rows filled move it on ----------
{
  const now = renewedMarks({ 12: "hash-12", 13: "-12.hash-12" });
  assert.deepEqual([now(12, "-9.old"), now(13, "-9.old"), now(15, "-9.old"), now(11, "-9.old"), now(20, "-16.other"), now(14, "full-row"), now(15, null)],
    ["hash-12", "-12.hash-12", "-12.hash-12", "-9.old", "-16.other", "full-row", null], "those under a row written, unless a nearer one stands between; a filled row's as it was");
  // Rows added under the last one while Excel has the file: each goes by the row the one before it made.
  const page = makePage();
  start({ ok: false, reason: "open" }, ok("x5", "v6", { marks: { 12: "n12", 13: "-12.n12" } }), ok("v6", "v7", { marks: { 13: "n13" } }));
  const under = { 11: "m11", 12: "-11.m11", 13: "-11.m11", 14: "-11.m11" };
  typed(page, 12, 0, "十三", { marks: { ...under } });
  await until(() => page.edits.held, "held");
  typed(page, 13, 0, "十四", { marks: { ...under } });
  await idle(page);
  assert.deepEqual([bodies.at(-1).version, bodies.at(-1).marks], ["v1", { 11: "m11", 12: "n12", 13: "-12.n12", 14: "-12.n12" }], "(Excel saved meanwhile: the version stays, the marks tell)");
}

// ---------- many waiting: one write ----------
{
  const page = makePage();
  let open;
  gate = new Promise((resolve) => { open = resolve; });
  start(ok("v1", "v2"), ok("v2", "v3"));
  for (let at = 0; at < 10; at++) typed(page, at, 0, `第 ${at}`);
  await until(() => bodies.length === 1, "the first goes alone");
  open();
  gate = null;
  await idle(page);
  assert.deepEqual(bodies.map(({ cells }) => cells.length), [1, 9], "the nine that wait go as one");
}

// ---------- held by another program: they stay, drawn, and are tried again ----------
{
  const page = makePage();
  start({ ok: false, reason: "open" }, ok("v1", "v2"));
  typed(page, 1, 1, "等");
  await until(() => page.edits.held, "held");
  assert.deepEqual([page.edits.held.why, page.edits.pending, page.edits.saving, page.edits.shown("一月").get("1:1").text], ["open", true, false, "等"]);
  assert.equal(page.cards.count, 0, "no card");
  assert.equal(page.edits.held.lock, false, "on Windows nothing to write past");
  await idle(page);
  assert.ok(page.edits.held === null && bodies.length === 2, "written by itself once it is let go");
}
{
  // A lock file alone (a Mac's): the reader's word goes past it, at once.
  const page = makePage();
  start({ ok: false, reason: "open", lock: true }, ok("v1", "v2"));
  typed(page, 1, 1, "等");
  await until(() => page.edits.held?.lock, "held by a lock file");
  page.edits.anyway();
  await idle(page);
  assert.deepEqual([bodies[0].anyway, bodies[1].anyway], [undefined, true]);
}

// ---------- the server away: the very same request again ----------
{
  const page = makePage();
  start(new Error("away"), ok("v1", "v2", { again: true }));
  typed(page, 1, 1, "线");
  await until(() => page.edits.held?.why === "offline", "offline");
  typed(page, 1, 2, "后");
  answers.push(ok("v2", "v3"));
  await idle(page);
  assert.equal(bodies[0].request, bodies[1].request, "asked again under its own id, so that it is written once");
  assert.deepEqual(bodies.map(({ cells }) => cells[0].text), ["线", "线", "后"], "and nothing before it");
}

// ---------- refused ----------
{
  const page = makePage();
  start({ ok: false, reason: "locked", message: "这个工作表受保护，这一格锁着", cells: [{ r: 1, c: 1 }] });
  typed(page, 1, 1, "字");
  await until(() => page.cards.count === 1, "a card");
  const { place, card } = page.cards.list[0];
  assert.ok(place === "一月!B2" && card.mine === "字" && card.said.includes("受保护"), JSON.stringify({ place, card }));
  assert.equal(page.edits.shown("一月"), null, "no longer drawn as if it were in the file");
  start({ ok: false, reason: "locked", message: "这个工作表受保护，这一格锁着", cells: [{ r: 2, c: 1 }] });
  page.edits.add({ kind: "clear", base: { sheet: "一月", version: "v1", marks: {} }, cells: [{ r: 2, c: 1, text: "" }] });
  await until(() => page.said.length === 1, "said at the cell");
  assert.equal(page.cards.count, 1, "a clearing loses no words: no card");
  start({ ok: false, reason: "signed", message: "这个工作簿有数字签名，一改签名就失效，所以只能看" });
  typed(page, 4, 1, "签");
  await until(() => page.locked.length === 1, "the workbook is not edited at all");
  assert.equal(page.cards.list.at(-1).card.mine, "签", "the words on a card all the same");
}
{
  // The row changed outside: both words, and 保留我的 goes over what the card shows.
  const page = makePage();
  start({ ok: false, reason: "changed", version: "x2", marks: { 1: "x-mark" }, cells: [{ r: 1, c: 1, now: { raw: "外", cell: { t: "外" } } }] });
  typed(page, 1, 1, "我");
  await until(() => page.cards.count === 1, "a card");
  const { card } = page.cards.list[0];
  assert.deepEqual([card.mine, card.file], ["我", "外"]);
  start(ok("x2", "v3"));
  card.actions.find(({ primary }) => primary).run();
  await idle(page);
  assert.deepEqual([bodies[0].version, bodies[0].marks], ["x2", { 1: "x-mark" }]);
  // What it was to write is what the file holds by now, in the very row: nothing to ask.
  start({ ok: false, reason: "changed", version: "x4", marks: {}, rows: { 1: { at: 1 } }, cells: [{ r: 1, c: 1, now: { raw: "同" }, is: true }] });
  page.cards.list = [];
  typed(page, 1, 1, "同");
  await idle(page);
  assert.equal(page.cards.count, 0);
  // The same words at that place in a row nobody knows to be the one meant (a row put in above): never dropped without a word.
  start({ ok: false, reason: "changed", version: "x5", marks: {}, rows: { 1: { at: null, words: ["乙", "同"] } }, cells: [{ r: 1, c: 1, now: { raw: "同" }, is: true }] });
  typed(page, 1, 1, "同");
  await idle(page);
  assert.equal(page.cards.count, 1, "a card");
  assert.ok(page.cards.list[0].card.file.includes("乙 | 同") && page.cards.list[0].card.actions.length === 1 && page.cards.list[0].card.actions[0].run === null, "what stands there now, and no 保留我的, which would write into another's row");
}
{
  // The row meant stands elsewhere now: the card says where, and 保留我的 writes there.
  const page = makePage();
  start({ ok: false, reason: "changed", version: "x2", marks: { 3: "m2", 4: "m4" }, rows: { 2: { at: 3 } }, cells: [{ r: 2, c: 1, now: { raw: "未付" }, is: false }] });
  typed(page, 2, 1, "已付");
  await until(() => page.cards.count === 1, "a card");
  const { card } = page.cards.list[0];
  assert.ok(card.said.includes("第 4 行") && card.said.includes("B4"), card.said);
  start(ok("x2", "v3"));
  card.actions.find(({ primary }) => primary).run();
  await idle(page);
  assert.deepEqual([bodies[0].cells, bodies[0].version, bodies[0].marks], [[{ r: 3, c: 1, text: "已付" }], "x2", { 3: "m2", 4: "m4" }]);
  // A formula was written for the row it was typed in: opened in the new one to be looked at, a block of them not written there at all.
  const moved = { ok: false, reason: "changed", version: "x2", marks: { 3: "m2" }, rows: { 2: { at: 3 } }, cells: [{ r: 2, c: 1, now: { raw: "5", formulaText: "=A4*3" }, is: false }] };
  const other = makePage();
  start(moved, moved);
  typed(other, 2, 1, "=A3*2");
  await until(() => other.cards.count === 1, "a card");
  const own = other.cards.list.pop().card;
  assert.deepEqual([own.actions.map(({ label }) => label), own.file, own.said.includes("第 4 行")], [["接着改", "用文件里的"], "=A4*3", true]);
  own.actions[0].run();
  assert.deepEqual(other.opened, [{ sheet: "一月", r: 3, c: 1, words: "=A3*2" }]);
  other.edits.add({ kind: "fill", base: { sheet: "一月", version: "v1", marks: { 2: "m2" } }, cells: [{ r: 2, c: 1, text: "=A3*2", file: "A3*2" }, { r: 2, c: 2, text: "7", value: 7 }] });
  await until(() => other.cards.count === 1, "the fill's");
  assert.deepEqual(other.cards.list[0].card.actions.map(({ label, run }) => [label, run]), [["用文件里的", null]]);
}
{
  // A column put in or taken out: the heads the words were typed by go with them, and are the file's own after the page's own write; the
  // card says where the column stands now, and 保留我的 writes there. Not found, there is no 保留我的.
  const page = makePage();
  const on = (r, c, text) => page.edits.add({ kind: "typed", base: { sheet: "一月", version: page.version, marks: { [r]: `m${r}` }, heads: "h1" }, cells: [{ r, c, text }] });
  const field = { sheet: "一月", version: "v1", marks: {}, heads: "h1" };
  const other = { sheet: "二月", version: "v1", marks: {}, heads: "h1" };
  for (const each of [field, other]) page.edits.track(each);
  start(ok("v1", "v2", { facts: { heads: "h2" } }));
  on(0, 3, "备注");
  await idle(page);
  assert.deepEqual([bodies[0].heads, field.heads, other.heads, other.version], ["h1", "h2", "h1", "v2"]);
  start({ ok: false, reason: "changed", version: "x3", marks: { 2: "m2" }, heads: "h3", rows: { 2: { at: 2 } }, cols: { 3: { at: 4 } }, cells: [{ r: 2, c: 3, now: { raw: "" }, is: false }] });
  on(2, 3, "已付");
  await until(() => page.cards.count === 1, "a card");
  const { card } = page.cards.list.pop();
  assert.ok(card.said.includes("所在的那一列") && card.said.includes("E3"), card.said);
  start(ok("x3", "v4"));
  card.actions.find(({ label }) => label === "保留我的").run();
  await idle(page);
  assert.deepEqual([bodies[0].cells, bodies[0].version, bodies[0].marks, bodies[0].heads], [[{ r: 2, c: 4, text: "已付" }], "x3", { 2: "m2" }, "h3"]);
  const moved = { ok: false, reason: "changed", version: "x5", marks: {}, heads: "h5", rows: { 2: { at: 2 } }, cols: { 3: { at: 4 } }, cells: [{ r: 2, c: 3, now: { raw: "" }, is: false }] };
  start(moved, moved, { ...moved, cols: { 3: { at: null, words: "备注" } } });
  on(2, 3, "=B3*C3");
  await until(() => page.cards.count === 1, "a formula's");
  const own = page.cards.list.pop().card;
  own.actions[0].run();
  assert.deepEqual([own.actions.map(({ label }) => label), page.opened], [["接着改", "用文件里的"], [{ sheet: "一月", r: 2, c: 4, words: "=B3*C3" }]]);
  page.edits.add({ kind: "paste", base: { ...field }, cells: [{ r: 2, c: 2, text: "一" }, { r: 2, c: 3, text: "二" }] });
  await until(() => page.cards.count === 1, "a block's");
  assert.ok(page.cards.list.pop().card.said.includes("D 列到了 E 列"));
  on(2, 3, "小王");
  await until(() => page.cards.count === 1, "one taken out");
  const gone = page.cards.list.pop().card;
  assert.deepEqual([gone.mine, gone.file, gone.actions.map(({ label }) => label)], ["小王", "D 列现在是：备注", ["用文件里的"]]);
}
{
  // Two sheets that changed names: a change says its sheet's number too, by which the server finds it and by which this page's own write
  // moves on the right ones; not surely found, the words stand on a card; written over another program's, the card goes by the name it has now.
  const page = makePage();
  const baseOf = (sheet, id, more = {}) => ({ sheet, id, version: "v1", marks: { 1: "m1" }, heads: `h${id}`, ...more });
  start({ ok: false, reason: "open" });
  page.edits.add({ kind: "typed", base: baseOf("上月", 2), cells: [{ r: 1, c: 1, text: "=本月!A1" }] });
  page.edits.add({ kind: "typed", base: baseOf("本月", 1), cells: [{ r: 1, c: 1, text: "九" }] });
  await until(() => page.edits.held, "held");
  assert.deepEqual(page.edits.keepable().map(({ changes: [{ base }] }) => base.id), [2, 1], "kept with it");
  for (const { from, to } of inSteps([{ from: "本月", to: "上月" }, { from: "上月", to: "本月" }])) page.edits.renamed(from, to);
  assert.deepEqual([page.edits.shown("本月").get("1:1").text, page.edits.shown("上月").get("1:1").text], ["='上月'!A1", "九"], "each drawn on its own, a formula going by the names there are");
  const [mine, theirs] = [baseOf("本月", 2), baseOf("本月", 1)]; // (the second: by the name it had)
  for (const each of [mine, theirs]) page.edits.track(each);
  bodies.length = 0;
  answers = [ok("v1", "v2", { sheet: 1, id: 2, marks: { 1: "n2" }, facts: { heads: "k2" } }), ok("v2", "v3", { sheet: 0, id: 1, marks: { 1: "n1" }, facts: { heads: "k1" } })];
  await idle(page);
  assert.deepEqual(bodies.map(({ sheet, id, heads }) => [sheet, id, heads]), [["本月", 2, "h2"], ["上月", 1, "h1"]]);
  assert.deepEqual([[mine.marks[1], mine.heads], [theirs.marks[1], theirs.heads]], [["n2", "k2"], ["n1", "k1"]], "each moved on by the write of its own sheet");
  start({ ok: false, reason: "sheet-unsure", message: "分不清" });
  page.edits.add({ kind: "paste", base: baseOf("上月", 2, { version: "x1" }), cells: [{ r: 1, c: 1, text: "一" }, { r: 1, c: 2, text: "二" }] });
  await until(() => page.cards.count === 1, "a card");
  const { card: unsure } = page.cards.list.pop();
  assert.deepEqual([unsure.mine, unsure.actions.map(({ label }) => label)], ["一\t二", ["放弃"]]);
  start({ ok: false, reason: "changed", version: "x2", id: 5, name: "本月", heads: "h5", marks: { 1: "p1" }, rows: { 1: { at: 1 } }, cells: [{ r: 1, c: 1, now: { raw: "外" }, is: false }] }, ok("x2", "v4"));
  page.edits.add({ kind: "typed", base: baseOf("上月", 2, { version: "x1" }), cells: [{ r: 1, c: 1, text: "我" }] });
  await until(() => page.cards.count === 1, "a card of the sheet it was typed in");
  const { card } = page.cards.list.pop();
  assert.ok(card.said.startsWith("本月!B2"), card.said);
  card.actions[0].run();
  await idle(page);
  assert.deepEqual([bodies[1].sheet, bodies[1].id, bodies[1].version, bodies[1].heads], ["本月", 5, "x2", "h5"], "保留我的: into that very sheet");
}
{
  // A pasted block's card has all its words on it: typing over one of its cells leaves it; one cell's card goes with what is typed there.
  const page = makePage();
  const block = [{ r: 1, c: 1, text: "一" }, { r: 1, c: 2, text: "二" }, { r: 2, c: 1, text: "三" }, { r: 2, c: 2, text: "四" }];
  start({ ok: false, reason: "changed", version: "x2", marks: {}, rows: { 2: { at: 2 } }, cells: [{ r: 2, c: 1, now: { raw: "外" }, is: false }, { r: 2, c: 2, now: null, is: false }] });
  page.edits.add({ kind: "paste", base: { sheet: "一月", version: "v1", marks: { 1: "m1", 2: "m2" } }, cells: block });
  await until(() => page.cards.count === 1, "a card");
  start(ok("v1", "v2"), { ok: false, reason: "changed", version: "x3", marks: {}, cells: [{ r: 5, c: 1, now: { raw: "外" }, is: false }] }, ok("v2", "v3"));
  typed(page, 1, 1, "五");
  await idle(page);
  assert.deepEqual(page.cards.list.map(({ card }) => card.mine), ["一\t二\n三\t四"], "the block's card stands");
  typed(page, 5, 1, "我");
  await until(() => page.cards.count === 2, "one cell's");
  typed(page, 5, 1, "再");
  assert.equal(page.cards.count, 1, "typed again: its card goes");
  await idle(page);
  // In the file already but for one cell (an answer lost): the rest goes again, alone.
  start({ ok: false, reason: "changed", version: "x4", marks: {}, rows: { 1: { at: 1 } }, cells: [{ r: 1, c: 1, now: { raw: "一" }, is: true }, { r: 1, c: 2, now: { raw: "二" }, is: true }] }, ok("v1", "v5"));
  page.cards.list = [];
  page.edits.add({ kind: "paste", base: { sheet: "一月", version: "v1", marks: {} }, cells: block });
  await idle(page);
  assert.deepEqual([page.cards.count, bodies.at(-1).cells.map(({ text }) => text)], [0, ["三", "四"]]);
}

// ---------- a number given as itself (copied, filled), not as words a cell reads its own way ----------
{
  const page = makePage();
  start(ok("v1", "v2"));
  page.edits.add({ kind: "paste", base: { sheet: "一月", version: "v1", marks: {} }, cells: [{ r: 0, c: 0, text: "1", value: 1 }, { r: 0, c: 1, text: "TRUE", value: true }, { r: 0, c: 2, text: "字" }] });
  assert.deepEqual([page.edits.shown("一月").get("0:0").text, page.edits.shown("一月").get("0:0").value], ["1", 1]);
  await idle(page);
  assert.deepEqual(bodies[0].cells, [{ r: 0, c: 0, value: 1 }, { r: 0, c: 1, value: true }, { r: 0, c: 2, text: "字" }]);
}

// ---------- formulas: one copied goes as the file has it, one refused is opened again where its mistake is ----------
{
  const page = makePage();
  start(ok("v1", "v2", { asText: 1 }), (op) => ({ ok: false, reason: "formula", message: "没有 SUMM 这个函数", at: 1, what: "SUMM", cells: op.cells }));
  const told = [];
  page.edits.add({ kind: "paste", base: { sheet: "一月", version: "v1", marks: {} }, cells: [{ r: 1, c: 1, text: "=A2", file: "A2", format: 4 }, { r: 1, c: 2, text: "=x", pasted: true }, { r: 1, c: 3, text: "=1", plain: true }], done: (answer) => told.push(answer.asText) });
  assert.deepEqual([page.edits.shown("一月").get("1:1").file, page.edits.shown("一月").get("1:3").plain], ["A2", true]);
  assert.deepEqual(page.edits.keepable()[0].changes[0].cells[0], { r: 1, c: 1, text: "=A2", file: "A2", format: 4 }, "kept in this browser as it is");
  assert.equal(page.edits.keepable()[0].changes[0].cells[2].plain, true, "a text that begins with = is one there too");
  await idle(page);
  assert.deepEqual(bodies[0].cells, [{ r: 1, c: 1, text: "=A2", file: "A2", format: 4 }, { r: 1, c: 2, text: "=x", pasted: true }, { r: 1, c: 3, text: "=1" }]);
  assert.deepEqual(told, [1], "how many of them are texts now: the answer's to say");
  typed(page, 3, 1, "=SUMM(A1)");
  await idle(page);
  const [{ card }] = page.cards.list;
  assert.ok(card.said.includes("没有 SUMM 这个函数") && card.mine === "=SUMM(A1)");
  card.actions.find(({ label }) => label === "接着改").run();
  assert.deepEqual([page.opened[0].words, page.opened[0].wrong.at, page.opened[0].wrong.what], ["=SUMM(A1)", 1, "SUMM"]);
}

{
  // Held back by a rule that only warns: asked, and 照样写进去 sends it by itself with the reader's word, on what the file holds by then:
  // the page's own write of the same row meanwhile is no other program's.
  const page = makePage();
  start({ ok: false, reason: "rule", ask: true, message: "只能填清单里有的：是、否", cells: [{ sheet: 0, r: 1, c: 1, style: "warning", message: "只能填清单里有的：是、否" }] });
  typed(page, 1, 1, "也许");
  await until(() => page.cards.count === 1, "a card");
  assert.equal(bodies[0].warned, undefined);
  const { card } = page.cards.list[0];
  assert.deepEqual(card.actions.map(({ label }) => label), ["照样写进去", "接着改", "放弃"]);
  start(ok("v1", "v2", { marks: { 1: "m1-new" }, unchecked: { count: 1, cells: [{ sheet: 0, r: 1, c: 2 }] } }), ok("v2", "v3"));
  typed(page, 1, 2, "旁边");
  await until(() => page.written.length === 1, "the cell beside it written");
  assert.match(page.said.at(-1), /没有核对：C2$/, "and its rule said not to be checked");
  card.actions[0].run();
  typed(page, 1, 3, "后面");
  answers.push(ok("v3", "v4"));
  await idle(page);
  assert.deepEqual([bodies[1].warned, bodies[1].version, bodies[1].marks, bodies[1].cells], [true, "v2", { 1: "m1-new" }, [{ r: 1, c: 1, text: "也许" }]]);
  assert.equal(bodies[2].warned, undefined, "the word is that change's alone");
}

// ---------- undo ----------
{
  const page = makePage();
  start(ok("v1", "v2"), ok("v2", "v3", { back: null }));
  typed(page, 0, 0, "一");
  await idle(page);
  typed(page, 0, 0, "二");
  await idle(page);
  assert.ok(page.said.at(-1).includes("撤销不了"), "a write that leaves no step says so");
  start();
  page.edits.undo();
  await until(() => page.said.length === 2, "Ctrl+Z said");
  assert.equal(bodies.length, 0, "Ctrl+Z stops there: the change before it is never undone in its place");
  // What still waits is taken back here, before it goes.
  const held = makePage();
  start({ ok: false, reason: "open" });
  typed(held, 6, 2, "还没去");
  await until(() => held.edits.held, "held");
  held.edits.undo();
  assert.ok(!held.edits.pending && held.edits.shown("一月") === null && held.went.length === 1, "taken back, the keys at its cell");
  held.edits.redo();
  assert.equal(held.edits.shown("一月").get("6:2").text, "还没去", "and made again");
  answers = [ok("v1", "v2")];
  await idle(held);
  // Pressed in the moment the held one is tried again: taken back once it is refused again, never the write before it.
  start({ ok: false, reason: "open" }, { ok: false, reason: "open" });
  typed(held, 7, 2, "又一次");
  await until(() => held.edits.held, "held");
  let open;
  gate = new Promise((resolve) => { open = resolve; });
  await until(() => bodies.length === 2, "tried again");
  held.edits.undo();
  held.edits.redo();
  held.edits.undo();
  open();
  gate = null;
  await idle(held);
  assert.ok(held.edits.shown("一月") === null && !held.edits.held && bodies.every(({ kind }) => kind === "cells"), "nothing waits, nothing is held");
  // What is typed after that goes at once, as nothing holds it.
  start(ok("v2", "v3"));
  typed(held, 8, 2, "之后");
  await idle(held);
  assert.equal(bodies[0].cells[0].text, "之后");
  // Written in that moment instead: undone as any write is.
  start({ ok: false, reason: "open" }, ok("v3", "v4"), ok("v4", "v5"));
  typed(held, 9, 2, "写进去了");
  await until(() => held.edits.held, "held");
  gate = new Promise((resolve) => { open = resolve; });
  await until(() => bodies.length === 2, "tried again");
  held.edits.undo();
  open();
  gate = null;
  await idle(held);
  assert.deepEqual(bodies.map(({ kind, step }) => [kind, step]), [["cells", undefined], ["cells", undefined], ["step", "undo-v4"]]);
  // The one held taken back before it is tried again, and words after a while: they go.
  start({ ok: false, reason: "open" }, ok("v5", "v6"));
  typed(held, 6, 2, "不要了");
  await until(() => held.edits.held, "held");
  held.edits.undo();
  assert.equal(held.edits.held, null);
  typed(held, 6, 2, "要这个");
  await idle(held);
  assert.deepEqual(bodies.map(({ cells }) => cells[0].text), ["不要了", "要这个"]);
  // All that waited taken back: nothing is held any more, and what is typed later goes.
  start({ ok: false, reason: "open" }, ok("v6", "v7"));
  typed(held, 6, 3, "又一个");
  await until(() => held.edits.held, "held again");
  held.edits.undo();
  assert.ok(held.edits.held === null && !held.edits.pending, "what the top bar's mark says goes with it");
  await pause(3200); // (past the next try there would have been)
  typed(held, 6, 3, "后来的");
  await idle(held);
  assert.deepEqual([bodies.length, bodies.at(-1).cells[0].text, held.edits.held], [2, "后来的", null]);
}
{
  // Taken back in twos, one left waiting: the next try is of that one; all taken back as it runs: let go of too.
  const page = makePage();
  start({ ok: false, reason: "open" }, { ok: false, reason: "open" }, ok("v1", "v2"));
  typed(page, 1, 1, "甲");
  await until(() => page.edits.held, "held");
  typed(page, 2, 1, "乙");
  page.edits.undo();
  assert.ok(page.edits.held && page.edits.pending, "one waits still");
  await until(() => bodies.length === 2, "tried again");
  await until(() => page.edits.held && !page.edits.saving, "and held again");
  page.edits.undo();
  typed(page, 3, 1, "丙");
  await idle(page);
  assert.equal(bodies.at(-1).cells[0].text, "丙");
}

// ---------- kept as the page goes, made again by the next ----------
{
  const box = new Map();
  const storage = { get: (key) => box.get(key) ?? null, set: (key, value) => { box.set(key, value); return true; }, remove: (key) => box.delete(key), keys: () => [...box.keys()] };
  const day = 24 * 60 * 60 * 1000;
  let clock = 100 * day;
  const now = () => clock;
  const page = makePage();
  start({ ok: false, reason: "open" });
  typed(page, 7, 1, "留着");
  page.edits.add({ kind: "clear", base: { sheet: "二月", version: "v1", marks: { 2: "m2" } }, cells: [{ r: 2, c: 0, text: "" }] });
  await until(() => page.edits.held, "held");
  // The locks of the browser: a page's is held till the page ends.
  const held = new Set();
  const locks = { request: (name) => { held.add(name); return new Promise(() => {}); }, query: async () => ({ held: [...held].map((name) => ({ name })) }) };
  const first = createKeptEdits({ slug: "book", page: "p1", storage, locks, now });
  assert.equal(first.keep(page.edits.keepable()), true);
  assert.deepEqual(await createKeptEdits({ slug: "book", page: "p2", storage, locks, now }).take(), [], "that page is open still: its own to write");
  assert.equal(first.keep(page.edits.keepable(), { going: true }), true); // (now it goes)
  answers = [ok("v1", "v2"), ok("v2", "v3")]; // (the first page's own tries, over by the time the next one opens)
  await idle(page);
  createKeptEdits({ slug: "other", page: "p9", storage, locks, now }).keep([{ changes: [] }]);
  const list = await createKeptEdits({ slug: "book", page: "p2", storage, locks, now }).take();
  assert.equal(list.length, 2);
  assert.deepEqual([...box.keys()], ["gallery-sheet-edits:other:p9"], "taken once; another workbook's left");
  // A page that ended without a word (the browser gone): its lock is gone too.
  createKeptEdits({ slug: "book", page: "p4", storage, locks, now }).keep(list);
  held.delete("gallery-sheet-edits:book:p4");
  assert.equal((await createKeptEdits({ slug: "book", page: "p5", storage, locks, now }).take()).length, 2);
  const next = makePage({ version: "x7" });
  start(ok("x7", "v8"), ok("v8", "v9"));
  next.edits.restore(list);
  assert.equal(next.edits.shown("一月").get("7:1").text, "留着", "drawn at once");
  await idle(next);
  assert.deepEqual(bodies.map(({ sheet, version, marks }) => [sheet, version, marks]), [["一月", "v1", { 7: "m7" }], ["二月", "v1", { 2: "m2" }]], "judged as it would have been then: the version and the marks it was typed on");
  // A request whose answer was lost is asked again as it was.
  const lost = makePage();
  start(new Error("away"));
  typed(lost, 1, 1, "丢");
  await until(() => lost.edits.held, "offline");
  const [sent] = lost.edits.keepable();
  const third = makePage();
  start(ok("v1", "v2", { again: true }));
  third.edits.restore([sent]);
  await idle(third);
  assert.equal(bodies[0].request, sent.op.request);
  // What stands on a card is kept with the rest: judged again there, its card again; words that went nowhere, with why.
  const carded = makePage();
  start({ ok: false, reason: "changed", version: "x2", marks: {}, rows: { 1: { at: 1 } }, cells: [{ r: 1, c: 1, now: { raw: "外" }, is: false }] });
  typed(carded, 1, 1, "卡上的");
  await until(() => carded.cards.count === 1, "a card");
  carded.edits.keep({ sheet: "一月", r: 4, c: 0, words: "=A1", why: "还不能写公式" });
  const stood = carded.edits.keepable();
  assert.equal(stood.length, 2);
  const fourth = makePage({ version: "x2" });
  start({ ok: false, reason: "changed", version: "x2", marks: {}, rows: { 1: { at: 1 } }, cells: [{ r: 1, c: 1, now: { raw: "外" }, is: false }] });
  fourth.edits.restore(JSON.parse(JSON.stringify(stood)));
  await until(() => fourth.cards.count === 2, "both cards again");
  assert.deepEqual([bodies[0].version, bodies[0].marks], ["v1", { 1: "m1" }], "by what it was typed on");
  assert.deepEqual(fourth.cards.list.map(({ card }) => card.mine).sort(), ["=A1", "卡上的"]);
  // A clearing or a paste of a page that is gone, refused here: on a card, not a few seconds beside a cell the reader is not at.
  const fifth = makePage();
  start({ ok: false, reason: "locked", message: "这一格锁着", cells: [{ r: 2, c: 0 }] });
  fifth.edits.restore([{ changes: [{ kind: "clear", base: { sheet: "一月", version: "v1", marks: {} }, cells: [{ r: 2, c: 0, text: "" }] }] }]);
  await until(() => fifth.cards.count === 1, "a card");
  assert.equal(fifth.said.length, 0);
  // What is no change of this kind, or too old, is let go of.
  const odd = makePage();
  start();
  odd.edits.restore([null, {}, { changes: [{ base: {}, cells: [] }] }, { op: { kind: "step" }, changes: [] }]);
  assert.equal(odd.edits.pending, false);
  clock += 31 * day;
  assert.deepEqual(await createKeptEdits({ slug: "book", page: "p3", storage, locks, now }).take(), []);
  assert.equal(box.size, 0, "an entry of a month ago: gone");
  answers = [ok("v1", "v2")];
  await idle(lost);
}

// ---------- each kind kept in the browser and made again by the next page: drawn as it was, asked as it was ----------
{
  const page = makePage();
  start({ ok: false, reason: "rule", ask: true, message: "只能填清单里有的：是、否", cells: [{ r: 1, c: 4, message: "只能填清单里有的：是、否", style: "warning" }] }, new Error("away"));
  typed(page, 1, 4, "也许");
  await until(() => page.cards.count, "asked");
  page.cards.list.pop().card.actions.find(({ label }) => label === "照样写进去").run(); // (a card goes as its button is pressed)
  await until(() => page.edits.held, "offline");
  const base = () => ({ sheet: "一月", version: "v1", marks: {} });
  page.edits.add({ kind: "typed", base: base(), cells: [{ r: 2, c: 1, text: "=SUM(A1:A9)" }], look: { bold: true, italic: false } });
  page.edits.add({ kind: "typed", base: base(), cells: [{ r: 3, c: 1, text: "=字", plain: true }] });
  page.edits.add({ kind: "fill", base: base(), cells: [{ r: 4, c: 1, text: "=D2*2", file: "D2*2", format: 4 }, { r: 5, c: 1, text: "=D3*2", file: "D3*2", format: 4 }] });
  page.edits.add({ kind: "look", base: base(), cells: [{ r: 4, c: 1 }], ask: { kind: "look", look: { italic: true } } });
  page.edits.add({ kind: "add-sheet", base: { sheet: "新表", version: "v1", marks: {} }, cells: [], ask: { kind: "add-sheet", name: "新表" } });
  page.edits.add({ kind: "typed", base: base(), cells: [{ r: 6, c: 1, text: "=新表!A1" }] });
  const looks = (one) => [["2:1", "3:1", "4:1", "6:1"].map((at) => { const { change, ...cell } = one.edits.shown("一月").get(at); return [JSON.parse(JSON.stringify(cell)), change.look ?? null]; }), [...one.edits.looks("一月")], one.edits.coming()];
  const next = makePage();
  start(...Array.from({ length: 7 }, (_, at) => ok(`v${at + 1}`, `v${at + 2}`)));
  next.edits.restore(JSON.parse(JSON.stringify(page.edits.keepable())));
  assert.deepEqual(looks(next), looks(page), "a text that begins with = is no formula there either, an empty cell made bold is bold");
  await idle(next);
  assert.deepEqual(bodies.map(({ kind, warned, cells, look, name }) => [kind, warned ?? null, cells?.map(({ text, file, format }) => [text, file, format].filter((each) => each !== undefined).join("|")).join(" ") ?? null, look?.italic ?? name ?? null]), [
    ["cells", true, "也许", null], ["cells", null, "=SUM(A1:A9)", null], ["cells", null, "=字", null], ["cells", null, "=D2*2|D2*2|4 =D3*2|D3*2|4", null], ["look", null, "", true], ["add-sheet", null, "", "新表"], ["cells", null, "=新表!A1", null],
  ], "the reader's word against a rule kept with its change alone, the sheet before the formula that names it");
  // a look on its way to a cell that is opened: told once it is written
  const last = makePage();
  assert.equal(last.edits.lookWritten("一月", 4, 1), null);
  start(ok("v1", "v2"), ok("v2", "v3"));
  last.edits.add({ kind: "look", base: base(), cells: [{ r: 4, c: 1 }], ask: { kind: "look", look: { bold: "toggle" } } });
  last.edits.add({ kind: "look", base: base(), cells: [{ r: 4, c: 1 }], ask: { kind: "look", look: { italic: "toggle" } } });
  assert.equal(last.edits.lookWritten("一月", 4, 2), null, "another cell's");
  await last.edits.lookWritten("一月", 4, 1);
  assert.equal(last.version, "v3", "the last of them");
  await idle(last);
  answers = [ok("v1", "v2")];
}

// ---------- a look: asked in its own way and in its turn, never as one with the words before and after it ----------
{
  const page = makePage();
  const look = (cells, change, base = { sheet: "一月", version: page.version, marks: Object.fromEntries(cells.map(([r]) => [r, `m${r}`])) }) => page.edits.add({ kind: "look", base, cells: cells.map(([r, c]) => ({ r, c })), ask: { kind: "look", look: change } });
  let open;
  gate = new Promise((resolve) => { open = resolve; });
  start(ok("v0", "v1"), ok("v1", "v2"), ok("v2", "v3"), ok("v3", "v4"), ok("v4", "v5"));
  typed(page, 9, 0, "先");
  await until(() => bodies.length === 1, "one on its way: the rest waits");
  typed(page, 0, 0, "甲");
  typed(page, 1, 0, "乙");
  look([[0, 0], [1, 0]], { bold: true });
  look([[1, 0]], { italic: true });
  typed(page, 2, 0, "丙");
  assert.deepEqual([...page.edits.looks("一月")], [["0:0", { b: true }], ["1:0", { b: true, i: true }]], "bold and italic drawn at once");
  assert.equal(page.edits.shown("一月").get("0:0").text, "甲", "over the words, which stay");
  assert.deepEqual(page.edits.left().map(({ words }) => words), ["先", "甲", "乙", "丙"], "no words of the reader's are in a look");
  await pause(760); // (a slow write: those that wait are written together)
  open();
  gate = null;
  await idle(page);
  bodies.shift();
  assert.deepEqual(bodies.map((op) => [op.kind, op.version, op.cells.length]), [["cells", "v1", 2], ["look", "v2", 2], ["look", "v3", 1], ["cells", "v4", 1]], "words as one write, then each look by itself, then words: each on the version before it");
  assert.deepEqual([bodies[1].look, bodies[1].cells, bodies[1].marks, bodies[1].sheet], [{ bold: true }, [{ r: 0, c: 0 }, { r: 1, c: 0 }], { 0: "m0", 1: "m1" }, "一月"]);
  assert.equal(page.edits.looks("一月"), null, "nothing drawn over them once they are written");
  // Undone and done again as any change is.
  start(ok("v5", "v6"), ok("v6", "v7"));
  await page.edits.undo();
  await idle(page);
  await page.edits.undo();
  await idle(page);
  assert.deepEqual(bodies.map(({ kind, step }) => [kind, step]), [["step", "undo-v5"], ["step", "undo-v4"]]);
  // A number format is drawn by the server alone; refused, it is said, with no card: nothing the reader typed is in it.
  start({ ok: false, reason: "look-locked", message: "这个工作表受保护，也不让改格式" });
  look([[4, 1]], { number: "percent" });
  assert.equal(page.edits.looks("一月"), null);
  await idle(page);
  assert.deepEqual([page.said.at(-1), page.cards.count], ["这个工作表受保护，也不让改格式", 0]);
  // The row written by another program meanwhile: not given, said.
  start({ ok: false, reason: "changed", version: "v9", message: "这一行刚刚被别的程序改过" });
  look([[4, 1]], { bold: true });
  await idle(page);
  assert.deepEqual([page.said.length, page.cards.count, page.edits.looks("一月")], [2, 0, null]);
  // Kept as the page goes, made again by the next one.
  start(new Error("away"));
  look([[4, 1]], { bold: true });
  look([[5, 1]], { number: "date" });
  await until(() => page.edits.held, "offline");
  const kept = JSON.parse(JSON.stringify(page.edits.keepable()));
  const next = makePage();
  start(ok("v1", "v2"), ok("v2", "v3"));
  next.edits.restore(kept);
  await idle(next);
  assert.deepEqual(bodies.map((op) => [op.kind, op.look]), [["look", { bold: true }], ["look", { number: "date" }]]);
  assert.equal(bodies[0].request, kept[0].op.request, "the one sent before under its own id");
  answers = [ok("v1", "v2"), ok("v2", "v3")];
  await idle(page);
}

// ---------- a sheet more: in its turn, on its way until it is in the file, its name given back where it is refused ----------
{
  const page = makePage();
  const sheet = (name) => page.edits.add({ kind: "add-sheet", base: { sheet: name, version: page.version, marks: {} }, cells: [], ask: { kind: "add-sheet", name } });
  start(ok("v1", "v2"), ok("v2", "v3", { sheet: 2, sheets: [] }), ok("v3", "v4"));
  typed(page, 0, 0, "先");
  sheet("三月");
  typed(page, 1, 0, "后");
  assert.deepEqual([page.edits.coming(), page.edits.left().map(({ words }) => words)], [["三月"], ["先", "后"]]);
  await idle(page);
  assert.deepEqual(bodies.map((op) => [op.kind, op.name ?? op.cells.length, op.version]), [["cells", 1, "v1"], ["add-sheet", "三月", "v2"], ["cells", 1, "v3"]]);
  assert.deepEqual([page.edits.coming(), page.written[1].answer.sheet], [[], 2]);
  // Refused: nothing on a card, the name for its field again.
  start({ ok: false, reason: "name", message: "已经有一个叫「三月」的工作表了" });
  sheet("三月");
  await idle(page);
  assert.deepEqual([page.unmade, page.said, page.cards.count, page.edits.coming()], [[["三月", "已经有一个叫「三月」的工作表了"]], [], 0, []]);
  // Held by another program: taken back and asked for again before it is written; kept as the page goes, made by the next one.
  start({ ok: false, reason: "open" });
  sheet("四月");
  await until(() => page.edits.held, "held");
  page.edits.undo();
  assert.deepEqual([page.edits.coming(), page.went.at(-1)], [[], { sheet: "四月" }]);
  page.edits.redo();
  assert.deepEqual(page.edits.coming(), ["四月"]);
  const kept = JSON.parse(JSON.stringify(page.edits.keepable()));
  answers = [ok("v4", "v5")];
  await idle(page);
  const next = makePage({ version: "v4" });
  start(ok("v4", "v5"));
  next.edits.restore(kept);
  assert.deepEqual(next.edits.coming(), ["四月"]);
  await idle(next);
  assert.deepEqual([bodies.length, bodies[0].kind, bodies[0].name], [1, "add-sheet", "四月"]);
  const odd = makePage();
  odd.edits.restore([{ changes: [{ ...kept[0].changes[0], ask: { kind: "add-sheet" } }] }]);
  assert.equal(odd.edits.pending, false, "without a name: no change");
}

// ---------- a sheet called another name: all that names it goes on by the new one ----------
{
  const rename = (page, sheet, name) => page.edits.add({ kind: "rename-sheet", base: { sheet, version: page.version, marks: {} }, cells: [], ask: { kind: "rename-sheet", name } });
  const renamed = (was, version, from, to) => ok(was, version, { renamed: { from, to } });
  const on = (sheet, cells, more = {}) => ({ kind: "typed", base: { sheet, version: "v1", marks: {} }, cells, ...more });
  const said = () => bodies.map(({ kind, sheet, name, cells }) => [kind, sheet, name ?? cells.map(({ text, file }) => [text, file].filter(Boolean).join("|")).join(" ")]);

  // Held by Excel, with changes before it and after it; the page loaded again; then all of them in their order.
  const page = makePage();
  start({ ok: false, reason: "open" });
  typed(page, 1, 1, "前");
  rename(page, "一月", "开销");
  typed(page, 2, 1, "后");
  page.edits.add(on("二月", [{ r: 0, c: 0, text: "=一月!B2+开销!B3" }]));
  page.edits.add(on("二月", [{ r: 0, c: 1, text: "=一月!B2", plain: true }]));
  page.edits.add(on("二月", [{ r: 1, c: 0, text: "=一月!B2", file: "一月!B2", format: 0 }], { kind: "fill" }));
  page.edits.add(on("二月", [{ r: 4, c: 2, text: "21000", value: 21_000, like: [1, 1], look: { b: true } }], { kind: "paste", like: { sheet: "一月", version: "v1", marks: { 1: "m1" } } }));
  await until(() => page.edits.held, "held");
  assert.deepEqual([page.edits.called("一月"), page.edits.called("二月"), page.edits.coming(), page.edits.adding(), [...page.edits.shown("一月").keys()]], ["开销", "二月", ["开销"], [], ["1:1", "2:1"]], "the name to be known; the cells under the one in the file");
  const kept = JSON.parse(JSON.stringify(page.edits.keepable()));
  const all = () => [ok("v1", "v2", { marks: { 1: "n1" } }), renamed("v2", "v3", "一月", "开销"), ...Array.from({ length: 5 }, (_, at) => ok(`v${at + 3}`, `v${at + 4}`))];
  answers = all(); // (the first page's own tries, over by the time the next one opens)
  await idle(page);
  const next = makePage();
  start(...all());
  next.edits.restore(kept);
  assert.equal(next.edits.called("一月"), "开销");
  await idle(next);
  assert.deepEqual(said(), [
    ["cells", "一月", "前"], ["rename-sheet", "一月", "开销"], ["cells", "开销", "后"],
    ["cells", "二月", "='开销'!B2+开销!B3"], ["cells", "二月", "=一月!B2"], ["cells", "二月", "='开销'!B2|'开销'!B2"], ["cells", "二月", ""],
  ], "each by the name the sheet has as its turn comes, a text that begins with = as it was typed");
  assert.deepEqual(bodies.at(-1).like, { sheet: "开销", version: "v7", marks: { 1: "n1" } }, "where its look was copied too, by the page's own writes");
  assert.deepEqual([next.edits.called("一月"), next.edits.coming()], ["一月", []]);

  // A cell being typed into; taken back meanwhile, and done again; what is made of cells asked for before (`since`).
  const over = makePage();
  let open;
  gate = new Promise((resolve) => { open = resolve; });
  start(renamed("v1", "v2", "一月", "开销"), ok("v2", "v3"));
  const field = { sheet: "一月", version: "v1", marks: { 5: "m5" } };
  over.edits.track(field);
  const called = over.edits.since();
  rename(over, "一月", "开销");
  typed(over, 5, 0, "=一月!A1");
  over.edits.undo();
  open();
  gate = null;
  await idle(over);
  assert.deepEqual([field.sheet, field.version], ["开销", "v2"]);
  over.edits.redo();
  assert.deepEqual(over.went.at(-1), { sheet: "开销", r: 5, c: 0, text: "='开销'!A1" });
  await idle(over);
  assert.deepEqual(said().at(-1), ["cells", "开销", "='开销'!A1"]);
  const late = () => ({ base: { sheet: "一月" }, like: { sheet: "二月" }, cells: [{ r: 0, c: 0, text: "=一月!A1", file: "一月!A1" }, { r: 0, c: 1, text: "一月!A1" }] });
  assert.deepEqual(called(late()), { base: { sheet: "开销" }, like: { sheet: "二月" }, cells: [{ r: 0, c: 0, text: "='开销'!A1", file: "'开销'!A1" }, { r: 0, c: 1, text: "一月!A1" }] });
  assert.deepEqual(called(late()), late(), "each name once: by then 一月 may be another sheet's");

  // 一月 called 旧, and a new sheet 一月 asked for after it: a formula typed since means that one.
  const two = makePage();
  start({ ok: false, reason: "open" }, renamed("v1", "v2", "一月", "旧"), ...Array.from({ length: 4 }, (_, at) => ok(`v${at + 2}`, `v${at + 3}`)));
  rename(two, "一月", "旧");
  two.edits.add(on("二月", [{ r: 0, c: 0, text: "=一月!A1" }]));
  two.edits.add(on("一月", [], { kind: "add-sheet", ask: { kind: "add-sheet", name: "一月" } }));
  two.edits.add(on("二月", [{ r: 0, c: 1, text: "=一月!A1" }]));
  two.edits.add(on("二月", [{ r: 0, c: 2, text: "=一月!A1", file: "一月!A1" }], { kind: "fill" }));
  await until(() => two.edits.held, "held");
  const waits = JSON.parse(JSON.stringify(two.edits.keepable()));
  await idle(two);
  assert.deepEqual(said().slice(-4).map(([, , words]) => words), ["='旧'!A1", "一月", "=一月!A1", "='旧'!A1|'旧'!A1"], "one copied goes by the file's names of when it was");

  // An answer lost: asked again under its own id, by the name another page gave the sheet meanwhile. The name's own request too, by the next page.
  const lost = makePage();
  start(new Error("away"), ok("v1", "v2"));
  typed(lost, 1, 1, "=一月!C1");
  await until(() => lost.edits.held, "offline");
  lost.edits.renamed("一月", "开销");
  await idle(lost);
  assert.deepEqual([bodies[1].request, bodies[1].sheet, bodies[1].cells[0].text], [bodies[0].request, "开销", "='开销'!C1"]);
  start(new Error("away"));
  rename(lost, "开销", "三月");
  await until(() => lost.edits.held, "offline");
  const [ask] = JSON.parse(JSON.stringify(lost.edits.keepable()));
  const third = makePage();
  start(renamed("v1", "v2", "开销", "三月"));
  third.edits.restore([ask]);
  assert.deepEqual(third.edits.coming(), ["三月"]);
  await idle(third);
  assert.deepEqual([bodies[0].kind, bodies[0].request, bodies[0].name], ["rename-sheet", ask.op.request, "三月"]);
  answers = [renamed("v2", "v3", "开销", "三月")];
  await idle(lost);

  // What stands on a card is sent, opened and kept by the name there is as its button is pressed.
  const carded = makePage();
  const press = (words) => {
    const at = carded.cards.list.findIndex(({ card }) => card.actions.some(({ label }) => label === words));
    carded.cards.list.splice(at, 1)[0].card.actions.find(({ label }) => label === words).run();
  };
  start({ ok: false, reason: "changed", version: "x2", marks: {}, rows: { 1: { at: 1 } }, cells: [{ r: 1, c: 1, now: { raw: "外" }, is: false }] },
    { ok: false, reason: "rule", ask: true, message: "只能填清单里有的：是、否", cells: [{ r: 1, c: 4, message: "只能填清单里有的：是、否", style: "warning" }] });
  typed(carded, 1, 1, "我的");
  await until(() => carded.cards.count === 1, "a conflict");
  typed(carded, 1, 4, "也许");
  await until(() => carded.cards.count === 2, "asked");
  carded.edits.keep({ sheet: "一月", r: 7, c: 0, words: "=一月!A1+", why: "这个公式没写完" });
  carded.edits.renamed("一月", "开销");
  assert.deepEqual(JSON.parse(JSON.stringify(carded.edits.keepable())).map(({ changes, words }) => [changes?.[0].base.sheet ?? words.sheet, changes?.[0].cells[0].text ?? words.words]), [["开销", "我的"], ["开销", "也许"], ["开销", "='开销'!A1+"]]);
  start(ok("x2", "x3"), ok("x3", "x4"));
  press("保留我的");
  press("照样写进去");
  await idle(carded);
  assert.deepEqual(said(), [["cells", "开销", "我的"], ["cells", "开销", "也许"]]);
  press("接着改");
  assert.deepEqual(carded.opened.at(-1), { sheet: "开销", r: 7, c: 0, words: "='开销'!A1+" });

  // Refused: the name for the tab's field again, whose it was to be; and undone and done again as any change is.
  start({ ok: false, reason: "name", message: "已经有一个叫「二月」的工作表了" }, renamed("x4", "x5", "开销", "四月"), renamed("x5", "x6", "四月", "开销"), renamed("x6", "x7", "开销", "四月"));
  rename(carded, "开销", "二月");
  await idle(carded);
  assert.deepEqual([carded.unmade, carded.of, carded.said, carded.cards.count], [[["二月", "已经有一个叫「二月」的工作表了"]], "开销", [], 0]);
  rename(carded, "开销", "四月");
  await idle(carded);
  carded.edits.undo();
  await idle(carded);
  carded.edits.redo();
  await idle(carded);
  assert.deepEqual(bodies.map(({ kind, step }) => [kind, step ?? null]), [["rename-sheet", null], ["rename-sheet", null], ["step", "undo-x5"], ["step", "undo-x6"]]);

  // Another program called the sheets otherwise while no page had the workbook open: told by their numbers in the file, each ended page's own.
  const last = makePage();
  start(...Array.from({ length: 6 }, (_, at) => ok(`v${at + 1}`, `v${at + 2}`)));
  const sheets = [{ name: "一月", id: 1 }, { name: "二月", id: 2 }];
  last.edits.restore([
    { sheets }, { words: { sheet: "一月", r: 0, c: 0, words: "=一月!A1+", why: "" } }, ...waits,
    { sheets: [{ name: "一月", id: 2 }] }, { changes: [on("一月", [{ r: 3, c: 0, text: "另一页的" }])] },
  ], { renamedSince: (were) => (were === sheets ? [{ from: "一月", to: "明细" }] : []) });
  assert.deepEqual([last.cards.list[0].words.sheet, last.cards.list[0].words.words], ["明细", "='明细'!A1+"]);
  await idle(last);
  assert.deepEqual(said(), [["rename-sheet", "明细", "旧"], ["cells", "二月", "='明细'!A1"], ["add-sheet", "明细", "一月"], ["cells", "二月", "=一月!A1"], ["cells", "二月", "='明细'!A1|'明细'!A1"], ["cells", "一月", "另一页的"]]);
}

// ---------- a column's width: over the file's until it is in it, in its turn, by itself ----------
{
  const page = makePage();
  const width = (columns, sheet = "一月") => page.edits.add({ kind: "widths", base: { sheet, version: page.version, marks: {} }, cells: [], ask: { kind: "widths", columns } });
  start(ok("v1", "v2"), ok("v2", "v3"), ok("v3", "v4"), ok("v4", "v5"));
  typed(page, 0, 0, "先");
  width([{ c: 1, px: 120 }, { c: 2, px: 120 }]);
  width([{ c: 1, px: 90 }]);
  width([{ c: 7, px: 50 }], "二月");
  assert.deepEqual(page.edits.widths("一月"), [{ c: 1, px: 120 }, { c: 2, px: 120 }, { c: 1, px: 90 }], "drawn from the moment they are made, the later one of a column last");
  assert.deepEqual([page.edits.widths("二月"), page.edits.widths("三月"), page.edits.shown("二月"), page.edits.left().map(({ words }) => words)], [[{ c: 7, px: 50 }], [], null, ["先"]], "each sheet's its own; no words in them");
  await idle(page);
  assert.deepEqual(bodies.map((op) => [op.kind, op.sheet, op.version, op.columns?.length ?? op.cells.length]), [["cells", "一月", "v1", 1], ["widths", "一月", "v2", 2], ["widths", "一月", "v3", 1], ["widths", "二月", "v4", 1]]);
  assert.deepEqual([page.edits.widths("一月"), page.edits.widths("二月")], [[], []], "the file's once they are written");
  // Refused: the file's again, why said (no name to give back, no card).
  start({ ok: false, reason: "columns-changed", message: "再拖一次就行" });
  width([{ c: 1, px: 77 }]);
  await idle(page);
  assert.deepEqual([page.unmade, page.said, page.cards.count, page.edits.widths("一月")], [[[null, "再拖一次就行"]], [], 0, []]);
  // Held by another program: taken back, asked for again; kept as the page goes, made by the next one.
  start({ ok: false, reason: "open" });
  width([{ c: 3, px: 200 }]);
  await until(() => page.edits.held, "held");
  assert.deepEqual(page.edits.widths("一月"), [{ c: 3, px: 200 }], "waiting: drawn so");
  page.edits.undo();
  assert.deepEqual([page.edits.widths("一月"), page.went.at(-1)], [[], { sheet: "一月" }]);
  page.edits.redo();
  const kept = JSON.parse(JSON.stringify(page.edits.keepable()));
  answers = [ok("v5", "v6")];
  await idle(page);
  const next = makePage({ version: "v5" });
  start(ok("v5", "v6"));
  next.edits.restore(kept);
  assert.deepEqual(next.edits.widths("一月"), [{ c: 3, px: 200 }]);
  await idle(next);
  assert.deepEqual([bodies.length, bodies[0].kind, bodies[0].columns], [1, "widths", [{ c: 3, px: 200 }]]);
  const odd = makePage();
  for (const columns of [undefined, [], [{ c: 3 }], "3:200"]) odd.edits.restore([{ changes: [{ ...kept[0].changes[0], ask: { kind: "widths", columns } }] }]);
  assert.equal(odd.edits.pending, false, "without widths: no change");
}

// ---------- cells copied, that bring their look ----------
{
  const page = makePage();
  let open;
  gate = new Promise((resolve) => { open = resolve; });
  start((op) => ok("v1", "v2", { marks: { 1: "n1" }, said: op }), (op) => ok("v2", "v3", { said: op }), (op) => ok("v3", "v4", { said: op }));
  typed(page, 1, 1, "21000");
  await until(() => bodies.length === 1, "the first on its way");
  const like = { sheet: "一月", version: "v1", marks: { 1: "m1" } };
  page.edits.add({ kind: "paste", base: { sheet: "一月", version: "v1", marks: { 4: "m4" } }, like, cells: [{ r: 4, c: 2, text: "21000", value: 21_000, shows: "¥21,000.00", like: [1, 1], look: { b: true, g: "ffff00" } }, { r: 4, c: 3, text: "", like: [1, 2], look: {} }] });
  typed(page, 5, 0, "后");
  assert.deepEqual([page.edits.shown("一月").get("4:2").shows, page.edits.looks("一月").get("4:2"), page.edits.looks("一月").get("4:3")], ["¥21,000.00", { b: true, i: false, a: "auto", k: null, g: "ffff00" }, { b: false, i: false, a: "auto", k: null, g: null }], "drawn as it was there at once, a plain one over whatever was there");
  const kept = structuredClone(page.edits.keepable());
  open();
  gate = null;
  await idle(page);
  assert.equal(bodies.length, 3, "by itself: what it is to look like is one place's");
  assert.deepEqual([bodies[1].like, bodies[1].cells], [{ sheet: "一月", version: "v2", marks: { 1: "n1" } }, [{ r: 4, c: 2, value: 21_000, like: [1, 1] }, { r: 4, c: 3, text: "", like: [1, 2] }]], "where it was copied moves on with the page's own writes");
  assert.equal(page.edits.looks("一月"), null, "nothing over the cells once they are in the windows");
  // Kept by the browser, made again by the next page.
  const next = makePage();
  start((op) => ok("v1", "v2", { marks: { 1: "n1" }, said: op }), ok("v2", "v3"), ok("v3", "v4"));
  next.edits.restore(kept);
  assert.deepEqual([next.edits.shown("一月").get("4:2").shows, next.edits.looks("一月").get("4:2").b], ["¥21,000.00", true]);
  await idle(next);
  assert.deepEqual([bodies[1].like.version, bodies[1].cells[0].like], ["v2", [1, 1]]);
  const odd = makePage();
  odd.edits.restore([{ changes: [{ ...kept.at(-2).changes[0], like: { sheet: 3 } }] }]);
  assert.equal(odd.edits.pending, false, "a place that is none: no change");
}

// ---------- the page left while it is written: handed to the server, each its own request ----------
{
  const page = makePage();
  let open;
  gate = new Promise((resolve) => { open = resolve; });
  start((op) => ok("v1", "v2", { said: op.request }), (op) => ok("v2", "v3", { said: op.request }), (op) => ok("v2", "v3", { said: op.request, again: true }));
  typed(page, 0, 0, "先");
  await until(() => bodies.length === 1, "the first on its way");
  typed(page, 1, 0, "后");
  page.edits.flush();
  assert.equal(bodies.length, 2, "sent at once, not after the first is answered");
  open();
  gate = null;
  await idle(page);
  assert.equal(bodies[1].request, bodies[2].request, "the page is there still: the same request asked in its turn, written once");
  assert.deepEqual(page.edits.left(), [], "nothing left over");
}

console.log("Checked a workbook's changes on its page: drawn from the moment they are made, sent with the version and the row marks they were typed on (moved on by the page's own writes alone, never a version heard of), those that wait as one write, held by another program and tried again, a lock file written past on the reader's word, a lost answer asked again under its id, refusals and conflicts on cards, a copied formula as the file has it, a refused one opened again at its mistake, a look, a sheet more, a sheet's other name (all that says the old one following it) and a column's width in their turn and by themselves, copied cells drawn and sent with the look they had, undo stopping where no step is left, kept in the browser as the page goes and made again by the next, handed to the server while it is written.");
