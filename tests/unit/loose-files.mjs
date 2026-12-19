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
import { looseItemOf, sameLoose } from "../../src/server/folder-store.mjs";
import { systemTrash } from "../../src/server/system-trash.mjs";
import { dataDirectory } from "../../src/shared/gallery-paths.mjs";
import { removedAtExit } from "./workspace-env.mjs";

// loose-files (docs/folders.md "Files and folders", a file Gallery does not know; "Batch operations"): a file of a folder that
// no document is (a picture, a PDF, a log the column passes over: the 全部文件 list's rows) moved and deleted by the
// lifecycle's own door for it (moveMany's `{ file }` and moveFile, remove's `file` and removeFile, the store's narrow
// moveLoose), never registered by it: the documents that link to it asked first and written (a move), counted (a delete); the
// system's bin (the tests' folder bin, never the system's own) or, where it cannot take it, Gallery's trash's entry of kind
// "folder-file", put back with its extension; told by its inode, size and time (another at its path or written since the plan:
// skipped `changed`); a link found however it escapes the file's name; a path a document holds done as that document (`was`); another
// spelling of a name (an 8.3 short name, a stream) no way round what goes by names; links, hard links, dim folders and a version
// store's refused; moveLoose's fence held by itself.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-loose-files-")));
const quiet = { warn() {}, info() {}, error() {} };
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const exists = (target) => fs.lstat(target).then(() => true, () => false);

const inner = systemTrash({ env: { GALLERY_SYSTEM_TRASH: path.join(temporary, "bin") } });
const bin = {
  kind: "test", mode: "pass",
  async available(target) { return this.mode === "off" ? { ok: false, reason: "off" } : inner.available(target); },
  async put(target) { return this.mode === "off" ? { ok: false, reason: "off" } : inner.put(target); },
  restore: (handle, to) => inner.restore(handle, to),
};
const data = dataDirectory();
const states = createDocumentStates({ data });
const lifecycle = createDocumentLifecycle({ files: sharedFileRegistry({ data, states, logger: quiet }), states, logger: quiet, trash: bin });
assert.equal(inner.kind, "folder", "never the system's own bin");

