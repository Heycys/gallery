import "./workspace-env.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { createAnnotations } from "../../src/editor/annotations.mjs";
import { galleryStarter } from "../../src/server/gallery-starter.mjs";
import { cleanItem, readItems, unknownIds, withoutItems } from "../../src/shared/annotations.mjs";
import { moveStatus } from "../../src/shared/note-status.mjs";
import { projectRoot } from "../../src/shared/paths.mjs";
import { portIsFree, processRuns } from "../../src/shared/preview-server.mjs";
import { ALIVE_FOR, BLOCKS_MOST, WORDS_MOST, cleanReport, cutWords, saveOf } from "../../src/shared/presence.mjs";
import { createPresence, describeTab } from "../../src/workbench/presence.mjs";
import { noteLines } from "../../src/cli/notes.mjs";
import { problemOf, statusLines } from "../../src/cli/status.mjs";

// gallery status and gallery notes (decided 2026-11-11).
//
// Status: what a workbench tab reports (shared/presence.mjs cleanReport: the shape, the cuts), the server's memory of the tabs
// (src/workbench/presence.mjs: the one used last first, a heartbeat that is not use, a tab that closed or stopped reporting
// gone), the words the command prints (a 问题： line for a document that is not saved), and, against a real server, the routes'
// checks (Host, Origin, the token) and the command's answer, with the server and without.
//
// Notes: the shared functions (where each stands, W7: an old done read as resolved, removal), the edit service's annotations
// (done to resolved, undone, resolve, reopen with what the reader adds, removal by ids / resolved / all, an id it does not have
// refusing the whole request, a removal by a command offered back to a page, a rewritten suggestion open again, 复制批注 taking
// only the open ones, a store that never checks), and the command, through a server and by itself.

const run = promisify(execFile);

// ---------- a report ----------
{
  const base = { tab: "tab12345", entry: "weekly", kind: "document", title: "周报", visible: true, focused: true, touched: true, flags: { editing: true, pending: false, saving: false, offline: false, conflicts: 0, unfit: 0, changed: false }, notes: 2, caret: null, selection: null };
  assert.deepEqual(cleanReport(base), base, "a report as it is");
  assert.deepEqual(cleanReport({ tab: "tab12345", gone: true, entry: "x" }), { tab: "tab12345", gone: true }, "a tab that closed says nothing else");
  for (const bad of [null, [], "x", { entry: "weekly", kind: "document" }, { ...base, tab: "no spaces!" }, { ...base, tab: "x" }, { ...base, entry: "../etc" }, { ...base, entry: "Weekly" }, { ...base, entry: "~weekly/x" },
    { ...base, kind: "link" }, { ...base, kind: "page" }, { ...base, entry: "@home", kind: "document" }, { ...base, entry: "x".repeat(200) }]) assert.equal(cleanReport(bad), null, JSON.stringify(bad).slice(0, 80));
  assert.equal(cleanReport({ ...base, entry: "@home", kind: "page" })?.entry, "@home", "a custom page");
  assert.equal(cleanReport({ ...base, entry: "~fp-abcdefghijklmnopqrstuvwxyz/weekly" })?.entry, "~fp-abcdefghijklmnopqrstuvwxyz/weekly", "a document of another folder");
  assert.equal(cleanReport({ ...base, entry: "@~fp-abcdefghijklmnopqrstuvwxyz/home", kind: "page" })?.entry, "@~fp-abcdefghijklmnopqrstuvwxyz/home");
  // Cut to what it may be: the words 200 characters, 20 blocks at most, an id an id, counts numbers.
  const long = "字".repeat(500);
  const cut = cleanReport({ ...base, caret: { block: "abcd1234", text: long }, selection: { kind: "text", blocks: Array.from({ length: 30 }, (_, at) => `blk${String(at).padStart(5, "0")}`).concat(["NOT AN ID"]), text: `  ${long}  `, length: 500 }, flags: { conflicts: 3.5, pending: "yes" }, notes: -4 });
  assert.equal([...cut.caret.text].length, WORDS_MOST);
  assert.equal([...cut.selection.text].length, WORDS_MOST);
  assert.equal(cut.selection.truncated, true);
  assert.equal(cut.selection.blocks.length, BLOCKS_MOST);
  assert.equal(cut.selection.length, 500);
  assert.deepEqual([cut.flags.conflicts, cut.flags.pending, cut.notes], [0, false, 0], "only what is a number or true counts");
  assert.deepEqual(cleanReport({ ...base, caret: { block: "not an id", text: "a\n\n b" } }).caret, { block: null, text: "a b" }, "a block the file has no id for: null; white space as one");
  assert.deepEqual(cutWords("a​  b\n c", 5), { text: "a b c", more: false });
  assert.deepEqual(cutWords("a​  b\n c", 3), { text: "a b", more: true });
  assert.deepEqual(cutWords("abcdef", 3), { text: "abc", more: true });
  // Where saving stands, as one word: a conflict first, then offline, then waiting.
  assert.equal(saveOf({}), "saved");
  assert.equal(saveOf({ editing: true, changed: true }), "saved", "the file changed elsewhere is not the reader's to settle");
  assert.equal(saveOf({ pending: true }), "pending");
  assert.equal(saveOf({ saving: true }), "pending");
  assert.equal(saveOf({ pending: true, offline: true }), "offline");
  assert.equal(saveOf({ pending: true, offline: true, conflicts: 1 }), "conflict");
}

