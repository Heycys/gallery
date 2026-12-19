import "./workspace-env.mjs";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { createDocumentLifecycle } from "../../src/server/document-lifecycle.mjs";
import { createDocumentStates } from "../../src/server/document-states.mjs";
import { sharedFileRegistry } from "../../src/server/file-registry.mjs";
import { createFolderRuntime } from "../../src/server/folder-runtime.mjs";
import { systemTrash } from "../../src/server/system-trash.mjs";

// The cross check's S3-1, S3-2 and S3-4 (docs/folders.md "The lifecycle",
// Deleting, and "Files and folders", Gallery's trash), each made to happen for sure: a disk's failures given by Node's own
// fs.promises taken over for a while (EXDEV between the folder and its state folder, as two volumes are; a file another
// program holds, EBUSY whenever it is to be taken away; another program writing during a copy), never the real bin (the tests'
// folder bin, GALLERY_SYSTEM_TRASH, or a bin of this file's). What each holds:
//   S3-1a  a folder moved into Gallery's trash across volumes, the original's taking away stopped half way by a held file:
//          every file of the original whole somewhere (the copy in the trash kept), said partial
//          (loose-files: a file no document is, its entry of kind folder-file, the same, put back by another name with its
//          extension, one held refused)
//   S3-1b  an original written during its copy across volumes: the newer words never taken away
//   S3-1c  put back across volumes while another program makes a file (or a folder) at its name: never taken away (taken)
//   S3-2   a system bin whose answer does not say what it did (still, put, shell): no question offered, nothing more done; a
//          question answered for an item that is another one now (made again at its name): refused, nothing moved
//   S3-4   an old 撤销 of a delete into the bin, the bin emptied since and another file of the name put in it: refused (gone),
//          the other file left in the bin

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-trash-across-"));
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const exists = (target) => fs.lstat(target).then(() => true, () => false);
const read = (file) => fs.readFile(file, "utf8").catch(() => null);
const quiet = { warn() {}, info() {} };
const files = sharedFileRegistry();
const states = createDocumentStates();

let count = 0;
// A folder of these files and its runtime (no watcher), on `lifecycle`; its state folder beside it (Gallery's trash in it).
async function folder(contents, lifecycle) {
  const name = `f${++count}`;
  const root = path.join(temporary, name);
  const state = path.join(temporary, `${name}-state`);
  for (const [relative, text] of Object.entries(contents)) await write(path.join(root, ...relative.split("/")), text);
  const runtime = createFolderRuntime({ id: `fp-${newFolderId()}`, root, state, watch: false, logger: quiet, lifecycle });
  await runtime.ready;
  const idAt = (relative) => runtime.store().list().find((doc) => doc.path === relative)?.id ?? null;
  const at = (relative) => path.join(root, ...relative.split("/"));
  return { root, state, runtime, side: () => runtime.side(), idAt, at };
}

// The files under `dir` (relative, posix) and what each holds.
async function contentsOf(dir) {
  const out = new Map();
  const walk = async (relative) => {
    for (const entry of await fs.readdir(path.join(dir, relative), { withFileTypes: true }).catch(() => [])) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(child);
      else out.set(child, await read(path.join(dir, child)));
    }
  };
  await walk("");
  return out;
}
// Every copy of Gallery's trash of `place` (its items, by their names: <state>/trash/<entry>/item/<name>/…).
async function trashed(place) {
  const out = [];
  const trash = path.join(place.state, "trash");
  for (const entry of await fs.readdir(trash).catch(() => [])) out.push(...(await contentsOf(path.join(trash, entry, "item"))).entries());
  return out;
}
// Whether `words` stand in file `relative` of the folder or in a copy of it in Gallery's trash.
async function keptSomewhere(place, relative, words) {
  if ((await read(place.at(relative))) === words) return true;
  return (await trashed(place)).some(([where, text]) => where === relative && text === words);
}