const root = path.join(temporary, "notes");
const state = path.join(temporary, "state");
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");
const PDF = Buffer.from("%PDF-1.4\n%loose\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n");
const texts = {
  "doc.md": "# Doc\n\n图 ![x](a/x.png)，文件 [y](a/y.pdf)。\n",
  "other.md": "# Other\n\n见 [y](a/y.pdf)。\n",
  "b/keep.md": "# Keep\n",
  "logs/notes.md": "# 写在 .gitignore 里的\n",
  "node_modules/m/readme.md": "依赖。\n",
  ".gitignore": "logs/\n*.log\n",
  "run.log": "a log\n",
  // Links to names with Chinese and a space, each in a spelling of its writer's: the space alone escaped (Typora, Obsidian), beside a "%"
  // that is no escape and a run that is no UTF-8; a backslash escape; a Gallery document's character reference (beside one past Unicode).
  "shots.md": "# Shots\n\n100% 完成，%zz，%E5%9B。\n\n![](a/屏幕截图%202026-12-15%20143022.png)\n",
  "escaped.md": "# Escaped\n\n![](a/草\\_图%201.png)\n",
  "甲乙.html": `<!doctype html><html><head><meta charset="utf-8"><meta name="gallery:format" content="1"><title>甲乙</title></head><body><main class="doc-page"><h1 class="doc-title">甲乙</h1><p>&#99999999; <img src="a/甲&amp;乙%201.png"></p></main></body></html>\n`,
  "meeting-notes-long.md": "# 会议\n\n读者的字。\n",
};
for (const [file, text] of Object.entries(texts)) await write(path.join(root, ...file.split("/")), text);
const SPELT = [["a/屏幕截图 2026-12-15 143022.png", "shots.md", "a/屏幕截图%202026-12-15%20143022.png"], ["a/草_图 1.png", "escaped.md", "a/草\\_图%201.png"], ["a/甲&乙 1.png", "甲乙.html", "a/甲&amp;乙%201.png"]];
for (const file of ["a/x.png", "a/z.png", "hard.png", "node_modules/m/pic.png", ...SPELT.map(([name]) => name)]) await write(path.join(root, ...file.split("/")), PNG);
await write(path.join(root, "a", "y.pdf"), PDF);
await write(path.join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
await fs.link(path.join(root, "hard.png"), path.join(root, "hard-2.png"));
const linked = await fs.symlink(path.join(root, "a", "x.png"), path.join(root, "ln.png"), "file").then(() => true, () => false);
// A folder reached through a link (Windows' junction needs no rights; elsewhere a symbolic link to the folder).
const joined = await fs.symlink(path.join(root, "a"), path.join(root, "jn"), process.platform === "win32" ? "junction" : "dir").then(() => true, () => false);
const outside = path.join(temporary, "outside.png");
await write(outside, PNG);

const TOKEN = "f".repeat(32);
const runtime = createFolderRuntime({ id: "fp-fff666", root, state, watch: false, token: TOKEN, logger: quiet, lifecycle });
await runtime.ready;
const server = http.createServer((request, response) => runtime.handle(request, response, (error) => { response.statusCode = 500; response.end(String(error?.stack ?? error)); }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const post = (route, body) => fetch(`${origin}${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": TOKEN }, body: JSON.stringify(body) }).then(async (response) => ({ status: response.status, body: await response.json() }));
const at = (relative) => path.join(root, ...relative.split("/"));
const there = (relative) => exists(at(relative));
const bytes = (relative) => fs.readFile(at(relative));
const read = (relative) => fs.readFile(at(relative), "utf8");
const idOf = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
const planOf = (op, items, to) => post("/__gallery/folder/batch-plan", { op, items, ...(to !== undefined ? { to } : {}) });
const runOf = (body) => post("/__gallery/folder/batch-run", body);
const undoOf = (body) => post("/__gallery/folder/batch-undo", body);
const byKey = (list) => Object.fromEntries(list.map((each) => [each.key, each]));
// What the folder lists as documents (its records): never changed by a file no document is moved or deleted.
const records = () => JSON.stringify(runtime.store().list({ explicit: true }).map(({ id, path: where }) => [id, where]).sort());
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

try {
  const DOC = idOf("doc.md");
  const OTHER = idOf("other.md");
  assert.ok(DOC && OTHER, "the documents known");
  assert.equal(idOf("logs/notes.md"), null, "a .md where .gitignore passes over: no document");
  const docBefore = await read("doc.md");
  const otherBefore = await read("other.md");
  const listed = records();

  // ---- V12: a picture no document is moved into b/ (asked first: doc.md links it), its links written, put back byte for byte ----
  await check("V12 move", async () => {
    const plan = await planOf("move", [{ file: "a/x.png" }], "b");
    assert.equal(plan.status, 200, JSON.stringify(plan.body));
    assert.deepEqual([plan.body.items[0].verdict, plan.body.impact.files, plan.body.ask, plan.body.impact.links.names], ["ok", 1, "links", ["doc.md"]], JSON.stringify(plan.body));
    const asked = await runOf({ batch: plan.body.batch });
    assert.equal(asked.body.ask, "links", "asked first, nothing done");
    assert.ok(await there("a/x.png"));
    const moved = await runOf({ batch: plan.body.batch, links: "update" });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual([moved.body.results[0].state, moved.body.results[0].to, moved.body.undo], ["done", "b/x.png", true], JSON.stringify(moved.body));
    assert.ok(!(await there("a/x.png")) && (await bytes("b/x.png")).equals(PNG), "moved whole");
    assert.equal(await read("doc.md"), "# Doc\n\n图 ![x](b/x.png)，文件 [y](a/y.pdf)。\n", "its link written");
    await runtime.refresh();
    assert.equal(records(), listed, "never registered (the store's list as it was)");
    assert.equal(runtime.store().idOf(at("b/x.png")), null);
    const back = await undoOf({ batch: plan.body.batch });
    assert.deepEqual(back.body.results.map((each) => each.state), ["undone"], JSON.stringify(back.body));
    assert.ok((await bytes("a/x.png")).equals(PNG) && !(await there("b/x.png")), "back where it was");
    assert.equal(await read("doc.md"), docBefore, "its link back byte for byte");
    assert.equal(records(), listed);
  });

  // ---- a link is found by what it reads as, whatever its writer escaped of the name: asked, written and put back, a delete's counted ----
  await check("a name with Chinese and a space", async () => {
    await runtime.side().detect(idOf("甲乙.html")); // an .html is said to be a Gallery document as it is opened
    assert.equal(runtime.store().recordOf(idOf("甲乙.html")).format, "gallery-html");
    for (const [file, doc, written] of SPELT) {
      const was = await read(doc);
      const dest = `b/${file.slice(2)}`;
      const deleting = await planOf("trash", [{ file }]);
      assert.deepEqual([deleting.body.impact.links.count, deleting.body.impact.links.names], [1, [doc]], `${file} deleted: ${JSON.stringify(deleting.body)}`);
      const plan = await planOf("move", [{ file }], "b");
      assert.deepEqual([plan.body.ask, plan.body.impact.links.names], ["links", [doc]], `${file} moved: ${JSON.stringify(plan.body)}`);
      const asked = await runOf({ batch: plan.body.batch });
      assert.equal(asked.body.ask, "links", JSON.stringify(asked.body));
      assert.ok(await there(file), "asked first, nothing moved");
      const moved = await runOf({ batch: plan.body.batch, links: "update" });
      assert.deepEqual([moved.body.results[0].state, moved.body.results[0].to], ["done", dest], JSON.stringify(moved.body));
      const now = await read(doc);
      assert.ok(now !== was && !now.includes(written), `its link written: ${now}`);
      const again = await planOf("trash", [{ file: dest }]);
      assert.deepEqual(again.body.impact.links.names, [doc], `the link leads where it went: ${now}`);
      const back = await undoOf({ batch: plan.body.batch });
      assert.deepEqual(back.body.results.map((each) => each.state), ["undone"], JSON.stringify(back.body));
      assert.ok(await there(file));
      assert.equal(await read(doc), was, "its link back byte for byte");
    }
    assert.equal(records(), listed);
  });

  // ---- the same with the others' links kept; a document and a file of one batch: one link plan ----
  await check("move with links kept, beside a document", async () => {
    const plan = await planOf("move", [{ file: "a/y.pdf" }, { doc: OTHER }], "b");
    assert.equal(plan.body.ask, "links", "doc.md links the pdf");
    const moved = await runOf({ batch: plan.body.batch, links: "keep" });
    assert.deepEqual(moved.body.results.map((each) => each.state), ["done", "done"], JSON.stringify(moved.body));
    assert.equal(await read("b/other.md"), "# Other\n\n见 [y](y.pdf)。\n", "the document's own link to the pdf: the batch's own, written");
    assert.equal(await read("doc.md"), docBefore, "the other's kept");
    const back = await undoOf({ batch: plan.body.batch });
    assert.deepEqual(back.body.results.map((each) => each.state), ["undone", "undone"], JSON.stringify(back.body));
    assert.equal(await read("other.md"), otherBefore);
    assert.ok((await bytes("a/y.pdf")).equals(PDF));
    assert.equal(idOf("other.md"), OTHER);
  });

  // ---- a file its column passes over (.gitignore: *.log, logs/) moves as any: no record of it is lost ----
  await check("passed over moves", async () => {
    const plan = await planOf("move", [{ file: "run.log" }, { file: "logs/notes.md" }], "b");
    assert.deepEqual(plan.body.items.map((each) => each.verdict), ["ok", "ok"], JSON.stringify(plan.body));
    const moved = await runOf({ batch: plan.body.batch });
    assert.deepEqual(moved.body.results.map((each) => each.state), ["done", "done"], JSON.stringify(moved.body));
    assert.ok(await there("b/run.log") && await there("b/notes.md"));
    // b/notes.md is where the column lists Markdown: a document now (the watcher's, as any file that comes), not moved back by
    // the door for a file no document is.
    await runtime.refresh();
    assert.ok(idOf("b/notes.md"), "a document where it came");
    const back = await undoOf({ batch: plan.body.batch });
    const results = byKey(back.body.results);
    assert.deepEqual([results["file:run.log"].state, results["file:logs/notes.md"].state, results["file:logs/notes.md"].reason], ["undone", "failed", "registered"], JSON.stringify(back.body));
    assert.ok(await there("run.log") && await there("b/notes.md"));
    await fs.rename(at("b/notes.md"), at("logs/notes.md"));
    await runtime.refresh();
  });

  // ---- deleted into the bin and back; asked where the bin cannot take it, Gallery's trash's folder-file, put back by its entry ----
  await check("V12 delete", async () => {
    const plan = await planOf("trash", [{ file: "a/y.pdf" }]);
    assert.deepEqual([plan.body.impact.files, plan.body.impact.links.count, plan.body.impact.links.names.sort()], [1, 2, ["doc.md", "other.md"]], JSON.stringify(plan.body));
    const gone = await runOf({ batch: plan.body.batch });
    assert.deepEqual([gone.body.results[0].state, gone.body.results[0].where, gone.body.undo], ["done", "system", true], JSON.stringify(gone.body));
    assert.ok(!(await there("a/y.pdf")));
    assert.ok((await fs.readdir(path.join(temporary, "bin", "files"))).length >= 1, "into the test's bin");
    assert.equal(records(), listed);
    const back = await undoOf({ batch: plan.body.batch });
    assert.deepEqual(back.body.results.map((each) => each.state), ["undone"], JSON.stringify(back.body));
    assert.ok((await bytes("a/y.pdf")).equals(PDF));

    bin.mode = "off";
    const off = await planOf("trash", [{ file: "a/y.pdf" }]);
    const asking = await runOf({ batch: off.body.batch });
    assert.equal(asking.body.binAsk?.length, 1, JSON.stringify(asking.body));
    const [question] = asking.body.binAsk;
    const kept = await runOf({ batch: off.body.batch, gallery: true, only: [question.key], confirms: { [question.key]: question.confirm } });
    bin.mode = "pass";
    const result = kept.body.results[0];
    assert.deepEqual([result.state, result.where, result.entry.kind], ["done", "gallery", "folder-file"], JSON.stringify(kept.body));
    const entryId = result.entry.id.slice(result.entry.id.indexOf("/") + 1);
    const entry = JSON.parse(await fs.readFile(path.join(state, "trash", entryId, "entry.json"), "utf8"));
    assert.deepEqual([entry.kind, entry.docs, entry.path], ["folder-file", [], "a/y.pdf"]);
    assert.ok((await fs.readFile(path.join(state, "trash", entryId, "item", "y.pdf"))).equals(PDF), "kept whole in Gallery's trash");
    assert.ok(!(await there("a/y.pdf")));
    // Its name taken meanwhile: 409 taken with a free name, its extension kept; put back by another name (typed without it).
    await write(at("a/y.pdf"), "another\n");
    const taken = await post("/__gallery/workspace/restore", { id: entryId });
    assert.deepEqual([taken.status, taken.body.reason, taken.body.free], [409, "taken", "y 2.pdf"], JSON.stringify(taken.body));
    const restored = await post("/__gallery/workspace/restore", { id: entryId, name: "y-back" });
    assert.deepEqual([restored.status, restored.body.file, restored.body.entry.kind], [200, "a/y-back.pdf", "folder-file"], JSON.stringify(restored.body));
    assert.ok((await bytes("a/y-back.pdf")).equals(PDF));
    assert.ok(!(await exists(path.join(state, "trash", entryId))), "the entry gone from Gallery's trash");
    await fs.rm(at("a/y.pdf"));
    await fs.rename(at("a/y-back.pdf"), at("a/y.pdf"));
    assert.equal(records(), listed);
  });

  // ---- told by its inode, size and time: replaced or written since the plan, skipped; a move's 撤销 by its inode alone ----
  await check("changed since the plan", async () => {
    const plan = await planOf("move", [{ file: "a/z.png" }], "b");
    await write(at("a/z.tmp"), Buffer.concat([PNG, Buffer.from("x")]));
    await fs.rename(at("a/z.tmp"), at("a/z.png")); // another program's save: a temp file renamed over it
    const run = await runOf({ batch: plan.body.batch });
    assert.deepEqual([run.body.results[0].state, run.body.results[0].reason], ["skipped", "changed"], JSON.stringify(run.body));
    assert.ok(await there("a/z.png") && !(await there("b/z.png")));
    const again = await planOf("move", [{ file: "a/z.png" }], "b");
    await fs.appendFile(at("a/z.png"), "y"); // written in place: the same inode, another size
    const inPlace = await runOf({ batch: again.body.batch });
    assert.deepEqual([inPlace.body.results[0].state, inPlace.body.results[0].reason], ["skipped", "changed"], JSON.stringify(inPlace.body));
    const deleting = await planOf("trash", [{ file: "a/z.png" }]);
    await fs.appendFile(at("a/z.png"), "z");
    const notDeleted = await runOf({ batch: deleting.body.batch });
    assert.deepEqual([notDeleted.body.results[0].state, notDeleted.body.results[0].reason], ["skipped", "changed"], JSON.stringify(notDeleted.body));
    assert.ok(await there("a/z.png"));
    // Moved, then written where it went: still that file, put back; moved, then another put where it went: never.
    const moving = await planOf("move", [{ file: "a/z.png" }], "b");
    await runOf({ batch: moving.body.batch });
    await fs.appendFile(at("b/z.png"), "w");
    assert.deepEqual((await undoOf({ batch: moving.body.batch })).body.results.map((each) => each.state), ["undone"]);
    const swapped = await planOf("move", [{ file: "a/z.png" }], "b");
    await runOf({ batch: swapped.body.batch });
    await fs.rm(at("b/z.png"));
    await write(at("b/z.png"), PNG);
    const refused = await undoOf({ batch: swapped.body.batch });
    assert.deepEqual([refused.body.results[0].state, refused.body.results[0].reason], ["failed", "moved"], JSON.stringify(refused.body));
    assert.ok(!(await there("a/z.png")), "another file never moved back as this one");
    await fs.rename(at("b/z.png"), at("a/z.png"));
  });

  // ---- V13 and what is refused: dim folders, a version store's, a link, a hard link, nothing there, a folder ----
  await check("V13 refused", async () => {
    const items = [{ file: "node_modules/m/pic.png" }, { file: ".git/HEAD" }, { file: "hard.png" }, { file: "nope.png" }, { file: "b" }, { file: "../outside.png" }, ...(linked ? [{ file: "ln.png" }] : []), ...(joined ? [{ file: "jn/x.png" }] : [])];
    const plan = await planOf("trash", items);
    assert.equal(plan.status, 200, JSON.stringify(plan.body));
    const seen = byKey(plan.body.items);
    assert.deepEqual(
      [seen["file:node_modules/m/pic.png"].reason, seen["file:.git/HEAD"].reason, seen["file:hard.png"].reason, seen["file:nope.png"].reason, seen["file:b"].reason, seen["file:../outside.png"].reason],
      ["dim", "dim", "hardlink", "missing", "missing", "missing"],
      JSON.stringify(plan.body.items),
    );
    if (linked) assert.equal(seen["file:ln.png"].reason, "link");
    if (joined) assert.equal(seen["file:jn/x.png"].reason, "link", "reached through a link");
    assert.deepEqual([plan.body.impact.files, plan.body.impact.refused], [0, items.length]);
    const moving = await planOf("move", [{ file: "hard.png" }], "b");
    assert.equal(moving.body.items[0].reason, "hardlink");
    // The lifecycle's own refusals (a caller that never planned): the same.
    const side = runtime.side();
    assert.equal((await lifecycle.moveFile(side, { file: "hard.png", to: "b" })).reason, "hardlink");
    assert.equal((await lifecycle.moveFile(side, { file: ".git/HEAD", to: "b" })).reason, "readonly");
    assert.equal((await lifecycle.moveFile(side, { file: "doc.md", to: "b" })).reason, "registered");
    assert.equal((await lifecycle.removeFile(side, { file: "hard.png" })).reason, "hardlink");
    assert.equal((await lifecycle.removeFile(side, { file: "doc.md" })).reason, "registered");
    assert.equal((await lifecycle.removeFile(side, { file: "a" })).reason, "missing", "a folder is no file");
    if (linked) assert.equal((await lifecycle.removeFile(side, { file: "ln.png" })).reason, "link");
    if (joined) assert.equal((await lifecycle.moveFile(side, { file: "jn/x.png", to: "b" })).reason, "link");
    for (const file of ["hard.png", "hard-2.png", "node_modules/m/pic.png", ".git/HEAD", "doc.md"]) assert.ok(await there(file), `${file} left`);
  });

  // ---- another spelling the disk takes for a name (Windows' 8.3 short names; NTFS's streams): never a way round what goes by names ----
  await check("an alias of a name", async () => {
    if (process.platform !== "win32") return;
    const names = await Promise.all([["GIT~1", ".git"], ["NODE_M~1", "node_modules"], ["MEETIN~1.MD", "meeting-notes-long.md"], [".git::$INDEX_ALLOCATION", ".git"], ["meeting-notes-long.md::$DATA", "meeting-notes-long.md"], ["a/x.png::$DATA", "a/x.png"]]
      .map(async ([alias, name]) => [alias, name, (await fs.realpath(at(alias)).catch(() => null)) === (await fs.realpath(at(name)))]));
    const led = new Set(names.filter(([, , same]) => same).map(([alias]) => alias));
    console.log(`    aliases this disk takes: ${[...led].join(", ") || "none"}`);
    const files = [["GIT~1", "/HEAD"], [".git::$INDEX_ALLOCATION", "/HEAD"], ["NODE_M~1", "/m/pic.png"], ["MEETIN~1.MD", ""], ["meeting-notes-long.md::$DATA", ""], ["a/x.png::$DATA", ""]].filter(([alias]) => led.has(alias)).map(([alias, rest]) => `${alias}${rest}`);
    const dirs = ["GIT~1", ".git::$INDEX_ALLOCATION", "NODE_M~1"].filter((alias) => led.has(alias));
    const side = runtime.side();
    const store = runtime.store();
    const code = (promise) => promise.then(() => null, (error) => error.code);
    for (const [op, to] of [["trash", undefined], ["move", "b"]]) {
      if (!files.length) break;
      const plan = await planOf(op, [...files.map((file) => ({ file })), ...dirs.map((dir) => ({ dir }))], to);
      assert.deepEqual(plan.body.items.map((each) => [each.key, each.verdict, each.reason]), [...files.map((file) => [`file:${file}`, "refused", "missing"]), ...dirs.map((dir) => [`dir:${dir}`, "refused", "missing"])], JSON.stringify(plan.body.items));
      const run = await runOf({ batch: plan.body.batch, ...(op === "trash" ? { gallery: true } : { links: "update" }) });
      assert.ok(run.body.results.every((each) => each.state === "failed"), JSON.stringify(run.body.results));
    }
    for (const file of files) {
      assert.equal((await lifecycle.moveFile(side, { file, to: "b" })).reason, "missing", file);
      assert.equal((await lifecycle.removeFile(side, { file })).reason, "missing", file);
      assert.equal(await code(store.moveLoose(file, "b/alias.bin")), "FENCE", file);
    }
    for (const dir of dirs) assert.equal(await code(store.moveLoose("a/x.png", `${dir}/x.png`)), "FENCE", `into ${dir}`);
    for (const file of [".git/HEAD", "node_modules/m/pic.png", "meeting-notes-long.md", "a/x.png"]) assert.ok(await there(file), `${file} left`);
    assert.ok(!(await there("b/alias.bin")));
    // A name in another case is that name here, no alias.
    const other = await planOf("move", [{ file: "a/Z.PNG" }], "b");
    assert.equal(other.body.items[0].verdict, "ok", JSON.stringify(other.body.items));
    assert.equal(records(), listed);
  });

  // ---- a path a document holds: that document, said `was`; chosen both ways, once ----
  await check("a document's path", async () => {
    const plan = await planOf("trash", [{ file: "doc.md" }]);
    assert.deepEqual([plan.body.items[0].key, plan.body.items[0].kind, plan.body.items[0].was], [`doc:${DOC}`, "doc", "file:doc.md"], JSON.stringify(plan.body));
    const both = await planOf("trash", [{ file: "doc.md" }, { doc: DOC }]);
    assert.deepEqual(both.body.items.map((each) => [each.key, each.was ?? null]), [[`doc:${DOC}`, null]], JSON.stringify(both.body));
  });

  // ---- the lifecycle's own calls: moveFile and removeFile ----
  await check("moveFile and removeFile", async () => {
    const side = runtime.side();
    const asked = await lifecycle.moveFile(side, { file: "a/x.png", to: "b" });
    assert.deepEqual([asked.ask, asked.names], [true, ["doc.md"]], JSON.stringify(asked));
    assert.ok(await there("a/x.png"), "asked: nothing moved");
    const moved = await lifecycle.moveFile(side, { file: "a/x.png", to: "b", links: "update" });
    assert.deepEqual([moved.ok, moved.moved, moved.dest, moved.updated], [true, true, "b/x.png", 1], JSON.stringify(moved));
    assert.equal(await read("doc.md"), "# Doc\n\n图 ![x](b/x.png)，文件 [y](a/y.pdf)。\n");
    const noop = await lifecycle.moveFile(side, { file: "b/x.png", to: "b" });
    assert.deepEqual([noop.ok, noop.moved], [true, false]);
    await write(at("a/x.png"), "another\n");
    const taken = await lifecycle.moveFile(side, { file: "b/x.png", to: "a", links: "update" });
    assert.equal(taken.reason, "taken");
    await fs.rm(at("a/x.png"));
    const stale = await lifecycle.moveFile(side, { file: "b/x.png", to: "a", links: "update", seen: { top: "f:0:0" } });
    assert.equal(stale.reason, "changed", "another file than the one seen");
    assert.equal((await lifecycle.moveFile(side, { file: "b/x.png", to: "a", links: "update" })).dest, "a/x.png");
    assert.equal(await read("doc.md"), docBefore);
    const gone = await lifecycle.removeFile(side, { file: "a/z.png", references: true });
    assert.deepEqual([gone.ok, gone.where, gone.kind], [true, "system", "folder-file"], JSON.stringify(gone));
    const back = await lifecycle.restore(side, { undo: gone.undo });
    assert.deepEqual([back.ok, back.kind, back.relative], [true, "folder-file", "a/z.png"], JSON.stringify(back));
    // Asked of one file, the yes never for another at its path (bound to its inode, size and time).
    bin.mode = "off";
    const question = await lifecycle.removeFile(side, { file: "a/z.png" });
    assert.equal(question.ask, "confirm");
    await fs.appendFile(at("a/z.png"), "v");
    const answered = await lifecycle.removeFile(side, { file: "a/z.png", gallery: true, confirm: question.confirm });
    bin.mode = "pass";
    assert.equal(answered.reason, "changed", JSON.stringify(answered));
    assert.ok(await there("a/z.png"));
    assert.equal(records(), listed);
  });

  // ---- the store's narrow door, by itself ----
  await check("moveLoose's fence", async () => {
    const store = runtime.store();
    const code = (promise) => promise.then(() => null, (error) => error.code);
    assert.equal(await code(store.moveLoose("doc.md", "b/doc.md")), "FENCE", "a document's own file");
    assert.equal(await code(store.moveLoose(".git/HEAD", "b/HEAD")), "FENCE", "a version store's");
    assert.equal(await code(store.moveLoose("a/x.png", ".git/x.png")), "FENCE", "into a version store's");
    assert.equal(await code(store.moveLoose("../outside.png", "b/outside.png")), "FENCE", "outside the folder");
    assert.equal(await code(store.moveLoose("a/x.png", "../x.png")), "FENCE", "out of the folder");
    assert.equal(await code(store.moveLoose("hard.png", "b/hard.png")), "LINKED", "a hard link");
    assert.equal(await code(store.moveLoose("a", "b/a")), "NOTFILE", "a folder");
    assert.equal(await code(store.moveLoose("nope.png", "b/nope.png")), "ENOENT");
    if (linked) assert.equal(await code(store.moveLoose("ln.png", "b/ln.png")), "LINKED", "a link");
    if (joined) {
      assert.equal(await code(store.moveLoose("jn/x.png", "b/x.png")), "FENCE", "reached through a link");
      assert.equal(await code(store.moveLoose("a/x.png", "jn/x2.png")), "FENCE", "into a folder reached through a link");
    }
    const seen = await looseItemOf(at("a/x.png"));
    assert.ok(sameLoose(seen, await looseItemOf(at("a/x.png"))) && sameLoose({ top: seen.top }, seen));
    assert.equal(await code(store.moveLoose("a/x.png", "b/x.png", { seen: { ...seen, size: "1" } })), "CHANGED");
    assert.equal(await store.moveLoose("a/x.png", "nowhere/x.png"), false, "its folder not there");
    assert.equal(await store.moveLoose("a/x.png", "a/z.png"), false, "never over another");
    assert.ok((await bytes("a/z.png")).length > PNG.length, "the other as it was");
    assert.equal(await store.moveLoose("a/x.png", "b/x.png", { seen }), true);
    assert.equal(await store.moveLoose("b/x.png", "a/x.png"), true);
    assert.ok((await bytes("a/x.png")).equals(PNG));
    assert.ok((await fs.readFile(outside)).equals(PNG), "the file outside untouched");
  });

  assert.equal(await read("doc.md"), docBefore);
  assert.equal(await read("other.md"), otherBefore);
  assert.equal(records(), listed, "no document made or lost by any of it");
  if (failed.length) throw new Error(`loose-files: ${failed.length} failed: ${failed.join(", ")}`);
  console.log("Checked a file no document is (loose-files): moved by the lifecycle's own door (links asked and written, put back byte for byte), its column's rules no refusal of it, deleted into a test bin and Gallery's trash (kind folder-file, put back with its extension), told by its inode, size and time (replaced or written since: skipped), a document's path done as that document, a link found however it escapes the name, another spelling of a name (8.3, a stream) refused, dim folders, a version store's, links and hard links refused, the store's moveLoose fence held, nothing ever registered by it.");
} finally {
  await new Promise((resolve) => server.close(resolve));
  await runtime.close().catch(() => {});
}
