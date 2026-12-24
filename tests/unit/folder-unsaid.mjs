import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { READS, diskFaults } from "../disk-faults.mjs";
import { newFolderId } from "../../src/core/ids.mjs";
import { createDocumentLifecycle, unsaidSaid } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { evidenceAt, sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createAcrossBatches } from "../../src/server/folder-batch-across.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { createUnsaid } from "../../src/server/folder-unsaid.mjs";
import { systemTrash } from "../../src/server/system-trash.mjs";
import { UNSAID, lookAt, lookAtSync, lookIn } from "../../src/shared/there.mjs";

// Three answers to "is the file there" (docs/folders.md "Three answers"), on a real disk whose looks and reads are made to fail for a
// while (../disk-faults.mjs): in the middle of another program's rename, of a move between two folders, of Gallery's own rename, move,
// delete and putting back. A file the disk said nothing of keeps its document: the same file id once it says, nothing marked missing,
// nothing made twice, what is kept of it (its history) as it was; and what the reader asked meanwhile is refused, nothing done.
// (./file-registry-unsaid.mjs: the registry alone, a made-up disk, random sequences.)

const disk = diskFaults();
const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-unsaid-")));
const quiet = { warn() {}, info() {}, log() {}, error() {} };
const files = sharedFileRegistry();
const states = createDocumentStates();
const trash = systemTrash();
const lifecycle = createDocumentLifecycle({ files, states, trash, logger: quiet });
const runtimes = new Map();
const until = async (test, what, ms = 8000) => {
  for (const end = Date.now() + ms; !(await test()); await new Promise((resolve) => setTimeout(resolve, 15))) if (Date.now() > end) throw new Error(`not by the time given: ${what}`);
};
const gallery = (title) => `<!doctype html><html><head><meta charset="utf-8"><meta name="gallery:format" content="1"><meta name="gallery:id" content="${crypto.randomUUID()}"><title>${title}</title></head><body><main class="doc-page"><h1 class="doc-title">${title}</h1><p>words of ${title}</p></main></body></html>`;
let made = 0;
/** A folder of `contents` with its runtime; what it could not say asked again after 60, 150 and 400 ms. */
async function folder(contents, options = {}) {
  const root = path.join(temporary, `f${++made}`);
  await fs.mkdir(root, { recursive: true });
  const at = (relative) => path.join(root, ...relative.split("/"));
  const write = async (relative, text) => {
    await fs.mkdir(path.dirname(at(relative)), { recursive: true });
    await fs.writeFile(at(relative), text);
  };
  for (const [relative, text] of Object.entries(contents)) await write(relative, text);
  const id = `fp-${newFolderId()}`;
  const trees = [];
  const runtime = createFolderRuntime({ id, root, state: path.join(temporary, `s${made}`), watch: false, logger: quiet, lifecycle, unsaidAfter: [60, 150, 400], onTree: () => trees.push(Date.now()), ...options });
  await runtime.ready;
  runtimes.set(id, runtime);
  const folderId = id.slice(3);
  const one = {
    root, id, runtime, at, write, folderId, trees,
    idAt: (relative) => files.at(folderId, relative)?.fileId ?? null,
    listed: () => runtime.store().list().map((doc) => doc.path).sort(),
    records: () => files.records(folderId).map((record) => [record.relativePath, record.state]).sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    noticed: (...relatives) => runtime.noticed(relatives),
    ask: (route, body) => runtime.ask(`/__gallery/folder/${route}`, body),
  };
  return one;
}
const across = createAcrossBatches({ lifecycle, open: async (id) => runtimes.get(id) ?? null, logger: quiet });

