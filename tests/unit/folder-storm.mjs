import { openFolder, until } from "./folder-env.mjs";
import assert from "node:assert/strict";
import nodeFs from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// Bursts of changes (0.5.4; docs/folders.md "Bursts"; the large folders' plan, H): whatever thousands of changes at once did to a folder, once it
// is quiet the tree and the disk are the same, each record stands on the file it is, and a file that only moved is the document it was.
//   1. made, deleted, moved, written again and whole folders moved at random, some told by name, the rest with none (no watch: every seed the
//      same), over and over;
//   2. the same by thousands with a real watch, which tells what it can;
//   3. 3,000 notes written anew as git does (deleted, then made), one of them open: its page is told and shows the new words, 搜索文档 finds
//      them, and one renamed while the server is stopped keeps its id;
//   4. thousands of files that are never listed, come and gone: the registry is asked nothing;
//   5. what the review's random changes found: a document renamed over another, then renamed itself; two folders that change places, a file of
//      one name in both; a folder told only after one in it was; a name's case
//      changed in a folder not read whole.
// GALLERY_STORM_SEEDS: how many seeds of 1. (6), or one alone ("=17").

const DATA = process.env.GALLERY_DATA_DIR;
const { sharedFileRegistry } = await import("../../src/server/file-registry.mjs");
const looks = { quiet: 30, times: 1, most: 2000 };
const LISTED = /\.(md|html|csv)$/;

const random = (seed) => {
  let state = seed * 2654435761 % 4294967296;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { below: (most) => Math.floor(next() * most), chance: (of) => next() < of };
};
const inodeOf = (file) => String(nodeFs.statSync(file, { bigint: true }).ino);
const onDisk = (root) => {
  const files = [];
  const dirs = [];
  const walk = (dir) => {
    for (const entry of nodeFs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const relative = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") continue;
        dirs.push(relative);
        walk(relative);
      } else files.push(relative);
    }
  };
  walk("");
  return { files, dirs };
};

/** A folder changed at random: `step()` one change more, its paths returned as a watch would name them. */
function changes(root, rand) {
  let count = 0;
  const at = (relative) => path.join(root, ...relative.split("/"));
  const pick = (list) => list[rand.below(list.length)];
  return () => {
    const { files, dirs } = onDisk(root);
    const named = [];
    const dir = pick(["", ...dirs]);
    const into = (name) => (dir ? `${dir}/${name}` : name);
    const what = rand.below(100);
    count += 1;
    const write = (relative) => {
      nodeFs.writeFileSync(at(relative), `# ${path.basename(relative)}\n\n${count} ${"word ".repeat(rand.below(20))}\n`);
      named.push(relative);
    };
    try {
      if (what < 22) write(into(`note-${count}.${pick(["md", "md", "md", "html", "csv", "bin", "txt.tmp"])}`));
      else if (what < 38 && files.length) write(pick(files));
      else if (what < 50 && files.length) { // as git and many an editor write: another file at the same name
        const file = pick(files);
        nodeFs.unlinkSync(at(file));
        write(file);
      } else if (what < 62 && files.length) {
        const file = pick(files);
        nodeFs.unlinkSync(at(file));
        named.push(file);
      } else if (what < 80 && files.length) {
        const from = pick(files);
        const to = into(`moved-${count}${path.extname(from)}`);
        nodeFs.renameSync(at(from), at(to));
        named.push(from, to);
      } else if (what < 88) {
        const made = into(`dir-${count}`);
        nodeFs.mkdirSync(at(made));
        named.push(made);
        for (let each = rand.below(4); each > 0; each--) write(`${made}/in-${count}-${each}.md`);
      } else if (what < 93 && dirs.length > 3) {
        const from = pick(dirs);
        if (dir !== from && !dir.startsWith(`${from}/`)) {
          const to = into(`folder-${count}`);
          nodeFs.renameSync(at(from), at(to));
          named.push(from, to);
        }
      } else if (what < 95 && dirs.length > 6) {
        const gone = pick(dirs);
        nodeFs.rmSync(at(gone), { recursive: true });
        named.push(gone);
      } else if (what < 98) {
        const made = into("node_modules");
        nodeFs.mkdirSync(path.join(at(made), "pack"), { recursive: true });
        nodeFs.writeFileSync(path.join(at(made), "pack", `readme-${count}.md`), "# never listed\n");
      } else nodeFs.rmSync(at(into("node_modules")), { recursive: true, force: true });
    } catch (error) {
      if (!["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"].includes(error.code)) throw error; // (Windows: another handle on it a moment)
    }
    return named;
  };
}