// ---------- a disk's failures, given for a while ----------
const real = { rename: fs.rename, link: fs.link, unlink: fs.unlink, rm: fs.rm, cp: fs.cp };
const key = (target) => (process.platform === "win32" ? path.resolve(target).toLowerCase() : path.resolve(target));
const within = (target, dir) => key(target) === key(dir) || key(target).startsWith(key(dir) + path.sep);
const failure = (code, what) => Object.assign(new Error(`${code}: ${what}`), { code });
/**
 * fs.promises taken over until the function it answers is called: `volumes` (folders each of a volume of its own: a rename or a
 * hard link from one to another EXDEV), `held` (files another program holds: never unlinked, EBUSY, and a folder holding one
 * removed as Windows removes it, all else of it taken away and then EBUSY), `onCopy(phase, from, to)` ("before" and "after"
 * each fs.cp) and `onPublish(from, to)` (after a rename or a hard link inside one volume made it).
 */
function disk({ volumes = [], held = [], onCopy = null, onPublish = null } = {}) {
  const volumeOf = (target) => volumes.findIndex((dir) => within(target, dir));
  const across = (a, b) => volumeOf(a) !== volumeOf(b) && (volumeOf(a) >= 0 || volumeOf(b) >= 0);
  const isHeld = (target) => held.some((file) => key(file) === key(target));
  const holds = (target) => held.some((file) => within(file, target));
  fs.rename = async (from, to) => {
    if (across(from, to)) throw failure("EXDEV", `cross-device link not permitted, rename '${from}' -> '${to}'`);
    if (holds(from)) throw failure("EBUSY", `resource busy or locked, rename '${from}'`);
    await real.rename(from, to);
    await onPublish?.(from, to);
  };
  fs.link = async (from, to) => {
    if (across(from, to)) throw failure("EXDEV", `cross-device link not permitted, link '${from}' -> '${to}'`);
    await real.link(from, to);
    await onPublish?.(from, to);
  };
  fs.unlink = async (target) => {
    if (isHeld(target)) throw failure("EBUSY", `resource busy or locked, unlink '${target}'`);
    return real.unlink(target);
  };
  fs.rm = async (target, options = {}) => {
    if (!holds(target)) return real.rm(target, options);
    const sweep = async (at) => {
      const stat = await fs.lstat(at).catch(() => null);
      if (!stat) return;
      if (stat.isDirectory()) {
        for (const name of await fs.readdir(at)) await sweep(path.join(at, name));
        await fs.rmdir(at).catch(() => {});
      } else if (!isHeld(at)) await real.unlink(at);
    };
    await sweep(target);
    throw failure("EBUSY", `resource busy or locked, rm '${target}'`);
  };
  fs.cp = async (from, to, options) => {
    await onCopy?.("before", from, to);
    await real.cp(from, to, options);
    await onCopy?.("after", from, to);
  };
  return () => Object.assign(fs, real);
}

// Each case run whatever the one before did (so that a run on the code of before says each), the failures said at the end.
const failed = [];
async function check(name, run) {
  try {
    await run();
    console.log(`  ${name}: ok`);
  } catch (error) {
    failed.push(name);
    console.log(`  ${name}: FAILED\n    ${String(error.stack ?? error).split("\n").slice(0, 6).join("\n    ")}`);
  } finally {
    Object.assign(fs, real);
  }
}