// ---------- the server's memory of the tabs ----------
{
  let time = 1_000_000;
  const presence = createPresence({ now: () => time });
  const report = (tab, fields = {}) => presence.report({ tab, entry: "weekly", kind: "document", title: "周报", visible: true, focused: false, touched: false, flags: {}, notes: 0, ...fields });
  assert.deepEqual(presence.list(), [], "none yet");
  assert.deepEqual(presence.report({ tab: "bad tab" }), { ok: false }, "no report");
  assert.deepEqual(report("tabaaaa1", { touched: true }), { ok: true });
  time += 5000;
  report("tabbbbb2", { entry: "notes-2", touched: true });
  assert.deepEqual(presence.list().map((record) => record.tab), ["tabbbbb2", "tabaaaa1"], "the one used last first");
  // A heartbeat is not use: the first stays the older one, whatever it reports.
  time += 5000;
  report("tabaaaa1", { touched: false, notes: 3 });
  assert.deepEqual(presence.list().map((record) => record.tab), ["tabbbbb2", "tabaaaa1"]);
  assert.equal(presence.list()[1].notes, 3, "but what it says is taken");
  // Doing something there, or showing another document, is use.
  time += 1000;
  report("tabaaaa1", { touched: true });
  assert.deepEqual(presence.list().map((record) => record.tab), ["tabaaaa1", "tabbbbb2"]);
  time += 1000;
  report("tabbbbb2", { entry: "other-doc" });
  assert.deepEqual(presence.list().map((record) => record.tab), ["tabbbbb2", "tabaaaa1"], "another document in the tab: used");
  // How it is described (describeTab): the facts the server found, the idle seconds, the save word.
  const [first] = presence.list();
  const said = describeTab(first, { file: "/x/other-doc/doc.html", workspace: "/x" }, time + 7400);
  assert.deepEqual([said.slug, said.kind, said.file, said.workspace, said.idle, said.save, said.caret, said.selection], ["other-doc", "document", "/x/other-doc/doc.html", "/x", 7, "saved", null, null]);
  assert.equal(describeTab({ ...first, entry: "@home", kind: "page" }, {}, time).slug, "home", "a custom page: its slug, kind page");
  // A tab that closed is gone; one that stopped reporting goes after ALIVE_FOR.
  presence.report({ tab: "tabbbbb2", gone: true });
  assert.deepEqual(presence.list().map((record) => record.tab), ["tabaaaa1"]);
  report("tabaaaa1");
  time += ALIVE_FOR - 1;
  assert.equal(presence.list().length, 1, "still there just before");
  time += 2;
  assert.deepEqual(presence.list(), [], "gone when it has not reported for ALIVE_FOR");
}

// ---------- what the command prints ----------
{
  const entry = (fields) => ({ tab: "t1", kind: "document", slug: "weekly", title: "周报", file: "/ws/weekly/doc.html", workspace: "/ws", visible: true, focused: true, idle: 3, save: "saved", conflicts: 0, notes: 0, caret: null, selection: null, ...fields });
  assert.deepEqual(statusLines({ open: [] }, 8080), ["Gallery 在运行（端口 8080），浏览器里没有打开的文档。"]);
  const lines = statusLines({ open: [entry({ selection: { kind: "text", blocks: ["b3k2m9xa"], text: "选中的字", truncated: false }, notes: 2 }), entry({ tab: "t2", slug: "notes", title: "", visible: false, focused: false, idle: 700, caret: { block: null, text: "" } })] }, 8080);
  assert.ok(lines[0].includes("2 个"), lines[0]);
  assert.ok(lines.some((line) => /^1\. weekly（周报）\s+最近用的$/.test(line)), lines.join("\n"));
  assert.ok(lines.includes("   选中：「选中的字」（块 b3k2m9xa）"));
  assert.ok(lines.includes("   批注：2 条"));
  assert.ok(lines.includes("   标签页在后台，12 分钟前有操作"), "an idle tab in the background");
  assert.ok(lines.some((line) => line.startsWith("   光标在一个文件里还没有 id 的块")), "a caret in a block with no id");
  assert.ok(lines.some((line) => line.startsWith("提示：") && line.includes("/ws/weekly/doc.html") && line.includes("data-block-id")), "how to find the reader's place");
  assert.ok(!lines.some((line) => line.startsWith("问题：")), "saved: no problem");
  // A document that is not saved: a 问题： line at the start of a line, naming what to do first.
  for (const [save, extra] of [["pending", {}], ["conflict", { conflicts: 2 }], ["offline", {}]]) {
    const problem = problemOf(entry({ save, ...extra }));
    assert.ok(problem.startsWith("weekly ") && problem.includes("先让用户"), `${save}: ${problem}`);
    assert.ok(statusLines({ open: [entry({ save, ...extra })] }, 1).includes(`问题：${problem}`));
  }
  assert.ok(problemOf(entry({ save: "conflict", conflicts: 2 })).includes("2 处冲突"));
  assert.equal(problemOf(entry()), null);
  assert.ok(problemOf(entry({ kind: "page", slug: "home", save: "pending" })).startsWith("自定义页 home"));
}

// ---------- the shared functions of 批注 ----------
const note = (id, extra = {}) => ({ id, text: `建议 ${id}`, anchor: { kind: "text", blocks: ["paraaaaa"], quote: "读者可以在右上角切换成全宽", prefix: "，", suffix: "。" }, ...extra });
{
  // Where each stands (W7): an old done: true reads as resolved, `done` is never written again; every item says its status.
  const old = cleanItem(note("note0001", { done: true }));
  assert.deepEqual([old.status, "done" in old], ["resolved", false], "0.4's done: resolved");
  assert.equal(cleanItem(note("note0001", { done: false })).status, "open");
  assert.equal(cleanItem(note("note0001", { done: "yes" })).status, "open", "only true counts");
  const review = cleanItem(note("note0001", { status: "review", reviewAt: "2026-11-11T00:00:00.000Z", reviewVersion: "0123456789abcdef", again: "x", resolvedAt: "2026-11-11T00:00:00.000Z" }));
  assert.deepEqual([review.status, review.reviewAt, review.reviewVersion, review.again, review.resolvedAt], ["resolved", "2026-11-11T00:00:00.000Z", "0123456789abcdef", undefined, "2026-11-11T00:00:00.000Z"], "one of before in review (待你确认): resolved (已完成, 2026-12-16), its review's fields kept, again none");
  assert.equal(cleanItem(note("note0001", { status: "review", reviewAt: "2026-11-12T00:00:00.000Z" })).resolvedAt, "2026-11-12T00:00:00.000Z", "resolved when the Agent said it did it");
  assert.equal(cleanItem(note("note0001", { version: "0123456789abcdef" })).version, "0123456789abcdef", "the document's version it was made at");
  assert.equal("version" in cleanItem(note("note0001", { version: "../../x" })), false, "only a version's 16 hex");
  const items = ["note0001", "note0002", "note0003"].map((id) => cleanItem(note(id)));
  const marked = items.map((item) => (item.id === "note0002" ? moveStatus(item, "resolve", { now: "2026-11-11T00:00:00.000Z" }) : item));
  assert.deepEqual(unknownIds(items, ["note0001", "nobody01", "nobody02"]), ["nobody01", "nobody02"]);
  const taken = withoutItems(marked, { ids: ["note0001"] });
  assert.deepEqual([taken.items.map((item) => item.id), taken.removed.map((item) => item.id)], [["note0002", "note0003"], ["note0001"]]);
  assert.deepEqual(withoutItems(marked, { done: true }).removed.map((item) => item.id), ["note0002"], "the resolved ones");
  const waiting = marked.map((item) => (item.id === "note0003" ? moveStatus(item, "done", { version: "0123456789abcdef" }) : item));
  assert.deepEqual([waiting[2].status, waiting[2].reviewVersion], ["resolved", "0123456789abcdef"], "an Agent's done: 已完成 at once (no 待你确认 between, 2026-12-16)");
  assert.deepEqual(withoutItems(waiting, { done: true }).removed.map((item) => item.id), ["note0002", "note0003"], "删除已完成: the Agent's done one too");
  assert.deepEqual(withoutItems([cleanItem(note("note0009", { done: true }))], { done: true }).removed.length, 1, "0.4's done one: resolved");
  assert.deepEqual(withoutItems(marked, { all: true }).items, [], "all");
  assert.deepEqual(withoutItems(marked, { ids: [] }).removed, [], "no ids, nothing");
  // The file keeps where each stands, and a file of 0.4 reads as resolved and open.
  assert.equal(readItems(JSON.stringify({ v: 1, items: marked })).find((item) => item.id === "note0002").status, "resolved");
  assert.deepEqual(readItems(JSON.stringify({ v: 1, items: [note("note0001", { done: true }), note("note0002")] })).map((item) => item.status), ["resolved", "open"]);
}

