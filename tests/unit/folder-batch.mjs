import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { BATCH_MOST, undoSplices } from "../../src/server/folder-batch.mjs";
import { referencesTo } from "../../src/server/folder-relink.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { systemTrash } from "../../src/server/system-trash.mjs";
import { dataDirectory } from "../../src/shared/gallery-paths.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// batch-core (docs/folders.md "Batch operations"): a column's selection moved or deleted at once by the server
// (src/server/folder-batch.mjs, the lifecycle's moveMany, referencesOfMany and remove with what the plan saw), never the
// workbench looping over the one-item routes: a folder's own items done with it, one link plan for a move (each file written
// once, links between what moves right), names taken and clashing in the batch refused alone, a folder never into itself, the
// whole put back by one 撤销 (byte for byte; in part where one cannot go back, the rest by a 重试), a delete into the bin with
// its impact counted once, the bin's refusals asked and put into Gallery's trash by each item's own question, items changed
// since the plan skipped (a folder that holds more, a document renamed outside), dim folders refused, a batch stopped half
// way (a move's, or one whose rename failed: the ones that stayed have their links to what moved written, never broken).
// Every bin here a folder of the test's (never the system's own).

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-folder-batch-")));
const quiet = { warn() {}, info() {}, error() {} };
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (target) => fs.access(target).then(() => true, () => false);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The pure part: a move's splices put back.
{
  const before = "ab[x](1.md)cd[y](2.md)";
  const after = "ab[x](z/1.md)cd[y](z/2.md)";
  const splices = [{ start: 6, end: 10, after: "z/1.md" }, { start: 17, end: 21, after: "z/2.md" }];
  const back = undoSplices({ before, after, splices });
  let text = after;
  for (const { start, end, after: put } of [...back].sort((a, b) => b.start - a.start)) text = text.slice(0, start) + put + text.slice(end);
  assert.equal(text, before, "a move's own splices the other way");
  assert.deepEqual(undoSplices({ before: "abc", after: "aXc", splices: null }), [{ start: 1, end: 2, after: "b" }], "unknown: the one stretch between");
}

// A bin of the test's whose answers it chooses: a folder bin, or none ("off"), slow when asked to.
const inner = systemTrash({ env: { GALLERY_SYSTEM_TRASH: path.join(temporary, "bin") } });
const bin = {
  kind: "test", mode: "pass", delay: 0,
  async available(target) { return this.mode === "off" ? { ok: false, reason: "off" } : inner.available(target); },
  async put(target) {
    if (this.delay) await sleep(this.delay);
    return this.mode === "off" ? { ok: false, reason: "off" } : inner.put(target);
  },
  restore: (handle, to) => inner.restore(handle, to),
};
const data = dataDirectory();
const states = createDocumentStates({ data });
const lifecycle = createDocumentLifecycle({ files: sharedFileRegistry({ data, states, logger: quiet }), states, logger: quiet, trash: bin });