try {
  // ---------- the three answers themselves ----------
  {
    const file = path.join(temporary, "one.md");
    await fs.writeFile(file, "words");
    assert.equal(await lookAt(path.join(temporary, "none.md")), null, "nothing there");
    assert.equal(await lookAt(path.join(file, "in-a-file.md")), null, "a file on the way: nothing there");
    assert.equal(lookAtSync(path.join(temporary, "none.md")), null);
    for (const code of ["EACCES", "EPERM", "EBUSY", "EIO"]) {
      disk.hush(file, { code });
      assert.equal(await lookAt(file), UNSAID, code);
      assert.equal(lookAtSync(file), UNSAID, code);
      assert.equal(await evidenceAt(file), null, "who does not ask for the third answer is told as before");
      assert.equal(await evidenceAt(file, { unsaid: UNSAID }), UNSAID);
      await assert.rejects(lookIn(file), { code: "UNSAID" });
      disk.speak();
    }
    assert.ok((await lookAt(file)).isFile());
  }
  // ---------- what is asked again, and when ----------
  {
    const asked = [];
    const started = Date.now();
    const later = createUnsaid({ again: (paths) => asked.push([...paths].sort()), after: [40, 90, 160] });
    later.told(["a.md", "b.md"], new Set(["a.md", "b.md"]));
    await until(() => asked.length === 1, "the first time");
    assert.deepEqual(asked[0], ["a.md", "b.md"]);
    later.told(["b.md"], new Set(["a.md", "b.md"]));
    assert.deepEqual(later.paths(), ["b.md"], "one that says is asked no more");
    await until(() => asked.length === 3, "three times in all");
    assert.ok(Date.now() - started >= 160, "each at its time from when it first was not said");
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(asked.slice(1), [["b.md"], ["b.md"]], "no more than three times: a file nobody may read keeps nothing busy");
    later.told([], null);
    assert.deepEqual(later.paths(), [], "a read of the whole folder says of each");
    later.close();
  }

  // ---------- another program's rename, its two names not said for a while ----------
  for (const [name, text] of [["a.md", "# words of a\n"], ["a.html", gallery("a")]]) {
    const to = `b${path.extname(name)}`;
    for (const hushed of [[to], [name], [name, to]]) for (const code of ["EACCES", "EBUSY", "EIO"]) {
      const f = await folder({ [name]: text, "other.md": "# other\n" });
      const id = f.idAt(name);
      await fs.mkdir(states.folder(id), { recursive: true });
      await fs.writeFile(path.join(states.folder(id), "meta.json"), '{"icon":"x"}');
      await fs.rename(f.at(name), f.at(to));
      for (const each of hushed) disk.hush(f.at(each), { code });
      await f.noticed(name, to);
      assert.equal(files.get(id).state, "present", `${name}, ${hushed} ${code}: not given up while one of the names does not say`);
      assert.equal(f.records().length, 2, `${name}, ${hushed} ${code}: nothing made of the new name`);
      disk.speak();
      await until(() => f.idAt(to) === id, `${name}, ${hushed} ${code}: the same document at its new name`);
      assert.deepEqual([f.records().map(([, state]) => state), files.get(id).state, f.listed()], [["present", "present"], "present", [to, "other.md"].sort()]);
      assert.ok(states.has(id), "what is kept of it is its own still");
      await f.runtime.close();
    }
  }
  // Its new name there, its content not read (the file written again under it: told by its Native ID alone).
  {
    const text = gallery("told by its content");
    const f = await folder({ "a.html": text, "z.html": gallery("z") });
    const id = f.idAt("a.html");
    assert.equal((await f.runtime.side().textOf(id)).text, text); // read once: its Native ID known
    await fs.rm(f.at("a.html"));
    await f.write("in/a.html", text);
    disk.hush(f.at("in/a.html"), { what: READS });
    await f.noticed("a.html", "in/a.html");
    assert.equal(files.get(id).state, "present");
    disk.speak();
    await until(() => f.idAt("in/a.html") === id, "followed by its content once it reads");
    assert.equal(f.records().length, 2);
    await f.runtime.close();
  }
  // A whole read while one file, and one folder, do not say; then a file gone beside the one that still does not: told gone once that says.
  {
    const f = await folder({ "a.md": "# a\n", "x/b.md": "# b\n", "x/c.md": "# c\n", "gone.md": "# gone\n" });
    const [a, b, gone] = ["a.md", "x/b.md", "gone.md"].map(f.idAt);
    disk.hush(f.at("a.md"), { code: "EACCES" });
    disk.hush(f.at("x"), { code: "EACCES", under: true });
    await f.ask("refresh", {});
    assert.deepEqual(["a.md", "x/b.md"].map(f.idAt), [a, b], "a read of the whole folder gives none of them up");
    assert.deepEqual([files.get(a).state, files.get(b).state], ["present", "present"]);
    disk.speak(f.at("x"));
    await f.ask("refresh", {});
    assert.deepEqual(f.listed(), ["a.md", "gone.md", "x/b.md", "x/c.md"]);
    await fs.rm(f.at("gone.md"));
    await f.noticed("gone.md");
    assert.equal(files.get(gone).state, "present", "it may have been renamed over the one that does not say");
    disk.speak();
    await until(() => files.get(gone).state === "missing", "gone, once that one says");
    assert.equal(f.idAt("a.md"), a);
    await f.runtime.close();
  }
  // Its folder's news alone (a watcher names the folder): the notes in it stay while the folder does not say.
  {
    const f = await folder({ "x/b.md": "# b\n", "y/c.md": "# c\n" });
    const [b, c] = ["x/b.md", "y/c.md"].map(f.idAt);
    disk.hush(f.at("x"), { code: "EPERM", under: true });
    await f.noticed("x", "y");
    assert.deepEqual([files.get(b).state, files.get(c).state, f.listed()], ["present", "present", ["x/b.md", "y/c.md"]]);
    disk.speak();
    await fs.rename(f.at("x"), f.at("z"));
    await f.noticed("x", "z");
    assert.equal(f.idAt("z/b.md"), b, "and are followed when it is renamed");
    await f.runtime.close();
  }

  // ---------- another program's move between two folders ----------
  for (const hushed of ["old", "new", "both"]) for (const first of ["old", "new"]) for (const code of ["EACCES", "EIO"]) {
    const [A, B] = [await folder({ "a.md": `# moved ${hushed} ${first} ${code}\n`, "k.md": "# k\n" }), await folder({ "z.md": "# z\n" })];
    const id = A.idAt("a.md");
    await fs.rename(A.at("a.md"), B.at("a.md"));
    if (hushed !== "new") disk.hush(A.at("a.md"), { code });
    if (hushed !== "old") disk.hush(B.at("a.md"), { code });
    for (const each of first === "old" ? [A, B] : [B, A]) await each.noticed("a.md");
    const was = `${hushed} not said, ${first} read first, ${code}`;
    assert.equal(B.idAt("a.md"), null, `${was}: no other document made of it`);
    assert.ok(files.get(id), was);
    disk.speak();
    await until(() => B.idAt("a.md") === id, `${was}: the same document in the other folder`);
    await A.noticed("a.md");
    assert.deepEqual([files.get(id).state, A.idAt("a.md"), A.records().filter(([relative]) => relative === "a.md").length], ["present", null, 0], was);
    await A.runtime.close();
    await B.runtime.close();
  }

  // ---------- Gallery's own: refused, nothing done; or done, the document the same ----------
  for (const code of ["EACCES", "EBUSY", "EIO"]) {
    const f = await folder({ "a.md": "# a\n\n[c](sub/c.md)\n", "sub/c.md": "# c\n\n[a](../a.md)\n", "to/keep.md": "# keep\n" });
    const [a, c] = ["a.md", "sub/c.md"].map(f.idAt);
    const unchanged = (what) => {
      disk.speak();
      assert.deepEqual([files.get(a).state, f.idAt("a.md"), files.get(c).state, f.idAt("sub/c.md")], ["present", a, "present", c], `${code}: ${what}`);
    };
    // deleted: refused before anything is taken
    disk.hush(f.at("a.md"), { code });
    let [status, said] = await f.ask("trash", { slug: a, gallery: true });
    assert.deepEqual([status, said.ok, said.reason], [409, false, "unsaid"], `${code}: a delete of a file that does not say`);
    [status, said] = await f.ask("trash", { slug: a });
    assert.deepEqual([status, said.reason], [409, "unsaid"]);
    unchanged("not deleted");
    disk.hush(f.at("sub"), { code });
    [status, said] = await f.ask("trash", { dir: "sub", gallery: true });
    assert.equal(said.ok, false, `${code}: a folder that does not say`);
    unchanged("the folder not deleted");
    // renamed and moved while the file does not say: whatever comes of it, the document is where its file is
    for (const [route, body, places] of [["rename", { slug: a, name: "b" }, ["a.md", "b.md"]], ["move", { slug: a, to: "to" }, ["a.md", "b.md", "to/a.md", "to/b.md"]]]) {
      const [was] = f.records().filter(([, state]) => state === "present").map(([relative]) => relative).filter((relative) => places.includes(relative));
      disk.hush(f.at(was), { code });
      [status, said] = await f.ask(route, { ...body, links: "keep" });
      disk.speak();
      await f.ask("refresh", {});
      const there = [];
      for (const relative of places) if (await lookAt(f.at(relative))) there.push(relative);
      assert.equal(there.length, 1, `${code}: ${route} (${status} ${said?.reason ?? ""}): the file is there once`);
      assert.equal(f.idAt(there[0]), a, `${code}: ${route}: the same document`);
      assert.equal(files.get(a).state, "present");
    }
    await f.runtime.close();
  }
  // Gallery's trash: put back while the place it comes from, or goes to, does not say.
  {
    const f = await folder({ "a.md": "# a\n", "b.md": "# b\n" });
    const a = f.idAt("a.md");
    const [, done] = await f.ask("trash", { slug: a, gallery: true });
    assert.equal(done.ok, true);
    const side = f.runtime.side();
    const entry = done.entry?.docs ? done.entry : JSON.parse(await fs.readFile(path.join(side.store.state, "trash", (await fs.readdir(path.join(side.store.state, "trash")))[0], "entry.json"), "utf8"));
    disk.hush(f.at("a.md"), { code: "EACCES" });
    let back = await lifecycle.restore(side, { entry });
    assert.deepEqual([back.ok, back.reason], [false, "taken"], "a place that does not say is not free");
    assert.equal(files.get(a).state, "missing");
    disk.speak();
    back = await lifecycle.restore(side, { entry });
    assert.equal(back.ok, true);
    assert.equal(f.idAt("a.md"), a);
    // the system's bin: its 撤销 kept for when it says
    const [, binned] = await f.ask("trash", { slug: a });
    assert.equal(binned.where, "system");
    const stored = path.join(process.env.GALLERY_SYSTEM_TRASH, "files", "a.md");
    disk.hush(stored, { code: "EBUSY" });
    back = await lifecycle.restore(side, { undo: binned.undo });
    assert.deepEqual([back.ok, back.reason], [false, "unsaid"]);
    disk.speak();
    back = await lifecycle.restore(side, { undo: binned.undo });
    assert.equal(back.ok, true, "asked again, it comes back");
    assert.equal(f.idAt("a.md"), a);
    await f.runtime.close();
  }
  // Moved by Gallery into another folder, and in a batch, the file not said at the start: refused, both folders as they were.
  for (const code of ["EACCES", "EBUSY", "EIO"]) {
    const [A, B] = [await folder({ "a.md": "# a\n", "d/n.md": "# n\n" }), await folder({ "z.md": "# z\n" })];
    const [a, n] = ["a.md", "d/n.md"].map(A.idAt);
    disk.hush(A.at("a.md"), { code });
    const moved = await lifecycle.moveAcross(A.runtime.side(), B.runtime.side(), { fileId: a, to: "", links: "keep" });
    assert.deepEqual([moved.ok, moved.reason], [false, "unsaid"], code);
    disk.speak();
    // a batch across: planned, then the file, or the folder, does not say as it is run: that one failed, the other moved
    const [, plan] = await across.post({ step: "plan", from: A.id, to: B.id, into: "", items: [{ doc: a }, { dir: "d" }] });
    if (plan.ok) {
      disk.hush(A.at("a.md"), { code });
      disk.hush(A.at("d"), { code });
      const [, ran] = await across.post({ step: "run", batch: plan.batch, links: "keep" });
      disk.speak();
      assert.deepEqual(ran.results.map((each) => [each.state, each.reason]), [["failed", "unsaid"], ["failed", "unsaid"]], `${code}: a batch across`);
    } else assert.fail(JSON.stringify(plan));
    // a batch in the folder, the same
    const [, chosen] = await A.ask("batch-plan", { op: "trash", items: [{ doc: a }, { dir: "d" }] });
    disk.hush(A.at("a.md"), { code });
    disk.hush(A.at("d"), { code });
    const [, binned] = await A.ask("batch-run", { batch: chosen.batch });
    const [, refused] = await A.ask("batch-plan", { op: "trash", items: [{ dir: "d" }] });
    disk.speak();
    assert.deepEqual(binned.results.map((each) => [each.state, each.reason]), [["failed", "unsaid"], ["failed", "unsaid"]], `${code}: a batch's delete`);
    assert.equal(refused.items[0].reason, "unsaid");
    assert.deepEqual([files.get(a).state, files.get(n).state, A.listed(), B.listed()], ["present", "present", ["a.md", "d/n.md"], ["z.md"]], code);
    const again = await lifecycle.moveAcross(A.runtime.side(), B.runtime.side(), { fileId: a, to: "", links: "keep" });
    assert.equal(again.ok, true);
    assert.deepEqual([B.idAt("a.md"), files.get(a).state], [a, "present"]);
    await A.runtime.close();
    await B.runtime.close();
  }
  // ---------- c.md and d.md exchanged by another program, one of the two not said yet: which is whose is not known ----------
  // What the reader does to either meanwhile is refused, nothing done; once it says, each document is where its words are.
  const later = { unsaidAfter: [5000, 10_000, 20_000] }; // (by the act's own look, not by the clock)
  const exchanged = async (f, [one, two], hushed) => {
    await fs.rename(f.at(one), f.at("aside.tmp"));
    await fs.rename(f.at(two), f.at(one));
    await fs.rename(f.at("aside.tmp"), f.at(two));
    disk.hush(f.at(hushed), { code: "EBUSY" });
    await f.noticed(one, two);
  };
  const single = ["rename", "move", "trash", "convert", "across"];
  for (const act of [...single, "batch move", "batch trash", "batch across", "batch run", "its folder"]) for (const hushed of ["d.md", "c.md"]) {
    const [f, B] = [await folder({ "in/c.md": "# words of c\n", "in/d.md": "# words of d\n", "to/e.md": "# e\n" }, later), await folder({ "z.md": "# z\n" })];
    const [c, d, e] = ["in/c.md", "in/d.md", "to/e.md"].map(f.idAt);
    const why = `${act}, ${hushed} not said`;
    const planned = act === "batch run" ? (await f.ask("batch-plan", { op: "move", to: "to", items: [{ doc: c }, { doc: d }] }))[1] : null;
    await exchanged(f, ["in/c.md", "in/d.md"], `in/${hushed}`);
    const items = [{ doc: c }, { doc: d }, { doc: e }];
    let reasons;
    if (act === "rename") reasons = [(await f.ask("rename", { slug: c, name: "x", links: "keep" }))[1].reason, (await f.ask("rename", { slug: d, name: "x", links: "keep" }))[1].reason];
    else if (act === "move") reasons = [(await f.ask("move", { slug: c, to: "to", links: "keep" }))[1].reason, (await f.ask("move", { slug: d, to: "to", links: "keep" }))[1].reason];
    else if (act === "trash") reasons = [(await f.ask("trash", { slug: c, gallery: true }))[1].reason, (await f.ask("trash", { slug: d }))[1].reason];
    else if (act === "convert") reasons = [(await lifecycle.convert(f.runtime.side(), { fileId: c, to: "gallery-html" })).reason, (await lifecycle.convert(f.runtime.side(), { fileId: d, to: "gallery-html" })).reason];
    else if (act === "across") reasons = [(await lifecycle.moveAcross(f.runtime.side(), B.runtime.side(), { fileId: c, to: "", links: "keep" })).reason, (await lifecycle.moveAcross(f.runtime.side(), B.runtime.side(), { fileId: d, to: "", links: "keep" })).reason];
    else if (act === "its folder") reasons = [(await f.ask("rename", { dir: "in", name: "out", links: "keep" }))[1].reason, (await f.ask("trash", { dir: "in", gallery: true }))[1].reason];
    else if (act === "batch run") reasons = (await f.ask("batch-run", { batch: planned.batch, links: "keep" }))[1].results.map((each) => each.reason);
    else {
      const [, plan] = act === "batch across" ? await across.post({ step: "plan", from: f.id, to: B.id, into: "", items })
        : await f.ask("batch-plan", act === "batch move" ? { op: "move", to: "", items } : { op: "trash", items });
      reasons = plan.items.map((each) => each.reason ?? each.verdict);
      assert.equal(reasons.pop(), "ok", `${why}: another is as ever`);
    }
    assert.deepEqual(reasons, ["unsaid", "unsaid"], why);
    disk.speak();
    await f.ask("refresh", {});
    assert.deepEqual([f.idAt("in/d.md"), f.idAt("in/c.md"), f.listed()], [c, d, ["in/c.md", "in/d.md", "to/e.md"]], `${why}: each document where its words are, nothing done`);
    // It says: the act looks by itself, and takes the right file.
    if (act === "rename") {
      await exchanged(f, ["in/c.md", "in/d.md"], `in/${hushed}`);
      disk.speak();
      assert.equal((await f.ask("rename", { slug: c, name: "x", links: "keep" }))[1].renamed, true);
      assert.deepEqual([await fs.readFile(f.at("in/x.md"), "utf8"), f.idAt("in/x.md"), f.idAt("in/d.md")], ["# words of c\n", c, d]);
    }
    await f.runtime.close();
    await B.runtime.close();
  }
  // The news of the two in two batches, the first of the one the disk says of alone.
  for (const [first, second] of [["d.md", "c.md"], ["c.md", "d.md"]]) {
    const f = await folder({ "c.md": "# words of c\n", "d.md": "# words of d\n", "e.md": "# e\n" }, later);
    const [c, d] = ["c.md", "d.md"].map(f.idAt);
    await fs.rename(f.at("c.md"), f.at("aside.tmp"));
    await fs.rename(f.at("d.md"), f.at("c.md"));
    await fs.rename(f.at("aside.tmp"), f.at("d.md"));
    disk.hush(f.at("d.md"), { code: "EACCES" });
    await f.noticed("c.md", "d.md");
    await f.noticed("e.md");
    await f.noticed(first);
    disk.speak();
    await f.noticed(first);
    await f.noticed(second);
    assert.deepEqual([f.idAt("d.md"), f.idAt("c.md")], [c, d], `${first} told first`);
    await f.runtime.close();
  }
  // Not said for longer than it is asked again, let go, then its folder renamed: the folder's news alone finds it.
  {
    const f = await folder({ "x/f.md": "# f\n", "x/g.md": "# g\n" }, { unsaidAfter: [20, 40, 60] });
    const [one, two] = ["x/f.md", "x/g.md"].map(f.idAt);
    disk.hush(f.at("x/f.md"), { code: "EBUSY" });
    await f.noticed("x/f.md");
    await new Promise((resolve) => setTimeout(resolve, 400));
    disk.speak();
    await fs.rename(f.at("x"), f.at("y"));
    await f.noticed("x", "y");
    await until(() => f.idAt("y/f.md") === one && f.idAt("y/g.md") === two, "both followed");
    await f.runtime.close();
  }

  // ---------- a note that does not read while its links are counted ----------
  const linked = { "a.md": "# a\n", "one.md": "# one\n\n[a](a.md)\n", "two.md": "# two\n\n[a](a.md)\n", "to/e.md": "# e\n" };
  const quietly = [{ partial: true, reading: undefined }, { partial: undefined, reading: undefined }];
  const how = ({ partial, reading }) => ({ partial, reading });
  for (const route of ["rename", "move", "batch", "across", "batch across"]) {
    const [f, B] = [await folder(linked), await folder({ "z.md": "# z\n" })];
    const a = f.idAt("a.md");
    // held for a moment alone: read again, counted
    disk.hush(f.at("two.md"), { what: READS, times: 1 });
    const [, moment] = await f.ask("rename", { slug: a, name: "b", links: null });
    assert.deepEqual([moment.ask, moment.count, how(moment)], [true, 2, quietly[1]], "a note held for a moment is read again");
    disk.hush(f.at("two.md"), { what: READS });
    const [, binned] = await f.ask("batch-plan", { op: "trash", items: [{ doc: a }] });
    assert.deepEqual([binned.impact.links.count, how(binned.impact.links)], [1, quietly[0]], "a delete says it did not see all");
    let asked;
    let done;
    if (route === "rename") [asked, done] = [(await f.ask("rename", { slug: a, name: "b", links: null }))[1], (await f.ask("rename", { slug: a, name: "b", links: "update" }))[1]];
    else if (route === "move") [asked, done] = [(await f.ask("move", { slug: a, to: "to", links: null }))[1], (await f.ask("move", { slug: a, to: "to", links: "update" }))[1]];
    else if (route === "across") {
      const go = (links) => lifecycle.moveAcross(f.runtime.side(), B.runtime.side(), { fileId: a, to: "", links });
      [asked, done] = [await go(null), await go("update")];
    } else {
      const plan = route === "batch" ? (await f.ask("batch-plan", { op: "move", to: "to", items: [{ doc: a }] }))[1] : (await across.post({ step: "plan", from: f.id, to: B.id, into: "", items: [{ doc: a }] }))[1];
      asked = { ...plan.impact.links, ask: true };
      done = route === "batch" ? (await f.ask("batch-run", { batch: plan.batch, links: "update" }))[1] : (await across.post({ step: "run", batch: plan.batch, links: "update" }))[1];
    }
    assert.deepEqual([asked.ask, asked.count, asked.names, how(asked)], [true, 1, ["one.md"], quietly[0]], `${route}: the question says it did not see all`);
    assert.deepEqual([done.updated, done.missed, how(done)], [1, ["two.md"], quietly[0]], `${route}: the answer names the one it could not read: ${JSON.stringify(done)}`);
    disk.speak();
    await f.runtime.close();
    await B.runtime.close();
  }
  // Left as they are by the reader's word: none is missed. One there is no right to, never read, is in no answer by its name.
  {
    const f = await folder(linked);
    disk.hush(f.at("two.md"), { what: READS, code: "EACCES" });
    const [, first] = await f.ask("rename", { slug: f.idAt("a.md"), name: "b", links: "update" });
    assert.deepEqual([first.updated, first.missed, how(first)], [1, [], quietly[0]]);
    disk.hush(f.at("two.md"), { what: READS });
    const [, kept] = await f.ask("rename", { slug: f.idAt("b.md"), name: "c", links: "keep" });
    assert.deepEqual([kept.missed, how(kept)], [[], quietly[0]]);
    disk.speak();
    // One read before is told by its name, whatever keeps it from being read now.
    assert.equal((await f.ask("rename", { slug: f.idAt("c.md"), name: "d", links: "update" }))[1].renamed, true);
    disk.hush(f.at("two.md"), { what: READS, code: "EACCES" });
    const [, known] = await f.ask("rename", { slug: f.idAt("d.md"), name: "e", links: "update" });
    assert.deepEqual([known.missed, how(known)], [["two.md"], quietly[0]]);
    disk.speak();
    // What moves into another folder and does not read: which pictures go along is not known, nothing done.
    const B = await folder({ "z.md": "# z\n" });
    const one = f.idAt("one.md");
    disk.hush(f.at("one.md"), { what: READS });
    const refused = await lifecycle.moveAcross(f.runtime.side(), B.runtime.side(), { fileId: one, to: "", links: "keep" });
    disk.speak();
    assert.deepEqual([refused.ok, refused.reason, f.idAt("one.md")], [false, "unsaid", one]);
    await f.runtime.close();
    await B.runtime.close();
  }

  // One of a batch held as its turn comes stays where it is, its links to those that went leading nowhere: named, as one that went is.
  {
    const f = await folder({ "a.md": "# a\n\n[c](sub/c.md)\n", "sub/c.md": "# c\n", "to/e.md": "# e\n" });
    const [, plan] = await f.ask("batch-plan", { op: "move", to: "to", items: [{ doc: f.idAt("a.md") }, { dir: "sub" }] });
    const link = fs.link;
    fs.link = async (from, to) => { await link(from, to); disk.hush(from, { code: "EPERM" }); };
    const [, done] = await f.ask("batch-run", { batch: plan.batch, links: "update" });
    fs.link = link;
    disk.speak();
    assert.deepEqual(done.results.map((each) => [each.state, each.reason]), [["failed", "unsaid"], ["done", undefined]]);
    assert.deepEqual([f.listed(), done.missed, how(done)], [["a.md", "to/e.md", "to/sub/c.md"], ["a.md"], quietly[0]], JSON.stringify(done));
    // Its putting back held as well: said in the reader's words.
    const [, moved] = await f.ask("move", { slug: f.idAt("a.md"), to: "to", links: "update" });
    fs.link = async (from, to) => { await link(from, to); disk.hush(from, { code: "EPERM" }); };
    const [, back] = await f.ask("unmove", { undo: moved.undo });
    fs.link = link;
    disk.speak();
    assert.deepEqual([back.ok, back.reason, back.text, back.values], [false, "unmove", unsaidSaid("a.md").text, ["a.md"]], JSON.stringify(back));
    await f.runtime.close();
  }
  // A page never opened, among a page's subpages: whether its links are Gallery's to write is asked of the file, once more, then said.
  {
    const page = (title, href) => gallery(title).replace("</main>", `<p><a href="${href}">to</a></p></main>`);
    const f = await folder({ "p.html": page("p", "p/q.html"), "p/q.html": page("q", "../p.html") });
    disk.hush(f.at("p/q.html"), { times: 1 });
    const [, first] = await f.ask("rename", { slug: f.idAt("p.html"), name: "r", links: "update", folder: "with" });
    assert.deepEqual([first.renamed, first.missed, how(first)], [true, [], quietly[1]], JSON.stringify(first));
    assert.match(await fs.readFile(f.at("r/q.html"), "utf8"), /href="\.\.\/r\.html"/);
    await f.runtime.close();
    const g = await folder({ "p.html": page("p", "p/q.html"), "p/q.html": page("q", "../p.html") });
    disk.hush(g.at("p/q.html"));
    const [, second] = await g.ask("rename", { slug: g.idAt("p.html"), name: "r", links: "update", folder: "with" });
    disk.speak();
    assert.deepEqual([second.renamed, second.missed, how(second)], [true, ["q.html"], quietly[0]], JSON.stringify(second));
    await g.runtime.close();
    // (In a batch, what it is said to be is what its links are written by.)
    const h = await folder({ "p.html": page("p", "a.md"), "a.md": "# a\n", "to/e.md": "# e\n" });
    const [, plan] = await h.ask("batch-plan", { op: "move", to: "to", items: [{ doc: h.idAt("p.html") }] });
    const [, done] = await h.ask("batch-run", { batch: plan.batch, links: "update" });
    assert.equal(done.results[0].state, "done");
    assert.match(await fs.readFile(h.at("to/p.html"), "utf8"), /href="\.\.\/a\.md"/);
    await h.runtime.close();
  }

  // ---------- written while the disk says nothing of it, no name told: a look finds it once it does ----------
  {
    const f = await folder({ "a.md": "# a\n", "in/b.md": "# b\n" }, { looks: { quiet: 20, times: 1, most: 500, near: 20 } });
    const ids = [f.idAt("a.md"), f.idAt("in/b.md")];
    await f.write("a.md", "# a, longer\n");
    await f.write("in/b.md", "# b, longer\n");
    for (const relative of ["a.md", "in/b.md"]) disk.hush(f.at(relative));
    f.runtime.unnamed();
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(ids.map((id) => files.get(id).state), ["present", "present"]);
    disk.speak();
    await until(() => ids.every((id, each) => files.get(id).evidence.size === [12, 12][each]), "each record as its file is");
    await f.runtime.close();
  }

  // ---------- the new name not said right after Gallery gave it (an antivirus looks at each new name) ----------
  {
    const f = await folder({ "a.md": "# a\n", "to/e.md": "# e\n" });
    const a = f.idAt("a.md");
    await fs.mkdir(states.folder(a), { recursive: true });
    await fs.writeFile(path.join(states.folder(a), "meta.json"), '{"icon":"a"}');
    const link = fs.link;
    fs.link = async (from, to) => { await link(from, to); disk.hush(to, { code: "EPERM", what: ["lstat"], times: 1 }); };
    const once = async (relative, what) => {
      disk.speak();
      assert.deepEqual([f.idAt(relative), files.get(a).state, Number((await fs.stat(f.at(relative))).nlink), f.listed()], [a, "present", 1, [relative, "to/e.md"].sort()], what);
      assert.ok(states.has(a), `${what}: its history`);
    };
    try {
      assert.equal((await f.ask("rename", { slug: a, name: "b", links: "keep" }))[1].renamed, true);
      await once("b.md", "renamed");
      assert.equal((await f.ask("move", { slug: a, to: "to", links: "keep" }))[1].moved, true);
      await once("to/b.md", "moved");
      const [, gone] = await f.ask("trash", { slug: a, gallery: true });
      assert.equal(gone.ok, true, JSON.stringify(gone));
      disk.speak();
      const trashed = path.join(f.runtime.side().store.state, "trash");
      const entry = JSON.parse(await fs.readFile(path.join(trashed, (await fs.readdir(trashed))[0], "entry.json"), "utf8"));
      const back = await lifecycle.restore(f.runtime.side(), { entry });
      assert.equal(back.ok, true, JSON.stringify(back));
      await once("to/b.md", "put back from Gallery's trash");
    } finally {
      fs.link = link;
    }
    await f.runtime.close();
  }
  assert.ok(disk.hits > 100, `the disk did stumble (${disk.hits} times)`);
} finally {
  disk.speak();
}
console.log(`folder-unsaid: ${made} folders, ${disk.hits} looks and reads that said nothing`);