const folderIdOf = (at) => at.id.slice(3);
const registry = await sharedFileRegistry(DATA);
const present = (at) => registry.records(folderIdOf(at)).filter((record) => record.state === "present");
/** The ids of the folder's documents by the file each is (its inode). */
const idsOf = (at) => new Map(present(at).map((record) => [record.evidence.ino, record.fileId]));
function check(at, before, said) {
  const disk = onDisk(at.root).files.filter((relative) => LISTED.test(relative)).sort();
  const listed = at.runtime.store().list().map((doc) => doc.path).sort();
  assert.deepEqual(listed, disk, `${said}: the tree is the disk`);
  const records = present(at);
  assert.equal(records.length, disk.length, `${said}: a record each`);
  let same = 0;
  for (const record of records) {
    const ino = inodeOf(path.join(at.root, ...record.relativePath.split("/")));
    assert.equal(record.evidence.ino, ino, `${said}: ${record.relativePath} stands on its file`);
    if (!before.has(ino)) continue;
    same += 1;
    assert.equal(record.fileId, before.get(ino), `${said}: ${record.relativePath} is the document it was`);
  }
  return same;
}

// ---------- 1. ----------
const asked = process.env.GALLERY_STORM_SEEDS ?? "6";
const seeds = asked.startsWith("=") ? [Number(asked.slice(1))] : Array.from({ length: Number(asked) }, (_, at) => at + 1);
for (const seed of seeds) {
  const rand = random(seed);
  const files = Object.fromEntries(Array.from({ length: 40 }, (_, at) => [`start-${at % 6}/${at % 3 ? "in/" : ""}first-${at}.md`, `# first ${at}\n`]));
  // (Every other one: what comes in a folder come read a few folders at a time, the rest of it in the background.)
  const at = await openFolder({ files, looks: { ...looks, ...(seed % 2 ? { folders: 2 } : {}) } });
  try {
    const step = changes(at.root, rand);
    let same = 0;
    for (let round = 0; round < 6; round++) {
      const before = idsOf(at);
      const named = new Set();
      const told = rand.below(3); // none told by name, some, all
      let unnamed = told < 2;
      for (let each = 10 + rand.below(50); each > 0; each--) {
        for (const relative of step()) if (told === 2 || (told === 1 && rand.chance(0.6))) named.add(relative);
        if (rand.chance(0.05)) { // some of them taken in while it goes on
          void at.runtime.noticed([...named]).catch(() => {});
          named.clear();
          if (unnamed && rand.chance(0.5)) at.runtime.unnamed();
        }
      }
      if (named.size) await at.runtime.noticed([...named]);
      if (unnamed) at.runtime.unnamed();
      await at.runtime.looked();
      same += check(at, before, `seed ${seed}, round ${round}, ${["none", "some", "all"][told]} told`);
    }
    assert.ok(same > 20, `documents that stayed the same: ${same}`);
  } finally {
    await at.close();
  }
}

// ---------- 2. ----------
{
  const rand = random(4711);
  const files = Object.fromEntries(Array.from({ length: 1200 }, (_, at) => [`p-${at % 40}/q-${at % 3}/first-${at}.md`, `# first ${at}\n`]));
  const at = await openFolder({ files, looks, watch: true });
  try {
    const step = changes(at.root, rand);
    const before = idsOf(at);
    for (let each = 0; each < 2500; each++) {
      step();
      if (each % 100 === 0) await sleep(1);
    }
    const settledDown = async () => {
      await sleep(400); // (what is still on its way from the system)
      await at.runtime.looked();
    };
    await settledDown();
    await settledDown();
    const same = check(at, before, "thousands, with a watch");
    assert.ok(same > 50, `documents that stayed the same: ${same}`);
  } finally {
    await at.close();
  }
}