const root = path.join(temporary, "notes");
const state = path.join(temporary, "state");
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
const files = {
  "甲/a.md": "# A\n\n看 [B](../乙/b.md)，图 ![图](../assets/p.png)。\n",
  "乙/b.md": "# B\n\n回到 [A](../甲/a.md)。\n",
  "c.md": "# C\n\n见 [A](甲/a.md)。\n",
  "丙/a.md": "另一个 A。\n",
  "戊/old.md": "另一个 old。\n",
  "归档/old.md": "旧的。\n",
  "丁/d.md": "# D\n\n见 [E](子/e.md)。\n",
  "丁/子/e.md": "# E\n",
  "己/x.md": "# X\n\n看 [Y](../庚/y.md)。\n",
  "庚/y.md": "# Y\n",
  "node_modules/x/readme.md": "依赖。\n",
};
for (const [file, text] of Object.entries(files)) await write(path.join(root, ...file.split("/")), text);
await write(path.join(root, "assets", "p.png"), PNG);
await write(path.join(root, "丁", "子", "pic.png"), PNG);
await write(path.join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
const TOKEN = "e".repeat(32);
const runtime = createFolderRuntime({ id: "fp-eee555", root, state, watch: false, token: TOKEN, logger: quiet, lifecycle });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
const get = (route) => fetch(`${origin}${route}`).then(async (response) => ({ status: response.status, body: await response.json() }));
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const read = (relative) => fs.readFile(path.join(root, ...relative.split("/")), "utf8");
const there = (relative) => exists(path.join(root, ...relative.split("/")));
const planOf = (op, items, to) => post("/__gallery/folder/batch-plan", { op, items, ...(to !== undefined ? { to } : {}) });
const runOf = (body) => post("/__gallery/folder/batch-run", body);
const undoOf = (body) => post("/__gallery/folder/batch-undo", body);
const versions = async (docId) => (await runtime.edits().historyAction({ slug: docId, action: "versions", all: true }))[1].versions.length;
const byKey = (list) => Object.fromEntries(list.map((each) => [each.key, each]));
async function snapshot() {
  const out = {};
  const walk = async (dir) => {
    for (const entry of await fs.readdir(path.join(root, ...dir.split("/").filter(Boolean)), { withFileTypes: true })) {
      const relative = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(relative);
      else out[relative] = (await fs.readFile(path.join(root, ...relative.split("/")))).toString("base64");
    }
  };
  await walk("");
  return out;
}
// Every link and picture of every Markdown file leads to a file.
async function broken() {
  const docs = runtime.store().list();
  const out = [];
  for (const doc of docs.filter((each) => each.format === "markdown" && !each.path.startsWith("node_modules/"))) {
    for (const reference of referencesTo(await read(doc.path), { from: doc.path, docs, exists: () => false })) {
      if (!(await there(reference.target))) out.push(`${doc.path} → ${reference.written}`);
    }
  }
  return out;
}

try {
  const A = idOf("甲/a.md");
  const B = idOf("乙/b.md");
  const C = idOf("c.md");
  const A2 = idOf("丙/a.md");
  const D = idOf("丁/d.md");
  assert.ok(A && B && C && A2 && D, "the documents known");
  assert.deepEqual(await broken(), [], "nothing broken before");
  const before = await snapshot();

  // ---- refused before anything: an unknown op, nothing chosen, too many, a target the column does not list ----
  assert.equal((await planOf("copy", [{ doc: A }])).body.reason, "op");
  assert.equal((await planOf("move", [], "归档")).body.reason, "items");
  assert.equal((await planOf("move", Array.from({ length: BATCH_MOST + 1 }, (_, at) => ({ dir: `x${at}` })), "归档")).body.reason, "most");
  assert.equal((await planOf("move", [{ doc: A }], "没有")).status, 404);
  assert.equal((await planOf("move", [{ bogus: 1 }], "归档")).body.reason, "items");
  assert.equal((await runOf({ batch: "nope" })).status, 404, "a batch not kept");
  assert.deepEqual((await get("/__gallery/folder/dirs?q=甲")).body.dirs, ["甲"], "移动到…'s list by name");
  assert.ok((await get("/__gallery/folder/dirs")).body.dirs.includes("丁/子"), "every folder the column lists");

  // ---- V5, V13: a folder's own items done with it; dim folders and a version store refused; a file Gallery does not know planned as one (loose-files) ----
  const covered = await planOf("trash", [{ dir: "丁" }, { doc: D }, { dir: "丁/子" }, { dir: ".git" }, { dir: "node_modules" }, { file: "assets/p.png" }]);
  assert.equal(covered.status, 200, JSON.stringify(covered.body));
  const seen = byKey(covered.body.items);
  assert.deepEqual([seen[`doc:${D}`].covered, seen["dir:丁/子"].covered], ["丁", "丁"], "what the folder holds goes with it, said so");
  assert.deepEqual([seen["dir:.git"].reason, seen["dir:node_modules"].reason, seen["file:assets/p.png"].verdict], ["dim", "dim", "ok"]);
  assert.match(seen["dir:.git"].message, /版本库/);
  assert.match(seen["dir:node_modules"].message, /依赖/);
  assert.deepEqual([covered.body.impact.docs, covered.body.impact.dirs, covered.body.impact.files, covered.body.impact.inside, covered.body.impact.refused], [0, 1, 1, 3, 2], JSON.stringify(covered.body.impact));
  assert.equal(seen["dir:丁"].files, 3, "a folder's files counted (d.md, 子/e.md, 子/pic.png)");

  // ---- V6: one link plan: A and B (each linking the other, in two folders) into 归档; C links A: asked first ----
  const versionsBefore = { A: await versions(A), B: await versions(B), C: await versions(C) };
  const moving = await planOf("move", [{ doc: A }, { doc: B }], "归档");
  assert.equal(moving.status, 200, JSON.stringify(moving.body));
  assert.deepEqual([moving.body.ask, moving.body.impact.links.count, moving.body.impact.links.names], ["links", 1, ["c.md"]], JSON.stringify(moving.body));
  const asked = await runOf({ batch: moving.body.batch });
  assert.deepEqual([asked.body.ask, asked.body.count], ["links", 1], "links not said: asked, nothing moved");
  assert.ok(await there("甲/a.md"), "asked: nothing moved");
  const progress = await get(`/__gallery/folder/batch?id=${moving.body.batch}`);
  assert.deepEqual([progress.body.running, progress.body.total], [false, 2]);
  const moved = await runOf({ batch: moving.body.batch, links: "update" });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  const done = byKey(moved.body.results);
  assert.deepEqual([done[`doc:${A}`].state, done[`doc:${A}`].to, done[`doc:${B}`].to, moved.body.undo, moved.body.updated], ["done", "归档/a.md", "归档/b.md", true, 1]);
  assert.equal(await read("归档/a.md"), "# A\n\n看 [B](b.md)，图 ![图](../assets/p.png)。\n", "A's links: to B beside it now, its picture from where it stands");
  assert.equal(await read("归档/b.md"), "# B\n\n回到 [A](a.md)。\n", "B's link to A right at once");
  assert.equal(await read("c.md"), "# C\n\n见 [A](归档/a.md)。\n", "C written again");
  assert.deepEqual([idOf("归档/a.md"), idOf("归档/b.md")], [A, B], "the ids along");
  assert.deepEqual(await broken(), [], "nothing broken after");
  const grown = { A: (await versions(A)) - versionsBefore.A, B: (await versions(B)) - versionsBefore.B, C: (await versions(C)) - versionsBefore.C };
  assert.ok(grown.C >= 1 && grown.A === grown.C && grown.B === grown.C, `each file written once, as many versions as one write: ${JSON.stringify(grown)}`);
  assert.equal((await runOf({ batch: moving.body.batch, links: "update" })).body.reason, "ran", "a batch moved once");

  // ---- V9: the whole put back, byte for byte ----
  const undone = await undoOf({ batch: moving.body.batch });
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.deepEqual(undone.body.results.map((each) => each.state), ["undone", "undone"]);
  assert.deepEqual([undone.body.kept, undone.body.undo], [[], false]);
  assert.deepEqual(await snapshot(), before, "撤销: every file byte for byte as before");
  assert.deepEqual([idOf("甲/a.md"), idOf("乙/b.md")], [A, B]);
  assert.equal((await undoOf({ batch: moving.body.batch })).status, 404, "undone once");

  // ---- V7, V8: names taken and clashing refused alone, a folder never into itself; the rest moved ----
  const mixed = await planOf("move", [{ doc: A }, { doc: A2 }, { doc: idOf("戊/old.md") }, { doc: B }, { dir: "丁" }, { dir: "丁/子" }], "丁/子");
  const verdicts = byKey(mixed.body.items);
  assert.equal(verdicts["dir:丁/子"].covered, "丁");
  assert.equal(verdicts["dir:丁"].reason, "inside", "a folder into what it holds");
  const intoArchive = await planOf("move", [{ doc: A }, { doc: A2 }, { doc: idOf("戊/old.md") }, { doc: B }], "归档");
  const told = byKey(intoArchive.body.items);
  assert.deepEqual([told[`doc:${A}`].reason, told[`doc:${A2}`].reason, told[`doc:${idOf("戊/old.md")}`].reason, told[`doc:${B}`].verdict], ["clash", "clash", "taken", "ok"], JSON.stringify(intoArchive.body.items));
  const partly = await runOf({ batch: intoArchive.body.batch, links: "keep" });
  const outcome = byKey(partly.body.results);
  assert.deepEqual([outcome[`doc:${A}`].state, outcome[`doc:${A2}`].state, outcome[`doc:${idOf("戊/old.md")}`].state, outcome[`doc:${B}`].state], ["failed", "failed", "failed", "done"], JSON.stringify(partly.body.results));
  assert.equal(await read("归档/b.md"), "# B\n\n回到 [A](../甲/a.md)。\n", "B's own link from where it stands");
  assert.ok(await there("甲/a.md") && await there("丙/a.md"), "the clashing ones where they were");
  assert.equal((await undoOf({ batch: intoArchive.body.batch })).status, 200);
  assert.deepEqual(await snapshot(), before);

  // ---- V9 in part: one cannot go back (its old place taken meanwhile); the rest back; 重试 once it is free ----
  const two = await planOf("move", [{ doc: B }, { doc: C }], "归档");
  const twoRun = await runOf({ batch: two.body.batch, links: "update" });
  assert.equal(twoRun.status, 200, JSON.stringify(twoRun.body));
  await write(path.join(root, "c.md"), "挡路的。\n");
  const half = await undoOf({ batch: two.body.batch });
  const halfBy = byKey(half.body.results);
  assert.deepEqual([halfBy[`doc:${B}`].state, halfBy[`doc:${C}`].state, halfBy[`doc:${C}`].reason, half.body.retry, half.body.undo], ["undone", "failed", "taken", true, true], JSON.stringify(half.body));
  assert.equal(await read("乙/b.md"), files["乙/b.md"], "B back, its links for its own place");
  await fs.rm(path.join(root, "c.md"));
  const rest = await undoOf({ batch: two.body.batch });
  assert.deepEqual([rest.body.results.map((each) => each.state), rest.body.undo], [["undone"], false], JSON.stringify(rest.body));
  assert.equal(await read("c.md"), files["c.md"], "C back as it was");
  assert.equal(await read("甲/a.md"), files["甲/a.md"], "A's link to B back");
  assert.deepEqual(await broken(), []);

  // ---- V11: changed since the plan: a folder that holds one more file, a document renamed outside (the same file id) ----
  const grows = await planOf("trash", [{ dir: "丁" }]);
  await write(path.join(root, "丁", "新来的.txt"), "后来写进来的。\n");
  const grewRun = await runOf({ batch: grows.body.batch });
  assert.deepEqual([grewRun.body.results[0].state, grewRun.body.results[0].reason], ["skipped", "changed"], JSON.stringify(grewRun.body));
  assert.ok(await there("丁/新来的.txt") && await there("丁/d.md"), "nothing of it deleted");
  await fs.rm(path.join(root, "丁", "新来的.txt"));
  const renames = await planOf("move", [{ doc: C }], "归档");
  await fs.rename(path.join(root, "c.md"), path.join(root, "c2.md"));
  await runtime.refresh();
  assert.equal(idOf("c2.md"), C, "renamed outside: the same document");
  const renamedRun = await runOf({ batch: renames.body.batch, links: "keep" });
  assert.deepEqual([renamedRun.body.results[0].state, renamedRun.body.results[0].reason], ["skipped", "renamed"], JSON.stringify(renamedRun.body));
  assert.ok(await there("c2.md") && !(await there("归档/c2.md")), "never moved by its new name");
  await fs.rename(path.join(root, "c2.md"), path.join(root, "c.md"));
  await runtime.refresh();
  assert.equal(idOf("c.md"), C);

  // ---- V10: into the bin, its impact counted once; the whole put back ----
  const deleting = await planOf("trash", [{ doc: C }, { dir: "丁" }, { doc: A }]);
  assert.equal(deleting.status, 200, JSON.stringify(deleting.body));
  const impact = deleting.body.impact;
  assert.deepEqual([impact.docs, impact.dirs, impact.inside, impact.bin.ok], [2, 1, 3, true], JSON.stringify(impact));
  assert.deepEqual([impact.links.count, impact.links.names], [1, ["b.md"]], "B links to A; C linking to A is one of the batch, never counted");
  const trashed = await runOf({ batch: deleting.body.batch });
  assert.equal(trashed.status, 200, JSON.stringify(trashed.body));
  assert.deepEqual([trashed.body.results.map((each) => [each.state, each.where]), trashed.body.undo], [[["done", "system"], ["done", "system"], ["done", "system"]], true]);
  assert.ok(!(await there("c.md")) && !(await there("丁")) && !(await there("甲/a.md")), "gone from the folder");
  assert.ok((await fs.readdir(path.join(temporary, "bin", "files"))).length >= 3, "into the test's bin");
  const restored = await undoOf({ batch: deleting.body.batch });
  assert.deepEqual([restored.body.results.map((each) => each.state), restored.body.undo], [["undone", "undone", "undone"], false], JSON.stringify(restored.body));
  assert.deepEqual([idOf("c.md"), idOf("丁/d.md"), idOf("甲/a.md")], [C, D, A], "back with their ids");
  assert.deepEqual(await snapshot(), before, "everything back");

  // ---- 0.5.5: a delete's plan asked `later`: answered with its items while the bin is still being asked, the links and the bin each in
  // an answer of its own; the batch run meanwhile is not held by it, and the links are the same said after it ----
  let answerBin = () => {};
  const asking7 = new Promise((resolve) => { answerBin = resolve; });
  const { available } = bin;
  bin.available = async function (target) { await asking7; return available.call(this, target); };
  const soon = await post("/__gallery/folder/batch-plan", { op: "trash", items: [{ doc: C }, { dir: "丁" }, { doc: A }], later: true });
  bin.available = available;
  assert.deepEqual([soon.body.items, soon.body.impact.links, soon.body.impact.bin], [deleting.body.items, undefined, undefined], "its items at once, neither the links nor the bin");
  assert.deepEqual({ ...soon.body.impact, links: impact.links, bin: impact.bin }, impact, "the rest of its impact as a plan that waits says it");
  const impactOf = (of, batch = soon.body.batch) => post("/__gallery/folder/batch-impact", { batch, of });
  const binSaid = impactOf("bin");
  assert.deepEqual((await impactOf("links")).body.links, impact.links, "the links, once known");
  assert.deepEqual((await runOf({ batch: soon.body.batch })).body.results.map((each) => each.state), ["done", "done", "done"], "run while the bin is still being asked");
  assert.deepEqual((await impactOf("links")).body.links, impact.links, "the same once they are gone");
  answerBin();
  assert.deepEqual((await binSaid).body.bin, { ok: true });
  const missedPart = [await impactOf("docs"), await impactOf("links", deleting.body.batch), await impactOf("links", "none")];
  assert.ok(missedPart.every((each) => each.status === 409 || each.status === 404), `nothing else of a plan, and of no other: ${JSON.stringify(missedPart)}`);
  assert.deepEqual((await undoOf({ batch: soon.body.batch })).body.results.map((each) => each.state), ["undone", "undone", "undone"]);
  assert.deepEqual(await snapshot(), before, "everything back");

  // ---- V10: no bin: each asked, each item's own question; into Gallery's trash; put back ----
  bin.mode = "off";
  const offPlan = await planOf("trash", [{ doc: A2 }, { doc: idOf("戊/old.md") }]);
  assert.deepEqual(offPlan.body.impact.bin, { ok: false, reason: "off" });
  const asking = await runOf({ batch: offPlan.body.batch });
  assert.equal(asking.body.binAsk.length, 2, JSON.stringify(asking.body));
  assert.deepEqual(asking.body.results.map((each) => [each.state, each.reason, each.bin]), [["failed", "bin", "off"], ["failed", "bin", "off"]]);
  const [first, second] = asking.body.binAsk;
  const swapped = await runOf({ batch: offPlan.body.batch, gallery: true, only: [first.key, second.key], confirms: { [first.key]: second.confirm, [second.key]: first.confirm } });
  assert.deepEqual(swapped.body.results.map((each) => each.reason), ["confirm", "confirm"], "each question answers for its own item alone");
  assert.ok(await there("丙/a.md"), "nothing moved by a question of another item");
  const intoGallery = await runOf({ batch: offPlan.body.batch, gallery: true, only: [first.key, second.key], confirms: { [first.key]: first.confirm, [second.key]: second.confirm } });
  assert.deepEqual(intoGallery.body.results.map((each) => [each.state, each.where]), [["done", "gallery"], ["done", "gallery"]], JSON.stringify(intoGallery.body));
  assert.ok(intoGallery.body.results[0].entry.id.startsWith("~fp-eee555/"), "as 回收区 lists it");
  assert.ok(!(await there("丙/a.md")));
  const fromGallery = await undoOf({ batch: offPlan.body.batch });
  assert.deepEqual(fromGallery.body.results.map((each) => each.state), ["undone", "undone"], JSON.stringify(fromGallery.body));
  assert.equal(idOf("丙/a.md"), A2);
  bin.mode = "pass";

  // ---- V14: stopped half way: what was done stays done (and can be undone), the rest untouched ----
  bin.delay = 300;
  const slow = await planOf("trash", [{ doc: A }, { doc: B }, { doc: C }, { doc: A2 }]);
  const running = runOf({ batch: slow.body.batch });
  for (let at = 0; at < 100; at++) {
    const now = await get(`/__gallery/folder/batch?id=${slow.body.batch}`);
    if (now.body.running && now.body.done >= 1) break;
    await sleep(30);
  }
  assert.equal((await post("/__gallery/folder/batch-cancel", { batch: slow.body.batch })).body.running, true);
  const stopped = await running;
  bin.delay = 0;
  const states2 = stopped.body.results.map((each) => each.state);
  assert.ok(states2[0] === "done" && states2.includes("cancelled") && states2.every((each) => each === "done" || each === "cancelled"), `done, then cancelled: ${states2}`);
  for (const [at, key] of [[0, "甲/a.md"], [1, "乙/b.md"], [2, "c.md"], [3, "丙/a.md"]]) assert.equal(await there(key), states2[at] === "cancelled", `${key} as its state says`);
  assert.equal((await get(`/__gallery/folder/batch?id=${slow.body.batch}`)).body.cancelled, true);
  const slowBack = await undoOf({ batch: slow.body.batch });
  assert.ok(slowBack.body.results.every((each) => each.state === "undone"), JSON.stringify(slowBack.body));
  assert.deepEqual(await snapshot(), before, "everything back after a batch stopped half way");

  // ---- V14 for a move: stopped or failed half way, the batch's ones that stayed follow what moved (no link of theirs left
  // leading nowhere: they were the batch's own, asked of no one), written as its own, whatever the others' links, put back by
  // 撤销 ----
  const X = idOf("己/x.md");
  const Y = idOf("庚/y.md");
  const store = runtime.store();
  const rename = store.rename;
  const renamed = rename.bind(store);
  try {
    // Stopped while Y moves (the store's rename asks to stop first): X, which links to Y, cancelled. No one else links to
    // either: nothing asked, `links` absent.
    const stopping = await planOf("move", [{ doc: Y }, { doc: X }], "归档");
    assert.equal(stopping.body.ask, undefined, JSON.stringify(stopping.body));
    store.rename = async (...args) => {
      store.rename = rename;
      await post("/__gallery/folder/batch-cancel", { batch: stopping.body.batch });
      return renamed(...args);
    };
    const stopRun = await runOf({ batch: stopping.body.batch });
    const stopBy = byKey(stopRun.body.results);
    assert.deepEqual([stopBy[`doc:${Y}`].state, stopBy[`doc:${X}`].state, stopRun.body.updated, stopRun.body.missed], ["done", "cancelled", 0, []], JSON.stringify(stopRun.body));
    assert.ok(await there("归档/y.md") && await there("己/x.md"), "Y moved, X stopped before it");
    assert.equal(await read("己/x.md"), "# X\n\n看 [Y](../归档/y.md)。\n", "X, left where it was, links to where Y went");
    assert.deepEqual(await broken(), [], "nothing broken by a stop");
    const stopBack = await undoOf({ batch: stopping.body.batch });
    assert.deepEqual([stopBack.body.results.map((each) => each.state), stopBack.body.kept], [["undone"], []], JSON.stringify(stopBack.body));
    assert.deepEqual(await snapshot(), before, "撤销 puts X's links back too");

    // A's rename fails (a file another program holds), B moves; C links to A: asked, the reader keeps the others' links.
    const failing = await planOf("move", [{ doc: A }, { doc: B }], "归档");
    assert.equal(failing.body.ask, "links", JSON.stringify(failing.body));
    store.rename = async (docId, to) => {
      if (docId === A) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
      return renamed(docId, to);
    };
    const failRun = await runOf({ batch: failing.body.batch, links: "keep" });
    store.rename = rename;
    const failBy = byKey(failRun.body.results);
    assert.deepEqual([failBy[`doc:${A}`].state, failBy[`doc:${A}`].reason, failBy[`doc:${B}`].state, failRun.body.updated, failRun.body.missed], ["failed", "move", "done", 0, []], JSON.stringify(failRun.body));
    assert.equal(await read("甲/a.md"), "# A\n\n看 [B](../归档/b.md)，图 ![图](../assets/p.png)。\n", "A, failed where it was, links to where B went (the batch's own: `keep` is the others')");
    assert.equal(await read("归档/b.md"), "# B\n\n回到 [A](../甲/a.md)。\n", "B's link to A where A stayed");
    assert.equal(await read("c.md"), files["c.md"], "C (another's) untouched");
    assert.deepEqual(await broken(), [], "nothing broken by a failure");
    const failBack = await undoOf({ batch: failing.body.batch });
    assert.deepEqual([failBack.body.results.map((each) => each.state), failBack.body.kept], [["undone"], []], JSON.stringify(failBack.body));
    assert.deepEqual(await snapshot(), before, "撤销 puts A's links back too");
  } finally {
    store.rename = rename;
  }

  // ---- the one-item 撤销 of a drag (its kernel now ./folder-batch.mjs's) as it was ----
  const one = await post("/__gallery/folder/move", { slug: C, to: "归档", links: "update" });
  assert.equal(one.status, 200, JSON.stringify(one.body));
  const oneBack = await post("/__gallery/folder/unmove", { undo: one.body.undo });
  assert.deepEqual([oneBack.status, oneBack.body.undone, oneBack.body.kept], [200, true, []], JSON.stringify(oneBack.body));
  assert.deepEqual(await snapshot(), before);
  // …and neither way through a folder just swapped for a link to one outside (before the watcher says so): refused, the 撤销 kept.
  {
    const outside = path.join(temporary, "outside");
    await write(path.join(outside, "c.md"), "外面\n");
    await write(path.join(outside, "a.md"), "外面\n");
    const swapped = async (dir, act) => {
      await fs.rename(path.join(root, dir), path.join(temporary, "was"));
      await fs.symlink(outside, path.join(root, dir), "junction");
      try {
        return await act();
      } finally {
        await fs.rmdir(path.join(root, dir)).catch(() => fs.unlink(path.join(root, dir)));
        await fs.rename(path.join(temporary, "was"), path.join(root, dir));
      }
    };
    const away = await post("/__gallery/folder/move", { slug: C, to: "归档", links: "update" });
    const back = () => post("/__gallery/folder/unmove", { undo: away.body.undo });
    const refused = await swapped("归档", back);
    assert.deepEqual([refused.status, refused.body.reason, refused.body.retry], [409, "moved", true], JSON.stringify(refused.body));
    assert.equal((await back()).body.undone, true, "its folder back: undone after all");
    const [a] = runtime.store().list().filter((doc) => doc.path === "甲/a.md");
    const out = await post("/__gallery/folder/move", { slug: a.id, to: "乙", links: "update" });
    const home = await swapped("甲", async () => {
      await fs.rm(path.join(outside, "a.md")); // (its name free out there)
      return post("/__gallery/folder/unmove", { undo: out.body.undo });
    });
    assert.deepEqual([home.status, home.body.reason, home.body.retry], [404, "dir", true], JSON.stringify(home.body));
    assert.equal((await post("/__gallery/folder/unmove", { undo: out.body.undo })).body.undone, true);
    assert.deepEqual([await fs.readdir(outside), await fs.readFile(path.join(outside, "c.md"), "utf8")], [["c.md"], "外面\n"], "nothing out there moved or put");
    assert.deepEqual(await snapshot(), before);
  }
  // ---- a note's pictures and links written as HTML (a figure, an <img> of a width, an <a>: 0.5.5): moved, renamed, put back ----
  {
    const figure = "# 图\n\n<figure>\n  <img src=\"../assets/p.png\">\n  <figcaption>说明</figcaption>\n</figure>\n\n看 <a href=\"../庚/y.md\">Y</a>。\n";
    const linking = "<img src=\"辛/图/q.png\" width=\"200\">\n\n见 <a href=\"辛/f.md\">图</a>。\n";
    await write(path.join(root, "辛", "f.md"), figure);
    await write(path.join(root, "辛", "图", "q.png"), PNG);
    await write(path.join(root, "z.md"), linking);
    await write(path.join(root, "空格.md"), "见 [图](辛/图 一.md)。\n");
    await write(path.join(root, "辛", "图 一.md"), "# 图一\n");
    await runtime.refresh?.();
    for (let turn = 0; turn < 100 && !(idOf("辛/f.md") && idOf("z.md") && idOf("辛/图 一.md") && idOf("空格.md")); turn++) {
      await get("/__gallery/folder/list?dir=" + encodeURIComponent("辛")).catch(() => null);
      await sleep(50);
    }
    const start = await snapshot();
    const F = idOf("辛/f.md");
    const out = await post("/__gallery/folder/move", { slug: F, to: "壬/深", make: true, links: "update" });
    assert.deepEqual([out.status, out.body.updated], [200, 1], JSON.stringify(out.body));
    assert.equal(await read("壬/深/f.md"), figure.replace("../assets/p.png", "../../assets/p.png").replace("../庚/", "../../庚/"));
    assert.equal(await read("z.md"), linking.replace("辛/f.md", "壬/深/f.md"));
    // Something else written in it meanwhile: 撤销 puts the addresses alone back.
    await write(path.join(root, "z.md"), `${linking.replace("辛/f.md", "壬/深/f.md")}\n又一段。\n`);
    const back = await post("/__gallery/folder/unmove", { undo: out.body.undo });
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.deepEqual([await read("辛/f.md"), await read("z.md")], [figure, `${linking}\n又一段。\n`]);
    await write(path.join(root, "z.md"), linking);
    // The folder renamed: asked first, the note that shows a picture of it alone counted; the one of a bare space named, not asked about.
    const asked = await post("/__gallery/folder/rename", { dir: "辛", name: "辛 新" });
    assert.deepEqual([asked.body.ask, asked.body.count, asked.body.names], [true, 1, ["z.md"]], JSON.stringify(asked.body));
    const named = await post("/__gallery/folder/rename", { dir: "辛", name: "辛 新", links: "update" });
    assert.deepEqual([named.body.updated, named.body.missed], [1, ["空格.md"]], JSON.stringify(named.body));
    assert.equal(await read("z.md"), "<img src=\"辛%20新/图/q.png\" width=\"200\">\n\n见 <a href=\"辛%20新/f.md\">图</a>。\n");
    assert.equal((await post("/__gallery/folder/rename", { dir: "辛 新", name: "辛", links: "update" })).status, 200);
    assert.deepEqual(await snapshot(), start, "renamed back: every file byte for byte");
    // Several at once, and the whole put back.
    const plan = await planOf("move", [{ doc: F }, { doc: idOf("庚/y.md") }], "归档");
    const ran = await runOf({ batch: plan.body.batch, links: "update" });
    assert.equal(ran.status, 200, JSON.stringify(ran.body));
    assert.equal(await read("归档/f.md"), figure.replace("../庚/y.md", "y.md"));
    assert.equal((await undoOf({ batch: plan.body.batch })).status, 200);
    assert.deepEqual(await snapshot(), start);
  }
  const entries = await fs.readdir(root);
  assert.ok(!entries.some((name) => name.endsWith(".json")), `nothing of Gallery's in the folder: ${entries}`);
} finally {
  server.close();
  await runtime.close();
}

console.log("Checked a column's batch (batch-core): planned read-only (a folder's own items with it, dim folders and a version store refused, a file no document is planned as one, the impact counted once; a delete's items answered before its links and the bin are known), moved by one link plan (each file written once, links between what moves right, others asked), names taken or clashing and a folder into itself refused alone, put back whole byte for byte or in part and retried, deleted into a test bin and back, the bin's refusals asked and answered item by item into Gallery's trash, items changed since the plan skipped, and a batch stopped or failed half way (a move's ones that stayed linking to where the others went).");
