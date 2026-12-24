import { removedAtExit } from "./workspace-env.mjs"; // (its temporary folder taken away however the test ends, but killed)
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { newFolderId } from "../../src/core/ids.mjs";
import { UNSAID_WAIT, createFileRegistry } from "../../src/server/file-registry.mjs";
import { lightFilesOf } from "../../src/server/folder-light.mjs";
import { ListingMap } from "../../src/server/folder-tree-index.mjs";
import { UNSAID } from "../../src/shared/there.mjs";
import { DISKS, Disk, openDisks, randomOf } from "../registry-oracle.mjs";

// Three answers to "is the file there" (src/shared/there.mjs; docs/folders.md "Three answers"): a file the disk says nothing of for a
// moment (EACCES, EPERM, EBUSY, EIO: held by another program, an antivirus, a share that stumbled) never costs a document its id. On a
// made-up disk (tests/registry-oracle.mjs) whose looks fail as it is told: first each case by itself, then random sequences through two
// registries, one the disk always answers, one it stumbles for: once everything is said again, every file the one knows the other knows too.

const temporary = removedAtExit(await fs.mkdtemp(path.join(os.tmpdir(), "gallery-registry-unsaid-")));
const close = openDisks();
const CODES = ["EACCES", "EPERM", "EBUSY", "EIO"];
let worlds = 0;
let texts = 0;
const text = ({ size = 2000, nativeId = null } = {}) => ({ sha256: createHash("sha256").update(`text ${++texts}`).digest("hex"), size: size + texts, nativeId });
const NATIVE = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const formatOf = (relative) => (/\.html$/.test(relative) ? "gallery-html" : /\.json$/.test(relative) ? "json" : "markdown");

/** A made-up disk whose looks at the paths of `silent` (absolute) fail, and whose reads of those of `shut` do. */
class Stumbling extends Disk {
  silent = new Set();
  shut = new Set();
  stat(target) {
    if (this.silent.has(target)) throw Object.assign(new Error(`${target} does not say`), { code: CODES[target.length % CODES.length] });
    return super.stat(target);
  }
}

/** Two registered folders on such a disk; `side()` a registry over them with its own listings, `take` a round of one as the folder's runtime gives it. */
function world({ kind = "ntfs", random = () => 0.99 } = {}) {
  const key = `unsaid-${++worlds}-${process.pid}`;
  const disk = new Stumbling(key, kind, random);
  const folders = ["A", "B"].map((name) => ({ id: newFolderId(), root: disk.rootOf(name) }));
  const at = (folder, relative) => path.join(folder.root, ...relative.split("/"));
  const filesIn = (folder) => [...disk.files.keys()].filter((target) => target.startsWith(folder.root + path.sep)).map((target) => target.slice(folder.root.length + 1).split(path.sep).join("/")).sort();
  const sides = [];
  const w = {
    disk, folders, at, filesIn,
    put: (folder, relative, words = text()) => disk.write(at(folder, relative), words),
    move: (folder, from, to, other = folder) => disk.rename(at(folder, from), at(other, to)),
    /** `paths` of `folder` say nothing from now on (`shut`: they are there, what they hold does not read); none: every one says again. */
    hush: (folder, paths) => paths.forEach((relative) => disk.silent.add(at(folder, relative))),
    shut: (folder, paths) => paths.forEach((relative) => disk.shut.add(at(folder, relative))),
    speak: () => { disk.silent.clear(); disk.shut.clear(); },
    /** `light`: its JSON files are given a record only once used (src/server/folder-light.mjs), as in a folder of very many files. */
    side({ light = false } = {}) {
      const reg = createFileRegistry({ data: path.join(temporary, `${key}-${sides.length}`), rootOf: (id) => folders.find((folder) => folder.id === id)?.root ?? null, logger: { warn() {} }, platform: light && kind === "ntfs" ? "win32" : "linux", now: () => Math.round(disk.now), probe: () => true, replaced: () => false, referenced: () => false });
      const docs = new Map(folders.map((folder) => [folder, new ListingMap()]));
      const lights = new Map(light ? folders.map((folder) => [folder, lightFilesOf(reg, folder.id, { over: 0, under: 0 })]) : []);
      const side = {
        reg, docs, lights, again: new Map(folders.map((folder) => [folder, new Set()])),
        /** The paths `news` of `folder` looked at as a batch does (null: the folder read whole): what is not said is left as the listing had it.
            `stale`: names a level read before those changes gives as well. */
        async take(folder, news = null, stale = []) {
          const listing = docs.get(folder);
          const unsaid = new Set();
          if (news === null) listing.replaceAll(filesIn(folder).map((relative) => [relative, formatOf(relative)]));
          else {
            listing.forget();
            for (const relative of news) {
              if (disk.silent.has(at(folder, relative))) unsaid.add(relative);
              else if (disk.files.has(at(folder, relative))) listing.set(relative, listing.get(relative) ?? formatOf(relative));
              else listing.delete(relative);
            }
          }
          for (const relative of stale) listing.set(relative, listing.get(relative) ?? formatOf(relative));
          const touched = new Set([...(news ?? []), ...stale]);
          if (news === null) await lights.get(folder)?.ended(listing.size, true);
          const { present, ...parted } = lights.get(folder)?.part(listing, touched) ?? { present: listing };
          const done = await reg.reconcile(folder.id, present, {
            touched, full: news === null, explicit: new Map(), unsaid, older: true, ...parted,
            statOf: async (relative) => (disk.silent.has(at(folder, relative)) ? UNSAID : disk.evidence(at(folder, relative))),
            readOf: async (relative) => (disk.silent.has(at(folder, relative)) || disk.shut.has(at(folder, relative)) ? UNSAID : disk.content(at(folder, relative))),
          });
          for (const relative of done.nowhere) if (!reg.at(folder.id, relative)) listing.delete(relative);
          lights.get(folder)?.given(done.claimed, done.known, { whole: news === null });
          side.again.set(folder, new Set(done.unsaid));
          return done;
        },
        at: (folder, relative) => reg.at(folder.id, relative)?.fileId ?? null,
        state: (fileId) => reg.get(fileId)?.state ?? null,
      };
      sides.push(side);
      return side;
    },
    async end() {
      for (const side of sides) await side.reg.close();
      disk.close();
    },
  };
  return w;
}

