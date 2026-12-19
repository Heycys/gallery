import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { PUT_MANY_MOST, systemTrash } from "../../src/server/system-trash.mjs";
import { dataDirectory } from "../../src/shared/gallery-paths.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// trash-many (docs/folders.md "The lifecycle", Many deleted at once; "Batch operations"): a batch's 移到回收站 given to the bin a
// block of PUT_MANY_MOST at a time (the lifecycle's removeMany: one hold a block; on Windows one PowerShell a block, the bin's
// putMany), each item answered by itself: in the bin (its 撤销), not taken (its own question, bound to it), an answer that does not
// say what the bin did (UNSURE: asked only while the item is as it was, else `unsure`), stopped between two blocks (the one being
// put never cut short). And the review of loose-files' low: a plain page (web-html) whose <img> or <a> leads to what moves or is
// deleted in its column is counted where the others are (a move's question, a delete's 受影响的引用), never written (said in
// `missed`). Every bin here a folder of the test's, the system's own never touched.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-trash-many-")));
const quiet = { warn() {}, info() {}, error() {} };
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const exists = (target) => fs.lstat(target).then(() => true, () => false);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The test's bin: a folder bin, with a putMany as Windows' answers it (every answer of a block once the block is done), counting
// the blocks it is given; `answer(target)` (a promise of an answer, or null: the folder bin's own) what it says of one instead.
const inner = systemTrash({ env: { GALLERY_SYSTEM_TRASH: path.join(temporary, "bin") } });
assert.equal(inner.kind, "folder", "never the system's own bin");
const blocks = [];
const bin = {
  kind: "test", delay: 0, answer: null,
  available: (target) => inner.available(target),
  put: (target) => inner.put(target),
  async putMany(targets, { cancelled = () => false, each = async () => {} } = {}) {
    if (cancelled()) return targets.map(() => ({ ok: false, cancelled: true }));
    blocks.push(targets.length);
    if (this.delay) await sleep(this.delay);
    const answers = [];
    for (const target of targets) answers.push((await this.answer?.(target)) ?? (await inner.put(target)));
    for (let at = 0; at < targets.length; at++) await each(at, answers[at]);
    return answers;
  },
  restore: (handle, to) => inner.restore(handle, to),
};
const data = dataDirectory();
const states = createDocumentStates({ data });
const lifecycle = createDocumentLifecycle({ files: sharedFileRegistry({ data, states, logger: quiet }), states, logger: quiet, trash: bin });

const root = path.join(temporary, "notes");
const state = path.join(temporary, "state");
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
const PICTURES = Array.from({ length: 20 }, (_, at) => `pics/图${String(at + 1).padStart(2, "0")}.png`);
const PAGE = `<!doctype html>\n<html><head><meta charset="utf-8"><title>页</title><script>document.title = "页";</script></head>\n<body><p><img src='../pics/图02.png' alt="x"> <a href="../a.md">A</a></p></body></html>\n`;
const texts = {
  "a.md": "# A\n\n![](pics/图01.png)\n",
  "web/page.html": PAGE,
  "moved/keep.md": "# Keep\n",
};
for (const [file, text] of Object.entries(texts)) await write(path.join(root, ...file.split("/")), text);
for (const file of PICTURES) await write(path.join(root, ...file.split("/")), PNG);

const TOKEN = "d".repeat(32);
const runtime = createFolderRuntime({ id: "fp-ddd444", root, state, watch: false, token: TOKEN, logger: quiet, lifecycle });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
const get = (route) => fetch(`${origin}${route}`).then(async (response) => ({ status: response.status, body: await response.json() }));
const at = (relative) => path.join(root, ...relative.split("/"));
const there = (relative) => exists(at(relative));
const read = (relative) => fs.readFile(at(relative), "utf8");
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const planOf = (op, items, to) => post("/__gallery/folder/batch-plan", { op, items, ...(to !== undefined ? { to } : {}) });
const runOf = (body) => post("/__gallery/folder/batch-run", body);
const undoOf = (body) => post("/__gallery/folder/batch-undo", body);
const byKey = (list) => Object.fromEntries(list.map((each) => [each.key, each]));
const failed = [];
async function check(name, run) {
  try {
    await run();
    console.log(`  ${name}: ok`);
  } catch (error) {
    failed.push(name);
    console.log(`  ${name}: FAILED\n    ${String(error.stack ?? error).split("\n").slice(0, 8).join("\n    ")}`);
  }
}
async function allThere() {
  for (const file of [...PICTURES, ...Object.keys(texts)]) assert.ok(await there(file), `${file} there`);
}