const opened = [];
try {
  assert.ok(process.env.GALLERY_SYSTEM_TRASH && process.env.GALLERY_SYSTEM_TRASH !== "off", "the tests' bin is a folder (workspace-env.mjs)");
  const lifecycle = createDocumentLifecycle({ files, states, logger: quiet });
  assert.equal(lifecycle.trash.kind, "folder", "never the system's own bin");

  // ---------- S3-1a: across volumes into Gallery's trash, the original's taking away stopped half way ----------
  await check("S3-1a partial", async () => {
    const place = await folder({ "d/A.md": "# A\n\nAAA\n", "d/B.md": "# B\n\nBBB\n", "keep.md": "# keep\n" }, lifecycle);
    opened.push(place);
    const a = place.idAt("d/A.md");
    const b = place.idAt("d/B.md");
    disk({ volumes: [place.root, place.state], held: [place.at("d/B.md")] });
    const done = await lifecycle.remove(place.side(), { dir: "d", gallery: true });
    Object.assign(fs, real);
    for (const [relative, words] of [["d/A.md", "# A\n\nAAA\n"], ["d/B.md", "# B\n\nBBB\n"]]) assert.ok(await keptSomewhere(place, relative, words), `${relative}: whole in the folder or in Gallery's trash (${JSON.stringify(done)})`);
    assert.equal(await read(place.at("d/B.md")), "# B\n\nBBB\n", "the held file where it was");
    assert.deepEqual([done.ok, done.where, done.partial], [true, "gallery", 2], `said partial: B.md and its folder left (${JSON.stringify(done)})`);
    assert.equal(files.get(a).trashed, done.entry.id, "A, gone from the folder: in the trash entry");
    assert.equal(files.get(b).state, "present", "B, still in the folder: its record as it was");
    assert.ok(!files.get(b).trashed, "B not said in the trash");
    assert.deepEqual(done.entry.docs.map((doc) => doc.id), [a], "the entry's documents: those it took");
    assert.deepEqual(done.docs, [a]);
    // No temp file left of the copy beside the item or in the folder.
    const item = path.join(place.state, "trash", done.entry.id, "item");
    assert.deepEqual(await fs.readdir(item), ["d"], "the item alone");
    assert.deepEqual((await fs.readdir(place.root)).sort(), ["d", "keep.md"]);
    // Put back beside what was left (its name taken: another, as 回收区 asks): A with its id, B's record still the one left.
    const taken = await lifecycle.restore(place.side(), { entry: done.entry });
    assert.deepEqual([taken.ok, taken.reason, taken.free], [false, "taken", "d 2"], JSON.stringify(taken));
    const back = await lifecycle.restore(place.side(), { entry: done.entry, name: taken.free });
    assert.equal(back.ok, true, JSON.stringify(back));
    assert.equal(files.get(a).relativePath, "d 2/A.md", "A back with its id");
    assert.deepEqual([files.get(b).relativePath, files.get(b).state], ["d/B.md", "present"], "B's record the one left in the folder");
    assert.equal(await read(place.at("d 2/B.md")), "# B\n\nBBB\n", "the copy of B back too (a file of its own)");
  });

  // A single file held (nothing of it taken away): refused as before, the copy taken away, nothing left in the trash.
  await check("S3-1a held file", async () => {
    const place = await folder({ "x.md": "# X\n" }, lifecycle);
    opened.push(place);
    const x = place.idAt("x.md");
    disk({ volumes: [place.root, place.state], held: [place.at("x.md")] });
    const done = await lifecycle.remove(place.side(), { fileId: x, gallery: true });
    Object.assign(fs, real);
    assert.deepEqual([done.ok, done.status], [false, 409], JSON.stringify(done));
    assert.equal(await read(place.at("x.md")), "# X\n");
    assert.deepEqual(await trashed(place), [], "nothing in the trash");
    assert.equal(files.get(x).state, "present");
  });

  // ---------- loose-files: a file no document is, across volumes into Gallery's trash (kind folder-file) and back ----------
  await check("folder-file across volumes", async () => {
    const place = await folder({ "keep.md": "# keep\n", "pic/a.png": "PNG of its own\n", "pic/b.png": "another PNG\n" }, lifecycle);
    opened.push(place);
    const listed = JSON.stringify(place.runtime.store().list());
    disk({ volumes: [place.root, place.state] });
    const done = await lifecycle.removeFile(place.side(), { file: "pic/a.png", gallery: true });
    assert.deepEqual([done.ok, done.where, done.kind, done.entry?.kind, done.entry?.docs], [true, "gallery", "folder-file", "folder-file", []], JSON.stringify(done));
    assert.ok(!(await exists(place.at("pic/a.png"))), "taken away");
    assert.deepEqual(await trashed(place), [["a.png", "PNG of its own\n"]], "whole in Gallery's trash");
    // Its name taken meanwhile: another name offered with its extension; put back across volumes by it.
    await write(place.at("pic/a.png"), "NEW of another program\n");
    const taken = await lifecycle.restore(place.side(), { entry: done.entry });
    assert.deepEqual([taken.ok, taken.reason, taken.free], [false, "taken", "a 2.png"], JSON.stringify(taken));
    const back = await lifecycle.restore(place.side(), { entry: done.entry, name: "a 2" });
    Object.assign(fs, real);
    assert.deepEqual([back.ok, back.kind, back.relative, back.docs], [true, "folder-file", "pic/a 2.png", []], JSON.stringify(back));
    assert.equal(await read(place.at("pic/a 2.png")), "PNG of its own\n");
    assert.equal(await read(place.at("pic/a.png")), "NEW of another program\n", "the other program's never touched");
    assert.deepEqual(await trashed(place), [], "nothing left in the trash");
    // Held by another program: refused, nothing in the trash; no document made or lost by either.
    disk({ volumes: [place.root, place.state], held: [place.at("pic/b.png")] });
    const held = await lifecycle.removeFile(place.side(), { file: "pic/b.png", gallery: true });
    Object.assign(fs, real);
    assert.deepEqual([held.ok, held.status], [false, 409], JSON.stringify(held));
    assert.equal(await read(place.at("pic/b.png")), "another PNG\n");
    assert.deepEqual(await trashed(place), []);
    assert.equal(JSON.stringify(place.runtime.store().list()), listed);
  });

  // ---------- S3-1b: an original written while it is copied across volumes ----------
  await check("S3-1b rewritten during the copy", async () => {
    const place = await folder({ "d/A.md": "# A\n\nOLD\n", "d/B.md": "# B\n" }, lifecycle);
    opened.push(place);
    const a = place.idAt("d/A.md");
    // The same length (the count and the sizes alike): another program's save as the copy ends.
    disk({ volumes: [place.root, place.state], onCopy: async (phase) => { if (phase === "after") await fs.writeFile(place.at("d/A.md"), "# A\n\nNEW\n"); } });
    const done = await lifecycle.remove(place.side(), { dir: "d", gallery: true });
    Object.assign(fs, real);
    assert.ok(await keptSomewhere(place, "d/A.md", "# A\n\nNEW\n"), `the newer words never taken away (${JSON.stringify(done)})`);
    assert.ok(await keptSomewhere(place, "d/B.md", "# B\n"));
    assert.equal(await read(place.at("d/A.md")), "# A\n\nNEW\n", "left in the folder");
    assert.deepEqual([done.ok, done.status, done.reason], [false, 409, "changed"], JSON.stringify(done));
    assert.deepEqual(await trashed(place), [], "nothing in the trash: the copy was Gallery's own");
    assert.equal(files.get(a).state, "present");
  });

  // Written after the copy was checked, before the original is taken away (the copy already at its name in the trash): that
  // file left where it is, the rest taken, said partial.
  await check("S3-1b rewritten before the taking away", async () => {
    const place = await folder({ "d/A.md": "# A\n\nOLD\n", "d/B.md": "# B\n" }, lifecycle);
    opened.push(place);
    let once = false;
    disk({
      volumes: [place.root, place.state],
      onPublish: async (from, to) => {
        // The copy put at its name in the trash (<entry>/item/d), never entry.json's write before it.
        if (once || !within(to, path.join(place.state, "trash")) || path.basename(path.dirname(to)) !== "item") return;
        once = true;
        await new Promise((resolve) => setTimeout(resolve, 20)); // a time of its own (a disk's clock is coarse)
        await fs.writeFile(place.at("d/A.md"), "# A\n\nNEW\n");
      },
    });
    const done = await lifecycle.remove(place.side(), { dir: "d", gallery: true });
    Object.assign(fs, real);
    assert.ok(await keptSomewhere(place, "d/A.md", "# A\n\nNEW\n"), `the newer words never taken away (${JSON.stringify(done)})`);
    assert.ok(await keptSomewhere(place, "d/A.md", "# A\n\nOLD\n"), "the older in the trash");
    assert.ok(await keptSomewhere(place, "d/B.md", "# B\n"));
  });

  // ---------- S3-1c: put back across volumes while another program makes something at its name ----------
  for (const shape of ["file", "folder"]) {
    await check(`S3-1c restore over another's ${shape}`, async () => {
      const place = await folder({ "x.md": "# X\n\nOLD\n", "e/f.md": "# F\n" }, lifecycle);
      opened.push(place);
      const gone = shape === "file" ? await lifecycle.remove(place.side(), { fileId: place.idAt("x.md"), gallery: true }) : await lifecycle.remove(place.side(), { dir: "e", gallery: true });
      assert.equal(gone.where, "gallery", JSON.stringify(gone));
      const official = shape === "file" ? place.at("x.md") : place.at("e");
      const other = shape === "file" ? official : path.join(official, "other.md");
      disk({ volumes: [place.root, place.state], onCopy: async (phase) => { if (phase === "before") await write(other, "NEW of another program\n"); } });
      const back = await lifecycle.restore(place.side(), { entry: gone.entry });
      Object.assign(fs, real);
      assert.equal(await read(other), "NEW of another program\n", `the other program's file never taken away (${JSON.stringify(back)})`);
      assert.deepEqual([back.ok, back.status, back.reason], [false, 409, "taken"], JSON.stringify(back));
      const item = path.join(place.state, "trash", gone.entry.id, "item", shape === "file" ? "x.md" : "e");
      assert.ok(await exists(item), "the trash's item where it was");
      assert.deepEqual((await fs.readdir(place.root)).filter((name) => name.startsWith(".")), [], "no temp file left in the folder");
      if (shape === "folder") assert.deepEqual(await fs.readdir(official), ["other.md"], "nothing of the copy in the other program's folder");
    });
  }

  // ---------- S3-2: a bin whose answer does not say what it did ----------
  let binned = 0;
  // A bin of this file's: the system took the original (a folder: its file `part` alone with `part`), then another program made one of
  // its name (unless `part`); it answers `reason`.
  const unsureBin = (reason, { part = null } = {}) => ({
    kind: "test",
    async put(target) {
      const into = path.join(temporary, "unsure-bin", String(++binned));
      await fs.mkdir(into, { recursive: true });
      if (part) await fs.rename(path.join(target, part), path.join(into, part));
      else {
        await fs.rename(target, path.join(into, path.basename(target)));
        if (path.extname(target)) await write(target, "NEW of another program\n");
        else await write(path.join(target, "新.md"), "NEW of another program\n");
      }
      return { ok: false, reason };
    },
    restore: async () => ({ ok: false, reason: "gone" }),
  });
  for (const [reason, part, what] of [["still", null, "dir"], ["put", null, "dir"], ["shell", null, "file"], ["put", "A.md", "dir"]]) {
    await check(`S3-2 ${reason}${part ? " (a part)" : ""} of a ${what}`, async () => {
      const unsure = createDocumentLifecycle({ files, states, logger: quiet, trash: unsureBin(reason, { part }) });
      const place = await folder({ "d/A.md": "# A\n", "d/B.md": "# B\n", "x.md": "# X\n" }, unsure);
      opened.push(place);
      const target = what === "dir" ? { dir: "d" } : { fileId: place.idAt("x.md") };
      const first = await unsure.remove(place.side(), target);
      // The workbench's flow: a question answered yes asked again with gallery (and what the question gave back).
      const second = first.ask ? await unsure.remove(place.side(), { ...target, gallery: true, confirm: first.confirm }) : null;
      const left = what === "dir" ? (part ? place.at("d/B.md") : place.at("d/新.md")) : place.at("x.md");
      assert.ok(await exists(left), `what is at its name now never moved (${JSON.stringify([first, second])})`);
      assert.deepEqual(await trashed(place), [], "nothing in Gallery's trash");
      assert.deepEqual([first.ok, first.status, first.reason, first.ask], [false, 409, "unsure", undefined], JSON.stringify(first));
    });
  }
  // A bin that did nothing (said for sure): asked, the answer bound to the item asked about.
  await check("S3-2 the answer bound to the item", async () => {
    const network = createDocumentLifecycle({ files, states, logger: quiet, trash: { kind: "test", put: async () => ({ ok: false, reason: "network" }), restore: async () => ({ ok: false, reason: "gone" }) } });
    const place = await folder({ "d/A.md": "# A\n", "e/C.md": "# C\n" }, network);
    opened.push(place);
    const asked = await network.remove(place.side(), { dir: "d" });
    assert.deepEqual([asked.ok, asked.ask, asked.reason, typeof asked.confirm], [true, "confirm", "network", "string"], JSON.stringify(asked));
    // Made again by another program while the question stood.
    await fs.rm(place.at("d"), { recursive: true });
    await write(place.at("d/新.md"), "NEW of another program\n");
    const answered = await network.remove(place.side(), { dir: "d", gallery: true, confirm: asked.confirm });
    assert.equal(await read(place.at("d/新.md")), "NEW of another program\n", `never moved (${JSON.stringify(answered)})`);
    assert.deepEqual([answered.ok, answered.status, answered.reason], [false, 409, "changed"], JSON.stringify(answered));
    assert.deepEqual(await trashed(place), []);
    // The same item: into Gallery's trash, once.
    const again = await network.remove(place.side(), { dir: "e" });
    const yes = await network.remove(place.side(), { dir: "e", gallery: true, confirm: again.confirm });
    assert.deepEqual([yes.ok, yes.where], [true, "gallery"], JSON.stringify(yes));
    assert.ok(!(await exists(place.at("e"))));
    const stale = await network.remove(place.side(), { dir: "d", gallery: true, confirm: again.confirm });
    assert.deepEqual([stale.ok, stale.reason], [false, "confirm"], `an answer of another item, or one used: refused (${JSON.stringify(stale)})`);
    assert.ok(await exists(place.at("d/新.md")));
  });

  // ---------- S3-4: an old 撤销 and another item of the name in the bin ----------
  await check("S3-4 an old undo", async () => {
    const place = await folder({ "a/x.md": "# X\n", "b/x.md": "# UNRELATED\n" }, lifecycle);
    opened.push(place);
    const x = place.idAt("a/x.md");
    const u = place.idAt("b/x.md");
    const first = await lifecycle.remove(place.side(), { fileId: x });
    assert.equal(first.where, "system", JSON.stringify(first));
    // The bin emptied (the system's own 清空回收站), then the other x.md deleted into it: the same free name.
    const kept = lifecycle.undoOf(first.undo);
    await fs.rm(kept.handle.stored, { force: true });
    if (kept.handle.info) await fs.rm(kept.handle.info, { force: true });
    const second = await lifecycle.remove(place.side(), { fileId: u });
    assert.equal(lifecycle.undoOf(second.undo).handle.stored, kept.handle.stored, "the bin gave it the same name");
    const back = await lifecycle.restore(place.side(), { undo: first.undo });
    assert.ok(!(await exists(place.at("a/x.md"))) || (await read(place.at("a/x.md"))) !== "# UNRELATED\n", `the other file never put back as this one (${JSON.stringify(back)})`);
    assert.deepEqual([back.ok, back.status, back.reason], [false, 409, "gone"], JSON.stringify(back));
    assert.equal(await read(kept.handle.stored), "# UNRELATED\n", "left in the bin");
    assert.notEqual(files.get(x).state, "present", "x's record not taken back");
    const info = lifecycle.undoOf(second.undo).handle.info;
    if (info) assert.ok(await exists(info), "its record in the bin kept");
    const its = await lifecycle.restore(place.side(), { undo: second.undo });
    assert.equal(its.ok, true, JSON.stringify(its));
    assert.equal(await read(place.at("b/x.md")), "# UNRELATED\n", "its own 撤销 puts it back");
    assert.equal(files.get(u).state, "present");
  });

  // The bin alone (a folder bin's, the tests'): the same with no lifecycle.
  await check("S3-4 the bin's restore", async () => {
    const bin = systemTrash({ env: { GALLERY_SYSTEM_TRASH: path.join(temporary, "bin") } });
    const a = path.join(temporary, "bin-a", "x.md");
    const b = path.join(temporary, "bin-b", "x.md");
    await write(a, "# X\n");
    await write(b, "# UNRELATED\n");
    const first = await bin.put(a);
    await fs.rm(first.handle.stored);
    await fs.rm(first.handle.info);
    const second = await bin.put(b);
    assert.equal(second.handle.stored, first.handle.stored, "the same free name");
    assert.deepEqual(await bin.restore(first.handle), { ok: false, reason: "gone" }, "another item at its name: gone");
    assert.ok(!(await exists(a)));
    assert.ok(await exists(second.handle.info), "the other's record in the bin kept");
    assert.deepEqual(await bin.restore(second.handle), { ok: true });
    assert.equal(await read(b), "# UNRELATED\n");
  });

  if (failed.length) throw new Error(`trash-across: ${failed.length} failed: ${failed.join(", ")}`);
  console.log("trash-across ok");
} finally {
  Object.assign(fs, real);
  for (const each of opened) await each.runtime.close().catch(() => {});
  await files.flush().catch(() => {});
  await fs.rm(temporary, { recursive: true, force: true }).catch(() => {});
}