// ---------- each case by itself ----------
{
  // A document renamed, its new name not to be looked at for a moment: neither gone nor a new one, then the same one.
  const w = world();
  const [A] = w.folders;
  const s = w.side();
  w.put(A, "a.md");
  w.put(A, "b.md");
  await s.take(A);
  const [a, b] = [s.at(A, "a.md"), s.at(A, "b.md")];
  w.move(A, "a.md", "c.md");
  w.hush(A, ["c.md"]);
  let done = await s.take(A, ["a.md", "c.md"]);
  assert.deepEqual([done.lost, done.made, done.moved], [[], [], []], "nothing is said of a rename whose new name does not say");
  assert.equal(s.state(a), "present", "the document is not marked missing");
  assert.deepEqual([...done.unsaid].sort(), ["a.md", "c.md"], "both names are to be looked at again");
  w.disk.pass(1000);
  w.speak();
  done = await s.take(A, ["a.md", "c.md"]);
  assert.deepEqual(done.moved.map(({ fileId, to }) => [fileId, to]), [[a, "c.md"]], "said a second later: renamed, the same document");
  assert.deepEqual(done.unsaid, []);
  assert.equal(s.at(A, "b.md"), b);
  await w.end();
}
{
  // The same, the file written again under its new name (another inode): only its content tells it, and it does not read.
  const w = world();
  const [A] = w.folders;
  const s = w.side();
  w.put(A, "a.html", text({ nativeId: NATIVE(1) }));
  await s.take(A);
  const a = s.at(A, "a.html");
  s.reg.touch(a, { ...w.disk.evidence(w.at(A, "a.html")), ...w.disk.content(w.at(A, "a.html")) });
  const words = w.disk.files.get(w.at(A, "a.html")).text;
  w.disk.leave(w.at(A, "a.html"));
  w.put(A, "x/a.html", words);
  w.shut(A, ["x/a.html"]); // (it is there, another program holds it: it does not read)
  await s.take(A, ["a.html", "x/a.html"]);
  assert.equal(s.at(A, "x/a.html"), null, "a file whose content does not read is not made a new document while another may be it");
  assert.equal(s.state(a), "present", "the one gone waits for it");
  w.disk.pass(5000);
  w.speak();
  const done = await s.take(A, ["a.html", "x/a.html"]);
  assert.deepEqual(done.moved.map(({ fileId, to }) => [fileId, to]), [[a, "x/a.html"]], "told by its Native ID once it reads");
  await w.end();
}
{
  // Three documents changing places, one of the names not said: no one takes another's place, then each is at its own.
  const w = world();
  const [A] = w.folders;
  const s = w.side();
  for (const name of ["a.html", "b.html", "c.html"]) w.put(A, name, text({ nativeId: NATIVE("abc".indexOf(name[0]) + 1) }));
  await s.take(A);
  for (const name of ["a.html", "b.html", "c.html"]) s.reg.touch(s.at(A, name), { ...w.disk.evidence(w.at(A, name)), ...w.disk.content(w.at(A, name)) });
  const [a, b, c] = ["a.html", "b.html", "c.html"].map((name) => s.at(A, name));
  w.move(A, "a.html", "t");
  w.move(A, "b.html", "a.html");
  w.move(A, "c.html", "b.html");
  w.move(A, "t", "c.html");
  for (const quiet of [["a.html"], ["b.html"], ["c.html"], ["a.html", "c.html"]]) {
    w.hush(A, quiet);
    const done = await s.take(A, ["a.html", "b.html", "c.html"]);
    assert.deepEqual([done.moved, done.made, done.lost], [[], [], []], `${quiet}: nothing decided`);
    w.speak();
    w.disk.pass(1000);
  }
  await s.take(A, ["a.html", "b.html", "c.html"]);
  assert.deepEqual([s.at(A, "c.html"), s.at(A, "a.html"), s.at(A, "b.html")], [a, b, c], "each followed to where it went");
  await w.end();
}
{
  // Moved into another folder: the old place, or the new one, not to be looked at.
  const w = world();
  const [A, B] = w.folders;
  const s = w.side();
  w.put(A, "a.md");
  w.put(A, "b.md");
  await s.take(A);
  await s.take(B);
  const [a, b] = [s.at(A, "a.md"), s.at(A, "b.md")];
  w.move(A, "a.md", "in/a.md", B);
  w.hush(A, ["a.md"]);
  await s.take(B, ["in/a.md"]);
  assert.equal(s.at(B, "in/a.md"), null, "whether the other folder's document left its place is not said: no new document made of it");
  assert.equal(s.state(a), "present");
  w.speak();
  w.disk.pass(1000);
  await s.take(B, ["in/a.md"]);
  assert.equal(s.at(B, "in/a.md"), a, "followed into the other folder");
  await s.take(A, ["a.md"]);
  w.move(A, "b.md", "in/b.md", B);
  w.hush(B, ["in/b.md"]);
  await s.take(B, ["in/b.md"]);
  await s.take(A, ["b.md"]);
  assert.equal(s.state(b), "missing", "the folder it left has nothing not said: it is gone there");
  w.speak();
  w.disk.pass(5000);
  await s.take(B, ["in/b.md"]);
  assert.equal(s.at(B, "in/b.md"), b, "followed once its new place says");
  await w.end();
}
{
  // A file nobody may read: it is left alone for good, and what is gone beside it is said gone once it waited long enough.
  const w = world();
  const [A] = w.folders;
  const s = w.side();
  for (const name of ["a.md", "b.md", "c.md"]) w.put(A, name);
  await s.take(A);
  const [a, b] = [s.at(A, "a.md"), s.at(A, "b.md")];
  w.hush(A, ["a.md"]);
  w.disk.leave(w.at(A, "b.md"));
  await s.take(A, ["a.md", "b.md"]);
  assert.equal(s.state(b), "present");
  w.disk.pass(5000);
  await s.take(A, ["a.md", "b.md"]);
  assert.equal(s.state(b), "present", "still waiting");
  w.disk.pass(UNSAID_WAIT);
  const done = await s.take(A, ["a.md", "b.md"]);
  assert.equal(s.state(b), "missing", "waited long enough");
  assert.deepEqual(done.unsaid, ["a.md"], "the one that never says is still not said");
  assert.equal(s.at(A, "a.md"), a, "and keeps its document");
  // (another gone later waits for no one: the file has not said anything for long)
  w.disk.leave(w.at(A, "c.md"));
  assert.equal((await s.take(A, ["c.md"])).lost.length, 1);
  await s.take(A);
  assert.equal(s.at(A, "a.md"), a, "a read of the whole folder takes it for gone no more than a batch does");
  await w.end();
}
{
  // The folder itself does not say: nothing of the round is taken, all of it to be looked at again. A folder in it neither.
  const w = world();
  const [A] = w.folders;
  const s = w.side();
  w.put(A, "x/a.md");
  w.put(A, "b.md");
  await s.take(A);
  const [a, b] = [s.at(A, "x/a.md"), s.at(A, "b.md")];
  const roots = [...w.disk.roots];
  w.disk.silent.add(A.root);
  s.docs.get(A).delete("b.md");
  const done = await s.reg.reconcile(A.id, s.docs.get(A), { touched: new Set(["b.md"]), explicit: new Map(), statOf: async () => null });
  assert.deepEqual([done.skipped, done.unsaid, s.state(b)], ["absent", ["b.md"], "present"]);
  w.speak();
  assert.deepEqual([...w.disk.roots], roots);
  s.docs.get(A).replaceAll([["b.md", "markdown"]]); // (the listing lost the folder x, which does not say)
  const next = await s.reg.reconcile(A.id, s.docs.get(A), { touched: new Set(["x"]), unsaid: new Set(["x"]), explicit: new Map(), statOf: async (relative) => w.disk.evidence(w.at(A, relative)) });
  assert.deepEqual([next.lost, s.state(a), next.unsaid], [[], "present", ["x"]], "a folder that does not say gives nothing in it up");
  await w.end();
}
{
  // What a write is refused by is as it was: evidence of another's file where the other's place is not said is not taken, nor split from.
  const w = world();
  const [A] = w.folders;
  const s = w.side();
  w.put(A, "a.md");
  w.put(A, "b.md");
  await s.take(A);
  const [a, b] = [s.at(A, "a.md"), s.at(A, "b.md")];
  const other = { ...w.disk.evidence(w.at(A, "b.md")) };
  assert.equal(s.reg.another(a, other), false, "b.md is where it was: a.md written after it is a.md");
  w.hush(A, ["b.md"]);
  assert.equal(s.reg.another(a, other), true, "not said: the write is refused, as it was before");
  assert.equal(s.reg.touch(a, other), null);
  const known = await s.reg.register({ folderId: A.id, relativePath: "a.md", evidence: other });
  assert.equal(known.fileId, a, "registered there again: the document stays, never split for it");
  assert.equal(s.state(a), "present");
  assert.equal(s.at(A, "b.md"), b);
  await w.end();
}