try {
  const A = idOf("a.md");
  const WEB = idOf("web/page.html");
  assert.ok(A && WEB, "the documents known");
  assert.equal(runtime.store().recordOf(WEB).format, "web-html", "a plain page");
  assert.equal(PUT_MANY_MOST, 16);

  await check("per-item limits, mixed destinations and undo", async () => {
    const files = ["exact.bin", "above.bin"];
    for (const [i, file] of files.entries()) {
      await write(at(file), "");
      await fs.truncate(at(file), 10 * 1024 * 1024 + i);
    }
    const plan = await planOf("trash", files.map(file => ({ file })));
    const done = await runOf({ batch: plan.body.batch, limitMB: 10 });
    const result = Object.fromEntries(done.body.results.map(item => [item.from, item.where]));
    assert.deepEqual(result, { "exact.bin": "gallery", "above.bin": "system" });
    assert.deepEqual(blocks, [1], "only the oversized file was sent to the system");
    const back = await undoOf({ batch: plan.body.batch });
    assert.deepEqual(back.body.results.map(item => item.state), ["undone", "undone"]);
    for (const [i, file] of files.entries()) assert.equal((await fs.stat(at(file))).size, 10 * 1024 * 1024 + i);
  });

  // ---- a batch of 20 into the bin: two blocks (16, 4), each item its own result, the whole put back ----
  await check("blocks of 16", async () => {
    blocks.length = 0;
    const plan = await planOf("trash", PICTURES.map((file) => ({ file })));
    assert.equal(plan.status, 200, JSON.stringify(plan.body));
    const done = await runOf({ batch: plan.body.batch });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual(blocks, [16, 4], "⌈20/16⌉ blocks given to the bin");
    assert.ok(done.body.results.every((each) => each.state === "done" && each.where === "system" && each.undo), JSON.stringify(done.body.results));
    for (const file of PICTURES) assert.equal(await there(file), false, `${file} in the bin`);
    const progress = await get(`/__gallery/folder/batch?id=${plan.body.batch}`);
    assert.deepEqual([progress.body.total, progress.body.done], [20, 20]);
    const back = await undoOf({ batch: plan.body.batch });
    assert.deepEqual([back.body.results.length, back.body.results.every((each) => each.state === "undone"), back.body.undo], [20, true, false], JSON.stringify(back.body));
    await allThere();
  });

  // ---- each answered by itself within one block: taken, not taken (asked), an answer that says nothing of an item as it was
  // (asked), and of one no longer as it was (unsure, nothing more done) ----
  await check("each item answered by itself", async () => {
    blocks.length = 0;
    const away = path.join(temporary, "away.png");
    bin.answer = async (target) => {
      const name = path.basename(target);
      if (name === "图03.png") return { ok: false, reason: "shell" };
      if (name === "图04.png") {
        await fs.rename(target, away); // part of it in the bin after all
        return { ok: false, reason: "put", message: "a shell's error" };
      }
      if (name === "图05.png") return { ok: false, reason: "network" };
      return null;
    };
    const plan = await planOf("trash", ["pics/图03.png", "pics/图04.png", "pics/图05.png", "pics/图06.png"].map((file) => ({ file })));
    const done = await runOf({ batch: plan.body.batch });
    bin.answer = null;
    assert.deepEqual(blocks, [4], "one block");
    const by = byKey(done.body.results);
    assert.deepEqual([by["file:pics/图03.png"].state, by["file:pics/图03.png"].reason, by["file:pics/图03.png"].bin], ["failed", "bin", "shell"], "said nothing, the item as it was: asked");
    assert.deepEqual([by["file:pics/图04.png"].state, by["file:pics/图04.png"].reason], ["failed", "unsure"], "said nothing, the item not as it was: unsure");
    assert.deepEqual([by["file:pics/图05.png"].state, by["file:pics/图05.png"].bin], ["failed", "network"]);
    assert.deepEqual([by["file:pics/图06.png"].state, by["file:pics/图06.png"].where], ["done", "system"]);
    assert.deepEqual(done.body.binAsk.map((each) => each.key).sort(), ["file:pics/图03.png", "file:pics/图05.png"]);
    assert.ok(await there("pics/图03.png") && await there("pics/图05.png"), "asked: nothing done");
    // Each question its own: into Gallery's trash by it, the others' never.
    const [first, second] = done.body.binAsk;
    const swapped = await runOf({ batch: plan.body.batch, gallery: true, only: [first.key, second.key], confirms: { [first.key]: second.confirm, [second.key]: first.confirm } });
    assert.deepEqual(swapped.body.results.filter((each) => each.key === first.key || each.key === second.key).map((each) => each.reason), ["confirm", "confirm"], JSON.stringify(swapped.body));
    const gallery = await runOf({ batch: plan.body.batch, gallery: true, only: [first.key, second.key], confirms: { [first.key]: first.confirm, [second.key]: second.confirm } });
    const into = byKey(gallery.body.results);
    assert.deepEqual([into[first.key].where, into[second.key].where], ["gallery", "gallery"], JSON.stringify(gallery.body));
    const back = await undoOf({ batch: plan.body.batch });
    assert.ok(back.body.results.every((each) => each.state === "undone"), JSON.stringify(back.body));
    await fs.rename(away, at("pics/图04.png"));
    await allThere();
  });

  // ---- stopped while a block is in the bin: that block finished (never cut short), the next one never given ----
  await check("stopped between blocks", async () => {
    blocks.length = 0;
    bin.delay = 500;
    const plan = await planOf("trash", PICTURES.map((file) => ({ file })));
    const running = runOf({ batch: plan.body.batch });
    for (let tries = 0; tries < 100 && !blocks.length; tries++) await sleep(20);
    assert.equal((await post("/__gallery/folder/batch-cancel", { batch: plan.body.batch })).body.running, true);
    const stopped = await running;
    bin.delay = 0;
    assert.deepEqual(blocks, [16], "the second block never given to the bin");
    const states2 = stopped.body.results.map((each) => each.state);
    assert.deepEqual([states2.filter((each) => each === "done").length, states2.filter((each) => each === "cancelled").length], [16, 4], JSON.stringify(states2));
    for (const [index, file] of PICTURES.entries()) assert.equal(await there(file), index >= 16, `${file} as its state says`);
    const back = await undoOf({ batch: plan.body.batch });
    assert.deepEqual(back.body.results.map((each) => each.state), Array(16).fill("undone"), JSON.stringify(back.body));
    await allThere();
  });

  // ---- a bin with no putMany (one item at a time): stopped between two items ----
  await check("one at a time where the bin has no putMany", async () => {
    const putMany = bin.putMany;
    delete bin.putMany;
    const put = bin.put;
    let puts = 0;
    bin.put = async (target) => {
      puts++;
      await sleep(150);
      return inner.put(target);
    };
    try {
      const plan = await planOf("trash", PICTURES.slice(0, 4).map((file) => ({ file })));
      const running = runOf({ batch: plan.body.batch });
      for (let tries = 0; tries < 100; tries++) {
        const now = await get(`/__gallery/folder/batch?id=${plan.body.batch}`);
        if (now.body.running && now.body.done >= 1) break;
        await sleep(20);
      }
      await post("/__gallery/folder/batch-cancel", { batch: plan.body.batch });
      const stopped = await running;
      const states2 = stopped.body.results.map((each) => each.state);
      assert.ok(states2[0] === "done" && states2.at(-1) === "cancelled" && puts < 4, `done, then cancelled: ${states2} (${puts} put)`);
      await undoOf({ batch: plan.body.batch });
    } finally {
      bin.putMany = putMany;
      bin.put = put;
    }
    await allThere();
  });

  // ---- the review of loose-files: a plain page that shows a picture (and links a note) counted, never written ----
  await check("a plain page counted, never written", async () => {
    // A picture it shows moved: asked (the page named), moved on `update`, the page never written (said in `missed`).
    const moving = await planOf("move", [{ file: "pics/图02.png" }], "moved");
    assert.equal(moving.status, 200, JSON.stringify(moving.body));
    assert.deepEqual([moving.body.ask, moving.body.impact.links.count, moving.body.impact.links.names, moving.body.impact.links.pages], ["links", 1, ["page.html"], 1], JSON.stringify(moving.body));
    const asked = await runOf({ batch: moving.body.batch });
    // batch-ui: the plain pages counted apart (the workbench's question has no 一并更新 when they are all there is).
    assert.deepEqual([asked.body.ask, asked.body.count, asked.body.pages], ["links", 1, 1], JSON.stringify(asked.body));
    const moved = await runOf({ batch: moving.body.batch, links: "update" });
    assert.deepEqual([byKey(moved.body.results)["file:pics/图02.png"].state, moved.body.updated, moved.body.missed], ["done", 0, ["page.html"]], JSON.stringify(moved.body));
    assert.equal(await read("web/page.html"), PAGE, "the page's bytes as they were");
    assert.equal((await undoOf({ batch: moving.body.batch })).status, 200);
    assert.ok(await there("pics/图02.png"));

    // Deleted: what links to it counted (the picture; the note it links).
    const picture = await planOf("trash", [{ file: "pics/图02.png" }]);
    assert.deepEqual([picture.body.impact.links.count, picture.body.impact.links.names], [1, ["page.html"]], JSON.stringify(picture.body.impact));
    const note = await planOf("trash", [{ doc: A }]);
    assert.deepEqual([note.body.impact.links.count, note.body.impact.links.names], [1, ["page.html"]], JSON.stringify(note.body.impact));
    // The page deleted with them, or the folder it is in: of the batch, never counted.
    const withIt = await planOf("trash", [{ file: "pics/图02.png" }, { dir: "web" }]);
    assert.equal(withIt.body.impact.links.count, 0, JSON.stringify(withIt.body.impact));

    // A single delete's 受影响的引用 and a single move's question the same.
    const one = await post("/__gallery/folder/trash", { slug: A });
    assert.equal(one.status, 200, JSON.stringify(one.body));
    assert.deepEqual([one.body.references.links, one.body.references.names], [1, ["page.html"]], JSON.stringify(one.body));
    assert.equal((await post("/__gallery/folder/unrecycle", { undo: one.body.undo })).status, 200);
    const single = await post("/__gallery/folder/move", { slug: A, to: "moved" });
    assert.deepEqual([single.body.ask, single.body.count, single.body.names, single.body.pages], [true, 1, ["page.html"], 1], JSON.stringify(single.body));
    // A rename's question the same; one with no plain page among them has no `pages`.
    const renaming = await post("/__gallery/folder/rename", { slug: A, name: "a2.md" });
    assert.deepEqual([renaming.body.ask, renaming.body.count, renaming.body.pages], [true, 1, 1], JSON.stringify(renaming.body));
    const noPage = await planOf("move", [{ file: "pics/图01.png" }], "moved");
    assert.deepEqual([noPage.body.ask, noPage.body.impact.links.count, noPage.body.impact.links.pages], ["links", 1, undefined], JSON.stringify(noPage.body));
    const singleDone = await post("/__gallery/folder/move", { slug: A, to: "moved", links: "update" });
    assert.deepEqual([singleDone.status, singleDone.body.missed], [200, ["page.html"]], JSON.stringify(singleDone.body));
    assert.equal(await read("web/page.html"), PAGE, "never written");
    assert.equal((await post("/__gallery/folder/unmove", { undo: singleDone.body.undo })).status, 200);
    assert.equal(idOf("a.md"), A);

    // The page that moves itself: nothing asked of it (its own references are left as written, as before).
    const self = await planOf("move", [{ doc: WEB }], "moved");
    assert.equal(self.body.ask, undefined, JSON.stringify(self.body));
    await allThere();
  });

  // ---- r7-trash-fix: within the per-item limit Gallery's trash is tried first; one it cannot keep for a reason of its own
  // storage (here a hard link: moveOut refuses LINKED) goes to the system's bin as one over the limit does, a single delete, a
  // batch's and a page with its subpages' folder; the bin not taking it either, said in the reader's words, never asked;
  // Gallery's trash asked for by the reader (gallery: true) refuses it in the reader's words, never the disk's English ----
  await check("a file Gallery's trash cannot keep goes to the system's bin", async () => {
    const outside = path.join(temporary, "outside");
    await fs.mkdir(outside, { recursive: true });
    await write(at("linked.md"), "# Linked\n");
    await fs.link(at("linked.md"), path.join(outside, "linked.md"));
    await write(at("pg.md"), "# Page\n");
    await fs.link(at("pg.md"), path.join(outside, "pg.md"));
    await write(at("pg/child.md"), "# Child\n");
    await write(at("small.txt"), "small\n");
    assert.equal((await post("/__gallery/folder/refresh", {})).status, 200);
    const LINKED = idOf("linked.md");
    const PG = idOf("pg.md");
    assert.ok(LINKED && PG && idOf("pg/child.md"), "the documents known");
    const entriesNow = async () => (await fs.readdir(path.join(state, "trash")).catch(() => [])).length;
    const kept0 = await entriesNow();

    // A single delete within the limit: in the system's bin, its 撤销 puts it back, the other name never touched.
    blocks.length = 0;
    const one = await post("/__gallery/folder/trash", { slug: LINKED, limitMB: 100 });
    assert.deepEqual([one.status, one.body.where, Boolean(one.body.undo)], [200, "system", true], JSON.stringify(one.body));
    assert.equal(await there("linked.md"), false, "out of the folder");
    assert.equal(await fs.readFile(path.join(outside, "linked.md"), "utf8"), "# Linked\n", "its other name as it was");
    assert.equal(await entriesNow(), kept0, "no entry of Gallery's trash left behind");
    assert.equal((await post("/__gallery/folder/unrecycle", { undo: one.body.undo })).status, 200);
    assert.ok(await there("linked.md"), "撤销: back");
    assert.equal(idOf("linked.md"), LINKED, "with its id");

    // Gallery's trash asked for (the reader's yes): refused in the reader's words.
    const asked = await post("/__gallery/folder/trash", { slug: LINKED, limitMB: 100, gallery: true });
    assert.deepEqual([asked.status, asked.body.reason, asked.body.message], [409, "move", "「linked.md」有不止一个名字（硬链接）或者是一个链接，Gallery 的回收区收不下它"], JSON.stringify(asked.body));
    assert.ok(await there("linked.md"), "nothing done");

    // The bin not taking it either: said, never the question that offers Gallery's trash.
    const put = bin.put;
    bin.put = async (target) => (path.basename(target) === "linked.md" ? { ok: false, reason: "network" } : inner.put(target));
    try {
      const neither = await post("/__gallery/folder/trash", { slug: LINKED, limitMB: 100 });
      assert.deepEqual([neither.status, neither.body.reason, neither.body.message, neither.body.ask], [409, "move", "「linked.md」没有删除：Gallery 的回收区和系统回收站都收不下它", undefined], JSON.stringify(neither.body));
      assert.ok(await there("linked.md"), "nothing done");
    } finally {
      bin.put = put;
    }

    // A batch within the limit: the hard link to the bin with the block's others, the plain file kept in Gallery's trash.
    blocks.length = 0;
    const plan = await planOf("trash", [{ doc: LINKED }, { file: "small.txt" }]);
    const done = await runOf({ batch: plan.body.batch, limitMB: 100 });
    const where = Object.fromEntries(done.body.results.map((each) => [each.from, [each.state, each.where]]));
    assert.deepEqual(where, { "linked.md": ["done", "system"], "small.txt": ["done", "gallery"] }, JSON.stringify(done.body));
    assert.deepEqual(blocks, [1], "the one Gallery could not keep given to the bin");
    assert.equal(done.body.binAsk, undefined);
    assert.deepEqual((await undoOf({ batch: plan.body.batch })).body.results.map((each) => each.state), ["undone", "undone"]);
    assert.ok(await there("linked.md") && await there("small.txt"), "撤销: both back");
    // …and the bin not taking it: failed, said, no question.
    bin.answer = async (target) => (path.basename(target) === "linked.md" ? { ok: false, reason: "network" } : null);
    try {
      const refusedPlan = await planOf("trash", [{ doc: LINKED }]);
      const refusedRun = await runOf({ batch: refusedPlan.body.batch, limitMB: 100 });
      const [result] = refusedRun.body.results;
      assert.deepEqual([result.state, result.reason, result.message, refusedRun.body.binAsk], ["failed", "move", "「linked.md」没有删除：Gallery 的回收区和系统回收站都收不下它", undefined], JSON.stringify(refusedRun.body));
      assert.ok(await there("linked.md"), "nothing done");
    } finally {
      bin.answer = null;
    }

    // A page with its subpages' folder: the folder put back out of Gallery's trash, the two in the system's bin, one 撤销.
    const pair = await post("/__gallery/folder/trash", { slug: PG, limitMB: 100 });
    assert.deepEqual([pair.status, pair.body.where, pair.body.kind, pair.body.dir, Boolean(pair.body.undo)], [200, "system", "folder-page", "pg", true], JSON.stringify(pair.body));
    assert.ok(!(await there("pg.md")) && !(await there("pg/child.md")), "both out of the folder");
    assert.equal(await entriesNow(), kept0, "nothing left in Gallery's trash: its folder put back out of it");
    assert.equal((await post("/__gallery/folder/unrecycle", { undo: pair.body.undo })).status, 200);
    assert.ok(await there("pg.md") && await there("pg/child.md"), "撤销: both back");
    assert.equal(await fs.readFile(path.join(outside, "pg.md"), "utf8"), "# Page\n", "its other name as it was");
  });

  assert.deepEqual(failed, [], `failed: ${failed.join(", ")}`);
} finally {
  server.close();
  await runtime.close();
}

console.log("Checked trash-many: a batch's delete given to the bin a block of 16 at a time (two blocks for 20), each item answered by itself (taken, asked by its own question, UNSURE asked only while the item is as it was, else unsure), stopped between two blocks (the block being put finished), a bin with no putMany one item at a time; and a plain page's <img> and <a> counted in a move's question and a delete's references (single and batch), never written, said in missed, the questions counting them apart (pages); and a hard link within the limit, which Gallery's trash cannot keep, given to the bin (single, batch, a page with its subpages' folder), the bin not taking it either said, never asked.");