// ---------- the edit service's annotations ----------
const page = (body) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>示例</title></head><body><main class="doc-page" data-doc-id="demo"><header class="doc-header"><h1 class="doc-title">示例</h1></header>${body}</main></body></html>`;
const BODY = '<h2 data-block-id="headaaaa">页面结构</h2><p data-block-id="paraaaaa">读者可以在右上角切换成全宽。</p><p data-block-id="parbbbbb">第二段在这里写一些别的话。</p><p data-block-id="parccccc">第三段还有一些话要说。</p>';
const QUOTES = { note0001: "读者可以在右上角切换成全宽", note0002: "第二段在这里写一些别的话", note0003: "第三段还有一些话要说" };
const anchorOf = (id) => ({ kind: "text", blocks: [{ note0001: "paraaaaa", note0002: "parbbbbb", note0003: "parccccc" }[id]], quote: QUOTES[id], prefix: "", suffix: "。" });
{
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "status-notes-"));
  const directory = path.join(root, "demo");
  await fs.mkdir(directory, { recursive: true });
  const source = page(BODY);
  await fs.writeFile(path.join(directory, "doc.html"), source);
  let time = 5_000_000;
  const where = { titleOf: async () => "示例报告", fileOf: (slug) => path.join(root, slug, "annotations.json"), sourceOf: (slug) => path.join(root, slug, "doc.html") };
  const store = createAnnotations({ ...where, read: async (slug) => (slug === "demo" ? { text: source } : null), now: () => time });
  const file = () => fs.readFile(path.join(directory, "annotations.json"), "utf8").then(JSON.parse, () => null);
  for (const id of ["note0001", "note0002", "note0003"]) await store.change({ slug: "demo", put: { id, text: `建议 ${id}`, anchor: anchorOf(id) } });
  const ids = (body) => body.items.map((item) => item.id);

  // The list: every one, with what an Agent acts by and where each stands; the copy takes only the open ones.
  let [status, body] = await store.notes("demo");
  assert.equal(status, 200);
  assert.deepEqual(body.items.map((item) => [item.id, item.blocks.join(), item.status, item.where.join(" › "), item.quote]), [
    ["note0001", "paraaaaa", "open", "页面结构", QUOTES.note0001], ["note0002", "parbbbbb", "open", "页面结构", QUOTES.note0002], ["note0003", "parccccc", "open", "页面结构", QUOTES.note0003]]);
  assert.ok(body.items.every((item) => !("done" in item)), "no done any more");
  assert.ok(body.items.every((item) => typeof item.created === "string" && typeof item.updated === "string"));
  assert.equal(body.title, "示例报告");
  assert.equal(body.path, path.resolve(root, "demo", "doc.html"));

  // Done (W7; 2026-12-16: 已完成 at once, no 待你确认): the file says so, the list says so, the copy leaves it out, undone puts it back.
  [status, body] = await store.change({ slug: "demo", done: ["note0002"] });
  assert.equal(status, 200);
  assert.deepEqual(body.items.map((item) => [item.id, item.status]), [["note0001", "open"], ["note0002", "resolved"], ["note0003", "open"]]);
  assert.deepEqual([(await file()).items[1].status, typeof (await file()).items[1].reviewAt, typeof (await file()).items[1].resolvedAt, "done" in (await file()).items[1]], ["resolved", "string", "string", false], "written");
  assert.equal((await file()).items[0].status, "open");
  assert.deepEqual((await store.copy("demo"))[1].items.map((item) => item.blocks.join()), ["paraaaaa", "parccccc"], "复制批注 leaves the done one out");
  assert.deepEqual((await store.copy("demo", "note0002"))[1].items.map((item) => item.blocks.join()), ["parbbbbb"], "复制这一条给 Agent: that one, whatever its status");
  assert.equal((await store.copy("demo", "nobody01"))[0], 404);
  assert.deepEqual((await store.notes("demo"))[1].items.map((item) => item.status), ["open", "resolved", "open"], "the list has it, 已完成");
  [, body] = await store.change({ slug: "demo", undone: ["note0002"] });
  assert.equal(body.items.some((item) => item.status !== "open"), false);
  // The reader's 标为已完成 (resolve) and 恢复为未处理 (reopen; with a word added, as 没改好 sent before 2026-12-16: copied after the note's words).
  await store.change({ slug: "demo", done: ["note0002", "note0003"] });
  [, body] = await store.change({ slug: "demo", resolve: ["note0002"] });
  assert.deepEqual([body.items[1].status, typeof body.items[1].resolvedAt], ["resolved", "string"]);
  [, body] = await store.change({ slug: "demo", done: ["note0002"] });
  assert.equal(body.items[1].status, "resolved", "an Agent's done never takes back the reader's word");
  [, body] = await store.change({ slug: "demo", reopen: ["note0003"], again: "  还是太长  " });
  assert.deepEqual([body.items[2].status, body.items[2].again], ["open", "还是太长"]);
  const copied = (await store.copy("demo"))[1];
  assert.deepEqual(copied.items.map((item) => [item.blocks.join(), item.again ?? null]), [["paraaaaa", null], ["parccccc", "还是太长"]], "复制批注: what the reader added after it");
  assert.equal(typeof JSON.parse(await fs.readFile(path.join(directory, "annotations.json"), "utf8")).copied, "string", "when it was copied kept");
  assert.equal((await store.change({ slug: "demo", reopen: ["note0003"], again: 3 }))[0], 400, "what is added is words");
  await store.change({ slug: "demo", done: ["note0003"] });

  // Rewritten, a resolved suggestion is a new one: open again; the same words saved again stay where they stand.
  [, body] = await store.change({ slug: "demo", put: { id: "note0003", text: "建议 note0003", anchor: anchorOf("note0003"), status: "open" } });
  assert.equal(body.items.find((item) => item.id === "note0003").status, "resolved", "the page saving the same words: still 已完成 (a page's word on where it stands none)");
  [, body] = await store.change({ slug: "demo", put: { id: "note0002", text: "建议 note0002", anchor: anchorOf("note0002") } });
  assert.equal(body.items.find((item) => item.id === "note0002").status, "resolved", "the same words: still resolved");
  [, body] = await store.change({ slug: "demo", put: { id: "note0002", text: "改了主意", anchor: anchorOf("note0002") } });
  assert.deepEqual([body.items.find((item) => item.id === "note0002").status, "resolvedAt" in body.items.find((item) => item.id === "note0002")], ["open", false], "new words: open again");
  await store.change({ slug: "demo", resolve: ["note0003"] });

  // An id that is not there refuses the whole request, nothing written.
  const before = await fs.readFile(path.join(directory, "annotations.json"), "utf8");
  for (const request of [{ done: ["note0001", "nobody01"] }, { undone: ["nobody01"] }, { removeIds: ["note0001", "nobody01", "nobody02"] }]) {
    [status, body] = await store.change({ slug: "demo", ...request });
    assert.deepEqual([status, body.reason, body.ids?.[0]], [404, "ids", body.ids?.[0]], JSON.stringify(request));
  }
  assert.deepEqual((await store.change({ slug: "demo", removeIds: ["nobody01", "nobody02"] }))[1].ids, ["nobody01", "nobody02"]);
  assert.equal(await fs.readFile(path.join(directory, "annotations.json"), "utf8"), before, "the file as it was");
  assert.equal((await store.change({ slug: "demo", done: [3] }))[0], 400, "ids are strings");
  assert.equal((await store.change({ slug: "missing", done: ["note0001"] }))[0], 404);

  // Removal: by ids, the resolved ones, all. `removed` is what 撤销 puts back. A command's removal is offered to the page.
  [, body] = await store.change({ slug: "demo", removeIds: ["note0001"] });
  assert.deepEqual([ids(body), body.removed.map((item) => item.id), body.commandRemoved], [["note0002", "note0003"], ["note0001"], undefined], "a removal of the page's own: not offered back by the server");
  [, body] = await store.change({ slug: "demo", restore: body.removed });
  assert.deepEqual(ids(body).sort(), ["note0001", "note0002", "note0003"]);
  [, body] = await store.change({ slug: "demo", removeDone: true, by: "command" });
  assert.deepEqual([ids(body), body.removed.map((item) => item.id)], [["note0001", "note0002"], ["note0003"]], "the resolved ones taken out");
  assert.deepEqual(body.commandRemoved, { at: time, items: body.removed }, "a command's: kept, in this answer");
  assert.deepEqual((await store.list("demo"))[1].commandRemoved.items.map((item) => item.id), ["note0003"], "and in the answers after it");
  time += 2 * 60 * 1000 + 1;
  assert.equal((await store.list("demo"))[1].commandRemoved, undefined, "offered for two minutes");
  [, body] = await store.change({ slug: "demo", removeDone: true, by: "command" });
  assert.deepEqual([body.removed, body.commandRemoved], [[], undefined], "none resolved: nothing removed, nothing offered");
  await store.change({ slug: "demo", done: ["note0001"] });
  [, body] = await store.change({ slug: "demo", removeDone: true });
  assert.deepEqual(body.removed.map((item) => item.id), ["note0001"], "an Agent's done one is 已完成: 删除已完成 takes it");
  [, body] = await store.change({ slug: "demo", restore: body.removed });
  [, body] = await store.change({ slug: "demo", removeIds: ["note0001"], by: "command" });
  assert.equal(body.commandRemoved.items[0].id, "note0001");
  [, body] = await store.change({ slug: "demo", restore: body.removed });
  assert.equal(body.commandRemoved, undefined, "put back: no longer offered");
  [, body] = await store.change({ slug: "demo", put: { id: "note0002", text: "新写的", anchor: anchorOf("note0002") } });
  [, body] = await store.change({ slug: "demo", clear: true, by: "command" });
  assert.deepEqual([ids(body), body.removed.length, body.commandRemoved.items.length], [[], 2, 2], "all, as 全部删除 does");
  assert.equal(await file(), null, "nothing left: no file");
  [, body] = await store.change({ slug: "demo", put: { id: "note0001", text: "又一条", anchor: anchorOf("note0001") } });
  assert.equal(body.commandRemoved, undefined, "the page writing again: nothing offered any more");

  // A store that never checks (gallery notes with no server running) deletes and rewrites nothing: an annotation whose words are
  // gone from the document is listed as it is.
  const stale = { id: "gone0001", text: "字已经没有了", anchor: { kind: "text", blocks: ["paraaaaa"], quote: "这句话在文档里根本找不到的内容", prefix: "", suffix: "" } };
  await fs.writeFile(path.join(directory, "annotations.json"), `${JSON.stringify({ v: 1, items: [cleanItem(note("note0001")), cleanItem(stale)] }, null, 2)}\n`);
  const unchecked = createAnnotations({ ...where, read: async () => ({ text: source }), verify: false });
  const textBefore = await fs.readFile(path.join(directory, "annotations.json"), "utf8");
  [status, body] = await unchecked.notes("demo");
  assert.deepEqual([status, ids(body)], [200, ["note0001", "gone0001"]]);
  assert.equal(await fs.readFile(path.join(directory, "annotations.json"), "utf8"), textBefore, "looking changes nothing");
  [, body] = await unchecked.change({ slug: "demo", done: ["gone0001"] });
  assert.deepEqual(ids(body), ["note0001", "gone0001"], "marking keeps the one whose words are gone");
  assert.equal((await file()).items[1].status, "resolved");
  const checked = createAnnotations({ ...where, read: async () => ({ text: source }) });
  const [, checkedBody] = await checked.list("demo");
  assert.deepEqual([ids(checkedBody), checkedBody.states], [["note0001", "gone0001"], { gone0001: { state: "lost" } }], "(the checking service keeps it too, lost: W7)");
  const [, checkedNotes] = await checked.notes("demo");
  assert.deepEqual(checkedNotes.items.map((item) => item.state ?? null), [null, "lost"], "the list says which is lost");

  // The lines the command prints.
  const lines = noteLines("demo", { title: "示例报告", items: [{ id: "note0001", where: ["页面结构"], blocks: ["paraaaaa"], whole: false, quote: "读者可以", text: "补一句\n再补一句", done: false }, { id: "note0002", where: [], blocks: [], whole: true, quote: "", text: "整块", done: true }] });
  assert.equal(lines[0], "demo（示例报告）有 2 条批注，其中 1 条已处理：");
  assert.ok(lines.includes("1. note0001"), lines.join("\n"));
  assert.ok(lines.includes("2. note0002  已处理"));
  assert.ok(lines.includes("   块 paraaaaa；位置：页面结构"));
  assert.ok(lines.includes("   原文：（整块，没有文字）"));
  assert.ok(lines.includes("   建议：补一句\n   再补一句"), "a suggestion of two lines stays under its number");
  assert.ok(lines.at(-1).startsWith("提示：") && lines.at(-1).includes("gallery notes done demo"));
  assert.deepEqual(noteLines("demo", { title: "demo", items: [] }), ["demo没有批注。"]);
  // Notes that say where each stands (W6, ../../src/shared/note-status.mjs: a Gallery document's once it keeps a status): the open
  // ones listed, the others counted; each one's status and what the reader added as they sent it back.
  const staged = noteLines("demo", { title: "demo", items: [{ id: "note0001", where: [], blocks: ["paraaaaa"], whole: false, quote: "读者可以", text: "补一句", status: "open", again: "还要再短" }], hidden: { resolved: 2 } });
  assert.equal(staged[0], "demo有 1 条未处理的批注（另有 2 条已完成，--all 全部列出）：");
  assert.ok(staged.includes("1. note0001") && staged.includes("   用户补充（上次没改好）：还要再短"), staged.join("\n"));
  assert.ok(staged.at(-1).startsWith("提示：改完一条就运行 gallery notes done demo") && staged.at(-1).includes("「已完成」") && !staged.at(-1).includes("确认"), staged.at(-1));
  assert.deepEqual(noteLines("demo", { title: "demo", items: [], hidden: { resolved: 1 } }), ["demo没有未处理的批注（1 条已完成，--all 全部列出）。"]);
  assert.equal(noteLines("demo", { title: "demo", items: [{ id: "note0002", where: [], blocks: [], whole: true, quote: "", text: "整块", status: "review" }] })[1], "1. note0002  已完成", "one of before in review: 已完成");
  // Those not placed (W7): a lost one says so in place of its blocks, an ambiguous one after them; both kept.
  const unplacedLines = noteLines("demo", { title: "demo", items: [{ id: "lost0001", where: [], blocks: ["paraaaaa"], whole: false, quote: "旧的话", text: "x", done: false, state: "lost" }, { id: "twic0001", where: ["小节"], blocks: ["paraaaaa"], whole: false, quote: "同样的话", text: "y", done: false, state: "ambiguous", count: 3 }] });
  assert.ok(unplacedLines.includes("   找不到原来的位置：这段原文已经改过或删掉，批注还留着，用户会在 Gallery 里重新指定或删掉") && unplacedLines.includes("   原文：「旧的话」"), unplacedLines.join("\n"));
  assert.ok(!unplacedLines.slice(1, unplacedLines.indexOf("2. twic0001")).some((line) => line.includes("块 paraaaaa")), "lost: no block said");
  assert.ok(unplacedLines.includes("   块 paraaaaa；位置：小节") && unplacedLines.includes("   有几处分不清：文档里有 3 处一样的字，分不清是哪一处，用户会在 Gallery 里指定"), unplacedLines.join("\n"));
  const unplacedEnglish = noteLines("demo", { title: "demo", items: [{ id: "lost0001", where: [], blocks: [], whole: false, quote: "q", text: "x", done: false, state: "lost" }, { id: "twic0001", where: [], blocks: [], whole: false, quote: "q", text: "y", done: false, state: "ambiguous", count: 2 }] }, "en");
  assert.ok(unplacedEnglish.includes("   no longer finds where it was: its words were rewritten or deleted; it stays, for the user to place again or delete in Gallery") && unplacedEnglish.includes("   cannot tell which: the document has its words in 2 places alike; the user picks one in Gallery"), unplacedEnglish.join("\n"));
  // In English on a system of another language (MF-16c: the file language, GALLERY_LANGUAGE=en here), the same lines' labels.
  const english = noteLines("demo", { title: "Sample", items: [{ id: "note0001", where: ["Layout"], blocks: ["paraaaaa"], whole: false, quote: "readers can", text: "add a line\nand another", done: false }, { id: "note0002", where: [], blocks: [], whole: true, quote: "", text: "whole", done: true }] }, "en");
  assert.equal(english[0], "demo (Sample) has 2 annotations, 1 of them done:");
  assert.ok(english.includes("1. note0001") && english.includes("2. note0002  done"), english.join("\n"));
  assert.ok(english.includes("   blocks paraaaaa; under: Layout"), english.join("\n"));
  assert.ok(english.includes("   quote: (whole blocks, no words)") && english.includes("   quote: “readers can”"), english.join("\n"));
  assert.ok(english.includes("   suggestion: add a line\n   and another"), "a suggestion of two lines stays under its number");
  assert.ok(english.at(-1).startsWith("提示：") && english.at(-1).includes("gallery notes done demo"));
  assert.ok(!/[一-鿿]/.test(english.join("\n").replace(/note\d+/g, "").replace(/^提示：/gm, "")), `no Chinese label left but the 提示： mark: ${english.join("\n")}`);
  assert.deepEqual(noteLines("demo", { title: "demo", items: [] }, "en"), ["demo has no annotations."]);
  process.env.GALLERY_LANGUAGE = "en";
  assert.deepEqual(noteLines("demo", { title: "demo", items: [] }), ["demo has no annotations."], "the file language by default: GALLERY_LANGUAGE's");
  process.env.GALLERY_LANGUAGE = "zh";
  assert.deepEqual(noteLines("demo", { title: "demo", items: [] }), ["demo没有批注。"]);
  await fs.rm(root, { recursive: true, force: true });
}

// ---------- against a real server, and without ----------
const bin = path.join(projectRoot, "src", "cli", "bin.mjs");
const [low, high] = (/^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "") ?? [0, 4200, 4260]).slice(1).map(Number);
async function freePort() {
  for (let port = high; port >= low; port--) if (await portIsFree(port)) return port;
  throw new Error(`No free port in ${low}-${high}`);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const json = (result) => JSON.parse(result.stdout);

// A Gallery document that is one .html in
// 我的文档, named by its path (the commands run in 我的文档: said as 周报.html), its 批注 in the data folder
// (documents/<file id>/annotations.json: its folder's runtime's, src/server/folder-runtime.mjs), the tab's report naming it
// ~fp-<folder id>/<file id>; its data folder, asset folder, 我的文档 and recycle bin the test's own.
{
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "status-notes-files-"));
  const home = path.join(root, "我的文档");
  const data = path.join(root, "data");
  const assets = path.join(root, "assets");
  const label = "周报.html";
  const htmlFile = path.join(home, label);
  const started = new Set();
  const childEnv = { ...process.env, GALLERY_DATA_DIR: data, GALLERY_DEFAULT_WORKSPACE: home, GALLERY_ASSETS_DIR: assets, GALLERY_SYSTEM_TRASH: path.join(root, "trash"), GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh" };
  const gallery = async (args, env = {}) => {
    try {
      const { stdout, stderr } = await run(process.execPath, [bin, ...args], { cwd: home, env: { ...childEnv, ...env } });
      return { code: 0, stdout, stderr };
    } catch (error) {
      if (typeof error.code !== "number") throw error;
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  };
  const announced = async () => JSON.parse(await fs.readFile(path.join(data, "server.json"), "utf8").catch(() => "null"));
  try {
    await fs.mkdir(home, { recursive: true });
    // No server: one sentence, exit 0; nothing started by asking. A word that names no file: exit 2.
    let result = await gallery(["status"]);
    assert.deepEqual([result.code, result.stdout.trim()], [0, "Gallery 没在运行，浏览器里没有打开的文档。"], result.stderr);
    result = await gallery(["status", "--json"]);
    assert.deepEqual([result.code, json(result)], [0, { running: false, open: [] }]);
    assert.equal(await announced(), null, "asking started no server");
    result = await gallery(["status", "weekly"]);
    assert.equal(result.code, 2, "status takes a file, and weekly names none");
    assert.match(result.stderr, /weekly names no file Gallery shows/);
    result = await gallery(["status", "--bogus"]);
    assert.equal(result.code, 2);

    // 我的文档 registered as a command's first start registers it (gallery list: src/server/default-folder.mjs
    // ensureDefaultFolder; a command naming a file alone registers none, the file then opened by itself).
    result = await gallery(["list"]);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    // The document, before any server, each block on a line of its own (gallery status says a selection by the file's lines).
    const body = BODY.replace(/(<(?:h2|p) )/g, "\n    $1");
    await fs.writeFile(htmlFile, (await galleryStarter({ title: "周报", lang: "zh-CN", language: "zh" })).replace(/(<\/header>)[\s\S]*?(\s*<\/main>)/, `$1${body}$2`));
    const lineOf = async (id) => (await fs.readFile(htmlFile, "utf8")).split("\n").findIndex((line) => line.includes(`data-block-id="${id}"`)) + 1;
    // Its 批注, none yet: the command takes the file in (我的文档's registry), which says its file id.
    result = await gallery(["notes", label, "--json"]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(json(result), { document: label, title: "周报", file: path.resolve(htmlFile), notes: [] });
    const fileId = await (async () => {
      for (const folder of await fs.readdir(path.join(data, "folders"))) {
        const files = JSON.parse(await fs.readFile(path.join(data, "folders", folder, "files.json"), "utf8").catch(() => "{}")).files ?? {};
        const found = Object.entries(files).find(([, record]) => record.relativePath === label);
        if (found) return found[0];
      }
      return null;
    })();
    assert.match(fileId ?? "", /^[a-z2-7]{26}$/, "registered in 我的文档's registry");
    const notesFile = path.join(data, "documents", fileId, "annotations.json");
    const items = ["note0001", "note0002", "note0003"].map((id) => cleanItem({ id, text: `建议 ${id}`, anchor: anchorOf(id) }));
    const putNotes = async () => {
      await fs.mkdir(path.dirname(notesFile), { recursive: true });
      await fs.writeFile(notesFile, `${JSON.stringify({ v: 1, items }, null, 2)}\n`);
    };
    await putNotes();
    const written = () => fs.readFile(notesFile, "utf8").then((text) => JSON.parse(text).items, () => null);

    result = await gallery(["notes", label, "--json"]);
    assert.equal(result.code, 0, result.stderr);
    const listed = json(result);
    assert.deepEqual([listed.document, listed.title, listed.file, listed.notes.map((entry) => [entry.id, entry.blocks.join(), entry.status, entry.text])], [
      label, "周报", path.resolve(htmlFile), [["note0001", "paraaaaa", "open", "建议 note0001"], ["note0002", "parbbbbb", "open", "建议 note0002"], ["note0003", "parccccc", "open", "建议 note0003"]]]);
    assert.deepEqual(Object.keys(listed.notes[0]).sort(), ["blocks", "created", "id", "place", "quote", "status", "text", "updated", "where", "whole"], "W7: status in place of done");
    assert.deepEqual(listed.notes.map((entry) => entry.place), ["found", "found", "found"], "each found where it was (W7: lost, ambiguous otherwise, with count)");
    assert.deepEqual(listed.notes[0].where, ["页面结构"], "where it is, from the document");
    result = await gallery(["notes", label]);
    assert.match(result.stdout, /^周报\.html（周报）有 3 条未处理的批注：\n1\. note0001\n/);
    assert.match(result.stdout, /建议：建议 note0002/);
    assert.ok(result.stdout.trimEnd().split("\n").at(-1).startsWith(`提示：改完一条就运行 gallery notes done ${label}`));

    // By itself (the light mount of the one file): done (W7; 已完成 at once since 2026-12-16, the document kept among its
    // versions), undone, removal, each refused whole for an id that is not there.
    result = await gallery(["notes", "done", label, "note0002", "note0002"]);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /^已把 1 条批注标为已完成：note0002\n提示：页面上它们在「已完成」里/);
    assert.match(result.stdout, /提示：Gallery 没在运行，这次直接写了 annotations\.json/);
    assert.deepEqual((await written()).map((item) => item.status), ["open", "resolved", "open"]);
    assert.match((await written())[1].reviewVersion ?? "", /^[a-f0-9]{16}$/, "the document's version as it was said done");
    const kept = await fs.readdir(path.join(data, "documents", fileId, "history")).catch(() => []);
    const saidAt = (await written())[1].reviewVersion;
    assert.ok(kept.some((name) => name.endsWith(`-${saidAt}.html`)), `that version kept among its versions: ${kept.join(", ")}`);
    result = await gallery(["notes", label, "--json", "--all"]);
    assert.deepEqual(json(result).notes.map((entry) => entry.status), ["open", "resolved", "open"]);
    assert.deepEqual([typeof json(result).notes[1].reviewAt, typeof json(result).notes[1].resolvedAt], ["string", "string"]);
    assert.deepEqual(json(await gallery(["notes", label, "--json"])).hidden, { resolved: 1 }, "the open ones listed, the others counted");
    result = await gallery(["notes", "done", label, "note0001", "nobody01"]);
    assert.deepEqual([result.code, result.stderr.trim()], [1, `没有这些批注：nobody01（gallery notes ${label} 列出它们的 id）。什么也没改。`]);
    assert.equal((await written()).filter((item) => item.status === "resolved").length, 1, "nothing changed");
    result = await gallery(["notes", "done", label, "note0002", "--undo"]);
    assert.match(result.stdout, /^已把 1 条批注放回未处理：note0002/);
    assert.equal((await written()).some((item) => item.status !== "open"), false);
    // Done: 已完成, so 删除已完成 takes them; one of before in review (待你确认) and one of 0.4's done read so too.
    await gallery(["notes", "done", label, "note0002"]);
    await fs.writeFile(notesFile, `${JSON.stringify({ v: 1, items: (await written()).map((item) => (item.id === "note0002" ? { ...item, status: undefined, reviewAt: undefined, reviewVersion: undefined, resolvedAt: undefined, done: true } : item.id === "note0003" ? { ...item, status: "review", reviewAt: "2026-12-01T00:00:00.000Z" } : item)) }, null, 2)}\n`);
    assert.deepEqual(json(await gallery(["notes", label, "--json", "--all"])).notes.map((entry) => entry.status), ["open", "resolved", "resolved"], "0.4's done and 待你确认 of before: 已完成");
    result = await gallery(["notes", "remove", label, "--done"]);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /^已删除 周报\.html 的 2 条批注：\n  note0002  建议 note0002\n  note0003  建议 note0003\n/);
    assert.match(result.stdout, /没有页面开着，也就没有地方撤销/);
    assert.deepEqual((await written()).map((item) => item.id), ["note0001"]);
    result = await gallery(["notes", "remove", label, "--done"]);
    assert.deepEqual([result.code, result.stdout.trim()], [0, `${label} 没有已完成的批注，什么也没删。`]);
    result = await gallery(["notes", "remove", label, "nobody01"]);
    assert.equal(result.code, 1);
    result = await gallery(["notes", "remove", label, "--all", "--json"]);
    assert.deepEqual(json(result), { document: label, removed: [{ id: "note0001", text: "建议 note0001", quote: QUOTES.note0001, status: "open" }] });
    assert.equal(await written(), null, "all gone: no file");
    result = await gallery(["notes", label]);
    assert.deepEqual([result.code, result.stdout.trim()], [0, `${label}（周报）没有批注。`]);
    // The mistakes of a command line: exit 2.
    for (const args of [["notes"], ["notes", label, "note0001"], ["notes", "done", label], ["notes", "remove", label], ["notes", "remove", label, "note0001", "--all"], ["notes", "remove", label, "--done", "--all"], ["notes", "done", label, "note0001", "--all"], ["notes", "remove", label, "--undo"], ["notes", label, "--bogus"]]) {
      result = await gallery(args);
      assert.equal(result.code, 2, `${args.join(" ")}: ${result.stdout}${result.stderr}`);
    }
    // A file that is not there, and a slug (0.5.0: documents are named by their paths): exit 1, said.
    result = await gallery(["notes", "没有.html"]);
    assert.equal(result.code, 1, "a document that is not there");
    assert.match(result.stderr, /没有这个文件/);
    result = await gallery(["notes", "weekly"]);
    assert.equal(result.code, 1, "a slug");
    assert.match(result.stderr, /^问题：weekly：0\.5\.0 起文档用文件的路径指明/);

    // A server: the same, through it. The routes check Host, Origin and the token; the tab's report is kept and told.
    await putNotes();
    result = await gallery(["open", label, "--no-browser"], { GALLERY_PORT: String(await freePort()) });
    assert.equal(result.code, 0, result.stdout + result.stderr);
    const live = await announced();
    started.add(live.pid);
    const folderEntry = /#(~fp-[a-z2-7]{26})\//.exec(result.stdout)?.[1];
    assert.ok(folderEntry && result.stdout.includes(`/generated/${fileId}.html`), `its address names its folder and its file id: ${result.stdout}`);
    const entry = `${folderEntry}/${fileId}`;
    const base = `http://127.0.0.1:${live.port}`;
    const post = (route, payload, headers = {}) => fetch(`${base}${route}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: base, "X-Gallery-Token": live.token, ...headers }, body: JSON.stringify(payload) });
    const tab = { tab: "tabone01", entry, kind: "document", title: "周报", visible: true, focused: true, touched: true, flags: { editing: true }, notes: 3, caret: { block: "paraaaaa", text: "读者可以在右上角切换成全宽。" }, selection: null };
    assert.equal((await fetch(`${base}/__gallery/workspace/status`)).status, 403, "a read without the token");
    assert.equal((await fetch(`${base}/__gallery/workspace/status`, { headers: { "X-Gallery-Token": "wrong" } })).status, 403);
    assert.equal((await post("/__gallery/workspace/presence", tab, { "X-Gallery-Token": "wrong" })).status, 403, "a report without the token");
    assert.equal((await post("/__gallery/workspace/presence", tab, { Origin: "http://evil.example" })).status, 403, "a report from another origin");
    assert.equal((await post("/__gallery/workspace/presence", { ...tab, tab: "no way" })).status, 400, "a report that is none");
    assert.deepEqual(json(await gallery(["status", "--json"])).open, [], "refused reports kept nothing");
    assert.equal((await post("/__gallery/workspace/presence", tab)).status, 200);
    const long = "选".repeat(300);
    assert.equal((await post("/__gallery/workspace/presence", { ...tab, tab: "tabtwo02", touched: true, flags: { editing: true, pending: true }, caret: null, selection: { kind: "text", blocks: ["paraaaaa", "parbbbbb"], text: long, length: 300 } })).status, 200);
    result = await gallery(["status", "--json"]);
    assert.equal(result.code, 0, result.stderr);
    const status = json(result);
    assert.deepEqual([status.running, status.port, status.open.map((open) => open.tab)], [true, live.port, ["tabtwo02", "tabone01"]], "the tab used last first");
    assert.deepEqual(status.last, status.open[0]);
    const [last, first] = status.open;
    assert.deepEqual([last.slug, last.kind, last.title, last.file, last.workspace, last.save, last.visible, last.focused, last.notes, last.conflicts], [entry, "document", "周报", path.resolve(htmlFile), path.resolve(home), "pending", true, true, 3, 0]);
    assert.deepEqual([last.selection.kind, last.selection.blocks, last.selection.text.length, last.selection.truncated, last.selection.length, last.caret], ["text", ["paraaaaa", "parbbbbb"], WORDS_MOST, true, 300, null], "the selection, cut");
    assert.deepEqual([first.save, first.caret], ["saved", { block: "paraaaaa", text: "读者可以在右上角切换成全宽。" }]);
    assert.equal(typeof last.idle, "number");
    // The selection's and the caret's blocks said by the file's lines (src/cli/status.mjs markdownPlaces: a Gallery document's
    // blocks found in it by their data-block-id).
    const [a, b] = [await lineOf("paraaaaa"), await lineOf("parbbbbb")];
    assert.ok(a > 0 && b === a + 1, "two blocks on lines that touch");
    assert.deepEqual([last.markdown?.path, last.markdown?.selection, last.markdown?.missing], [label, [{ line: a, endLine: b }], []], "the selection's lines in the file");
    assert.deepEqual(first.markdown?.caret, { line: a, endLine: a }, "the caret's line");
    result = await gallery(["status"]);
    assert.match(result.stdout, new RegExp(`^Gallery 在运行（端口 ${live.port}），浏览器里开着 2 个文档或页面`));
    assert.ok(result.stdout.includes(`\n问题：${entry} 有修改还没保存：先让用户处理`), result.stdout);
    assert.ok(result.stdout.includes(`\n   选中：「${"选".repeat(WORDS_MOST)}」…（${label}:${a}-${b}）\n`), result.stdout);
    assert.ok(result.stdout.includes(`\n提示：用户说「这一段」「这里」「这篇」，指的多半是第一个：选中的字所在的块，没有选中就是光标所在的块，在 ${path.resolve(htmlFile)} 的第 ${a}-${b} 行`), result.stdout);
    result = await gallery(["status", label]);
    assert.ok(result.code === 0 && result.stdout.includes("浏览器里开着 2 个文档或页面"), `gallery status <file>: its own tabs: ${result.stdout}${result.stderr}`);
    // A tab that closes says so; a custom page is a page, its file the asset folder's.
    assert.equal((await post("/__gallery/workspace/presence", { tab: "tabtwo02", gone: true })).status, 200);
    assert.equal((await post("/__gallery/workspace/presence", { ...tab, tab: "tabpage1", entry: "@home", kind: "page", title: "首页", flags: {}, notes: 0, caret: null })).status, 200);
    const pages = json(await gallery(["status", "--json"]));
    assert.deepEqual(pages.open.map((open) => [open.tab, open.kind, open.slug]), [["tabpage1", "page", "home"], ["tabone01", "document", entry]]);
    assert.equal(pages.open[0].file, path.resolve(assets, "pages", "home", "page.html"), "a page's file");
    result = await gallery(["status", label]);
    assert.ok(!result.stdout.includes("首页"), "gallery status <file>: not the page");
    for (const tabName of ["tabone01", "tabpage1"]) await post("/__gallery/workspace/presence", { tab: tabName, gone: true });
    assert.deepEqual(json(await gallery(["status", "--json"])).open, []);

    // gallery notes through the server (its folder's runtime: the base ~fp-<folder id>): written by the edit service, so the page
    // hears it; a removal by a command is offered back.
    const notesRoute = `/${folderEntry}/__gallery/edit/annotations`;
    const edit = async (query) => (await fetch(`${base}${notesRoute}?slug=${fileId}${query}`, { headers: { "X-Gallery-Token": live.token } })).json();
    result = await gallery(["notes", "done", label, "note0001", "note0003"]);
    assert.equal(result.code, 0, result.stderr);
    assert.ok(!result.stdout.includes("没在运行"), "through the server");
    let answer = await edit("");
    assert.deepEqual(answer.items.map((item) => [item.id, item.status]), [["note0001", "resolved"], ["note0002", "open"], ["note0003", "resolved"]]);
    assert.deepEqual(json(await gallery(["notes", label, "--json", "--all"])).notes.map((note) => note.status), ["resolved", "open", "resolved"]);
    assert.equal((await edit("&as=copy")).items.length, 1, "复制批注 leaves the done ones out");
    assert.equal((await edit("&as=notes")).items.length, 3);
    // What was 待你确认's 对比 (W7; the route stays, no page asks it since 2026-12-16): the document did not change since the notes were made.
    const review = await edit("&as=review&id=note0001");
    assert.deepEqual([review.ok, review.status, review.near, Array.isArray(review.rows)], [true, "resolved", false, true], JSON.stringify(review));
    assert.equal((await post(notesRoute, { slug: fileId, resolve: ["note0001", "note0003"] })).status, 200, "the reader's 标为已完成 (already so: as it was)");
    result = await gallery(["notes", "remove", label, "--done"]);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /^已删除 周报\.html 的 2 条批注：/);
    assert.match(result.stdout, /页面开着时，用户会看到「已删除 N 条批注」和「撤销」/);
    answer = await edit("");
    assert.deepEqual(answer.items.map((item) => item.id), ["note0002"]);
    assert.deepEqual(answer.commandRemoved.items.map((item) => item.id), ["note0001", "note0003"], "offered to a page that reads it");
    assert.equal((await post(notesRoute, { slug: fileId, restore: answer.commandRemoved.items })).status, 200, "撤销");
    assert.deepEqual((await edit("")).items.map((item) => item.id), ["note0001", "note0002", "note0003"]);
    result = await gallery(["notes", "remove", label, "note0002"]);
    assert.deepEqual((await written()).map((item) => item.id), ["note0001", "note0003"]);
    result = await gallery(["notes", "remove", label, "--all"]);
    assert.match(result.stdout, /^已删除 周报\.html 的 2 条批注：/);
    assert.equal(await written(), null);
    assert.equal((await gallery(["stop"])).code, 0);
    started.delete(live.pid);
  } finally {
    for (const pid of started) {
      try {
        process.kill(pid);
      } catch {}
    }
    await sleep(300);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

console.log("Checked gallery status and gallery notes: a tab's report (its shape, 200 characters of selected words, 20 blocks, ids and counts cleaned, the save state as one word), the server's memory of the tabs (the one used last first, a heartbeat not use, a closed tab and one that stopped reporting gone), the lines the command prints (a 问题： line for a document not saved, the caret's and the selection's blocks), the routes' checks (Host, Origin, the token) and the answer with a server and without; 批注 where each stands (W7: 0.4's done read as resolved, done to review with the document's version kept, undone, the reader's resolve and reopen with what they add, copied after the note), removed by ids, the resolved ones and all, an unknown id refusing the whole request, a removal by a command offered back and put back, a rewritten suggestion open again, 复制批注 taking the open ones (one by its id whatever its status), 对比 through the route, a store that never checks leaving the file as it is, and the command through the server and by itself.");