{
  // News of some of the names alone, while others still wait: two documents of no Native ID that changed places, one name not said; then the
  // news of that one by itself, or of another file's, or none at all (a level taken in, a change of Gallery's own).
  for (const second of [["d.md"], ["b.md"], [], ["c.md"]]) {
    const w = world();
    const [A] = w.folders;
    const s = w.side();
    for (const name of ["b.md", "c.md", "d.md"]) w.put(A, name);
    await s.take(A);
    const [b, c, d] = ["b.md", "c.md", "d.md"].map((name) => s.at(A, name));
    w.move(A, "c.md", "t");
    w.move(A, "d.md", "c.md");
    w.move(A, "t", "d.md");
    w.hush(A, ["d.md"]);
    await s.take(A, ["c.md", "d.md"]);
    w.disk.pass(300);
    if (second.includes("c.md")) await s.take(A, ["b.md"]); // (still not said: a round of another file's news leaves both waiting)
    w.speak();
    await s.take(A, second);
    if (s.again.get(A).size) await s.take(A, s.again.get(A));
    assert.deepEqual(["b.md", "c.md", "d.md"].map((name) => s.at(A, name)), [b, d, c], `news of ${second.join(" ") || "nothing"} alone: each followed`);
    await w.end();
  }
}
{
  // A file not said for longer than anything waits, then readable, and its folder renamed: the news names the folders alone.
  const w = world();
  const [A] = w.folders;
  const s = w.side();
  w.put(A, "x/a.md");
  w.put(A, "b.md");
  await s.take(A);
  const a = s.at(A, "x/a.md");
  w.hush(A, ["x/a.md"]);
  await s.take(A, ["x/a.md"]);
  w.disk.pass(UNSAID_WAIT + 1000);
  await s.take(A, ["x/a.md"]);
  w.speak();
  w.move(A, "x/a.md", "z/a.md");
  const listing = s.docs.get(A);
  listing.forget();
  listing.delete("x/a.md");
  listing.set("z/a.md", "markdown");
  const done = await s.reg.reconcile(A.id, listing, { touched: new Set(["x", "z"]), explicit: new Map(), statOf: async (relative) => w.disk.evidence(w.at(A, relative)), readOf: async (relative) => w.disk.content(w.at(A, relative)) });
  assert.deepEqual(done.moved.map(({ fileId, to }) => [fileId, to]), [[a, "z/a.md"]], "followed with its folder");
  assert.deepEqual(done.unsaid, []);
  await w.end();
}
{
  // One file after another not said, longer than anything waits: a document only its content tells is told by it once its own wait is over.
  for (const native of [true, false]) {
    const w = world();
    const [A] = w.folders;
    const s = w.side();
    const [from, to] = native ? ["a.html", "y/new.html"] : ["a.md", "y/a.md"];
    w.put(A, from, text({ nativeId: native ? NATIVE(1) : null }));
    for (let n = 0; n < 6; n++) w.put(A, `n${n}.md`);
    await s.take(A);
    const a = s.at(A, from);
    s.reg.touch(a, { ...w.disk.evidence(w.at(A, from)), ...w.disk.content(w.at(A, from)) });
    const words = w.disk.files.get(w.at(A, from)).text;
    w.disk.leave(w.at(A, from));
    w.put(A, to, words); // (its bytes at another name: another inode)
    w.hush(A, ["n0.md"]);
    await s.take(A, [from, to, "n0.md"]);
    for (let n = 1; n < 6; n++) {
      w.disk.pass(8000);
      w.speak();
      w.hush(A, [`n${n}.md`]);
      await s.take(A, [...s.again.get(A), `n${n}.md`]);
      assert.equal(s.state(a), "present", `${n}: never given up while it may be told`);
    }
    assert.equal(s.at(A, to), a, "told by what it holds");
    await w.end();
  }
}