// ---------- 3. ----------
{
  const files = Object.fromEntries(Array.from({ length: 3000 }, (_, at) => [`diary/n-${at % 100}/note-${at}.md`, `# Note ${at}\n\nBefore, number ${at}.\n`]));
  let at = await openFolder({ files, looks, watch: true });
  const { root, id } = at;
  const open = "diary/n-50/note-1550.md";
  const docId = at.idOf(open);
  const later = at.idOf("diary/n-7/note-2507.md");
  await at.page(docId);
  const news = [];
  const listening = http.get(`${at.origin}/__gallery/events?slug=${docId}`, (response) => {
    response.setEncoding("utf8");
    response.on("data", (chunk) => news.push(chunk));
    response.on("error", () => {});
  });
  listening.on("error", () => {});
  try {
    await sleep(300);
    news.length = 0;
    for (const relative of Object.keys(files)) {
      const file = path.join(root, ...relative.split("/"));
      nodeFs.unlinkSync(file);
      nodeFs.writeFileSync(file, `# ${path.basename(relative, ".md")}\n\nThe otherbranch says so of ${relative}.\n`);
    }
    await until(() => news.join("").includes("data: "), 10_000);
    assert.ok((await at.page(docId)).includes("otherbranch"), "the page shows the new words");
    await sleep(400);
    await at.runtime.looked();
    check(at, new Map(), "as git writes");
    assert.equal(at.idOf(open), docId, "the document at its place is the one it was");
    const found = async (words) => {
      let answer = await at.runtime.search(words, { wait: 5000 });
      for (let turn = 0; answer.pending && turn < 100; turn++) answer = await at.runtime.search(words, { wait: 5000 });
      return answer.results.map((result) => result.doc.id);
    };
    assert.ok((await found("otherbranch")).length > 0, "搜索文档 finds the new words");
    assert.ok((await found("note-1550.md")).includes(docId));
    assert.deepEqual(await found("Before, number"), [], "and the old ones no more");
  } finally {
    listening.destroy();
    await at.close();
  }
  await fs.rename(path.join(root, "diary/n-7/note-2507.md"), path.join(root, "diary/renamed while stopped.md"));
  at = await openFolder({ root, id, looks, watch: true });
  try {
    assert.equal(at.idOf("diary/renamed while stopped.md"), later, "renamed with the server stopped: the document it was");
  } finally {
    await at.close();
  }
}

// ---------- 4. ----------
{
  let asked = 0;
  const at = await openFolder({ files: { "a.md": "# a\n", "b/c.md": "# c\n" }, looks });
  const store = at.runtime.store();
  const { reconcile } = store;
  store.reconcile = (...given) => { asked += 1; return reconcile(...given); };
  try {
    asked = 0;
    const made = [];
    await fs.mkdir(path.join(at.root, "b", "results"), { recursive: true });
    await at.runtime.noticed(["b/results"]);
    assert.ok(asked > 0, "a folder come is asked of");
    asked = 0;
    for (let each = 0; each < 400; each++) made.push(`b/results/file-${each}.bin`);
    for (const relative of made) nodeFs.writeFileSync(path.join(at.root, ...relative.split("/")), "x");
    await at.runtime.noticed([...made, "b/results/.hidden/x.md", "node_modules/y.md"]);
    for (const relative of made) nodeFs.unlinkSync(path.join(at.root, ...relative.split("/")));
    await at.runtime.noticed(made);
    assert.equal(asked, 0, "files never listed: nothing for the registry");
    nodeFs.writeFileSync(path.join(at.root, "b", "results", "d.md"), "# d\n");
    await at.runtime.noticed([...made, "b/results/d.md"]);
    assert.ok(asked > 0 && at.idOf("b/results/d.md"));
    asked = 0;
    nodeFs.unlinkSync(path.join(at.root, "b", "results", "d.md"));
    await at.runtime.noticed([...made, "b/results/d.md"]);
    assert.ok(asked > 0 && !at.idOf("b/results/d.md"));
  } finally {
    await at.close();
  }
}