// ---------- random sequences ----------
const NAMES = ["a.md", "b.md", "c.html", "d.html", "x/a.md", "x/e.html", "y/f.md", "y/a.md"];
async function sequence(seed) {
  const random = randomOf(seed * 7919 + 5);
  const chance = (part) => random() < part;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const kind = pick(["ntfs", "ext", "ext", "share"]);
  const w = world({ kind, random });
  const { disk } = w;
  const clear = w.side();
  const stumbling = w.side();
  if (process.env.UNSAID_DEBUG) for (const [name, side] of [["clear", clear], ["stumbling", stumbling]]) {
    const take = side.take;
    side.take = async (folder, news) => {
      const done = await take.call(side, folder, news);
      log.push(`    ${name} ${folder === w.folders[0] ? "A" : "B"} ${news ? [...news] : "whole"}: moved ${done.moved.map((e) => `${e.fileId.slice(0, 4)} ${e.from}>${e.to}(${e.by})`)} made ${done.made.map((p) => `${p}=${side.at(folder, p)?.slice(0, 4)}`)} lost ${done.lost.map((e) => `${e.fileId.slice(0, 4)} ${e.path}`)} unsaid ${done.unsaid} deferred ${done.deferred}`);
      return done;
    };
  }
  const log = [];
  // Which document each file is, by what was done to it: a path -> its number; and each side's id of that number, from when it first had one.
  const truth = new Map();
  const ids = new Map([[clear, new Map()], [stumbling, new Map()]]);
  let documents = 0;
  const gone = new Set();
  const compare = () => {
    const said = () => `\n  ${log.join("\n  ")}`;
    for (const folder of w.folders) for (const relative of NAMES) {
      const which = truth.get(w.at(folder, relative));
      const right = (side) => {
        const id = side.at(folder, relative);
        if (which === undefined) return id === null;
        const known = ids.get(side);
        if (!known.has(which) && id !== null && ![...known.values()].includes(id)) known.set(which, id);
        return known.get(which) === id;
      };
      const [one, other] = [right(clear), right(stumbling)];
      // (what an inode given again, a disk with none, leave the registry no way to know, it does not know here either)
      if (one) assert.ok(other, `seed ${seed} (${kind}): ${folder === w.folders[0] ? "A" : "B"} ${relative} is another document${said()}`);
      else unknown++;
    }
    for (const which of gone) {
      const [mine, theirs] = [clear, stumbling].map((side) => ids.get(side).get(which));
      if (mine && theirs && clear.state(mine) === "missing") assert.notEqual(stumbling.state(theirs), "present", `seed ${seed} (${kind}): a document gone is there${said()}`);
    }
  };
  const read = (side, folder, relative) => {
    const id = side.at(folder, relative);
    if (id && disk.files.has(w.at(folder, relative))) side.reg.touch(id, { ...disk.evidence(w.at(folder, relative)), ...disk.content(w.at(folder, relative)) });
  };
  let natives = 0;
  const words = (relative) => text({ size: pick([200, 3000]), nativeId: /html$/.test(relative) ? `${String(++natives).padStart(8, "0")}-1111-4111-8111-111111111111` : null });
  const make = (folder, relative) => {
    w.put(folder, relative, words(relative));
    truth.set(w.at(folder, relative), ++documents);
  };
  const follow = (from, to) => {
    truth.set(to, truth.get(from));
    truth.delete(from);
  };
  for (const folder of w.folders) for (const relative of NAMES) if (chance(0.7)) make(folder, relative);
  for (const side of [clear, stumbling]) for (const folder of w.folders) {
    await side.take(folder);
    for (const relative of NAMES) read(side, folder, relative);
  }
  compare();
  let stumbled = 0;
  for (let step = 0; step < 10; step++) {
    const news = new Map(w.folders.map((folder) => [folder, new Set()]));
    // (no path twice in a step: which file it is then hangs on the order the news of it comes in, 0.5.3 too)
    const free = (folder, relative) => !news.get(folder).has(relative);
    for (let n = 1 + Math.floor(random() * 3); n > 0; n--) {
      const folder = pick(w.folders);
      const there = w.filesIn(folder).filter((relative) => free(folder, relative));
      const from = there.length ? pick(there) : null;
      const to = pick(NAMES);
      const other = chance(0.2) ? w.folders.find((each) => each !== folder) : folder;
      const open = !disk.files.has(w.at(other, to)) && free(other, to);
      const what = pick(["make", "rename", "rename", "rename", "swap", "swap", "remove", "write", "replace", "again"]);
      if (what === "make" && !disk.files.has(w.at(folder, to)) && free(folder, to)) {
        make(folder, to);
        news.get(folder).add(to);
      } else if (what === "rename" && from && open) {
        w.move(folder, from, to, other);
        follow(w.at(folder, from), w.at(other, to));
        news.get(folder).add(from);
        news.get(other).add(to);
      } else if (what === "swap" && there.length > 1) {
        const second = pick(there.filter((each) => each !== from));
        w.move(folder, from, "t");
        w.move(folder, second, from);
        w.move(folder, "t", second);
        follow(w.at(folder, from), "t");
        follow(w.at(folder, second), w.at(folder, from));
        follow("t", w.at(folder, second));
        news.get(folder).add(from).add(second);
      } else if (what === "remove" && from) {
        disk.leave(w.at(folder, from));
        gone.add(truth.get(w.at(folder, from)));
        truth.delete(w.at(folder, from));
        news.get(folder).add(from);
      } else if (what === "write" && from) {
        disk.rewrite(w.at(folder, from), { ...words(from), nativeId: disk.files.get(w.at(folder, from)).text.nativeId });
        news.get(folder).add(from);
      } else if (what === "replace" && from) {
        w.put(folder, "t", { ...words(from), nativeId: disk.files.get(w.at(folder, from)).text.nativeId });
        w.move(folder, "t", from);
        news.get(folder).add(from);
      } else if (what === "again" && from) {
        // Its bytes at another name, itself gone (a move across volumes).
        if (!open || other !== folder) continue;
        const { text: same } = disk.files.get(w.at(folder, from));
        disk.leave(w.at(folder, from));
        w.put(folder, to, same);
        follow(w.at(folder, from), w.at(folder, to));
        news.get(folder).add(from).add(to);
      } else continue;
      log.push(`${what} ${folder === w.folders[0] ? "A" : "B"} ${from} ${to}`);
    }
    // In one order both: a folder's round after the other's.
    const order = chance(0.5) ? w.folders : [...w.folders].reverse();
    for (const folder of order) if (news.get(folder).size) await clear.take(folder, news.get(folder));
    // The other: some of what is there, or was, says nothing in the first rounds; its news now and then a name at a time.
    const all = w.folders.flatMap((folder) => [...news.get(folder)].map((relative) => [folder, relative]));
    for (const [folder, relative] of all) if (chance(0.4)) (chance(0.7) ? w.hush : w.shut)(folder, [relative]);
    const hushed = disk.silent.size + disk.shut.size;
    stumbled += hushed;
    log.push(`  silent ${[...disk.silent].map((each) => path.basename(path.dirname(each)) + "/" + path.basename(each)).join(" ")}; shut ${[...disk.shut].map((each) => path.basename(each)).join(" ")}`);
    const started = disk.now;
    for (const folder of order) if (news.get(folder).size) await stumbling.take(folder, news.get(folder));
    for (const wait of [1000, 5000]) {
      if (chance(0.5)) w.speak();
      else if (chance(0.5)) for (const target of [...disk.silent]) if (chance(0.5)) disk.silent.delete(target);
      disk.pass(Math.max(0, started + wait - disk.now));
      for (const folder of order) if (stumbling.again.get(folder).size) await stumbling.take(folder, stumbling.again.get(folder));
    }
    w.speak();
    for (const folder of order) if (stumbling.again.get(folder).size) await stumbling.take(folder, stumbling.again.get(folder));
    for (const folder of w.folders) assert.equal(stumbling.again.get(folder).size, 0, `seed ${seed}: everything said, nothing left to look at\n  ${log.join("\n  ")}`);
    if (chance(0.2)) for (const side of [clear, stumbling]) for (const folder of order) await side.take(folder);
    for (const side of [clear, stumbling]) for (const folder of w.folders) for (const relative of NAMES) read(side, folder, relative);
    disk.pass(60_000);
    compare();
  }
  await w.end();
  return stumbled;
}
/**
 * Changes that come while earlier ones still wait for the disk's word: each round's news holds what changed in it, and only now and then
 * what is to be looked at again. Renames, exchanges and deletes in one folder, on a disk that gives no inode twice, so that every file can
 * be told: once everything says, each document is where its file is, and one deleted is not there.
 */
async function overlapping(seed) {
  const random = randomOf(seed * 104729 + 11);
  const chance = (part) => random() < part;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const w = world({ kind: "ext", random });
  const { disk, folders: [folder] } = w;
  const side = w.side();
  const log = [];
  for (const relative of NAMES) if (chance(0.7)) w.put(folder, relative, text({ nativeId: null }));
  await side.take(folder);
  const truth = new Map(w.filesIn(folder).map((relative) => [relative, side.at(folder, relative)]));
  const move = (from, to) => {
    w.move(folder, from, to);
    truth.set(to, truth.get(from));
    truth.delete(from);
  };
  const gone = [];
  const waiting = () => side.again.get(folder);
  const take = async (news) => {
    const again = waiting();
    const stale = chance(0.3) ? NAMES.filter((relative) => !disk.files.has(w.at(folder, relative)) && chance(0.4)) : [];
    await side.take(folder, news, stale);
    if (stale.length) log.push(`  (listed as before: ${stale})`);
    if (news) for (const each of again) if (!news.has(each)) waiting().add(each); // (asked again at its own time)
    log.push(`  ${news ? [...news] : "whole"}; to be looked at again: ${[...waiting()]}`);
  };
  for (let step = 1 + Math.floor(random() * 8); step > 0; step--) {
    const news = new Set();
    for (let n = 1 + Math.floor(random() * 2); n > 0; n--) {
      const there = w.filesIn(folder).filter((relative) => !news.has(relative));
      const [from, to] = [there.length ? pick(there) : null, pick(NAMES)];
      const what = pick(["rename", "rename", "swap", "remove"]);
      const was = new Set(news);
      if (what === "rename" && from && !news.has(to) && !disk.files.has(w.at(folder, to))) {
        move(from, to);
        news.add(from).add(to);
      } else if (what === "swap" && there.length > 1) {
        const second = pick(there.filter((each) => each !== from));
        for (const [one, other] of [[from, "t"], [second, from], ["t", second]]) move(one, other);
        news.add(from).add(second);
      } else if (what === "remove" && from) {
        disk.leave(w.at(folder, from));
        gone.push(truth.get(from));
        truth.delete(from);
        news.add(from);
      } else continue;
      log.push(`${what} ${[...news].filter((relative) => !was.has(relative)).join(" ")}`);
    }
    for (const silences of [disk.silent, disk.shut]) for (const target of [...silences]) if (chance(0.35)) silences.delete(target);
    for (const relative of NAMES) if (chance(0.07) || (news.has(relative) && chance(0.3))) (chance(0.7) ? w.hush : w.shut)(folder, [relative]);
    const all = new Set([...news, ...(chance(0.5) ? waiting() : [])]);
    if (all.size) await take(all);
    if (chance(0.15)) await take(null);
    disk.pass(200 + random() * 3000); // (all of them within UNSAID_WAIT: what waited longer is decided by what is said by then)
  }
  w.speak();
  for (let round = 0; round < 3 && waiting().size; round++) await take(waiting());
  await take(null);
  for (const [relative, id] of truth) assert.equal(side.at(folder, relative), id, `seed ${seed}: ${relative} is another document\n  ${log.join("\n  ")}`);
  for (const id of gone) assert.equal(side.state(id), "missing", `seed ${seed}: one deleted is there\n  ${log.join("\n  ")}`);
  await w.end();
}
/**
 * The same in a folder whose JSON files have a record only once used: some are, the rest are files the folder lists and nothing more. Beside
 * it a registry the disk always answers: where that one has each document at its file, so has the one it stumbles for; and no file that
 * was never used is given a document's record.
 */