// ---------- 5. ----------
{
  const at = await openFolder({ files: { "a.md": "# a\n", "b.md": "# b\n\nLonger.\n", "one/n.md": "# one\n", "one/x.md": "# x\n", "two/n.md": "# two\n", "two/y.md": "# y\n" }, looks: { ...looks, folders: 2 } });
  const { root, runtime } = at;
  const move = (from, to) => nodeFs.renameSync(path.join(root, ...from.split("/")), path.join(root, ...to.split("/")));
  try {
    // One document renamed over another, told in two batches: its own name gone, then the other's changed, which keeps the record at its place.
    // That one renamed later is the document it was, though the first one's record, given up, still says it is the same file.
    move("a.md", "b.md");
    await runtime.noticed(["a.md"]);
    await runtime.noticed(["b.md"]);
    const there = at.idOf("b.md");
    move("b.md", "c.md");
    await runtime.noticed(["b.md", "c.md"]);
    assert.equal(at.idOf("c.md"), there, "renamed after another was renamed over it: the document it was");

    // Two folders that change places in one batch, a file of one name in both: each document goes with its file, and an open one is told.
    const was = Object.fromEntries(["one/n.md", "one/x.md", "two/n.md", "two/y.md"].map((relative) => [relative, at.idOf(relative)]));
    const before = idsOf(at);
    move("one", "between");
    move("two", "one");
    move("between", "two");
    await runtime.noticed(["one", "between", "two"]);
    assert.deepEqual([at.idOf("two/n.md"), at.idOf("two/x.md"), at.idOf("one/n.md"), at.idOf("one/y.md")], [was["one/n.md"], was["one/x.md"], was["two/n.md"], was["two/y.md"]]);
    check(at, before, "two folders that changed places");

    // A folder come whose name the watch lost, one in it told: read first by itself, then with the one it is in, all that is below it listed.
    const deep = "far/in/deep/deeper/deepest";
    nodeFs.mkdirSync(path.join(root, ...deep.split("/")), { recursive: true });
    for (const dir of ["far", "far/in", "far/in/deep", "far/in/deep/deeper", deep]) nodeFs.writeFileSync(path.join(root, ...dir.split("/"), "note.md"), `# ${dir}\n`);
    await runtime.noticed(["far/in"]);
    await runtime.looked();
    assert.ok(at.idOf(`${deep}/note.md`));
    await runtime.noticed(["far"]);
    await runtime.looked();
    check(at, new Map(), "a folder told after one in it");
    // The case of a name alone changed, in a folder not read whole yet (nothing in it is given up): the document it was, not a second one of its file.
    const cased = at.idOf("far/note.md");
    move("far/note.md", "far/Note.md");
    const listing = new Map(runtime.store().list().map((doc) => [doc.path === "far/note.md" ? "far/Note.md" : doc.path, doc.format]));
    await runtime.store().reconcile(listing, { touched: new Set(["far/Note.md"]), partial: ["far"] });
    assert.equal(registry.at(folderIdOf(at), "far/Note.md")?.fileId, cased);
    await runtime.noticed(["far/note.md", "far/Note.md"]);
    assert.equal(at.idOf("far/Note.md"), cased);
    check(at, new Map(), "a name's case changed");
    // ... and gone, its name alone told: made again, all of it is read again.
    await fs.rm(path.join(root, "far"), { recursive: true });
    await runtime.noticed(["far"]);
    await runtime.looked();
    check(at, new Map(), "it is gone");

    // Renamed by another program and asked for by its new path (gallery open, an Agent) before any news of it: the document it was, not a new
    // one of its file (0.5.3 made one, and its history was left behind).
    const asked = at.idOf("c.md");
    move("c.md", "one/called.md");
    assert.equal((await at.post("/__gallery/folder/locate", { path: "one/called.md" })).body?.doc?.id, asked);
    await runtime.noticed(["c.md", "one/called.md"]);
    assert.equal(at.idOf("one/called.md"), asked);
    check(at, new Map(), "asked for by its new path");
  } finally {
    await at.close();
  }
}

console.log("folder-storm.mjs passed");