async function lightly(seed) {
  const random = randomOf(seed * 15485863 + 3);
  const chance = (part) => random() < part;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const w = world({ kind: pick(["ext", "ntfs"]), random });
  const { disk, folders: [folder] } = w;
  const [clear, stumbling] = [w.side({ light: true }), w.side({ light: true })];
  const log = [];
  const names = ["a.md", "b.md", "a.json", "b.json", "c.json", "x/a.json", "x/d.json"];
  for (const relative of names) if (chance(0.75)) w.put(folder, relative, text({ size: pick([200, 3000]) }));
  const used = new Map(w.filesIn(folder).map((relative) => [relative, /md$/.test(relative) || chance(0.5)]));
  const truth = new Map(); // path -> [its document's id on the one side, on the other], or null: it has none
  for (const side of [clear, stumbling]) {
    await side.take(folder);
    for (const [relative, is] of used) if (is && /json$/.test(relative)) side.lights.get(folder).use(relative);
    await side.take(folder, new Set(used.keys()));
  }
  for (const [relative, is] of used) {
    truth.set(relative, is ? [clear.at(folder, relative), stumbling.at(folder, relative)] : null);
    for (const side of [clear, stumbling]) assert.equal(side.at(folder, relative) !== null, is, `seed ${seed}: ${relative}: a record where it is used, else none`);
  }
  const known = [0, 1].map((side) => new Set([...truth.values()].filter(Boolean).map((ids) => ids[side])));
  const move = (from, to) => {
    w.move(folder, from, to);
    truth.set(to, truth.get(from));
    truth.delete(from);
  };
  const gone = [];
  let wrong = 0;
  for (let step = 0; step < 6; step++) {
    const news = new Set();
    for (let n = 1 + Math.floor(random() * 2); n > 0; n--) {
      const there = w.filesIn(folder).filter((relative) => !news.has(relative));
      const [from, to] = [there.length ? pick(there) : null, pick(names)];
      const what = pick(["rename", "rename", "swap", "remove", "make"]);
      const was = new Set(news);
      const ending = (relative) => relative.slice(relative.lastIndexOf("."));
      if (what === "rename" && from && ending(from) === ending(to) && !news.has(to) && !disk.files.has(w.at(folder, to))) {
        move(from, to);
        news.add(from).add(to);
      } else if (what === "swap" && from) {
        const others = there.filter((each) => each !== from && ending(each) === ending(from));
        if (!others.length) continue;
        const second = pick(others);
        for (const [one, other] of [[from, "t"], [second, from], ["t", second]]) move(one, other);
        news.add(from).add(second);
      } else if (what === "remove" && from) {
        disk.leave(w.at(folder, from));
        if (truth.get(from)) gone.push(truth.get(from));
        truth.delete(from);
        news.add(from);
      } else if (what === "make" && /json$/.test(to) && !news.has(to) && !disk.files.has(w.at(folder, to))) {
        w.put(folder, to, text({ size: pick([200, 3000]) }));
        truth.set(to, null);
        news.add(to);
      } else continue;
      log.push(`${what} ${[...news].filter((relative) => !was.has(relative)).join(" ")}`);
    }
    if (!news.size) continue;
    await clear.take(folder, news);
    for (const relative of news) if (chance(0.45)) (chance(0.7) ? w.hush : w.shut)(folder, [relative]);
    log.push(`  silent ${[...disk.silent].map((each) => path.basename(each)).join(" ")}; shut ${[...disk.shut].map((each) => path.basename(each)).join(" ")}`);
    const started = disk.now;
    await stumbling.take(folder, news);
    for (const wait of [1000, 5000]) {
      if (chance(0.5)) w.speak();
      else for (const target of [...disk.silent]) if (chance(0.5)) disk.silent.delete(target);
      disk.pass(Math.max(0, started + wait - disk.now));
      const again = stumbling.again.get(folder);
      if (!again.size) continue;
      const part = new Set(chance(0.4) ? [...again].filter(() => chance(0.5)) : again); // (news of one of them alone, the others to be asked again at their own time)
      await stumbling.take(folder, part);
      for (const relative of again) if (!part.has(relative)) stumbling.again.get(folder).add(relative);
    }
    w.speak();
    for (let round = 0; round < 2 && stumbling.again.get(folder).size; round++) await stumbling.take(folder, stumbling.again.get(folder));
    assert.equal(stumbling.again.get(folder).size, 0, `seed ${seed}: everything said, nothing left to look at\n  ${log.join("\n  ")}`);
    if (chance(0.2)) for (const side of [clear, stumbling]) await side.take(folder);
    disk.pass(60_000);
    for (const relative of names) {
      const ids = truth.get(relative);
      if (ids && clear.at(folder, relative) !== ids[0]) wrong++;
      else if (ids) assert.equal(stumbling.at(folder, relative), ids[1], `seed ${seed}: ${relative} is another document\n  ${log.join("\n  ")}`);
      else if (known[0].has(clear.at(folder, relative))) wrong++;
      else assert.ok(!known[1].has(stumbling.at(folder, relative)), `seed ${seed}: ${relative}, never used, has a document's record\n  ${log.join("\n  ")}`); // (one of its own it may have: it came to a used file's place)
    }
    for (const [mine, theirs] of gone) if (clear.state(mine) === "missing") assert.equal(stumbling.state(theirs), "missing", `seed ${seed}: one deleted is there\n  ${log.join("\n  ")}`);
    if (wrong) break; // (what the registry cannot know with the disk's every word is not asked of it after)
  }
  await w.end();
  return wrong;
}
const [first, count] = (process.env.GALLERY_REGISTRY_UNSAID ?? "1:120").split(":").map(Number);
let stumbled = 0;
let unknown = 0;
let next = first;
await Promise.all(Array.from({ length: 16 }, async () => { // (each waits for the disk's own writes most of the time)
  while (next < first + count) {
    const hushed = await sequence(next++);
    stumbled += hushed;
  }
}));
DISKS.ext.reuse = 0;
next = first;
await Promise.all(Array.from({ length: 16 }, async () => { while (next < first + 2 * count) await overlapping(next++); }));
let lost = 0; // the light sequences in which the one the disk always answers lost a document itself
next = first;
await Promise.all(Array.from({ length: 16 }, async () => { while (next < first + 2 * count) { const wrong = await lightly(next++); lost += wrong ? 1 : 0; } }));
close();
assert.ok(stumbled > count, "the disk stumbled");
console.log(`file-registry-unsaid: ${count} sequences and ${2 * count} whose changes overlap, ${stumbled} files not said for a moment, ${unknown} times a file neither could know; ${2 * count} of files with no record beside, ${lost} of them lost to both`);
