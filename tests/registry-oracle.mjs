import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import nodeFs from "node:fs";
import nodeModule from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { CROSS_RECENT } from "../src/core/documents/registry.mjs";
import { newFileId } from "../src/core/ids.mjs";
import { EVIDENCE_FLUSH, createFileRegistry } from "../src/server/file-registry.mjs";
import { ListingMap } from "../src/server/folder-tree-index.mjs";
import { openRegistryStoreSync } from "../src/server/registry-store.mjs";

// The FileRegistry held to what it answered before (docs/testing.md "The registry held to its reference"): one random sequence of what
// happens to a folder's files, by hand, by another program, by Gallery, while it runs or not, played through the registry as it is
// (src/server/file-registry.mjs) and through the one of 0.5.3 kept whole beside it (tests/fixtures/registry-reference), and after
// each step everything the two say of the files compared: every record, who is at every path, what may be the file of a missing
// one, what the step itself answered. They are compared by what they answer, never by what they write: the reference keeps its records
// in a files.json a folder, the registry in the data folder's database (src/server/registry-store.mjs). What it may do differently is
// when it writes: a save's evidence is written with the save now, where 0.5.3 left it for a later write of the folder's (a process
// ended between the two lost it), so the reference is told to write it at once (`written` below). And the order of what is alike: 0.5.3
// read a folder's file again whole, by file id, after another process wrote it, the registry takes in what was written; so that
// records gone in one batch, and candidates as strong and as old as each other, are compared in no order (`unordered`, `ranked`).
//
// The files are none of the disk's: a made-up disk (Disk below) that a sequence drives, so that inodes are given again, times of
// making are tunnelled or not kept, two names are one file, as no real disk does on demand; what the registries ask of it at once
// (statSync, fs.promises.stat: another record's place, a folder's root) is answered for paths under NOWHERE alone (openDisks).
// Their ids, their clock and what they are told are the same for both; what each writes is its own data folder's, on the real disk.

// One judgment of 0.5.4's is put in the reference's own words before it is played (its files stay as they were): of several records that say
// they are one file as it is (one renamed over another before, whose place kept its own), the one that had it last; 0.5.3 gave the file to none
// of them, and the document renamed next lost its history. What it leads to in the steps after is compared as all the rest is.
const createReference = await (async () => {
  const from = new URL("./fixtures/registry-reference/", import.meta.url);
  const own = nodeFs.mkdtempSync(path.join(os.tmpdir(), "gallery-registry-reference-"));
  process.on("exit", () => nodeFs.rmSync(own, { recursive: true, force: true }));
  for (const name of ["registry.mjs", "file-registry.mjs"]) {
    let text = nodeFs.readFileSync(new URL(name, from), "utf8").replace(/(from |import\()"(\.\.\/[^"]+)"/g, (all, how, to) => `${how}"${new URL(to, from).href}"`);
    if (name === "registry.mjs") {
      const rule = "{ may: (c, p) => !bornApart(c, p) || tunnelled(c, p) }";
      if (text.split(rule).length !== 2) throw new Error("the reference's first inode tier reads otherwise");
      text = text.replace(rule, () => `{ may: (c, p) => !bornApart(c, p) || tunnelled(c, p), pick: (cs) => {
        const since = (c) => Date.parse(c.missingSince ?? "") || (c.recent ? Infinity : 0);
        const last = cs.filter((c) => since(c) === Math.max(...cs.map(since)));
        return last.length === 1 ? last[0] : null;
      } }`);
    }
    nodeFs.writeFileSync(path.join(own, name), text);
  }
  return (await import(pathToFileURL(path.join(own, "file-registry.mjs")).href)).createFileRegistry;
})();

const NOWHERE = path.join(os.tmpdir(), "gallery-made-up-disk");
const disks = new Map(); // a sequence's key -> its Disk

/** The made-up disks answered for from now on (the returned function puts the real answers back); the registries' own timer of a change of evidence never runs (a step says when). */
export function openDisks() {
  const real = { statSync: nodeFs.statSync, stat: nodeFs.promises.stat, setTimeout: globalThis.setTimeout };
  const diskOf = (target) => {
    const at = String(target);
    if (!at.startsWith(NOWHERE + path.sep)) return null;
    return disks.get(at.slice(NOWHERE.length + 1).split(path.sep)[0]) ?? null;
  };
  nodeFs.statSync = (target, ...rest) => {
    const disk = diskOf(target);
    return disk ? disk.stat(String(target)) : real.statSync(target, ...rest);
  };
  nodeFs.promises.stat = async (target, ...rest) => {
    const disk = diskOf(target);
    return disk ? disk.stat(String(target)) : real.stat.call(nodeFs.promises, target, ...rest);
  };
  globalThis.setTimeout = (task, ms, ...rest) => (ms === EVIDENCE_FLUSH ? { ref() {}, unref() {} } : real.setTimeout(task, ms, ...rest));
  nodeModule.syncBuiltinESMExports();
  return () => {
    nodeFs.statSync = real.statSync;
    nodeFs.promises.stat = real.stat;
    globalThis.setTimeout = real.setTimeout;
    nodeModule.syncBuiltinESMExports();
  };
}

/** A number from 0 to 1 at each call, the same ones for a seed (mulberry32). */
export function randomOf(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The disks a sequence may be on: whether an inode is given again, a time of making kept, tunnelled (Windows) or none, inodes none. */
export const DISKS = Object.freeze({
  ntfs: { reuse: 0.05, born: true, tunnel: true, inodes: true },
  ext: { reuse: 0.6, born: true, tunnel: false, inodes: true },
  fat: { reuse: 0.8, born: false, tunnel: false, inodes: true },
  share: { reuse: 0, born: false, tunnel: false, inodes: false },
});

/** A made-up disk: files by their absolute paths (two names of one file one node), driven by a sequence. */
export class Disk {
  constructor(key, kind, random) {
    Object.assign(this, { key, kind: DISKS[kind], random, files: new Map(), roots: new Set(), freed: [], left: new Map(), next: 100, now: Date.UTC(2026, 0, 5) });
    disks.set(key, this);
  }
  close() {
    disks.delete(this.key);
  }
  rootOf(name) {
    const root = path.join(NOWHERE, this.key, name);
    this.roots.add(root);
    return root;
  }
  pass(ms) {
    this.now += ms;
  }
  stat(target) {
    if (this.roots.has(target)) return { isFile: () => false, isDirectory: () => true, dev: 7n, ino: 1n };
    const node = this.files.get(target);
    if (!node) throw Object.assign(new Error(`ENOENT: ${target}`), { code: "ENOENT" });
    return { isFile: () => true, isDirectory: () => false, dev: BigInt(node.dev), ino: BigInt(node.ino ?? 0) };
  }
  /** What a stat of the file at `target` says, as the registry's evidence (null: nothing there). */
  evidence(target) {
    const node = this.files.get(target);
    return node ? { size: node.text.size, mtimeMs: node.mtimeMs, ino: node.ino, dev: String(node.dev), birthtimeNs: node.birth } : null;
  }
  /** What a read of it says (contentEvidence's). */
  content(target) {
    const node = this.files.get(target);
    return node ? { sha256: node.text.sha256, nativeId: /\.html$/.test(target) ? node.text.nativeId : null, size: node.text.size } : null;
  }
  time() {
    this.now += 1 + Math.floor(this.random() * 900);
    return this.now + Math.floor(this.random() * 1000) / 1000;
  }
  // The name `target` let go (deleted, renamed away): its time of making is what NTFS gives the next file of that name for 15 s.
  leave(target) {
    const node = this.files.get(target);
    if (!node) return null;
    this.files.delete(target);
    this.left.set(target, { birth: node.birth, at: this.now });
    if (![...this.files.values()].includes(node)) this.freed.push(node.ino);
    return node;
  }
  birthAt(target, own) {
    if (!this.kind.born) return null;
    const left = this.kind.tunnel ? this.left.get(target) : null;
    return left && this.now - left.at < 15_000 ? left.birth : own;
  }
  write(target, text, { dev = 7, mtimeMs = null } = {}) {
    const at = this.time();
    let ino = null;
    if (this.kind.inodes) ino = this.freed.length && this.random() < this.kind.reuse ? this.freed.pop() : String(++this.next);
    this.files.set(target, { ino, dev, birth: this.birthAt(target, String(Math.round(at * 1e6))), mtimeMs: mtimeMs ?? at, text });
  }
  rewrite(target, text) {
    const node = this.files.get(target);
    if (node) Object.assign(node, { text, mtimeMs: this.time() });
  }
  /** `from` renamed to `to`, over what is there. */
  rename(from, to) {
    if (from === to) return;
    const node = this.files.get(from);
    if (!node) return;
    this.time();
    if (this.files.has(to)) this.leave(to);
    this.files.delete(from);
    this.left.set(from, { birth: node.birth, at: this.now });
    // (a tunnelled time of making is the new name's: a file of one name alone)
    if (this.kind.born && ![...this.files.values()].includes(node)) node.birth = this.birthAt(to, node.birth);
    this.files.set(to, node);
  }
  link(from, to) {
    const node = this.files.get(from);
    if (node && !this.files.has(to)) this.files.set(to, node);
  }
}

// A listing for the reference that says when it starts to go over it: it asks the paths twice for what to look at, and then once more.
class Told extends Map {
  constructor(entries, task) {
    super(entries);
    Object.assign(this, { task, asked: 0 });
  }
  keys() {
    if (++this.asked === 3) this.task();
    return super.keys();
  }
}

const DIRS = ["", "x", "x/y", "w", "z", ".h"];
const NAMES = ["a.md", "b.md", "A.md", "c.html", "d.html", "e.json", "f.html"];
const NATIVES = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];
const formatOf = (relative) => (/\.html$/.test(relative) ? "web-html" : /\.json$/.test(relative) ? "json" : "markdown");
const dirOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const DAY = 24 * 60 * 60 * 1000;

/** What a registry kept of its files' states (./document-states.mjs as the registry asks it), in memory: `kept` the ids with something kept. */
const statesOf = (kept, origins) => ({
  has: (fileId) => kept.has(fileId),
  keptIds: async () => new Set(kept),
  origin: async (fileId, origin) => {
    if (kept.has(fileId)) origins.set(fileId, Object.fromEntries(Object.entries(origin).filter(([key]) => !["merged", "missing", "trashed"].includes(key)))); // (what was merged into it, and that its file is gone: 0.5.3 did not say)
    return true;
  },
  originsSync: () => [...origins].map(([fileId, origin]) => ({ fileId, origin })),
  archive: async () => {},
  merge: async () => ({ merged: true }),
});

/**
 * One sequence of `steps` steps of seed `seed`, played through both registries (their data folders under `temporary`), compared after
 * each. `options`: what the registry of now is made with besides (a test's pace); `registry`: what makes it (the reference itself: a check of this file);
 * `noted`: whether it is given a folder's listing with its notes of what came and went (ListingMap), as the runtime gives it;
 * `between`: whether files are read, saved and changed by Gallery while the registry of now goes over a folder (it gives the others
 * their turn after each record then): what came of it is what comes of the reference told the same around its reconcile, at once. Throws (the seed, the step and the steps before it in
 * the message) where the two say different things. Resolves to how many steps of each kind were taken and how many files it saw.
 */
export async function playSequence({ seed, steps = 16, temporary, options = {}, spread = NAMES.length, registry = createFileRegistry, noted = true, between = false }) {
  const random = randomOf(seed * 7919 + 13);
  const chance = (part) => random() < part;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const some = (list, part) => list.filter(() => chance(part));
  const kind = pick(["ntfs", "ntfs", "ext", "ext", "fat", "share"]);
  const disk = new Disk(`s${seed}-${process.pid}`, kind, random);
  const sensitive = chance(0.5);
  const kept = new Set();
  const named = new Set();
  const log = [];
  const counts = {};
  const names = NAMES.slice(0, spread).concat(Array.from({ length: Math.max(0, spread - NAMES.length) }, (_, at) => `n${at}${at % 3 ? ".md" : ".html"}`));

  const ids = ["A", "B"].map((name) => newFileId((n) => createHash("sha256").update(`${seed}:folder:${name}`).digest().subarray(0, n)));
  const folders = ids.map((id, at) => ({
    id, root: disk.rootOf(at ? "B" : "A"), docs: new ListingMap(), explicit: new Map(), news: new Set(), expecting: new Map(), arriving: new Map(), creating: new Set(), unread: new Set(), passed: new Set([".h"]),
  }));
  const [A, B] = folders;
  const rootOf = (id) => folders.find((folder) => folder.id === id)?.root ?? null;
  const at = (folder, relative) => (relative ? path.join(folder.root, ...relative.split("/")) : folder.root);
  const outside = disk.rootOf("elsewhere");
  let stopped = null; // (the registries' clock held while a folder is gone over with others' turns between: the same time for both)
  const clock = () => Math.round(stopped ?? disk.now);

  // The two registries: each its data folder, its count of the ids given (the same ids in the same order), what it kept of its files.
  let meanwhile = null; // what is done at the registry's next turn given (`between`)
  const pace = { stretch: 0, step: 1, turn: async (deciding) => {
    await new Promise((resolve) => setImmediate(resolve));
    if (deciding) meanwhile?.();
  } };
  const sides = [["reference", createReference, {}], ["registry", registry, between ? { ...options, pace } : options]].map(([name, create, own]) => {
    const side = { name, data: path.join(temporary, `${seed}-${name}`), given: 0, origins: new Map(), revisions: new Map(), structure: new Map(), reg: null };
    const make = () => create({
      data: side.data, rootOf, states: statesOf(kept, side.origins), logger: { warn() {}, info() {} }, platform: "win32", now: clock, probe: () => sensitive, replaced: () => false, referenced: (fileId) => named.has(fileId),
      newId: () => newFileId((n) => createHash("sha256").update(`${seed}:${side.given++}`).digest().subarray(0, n)), ...own,
      ...(create === createReference ? {} : { open: (options) => (side.store = openRegistryStoreSync(options)) }),
    });
    side.make = () => {
      const made = make();
      return create === createReference ? { ...made, written: (fileId, evidence) => made.written(fileId, evidence, { now: true }) } : made;
    };
    side.reg = side.make();
    return side;
  });
  const [before, now] = sides;

  // ---------- compared ----------
  const fail = (what) => new Error(`seed ${seed} (${kind}), step ${log.length}: ${what}\n  ${log.join("\n  ")}`);
  const same = (a, b, what) => {
    try {
      assert.deepEqual(b, a);
    } catch (error) {
      throw fail(`${what}\n${error.message}`);
    }
  };
  const unordered = (list) => (list ? [...list].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)) : null);
  const ranked = (candidates) => {
    const alike = (a, b) => a.created === b.created && a.why.join() === b.why.join(); // (each reason weighs otherwise)
    const out = [];
    for (let at = 0, end; at < candidates.length; at = end) {
      for (end = at + 1; end < candidates.length && alike(candidates[at], candidates[end]); ) end++;
      out.push(...unordered(candidates.slice(at, end).map(({ fileId, why }) => [fileId, why])));
    }
    return out;
  };
  // A record without what is random in it: its revision as the how manieth its registry gave (seen in the same order in both).
  const plain = (side, record) => {
    if (!side.revisions.has(record.revision)) side.revisions.set(record.revision, side.revisions.size);
    return { ...record, revision: side.revisions.get(record.revision) };
  };
  const recordsOf = (side) => [A.id, B.id, null].flatMap((id) => side.reg.records(id)).sort((a, b) => (a.fileId < b.fileId ? -1 : a.fileId > b.fileId ? 1 : 0)).map((record) => plain(side, record));
  const everSeen = new Set();
  let last = new Map(); // folder id -> its records' fields as last compared
  const compare = () => {
    const [theirs, ours] = sides.map(recordsOf);
    same(theirs, ours, "the records");
    for (const record of theirs) everSeen.add(record.fileId);
    const places = (side) => folders.flatMap((folder) => DIRS.flatMap((dir) => names.flatMap((name) => [name, name.toUpperCase()].map((each) => {
      const found = side.reg.at(folder.id, dir ? `${dir}/${each}` : each);
      return found ? `${folder.root}/${dir}/${each} ${found.fileId}` : null;
    })))).filter(Boolean);
    same(places(before), places(now), "who is at each path");
    const lookups = (side) => [...everSeen].map((id) => [id, side.reg.get(id)?.state ?? null, side.reg.resolve(id), ranked(side.reg.candidates(id)), side.reg.placeOf(id)?.sourcePath ?? null]);
    same(lookups(before), lookups(now), "what each id names, and what may be its file");
    same(before.reg.pending().map((each) => each.fileId).sort(), now.reg.pending().map((each) => each.fileId).sort(), "the records pending");
    // The count of a folder's changes: another whenever its records' fields are, never where the one of before counted nothing.
    const fields = new Map([A.id, B.id, null].map((id) => [id, JSON.stringify(theirs.filter((record) => record.folderId === id).map(({ evidence: _, ...rest }) => Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1))))]));
    for (const id of fields.keys()) {
      const moved = sides.map((side) => {
        const count = side.reg.structure(id);
        const other = side.structure.has(id) && side.structure.get(id) !== count;
        side.structure.set(id, count);
        return other;
      });
      const changed = last.has(id) && last.get(id) !== fields.get(id);
      if (moved[1] && !moved[0] && !changed) throw fail("the records counted as changed though none is");
      if (moved[0] && !moved[1] && changed) throw fail(`a change of the records not counted:\n${last.get(id)}\n${fields.get(id)}`);
    }
    last = fields;
  };
  // `task(registry, side)` asked of both, what they answer compared: null, a record (as compared above), or the code of an error.
  const both = async (what, task) => {
    log.push(what);
    const answers = [];
    for (const side of sides) {
      let answer;
      try {
        answer = await task(side.reg, side);
      } catch (error) {
        if (!error.code) throw fail(`${side.name}: ${error.stack}`);
        answer = { error: error.code };
      }
      answers.push(answer?.fileId ? plain(side, answer) : answer?.record?.fileId ? plain(side, answer.record) : answer ?? null);
    }
    same(answers[0], answers[1], `what ${what} answered`);
    return answers[0];
  };
  const quiet = async () => {
    for (let turn = 0; turn < 4; turn++) await new Promise((resolve) => setImmediate(resolve));
  };

  // ---------- the texts files hold ----------
  const texts = [];
  let made = 0;
  const text = (relative) => {
    if (texts.length && chance(0.3)) return pick(texts);
    const one = { sha256: createHash("sha256").update(`${seed}:text:${made++}`).digest("hex"), size: pick([0, 40, 700, 1500, 4000]) + (chance(0.5) ? made : 0), nativeId: /\.html$/.test(relative) && chance(0.7) ? pick(NATIVES) : null };
    texts.push(one);
    return one;
  };

  // ---------- a folder as its runtime has it ----------
  const inFolder = (folder) => [...disk.files.keys()].filter((target) => target.startsWith(folder.root + path.sep)).map((target) => target.slice(folder.root.length + 1).split(path.sep).join("/"));
  const listable = (folder, relative) => !folder.passed.has(relative.split("/")[0]);
  const readable = (folder, relative) => !folder.unread.has(dirOf(relative));
  // The parts of the record's work the runtime does besides (src/server/folder-runtime.mjs take): an .html listed as its record was found.
  const asFound = (folder, map) => {
    for (const [relative, format] of map) {
      if (format !== "web-html" && format !== "gallery-html") continue;
      const recorded = before.reg.at(folder.id, relative)?.format;
      if ((recorded === "web-html" || recorded === "gallery-html") && recorded !== format) map.set(relative, recorded);
    }
  };
  const reconcile = async (folder, listing, { touched = new Set(), full = false, partial = [], defer = false, heard = undefined, explicit = folder.explicit, told = true, why = "" } = {}) => {
    asFound(folder, listing);
    asFound(folder, explicit);
    const merged = new Map([...listing, ...explicit]);
    const noting = listing instanceof ListingMap && told && chance(0.8) && noted;
    log.push(`${why} ${folder === A ? "A" : "B"}${noting ? " (noted)" : ""}${full ? " full" : ""}${defer ? " defer" : ""}${partial.length ? ` partial ${JSON.stringify(partial)}` : ""}${heard?.size ? ` heard ${[...heard]}` : ""} touched ${JSON.stringify([...touched])} of ${JSON.stringify([...merged.keys()])}`);
    const answers = [];
    const looks = new Map(); // what the first asked of the disk, answered the other the same (files are written meanwhile: `between`)
    const look = (what, relative) => {
      const key = `${what} ${relative}`;
      if (!looks.has(key)) looks.set(key, disk[what](at(folder, relative)));
      return looks.get(key);
    };
    const mid = between && chance(0.6) ? { taken: [], queued: [] } : null;
    if (mid) {
      stopped = disk.now;
      meanwhile = () => inBetween(folder, mid);
    }
    // Two judgments of 0.5.4's (docs/folders.md "Bursts"), told 0.5.3 so that it answers the same, and all the rest is compared:
    //   a file whose record went missing less than CROSS_RECENT before is that document by its inode and its time of making, whatever was written
    //   in it since (`justGone`): checked here by what the disk and the record say, then told as one Gallery brings back;
    const absent = new Map(before.reg.records(folder.id).filter((record) => record.state !== "present" && !record.trashed && clock() - Date.parse(record.missingSince) <= CROSS_RECENT).map((record) => [record.fileId, record.evidence]));
    const followed = new Map(); // a path -> the record's file id
    const sameFile = (was, is) => Boolean(is?.ino && was.ino === is.ino && was.birthtimeNs && was.birthtimeNs === is.birthtimeNs);
    const justGone = ({ fileId, to, by }) => {
      const was = absent.get(fileId);
      const is = was && look("evidence", to);
      if (by !== "inode" || !is || (was.size === is.size && was.mtimeMs === is.mtimeMs)) return false;
      if (!sameFile(was, is)) throw fail(`${to} followed by its inode though it is another file`);
      return true;
    };
    let empty = []; //   (0.5.4: a file told of whose inode is that of a record at another path: that path is looked at in the same round; 0.5.3 answers the same once told of it)
    for (const side of [now, before]) {
      if (mid && side === before) meanwhile = null;
      const ask = {
        full, defer, heard: empty.length ? new Set([...(heard ?? []), ...empty]) : heard, partial: [...partial], touched: new Set([...touched, ...empty]),
        statOf: async (relative) => look("evidence", relative),
        readOf: async (relative) => look("content", relative),
        expected: (relative) => folder.expecting.get(relative) ?? null, arriving: (relative) => folder.arriving.get(relative) ?? (side === before ? followed.get(relative) : null) ?? null, skip: (relative) => folder.creating.has(relative),
      };
      const mine = side === now && noting;
      const given = mid && side === before ? new Told(merged, () => mid.taken.forEach(({ task }) => task(before))) : new Map(merged);
      answers.push(await side.reg.reconcile(folder.id, mine ? listing : given, { ...ask, explicit: !told ? null : mine ? new Map(explicit) : new Set(explicit.keys()) }));
      if (side === now) {
        empty = answers[0].empty ?? [];
        for (const move of answers[0].moved ?? []) if (justGone(move)) followed.set(move.to, move.fileId);
        for (const [fileId, was] of absent) { // (back at its own path: no move)
          const { state, relativePath } = now.reg.get(fileId) ?? {};
          if (state === "present" && !followed.has(relativePath) && looks.has(`evidence ${relativePath}`) && sameFile(was, look("evidence", relativePath))) followed.set(relativePath, fileId);
        }
      }
      if (mid && side === before) {
        for (const { task, record } of mid.taken) if (before.reg.get(record.fileId)?.state === "present" && before.reg.get(record.fileId).relativePath === record.relativePath) task(before); // (one that moved: what was read is another's)
        for (const { task } of mid.queued) await task(before).catch(() => {});
      }
    }
    const [theirs, ours] = answers.reverse();
    if (mid) {
      for (const { done } of mid.queued) await done.catch(() => {});
      for (const side of sides) await side.reg.flush(); // (which of them was written with the reconcile is the one difference left: a process ended next would show it)
    }
    stopped = null;
    if (theirs.deferred?.length) counts["put off"] = (counts["put off"] ?? 0) + theirs.deferred.length;
    for (const move of [theirs, ours].flatMap(({ moved }) => moved ?? [])) if (followed.get(move.to) === move.fileId) move.by = "just gone";
    for (const key of ["moved", "lost", "dropped"]) same(unordered(theirs[key]), unordered(ours[key]), `the reconcile's ${key}`);
    for (const key of ["made", "deferred", "skipped"]) same(theirs[key] ?? null, ours[key] ?? null, `the reconcile's ${key}`);
    // The listing's own notes given: a path the answer says nothing of is the record there before, as it was ("same").
    // (one read meanwhile: whether its inode was new to the record depends on which came first)
    const readThen = new Set(mid?.taken.map(({ record }) => record.relativePath));
    const said = (relative, verdict) => (readThen.has(relative) && verdict === "replaced" ? "same" : verdict);
    for (const [relative, verdict] of theirs.verdicts) if (said(relative, ours.verdicts.get(relative) ?? (noting ? "same" : undefined)) !== said(relative, verdict)) throw fail(`${relative} is ${verdict}, said ${ours.verdicts.get(relative)}`);
    for (const relative of ours.verdicts.keys()) if (!theirs.verdicts.has(relative)) throw fail(`${relative} said ${ours.verdicts.get(relative)}, the reference says nothing`);
    return theirs;
  };
  // Done while the registry goes over `folder`: a file read, saved by Gallery, its record changed. What is taken in at once is told the
  // reference as it starts to go over it (Told) and again after: the evidence the reconcile looked at before is laid over it, then it
  // is laid over that; what waits its turn, after.
  function inBetween(folder, mid) {
    if (!chance(0.3)) return;
    const present = now.reg.records(folder.id).filter((record) => record.state === "present" && !record.trashed && disk.files.has(at(folder, record.relativePath)));
    if (!present.length) return;
    const record = pick(present);
    const target = at(folder, record.relativePath);
    const what = pick(["read", "read", "save", "save", "update", "asked", "rename", "trash", "make"]);
    if (what === "asked") {
      // Asked meanwhile, each answers what is so: no record at two ids, none without its place.
      const found = now.reg.at(folder.id, record.relativePath);
      if (!found || found.state !== "present" || !now.reg.placeOf(found.fileId)) throw fail(`${record.relativePath} is nobody's while the folder is gone over`);
      now.reg.another(record.fileId, seen(folder, record.relativePath));
      now.reg.structure(folder.id);
      return;
    }
    const counted = () => (counts[`meanwhile ${what}`] = (counts[`meanwhile ${what}`] ?? 0) + 1);
    const queue = (task) => {
      counted();
      const done = task(now);
      done.catch(() => {}); // (refused where the reconcile found the file elsewhere: the reference refuses the same after its own)
      mid.queued.push({ task, done });
    };
    if (what === "update") {
      log.push(`  meanwhile: update ${record.relativePath}`);
      queue((side) => side.reg.update(record.fileId, { placeholder: record.relativePath }));
      return;
    }
    // Gallery's own rename, its trash, a file it makes: on the disk at once, the record's change waiting for the reconcile. (One another
    // file is told by is left alone: whether it had left its place by then decides who that one is.)
    if (what === "make") {
      const relative = place(folder);
      if (disk.files.has(at(folder, relative)) || clash(folder, relative) || !listable(folder, relative)) return;
      log.push(`  meanwhile: made ${relative}`);
      disk.write(at(folder, relative), text(relative));
      news(folder, relative);
      const evidence = disk.evidence(at(folder, relative));
      queue((side) => side.reg.register({ folderId: folder.id, relativePath: relative, evidence, format: formatOf(relative) }));
      return;
    }
    if (what === "rename" || what === "trash") {
      const { ino } = record.evidence;
      const native = record.nativeId ?? record.evidence.nativeId;
      const told = [...disk.files.keys()].some((file) => file !== target && ((ino && disk.evidence(file).ino === ino) || (native && disk.content(file)?.nativeId === native)));
      const to = place(folder);
      if (told || present.filter((each) => each.relativePath === record.relativePath).length > 1 || !ino || disk.evidence(target).ino !== ino) return; // (two there at one path: which is told of first differs)
      if (what === "rename" && (disk.files.has(at(folder, to)) || clash(folder, to) || !listable(folder, to))) return;
      log.push(`  meanwhile: ${what} ${record.relativePath}${what === "rename" ? ` -> ${to}` : ""}`);
      disk.rename(target, what === "rename" ? at(folder, to) : path.join(outside, record.fileId));
      news(folder, record.relativePath, ...(what === "rename" ? [to] : []));
      queue((side) => (what === "rename" ? side.reg.move(record.fileId, { relativePath: to }) : side.reg.update(record.fileId, { state: "missing", trashed: `t-${record.fileId.slice(0, 4)}` })));
      return;
    }
    // A file of another inode or Native ID than its record knew tells of other records too (the one it was): whether those were gone over
    // by then decides, either way as a reconcile before or after it would. Only what is the record's own is held to the reference.
    const knew = before.reg.get(record.fileId);
    const file = seen(folder, record.relativePath);
    if (knew?.relativePath !== record.relativePath || knew.state !== "present" || file.ino !== knew.evidence.ino || (file.nativeId ?? knew.nativeId) !== knew.nativeId) return;
    // So do words another file has too (a present file's say nothing of who a new one is), where the record comes to have them or had them.
    const words = what === "save" ? { ...text(record.relativePath), ...(record.nativeId ? { nativeId: record.nativeId } : { nativeId: null }) } : null;
    const hashes = new Set([words?.sha256 ?? file.sha256, knew.evidence.sha256]);
    if (hashes.size > 1 && [...disk.files.keys()].some((other) => other !== target && hashes.has(disk.content(other)?.sha256))) return;
    if (what === "save") {
      disk.rewrite(target, words);
      news(folder, record.relativePath);
    }
    counted();
    log.push(`  meanwhile: ${what} ${record.relativePath}`);
    const evidence = seen(folder, record.relativePath);
    const task = what === "save" ? (side) => void side.reg.written(record.fileId, evidence, { now: false }) : (side) => void side.reg.touch(record.fileId, evidence);
    mid.taken.push({ task, record });
    task(now);
  }
  const explicitThere = (folder, touched, full) => {
    for (const relative of [...folder.explicit.keys()]) {
      if (folder.docs.has(relative)) folder.explicit.delete(relative);
      else if ((full || touched.has(relative)) && !disk.files.has(at(folder, relative))) folder.explicit.delete(relative);
    }
  };
  // A watcher's batch: the news of the folder's paths (now and then only some of them, the rest later).
  const batch = async (folder, { all = false } = {}) => {
    const touched = new Set(all || chance(0.85) ? folder.news : some([...folder.news], 0.6));
    for (const relative of touched) folder.news.delete(relative);
    if (chance(0.1) && folder.docs.size) touched.add(pick([...folder.docs.keys()]));
    if (chance(0.9)) folder.docs.forget();
    for (const relative of touched) {
      if (disk.files.has(at(folder, relative)) && listable(folder, relative) && readable(folder, relative)) folder.docs.set(relative, folder.docs.get(relative) ?? formatOf(relative));
      else folder.docs.delete(relative);
    }
    explicitThere(folder, touched, false);
    await reconcile(folder, folder.docs, { touched, partial: [...folder.unread], why: "batch" });
  };
  const walk = (folder) => new Map(inFolder(folder).filter((relative) => listable(folder, relative) && readable(folder, relative)).sort((a, b) => (dirOf(a) < dirOf(b) ? -1 : dirOf(a) > dirOf(b) ? 1 : a < b ? -1 : 1)).map((relative) => [relative, formatOf(relative)]));
  const whole = async (folder) => {
    folder.news.clear();
    folder.docs.replaceAll(walk(folder));
    explicitThere(folder, new Set(), true);
    await reconcile(folder, folder.docs, { full: true, partial: [...folder.unread], told: folder.explicit.size > 0 || chance(0.9), why: "whole read" });
  };
  // A file located by itself while the folder's first read is on its way (the runtime's earlyTake).
  const early = async (folder, relative) => {
    const evidence = disk.evidence(at(folder, relative));
    if (!evidence || before.reg.at(folder.id, relative)) return;
    const heard = new Set();
    for (const record of before.reg.records(folder.id)) {
      if (record.state !== "present" || record.trashed || record.relativePath === relative || !evidence.ino || record.evidence.ino !== evidence.ino || record.evidence.dev !== evidence.dev) continue;
      const there = disk.evidence(at(folder, record.relativePath));
      if (!there || there.ino !== evidence.ino) heard.add(record.relativePath);
    }
    await reconcile(folder, new Map([[relative, formatOf(relative)]]), { touched: new Set([relative]), partial: [""], heard, explicit: new Map(), why: "early" });
  };
  // The folder's first read, taken in part way as it goes, then whole.
  const firstRead = async (folder) => {
    if (chance(0.6)) {
      const found = new ListingMap();
      const all = walk(folder);
      const dirs = ["", ...DIRS.filter((dir) => dir && dir !== ".h").sort(() => random() - 0.5)];
      while (dirs.length) {
        const read = dirs.splice(0, 1 + Math.floor(random() * 2));
        for (const [relative, format] of all) if (read.includes(dirOf(relative)) && disk.files.has(at(folder, relative))) found.set(relative, format);
        if (chance(0.7)) await reconcile(folder, found, { partial: [...dirs, ...folder.unread], defer: true, why: "part of the first read" });
        if (chance(0.25)) await byHand(folder);
        if (chance(0.25) && inFolder(folder).length) await early(folder, pick(inFolder(folder).filter((relative) => listable(folder, relative)).concat("a.md")));
        if (chance(0.2)) await gallery(folder);
        compare();
      }
    }
    await whole(folder);
  };

  // ---------- what happens ----------
  const place = (folder) => {
    const dir = pick(DIRS);
    return `${dir ? `${dir}/` : ""}${pick(names)}`;
  };
  const there = (folder) => inFolder(folder).filter((relative) => readable(folder, relative));
  const clash = (folder, relative) => !sensitive && inFolder(folder).some((each) => each !== relative && each.toLowerCase() === relative.toLowerCase());
  const news = (folder, ...relatives) => relatives.forEach((relative) => folder.news.add(relative));
  const HANDS = {
    make: (folder) => {
      const relative = place(folder);
      if (disk.files.has(at(folder, relative)) || clash(folder, relative)) return null;
      disk.write(at(folder, relative), text(relative));
      news(folder, relative);
      return relative;
    },
    makeMany: (folder) => {
      const done = [];
      for (let n = Math.max(4, Math.floor(spread / 8)); n > 0; n--) done.push(HANDS.make(folder));
      return done.filter(Boolean).join(" ");
    },
    write: (folder, relative) => {
      disk.rewrite(at(folder, relative), text(relative));
      news(folder, relative);
      return relative;
    },
    // Git's way of a checkout: the name taken away, a new file of that name.
    checkout: (folder) => {
      const list = some(there(folder), 0.6);
      for (const relative of list) {
        disk.leave(at(folder, relative));
        disk.write(at(folder, relative), text(relative));
        news(folder, relative);
      }
      return list.join(" ");
    },
    replace: (folder, relative) => {
      const temporary = at(folder, ".h/save.tmp");
      disk.write(temporary, text(relative));
      disk.rename(temporary, at(folder, relative));
      news(folder, relative);
      return relative;
    },
    rename: (folder, relative) => {
      const to = place(folder);
      if (to === relative || clash(folder, to)) return null;
      disk.rename(at(folder, relative), at(folder, to));
      if (chance(0.3)) disk.rewrite(at(folder, to), text(to));
      news(folder, relative, to);
      return `${relative} -> ${to}`;
    },
    renameFolder: (folder) => {
      const [from, to] = [pick(["x", "w", "z", "x/y"]), pick(["x", "w", "z", "q"])];
      const list = inFolder(folder).filter((relative) => relative.startsWith(`${from}/`));
      if (from === to || !list.length || to.startsWith(from) || from.startsWith(to) || inFolder(folder).some((relative) => relative.startsWith(`${to}/`))) return null;
      for (const relative of list) {
        disk.rename(at(folder, relative), at(folder, `${to}${relative.slice(from.length)}`));
        news(folder, relative, `${to}${relative.slice(from.length)}`);
      }
      return `${from} -> ${to}`;
    },
    remove: (folder, relative) => {
      disk.leave(at(folder, relative));
      news(folder, relative);
      return relative;
    },
    removeFolder: (folder) => {
      const dir = pick(["x", "w", "z"]);
      const list = inFolder(folder).filter((relative) => relative.startsWith(`${dir}/`));
      for (const relative of list) HANDS.remove(folder, relative);
      return `${dir}: ${list.join(" ")}`;
    },
    // A copy (its bytes and its Native ID; now and then its time too), the original kept or not.
    copy: (folder, relative) => {
      const target = chance(0.25) ? pick(folders) : folder;
      const to = chance(0.4) ? `${pick(["x/", "w/", ""])}${relative.split("/").pop()}` : place(target);
      if (disk.files.has(at(target, to)) || clash(target, to)) return null;
      const node = disk.files.get(at(folder, relative));
      disk.write(at(target, to), node.text, { mtimeMs: chance(0.3) ? node.mtimeMs : null, dev: chance(0.1) ? 9 : 7 });
      news(target, to);
      if (chance(0.4)) HANDS.remove(folder, relative);
      return `${relative} => ${target === A ? "A" : "B"}/${to}`;
    },
    link: (folder, relative) => {
      const to = place(folder);
      if (disk.files.has(at(folder, to)) || clash(folder, to)) return null;
      disk.link(at(folder, relative), at(folder, to));
      news(folder, to);
      return `${relative} == ${to}`;
    },
    swap: (folder) => {
      const list = there(folder);
      if (list.length < 2) return null;
      const three = some(list, 0.6).slice(0, 3);
      if (three.length < 2) return null;
      const aside = at(folder, ".h/aside.tmp");
      disk.rename(at(folder, three[0]), aside);
      for (let n = 1; n < three.length; n++) disk.rename(at(folder, three[n]), at(folder, three[n - 1]));
      if (chance(0.7)) disk.rename(aside, at(folder, three.at(-1)));
      else {
        disk.leave(aside);
        if (chance(0.6)) disk.write(at(folder, three.at(-1)), text(three.at(-1)));
      }
      news(folder, ...three);
      return three.join(" ");
    },
    // Another's words at a path: an Agent writing b.html after a.html, its Native ID with it.
    template: (folder, relative) => {
      const from = pick(there(folder));
      disk.rewrite(at(folder, relative), disk.files.get(at(folder, from)).text);
      news(folder, relative);
      return `${relative} after ${from}`;
    },
    // Copies of one file at several names, itself gone: which of them it is nobody can say, or its inode does.
    scatter: (folder, relative) => {
      const node = disk.files.get(at(folder, relative));
      const done = [];
      for (let n = 0; n < 3; n++) {
        const to = chance(0.5) ? `${pick(["x/", "w/", ""])}${relative.split("/").pop()}` : place(folder);
        if (disk.files.has(at(folder, to)) || clash(folder, to)) continue;
        if (chance(0.3)) disk.link(at(folder, relative), at(folder, to));
        else disk.write(at(folder, to), node.text);
        news(folder, to);
        done.push(to);
      }
      if (chance(0.8)) HANDS.remove(folder, relative);
      return `${relative} => ${done.join(" ")}`;
    },
    // Two files of one content or one Native ID gone, one come with it: which of the two?
    double: async (folder) => {
      const words = { ...text("a.html"), size: 3000, nativeId: chance(0.7) ? pick(NATIVES) : null };
      const twins = [place(folder), place(folder)].filter((relative, at, all) => all.indexOf(relative) === at && !disk.files.has(`${folder.root}${path.sep}${relative.split("/").join(path.sep)}`) && !clash(folder, relative) && listable(folder, relative) && readable(folder, relative));
      for (const relative of twins) {
        disk.write(at(folder, relative), words);
        news(folder, relative);
      }
      await batch(folder, { all: true });
      // (read once: what tells them is known)
      for (const relative of twins) for (const side of sides) {
        const record = side.reg.at(folder.id, relative);
        if (record && disk.files.has(at(folder, relative))) side.reg.touch(record.fileId, seen(folder, relative));
      }
      compare();
      for (const relative of twins) if (disk.files.has(at(folder, relative))) HANDS.remove(folder, relative);
      if (chance(0.6)) await batch(folder, { all: true });
      const to = chance(0.5) && twins.length ? twins[0] : place(folder);
      if (!disk.files.has(at(folder, to)) && !clash(folder, to)) {
        disk.write(at(folder, to), words);
        news(folder, to);
      }
      return `${twins.join(" ")} -> ${to}`;
    },
    // One path deleted and made again, twice: two records once there, then a third file.
    churn: async (folder, relative) => {
      if (!listable(folder, relative)) return null;
      for (let n = 0; n < 2; n++) {
        if (disk.files.has(at(folder, relative))) HANDS.remove(folder, relative);
        await batch(folder, { all: true });
        disk.pass(chance(0.3) ? 31 * DAY : 60_000);
        const record = before.reg.records(folder.id).find((each) => each.state !== "present" && each.relativePath === relative && !each.trashed);
        if (record && chance(0.7)) await both(`trash ${relative}`, (reg) => reg.update(record.fileId, { trashed: "t-away" }));
        if (!disk.files.has(at(folder, relative))) {
          disk.write(at(folder, relative), text(relative));
          news(folder, relative);
        }
        await batch(folder, { all: true });
        if (record) await both(`out of the trash ${relative}`, (reg) => reg.update(record.fileId, { trashed: null }));
      }
      HANDS.remove(folder, relative);
      await batch(folder, { all: true });
      disk.write(at(folder, relative), text(relative));
      news(folder, relative);
      return relative;
    },
    // Away for one read, then back as it was (a branch checked out and the one before again).
    away: async (folder, relative) => {
      const words = disk.files.get(at(folder, relative)).text;
      const same = chance(0.4);
      const node = disk.files.get(at(folder, relative));
      disk.leave(at(folder, relative));
      if (same) disk.freed = disk.freed.filter((ino) => ino !== node.ino);
      news(folder, relative);
      await batch(folder);
      compare();
      if (disk.files.has(at(folder, relative))) return null;
      if (same) disk.files.set(at(folder, relative), node);
      else disk.write(at(folder, relative), chance(0.7) ? words : text(relative));
      news(folder, relative);
      return relative;
    },
    across: (folder, relative) => {
      const other = folder === A ? B : A;
      const to = chance(0.6) ? relative : place(other);
      if (disk.files.has(at(other, to)) || clash(other, to)) return null;
      disk.rename(at(folder, relative), at(other, to));
      if (chance(0.2)) disk.rewrite(at(other, to), text(to));
      news(folder, relative);
      news(other, to);
      return `${relative} -> ${other === A ? "A" : "B"}/${to}`;
    },
    unread: (folder) => {
      const dir = pick(["x", "w", "z"]);
      if (folder.unread.has(dir)) folder.unread.delete(dir);
      else folder.unread.add(dir);
      const list = [...new Set([...folder.docs.keys(), ...inFolder(folder)])].filter((relative) => dirOf(relative) === dir);
      for (const relative of list) {
        if (folder.unread.has(dir)) folder.docs.delete(relative);
        else news(folder, relative);
      }
      return `${dir} ${folder.unread.has(dir) ? "does not read" : "reads"}`;
    },
    pass: () => {
      disk.pass(pick([400, 1500, 1500, 6 * 60_000, 31 * DAY]));
      return "";
    },
  };
  const NEEDS_FILE = new Set(["write", "replace", "rename", "remove", "copy", "link", "template", "away", "across", "scatter", "churn"]);
  async function byHand(folder = pick(folders), only = null) {
    const what = only ?? pick(["make", "make", "makeMany", "makeMany", "write", "write", "checkout", "replace", "rename", "rename", "rename", "renameFolder", "remove", "remove", "removeFolder", "copy", "copy", "link", "swap", "swap", "template", "scatter", "scatter", "double", "churn", "away", "across", "across", "unread", "pass", "pass"]);
    const list = there(folder);
    if (NEEDS_FILE.has(what) && !list.length) return;
    log.push(`${what} ${folder === A ? "A" : "B"}`);
    const line = log.length - 1;
    const said = await HANDS[what](folder, NEEDS_FILE.has(what) ? pick(list) : null);
    log[line] += said === null ? " (nothing)" : `: ${said}`;
    counts[what] = (counts[what] ?? 0) + 1;
  }

  // What Gallery does itself: the same asked of both registries.
  const recordsNow = () => [A.id, B.id].flatMap((id) => before.reg.records(id));
  const seen = (folder, relative) => ({ ...disk.evidence(at(folder, relative)), ...disk.content(at(folder, relative)) });
  const folderOf = (record) => folders.find((folder) => folder.id === record.folderId);
  const GALLERY = {
    open: async (record, folder) => {
      if (!disk.files.has(at(folder, record.relativePath))) return;
      const evidence = chance(0.6) ? seen(folder, record.relativePath) : disk.content(at(folder, record.relativePath));
      await both(`touch ${record.relativePath}`, (reg) => reg.touch(record.fileId, evidence));
    },
    save: async (record, folder) => {
      const target = at(folder, record.relativePath);
      if (!disk.files.has(target)) return;
      const evidence = seen(folder, record.relativePath);
      if (await both(`another at ${record.relativePath}`, (reg) => reg.another(record.fileId, evidence))) return;
      const words = { ...text(record.relativePath), ...(record.nativeId && chance(0.8) ? { nativeId: record.nativeId } : {}) };
      if (chance(0.5)) disk.rewrite(target, words);
      else {
        disk.write(at(folder, ".h/gallery.tmp"), words);
        disk.rename(at(folder, ".h/gallery.tmp"), target);
      }
      news(folder, record.relativePath);
      const at_once = chance(0.6);
      await both(`written ${record.relativePath}`, (reg) => reg.written(record.fileId, seen(folder, record.relativePath), { now: at_once }));
    },
    rename: async (record, folder) => {
      const to = place(folder);
      if (to === record.relativePath || disk.files.has(at(folder, to)) || clash(folder, to) || !disk.files.has(at(folder, record.relativePath)) || !listable(folder, to) || !readable(folder, to)) return;
      folder.expecting.set(record.relativePath, to);
      disk.rename(at(folder, record.relativePath), at(folder, to));
      if (chance(0.3)) disk.rewrite(at(folder, to), text(to));
      else if (chance(0.3)) HANDS.link(folder, to); // (the file moved, by its evidence, at two places)
      news(folder, record.relativePath, to);
      if (chance(0.4)) await batch(folder);
      await both(`move ${record.relativePath} -> ${to}`, (reg) => reg.move(record.fileId, { relativePath: to }));
      folder.expecting.delete(record.relativePath);
      if (chance(0.8)) {
        folder.docs.delete(record.relativePath);
        folder.docs.set(to, formatOf(to));
      }
    },
    toOther: async (record, folder) => {
      const other = folder === A ? B : A;
      const to = place(other);
      if (disk.files.has(at(other, to)) || clash(other, to) || !disk.files.has(at(folder, record.relativePath)) || !listable(other, to) || !readable(other, to)) return;
      disk.rename(at(folder, record.relativePath), at(other, to));
      await both(`move ${record.relativePath} to the other folder's ${to}`, (reg) => reg.move(record.fileId, { folderId: other.id, relativePath: to }));
      folder.docs.delete(record.relativePath);
      other.docs.set(to, formatOf(to));
      news(folder, record.relativePath);
      news(other, to);
    },
    trash: async (record, folder) => {
      const source = at(folder, record.relativePath);
      if (!disk.files.has(source)) return;
      const recycled = chance(0.4);
      const held = path.join(outside, record.fileId);
      disk.rename(source, held);
      news(folder, record.relativePath);
      if (chance(0.3)) await batch(folder);
      const fields = recycled ? { state: "missing", recycled: new Date(clock()).toISOString() } : { state: "missing", trashed: `t-${record.fileId.slice(0, 4)}` };
      await both(`trash ${record.relativePath}`, (reg) => reg.update(record.fileId, fields));
      folder.docs.delete(record.relativePath);
      await reconcile(folder, folder.docs, { partial: [...folder.unread], why: "after the trash" });
      compare();
      if (chance(0.4)) await HANDS.make(folder);
      if (chance(0.5)) await batch(folder);
      if (chance(0.7) && !disk.files.has(source) && !clash(folder, record.relativePath)) {
        disk.rename(held, source);
        news(folder, record.relativePath);
        const mine = !recycled || chance(0.5);
        if (mine) folder.arriving.set(record.relativePath, record.fileId);
        if (chance(0.5)) await batch(folder);
        if (mine) await both(`back ${record.relativePath}`, (reg) => reg.update(record.fileId, { state: "present", trashed: null, relativePath: record.relativePath }));
        folder.arriving.delete(record.relativePath);
      } else {
        // (taken out of the trash by hand, into either folder; else left there)
        const into = pick(folders);
        const to = chance(0.5) ? record.relativePath : place(into);
        if (chance(0.5) && !disk.files.has(at(into, to)) && !clash(into, to)) {
          log.push(`  taken out of the trash to ${into === A ? "A" : "B"}/${to}`);
          disk.rename(held, at(into, to));
          news(into, to);
          await batch(into);
        } else disk.leave(held);
      }
    },
    create: async (_, folder) => {
      const relative = place(folder);
      if (disk.files.has(at(folder, relative)) || clash(folder, relative) || !listable(folder, relative) || !readable(folder, relative)) return;
      folder.creating.add(relative);
      disk.write(at(folder, relative), text(relative));
      news(folder, relative);
      if (chance(0.5)) await batch(folder);
      const evidence = disk.evidence(at(folder, relative));
      const placeholder = chance(0.5);
      await both(`register ${relative}`, (reg) => reg.register({ folderId: folder.id, relativePath: relative, evidence, format: formatOf(relative), placeholder }));
      folder.creating.delete(relative);
      if (chance(0.7)) folder.docs.set(relative, formatOf(relative));
    },
    openByPath: async (_, folder) => {
      const relative = pick(inFolder(folder).filter((each) => !listable(folder, each)).concat(""));
      if (!relative) return;
      folder.explicit.set(relative, formatOf(relative));
      news(folder, relative);
      await batch(folder, { all: true });
    },
    // The same with a record made at once, no news of it (a file located by its path), and one of those let go of the same way.
    openAlone: async (_, folder) => {
      const relative = pick(inFolder(folder).filter((each) => !listable(folder, each)).concat(""));
      if (relative && !folder.explicit.has(relative)) {
        await both(`register ${relative}, opened by its path`, (reg) => reg.register({ folderId: folder.id, relativePath: relative, evidence: disk.evidence(at(folder, relative)), format: formatOf(relative), explicit: true }));
        folder.explicit.set(relative, formatOf(relative));
      } else if (folder.explicit.size) folder.explicit.delete(pick([...folder.explicit.keys()]));
      if (chance(0.7)) await reconcile(folder, folder.docs, { partial: [...folder.unread], why: "opened or let go" });
    },
    // What the folder's rules pass over changed: a whole read, those opened by their path listed as any, or the other way.
    rules: async (_, folder) => {
      const dir = pick(["z", ".h", "w"]);
      if (folder.passed.has(dir)) folder.passed.delete(dir);
      else {
        folder.passed.add(dir);
        for (const relative of some(inFolder(folder).filter((each) => each.startsWith(`${dir}/`)), 0.5)) folder.explicit.set(relative, formatOf(relative));
      }
      await whole(folder);
    },
    registerThere: async (record, folder) => {
      const evidence = seen(folder, record.relativePath);
      await both(`register at ${record.relativePath}`, (reg) => reg.register({ folderId: folder.id, relativePath: record.relativePath, evidence }));
    },
    update: async (record, folder) => {
      const fields = pick([{ format: "gallery-html" }, { format: "web-html" }, { state: "missing" }, { state: "present" }, { state: "pending" }, { placeholder: record.relativePath }, { placeholder: null }, { evidence: seen(folder, record.relativePath) }, { evidence: { ino: "5", dev: "7" } }, { recycled: null }]);
      if ((fields.state === "present" || fields.format) && record.state !== "present") return;
      await both(`update ${record.relativePath} ${JSON.stringify(fields)}`, (reg) => reg.update(record.fileId, fields));
      if (fields.format && record.state === "present" && folder.docs.has(record.relativePath) && chance(0.6)) folder.docs.set(record.relativePath, fields.format);
    },
    // A record given another path, or said present where another one is: two at one path, for once.
    place: async (record, folder) => {
      const to = pick(before.reg.records(folder.id)).relativePath;
      await both(`update ${record.relativePath} to ${to}`, (reg) => reg.update(record.fileId, { relativePath: to, ...(chance(0.5) ? { state: record.state } : {}) }));
      if (chance(0.4)) await both(`mark ${record.relativePath} present`, (reg) => reg.mark(record.fileId, "present"));
    },
    // Evidence of another's file at a record's path (a program asked for it by its path in the middle of a swap).
    registerOther: async (record, folder) => {
      const from = pick(there(folder).concat(record.relativePath));
      if (!disk.files.has(at(folder, from))) return;
      await both(`register at ${record.relativePath} what is at ${from}`, (reg) => reg.register({ folderId: folder.id, relativePath: record.relativePath, evidence: seen(folder, from) }));
    },
    // A document forgotten, then found again of its origin.json.
    lost: async (record, folder) => {
      kept.add(record.fileId);
      await both(`written ${record.relativePath}`, (reg) => reg.written(record.fileId, { sha256: createHash("sha256").update(record.fileId).digest("hex") }));
      await quiet();
      await both(`forget ${record.relativePath}`, (reg) => reg.forget(record.fileId));
      await both("recover", (reg) => reg.recover(folder.id, { root: folder.root }));
    },
    mark: async (record) => {
      const state = pick(["missing", "pending"]);
      await both(`mark ${record.relativePath} ${state}`, (reg) => reg.mark(record.fileId, state));
    },
    forget: async (record) => {
      await both(`forget ${record.relativePath}`, (reg) => reg.forget(record.fileId));
      kept.delete(record.fileId);
    },
    merge: async (record) => {
      const into = pick(recordsNow());
      await both(`merge ${record.relativePath} into ${into.relativePath}`, (reg) => reg.merge(record.fileId, into.fileId));
    },
    decide: async () => {
      const waiting = recordsNow().filter((each) => each.state !== "present" && !each.trashed);
      if (!waiting.length) return;
      const record = pick(waiting);
      const offered = before.reg.candidates(record.fileId);
      const decision = offered.length && chance(0.6) ? { accept: pick(offered).fileId } : { fresh: true };
      await both(`decide ${record.relativePath} ${JSON.stringify(decision)}`, (reg) => reg.decide(record.fileId, decision));
    },
    keep: (record) => {
      (chance(0.6) ? kept : named).add(record.fileId);
      log.push(`kept ${record.relativePath}`);
    },
    recover: async (_, folder) => {
      await both(`recover ${folder === A ? "A" : "B"}`, (reg) => reg.recover(folder.id, { root: folder.root }));
    },
    flush: async () => {
      await both("flush", (reg) => reg.flush());
    },
    again: async (_, folder) => reconcile(folder, folder.docs, { partial: [...folder.unread], why: "nothing new" }),
    loose: async () => {
      const file = path.join(outside, `${pick(["one", "two"])}.html`);
      if (!disk.files.has(file)) disk.write(file, text(file));
      await both(`opened by itself ${path.basename(file)}`, (reg) => reg.register({ folderId: null, relativePath: file, evidence: disk.evidence(file), format: "web-html" }));
      if (chance(0.4)) {
        // Moved into a folder (the loose shard's record followed by its inode).
        const folder = pick(folders);
        const to = place(folder);
        if (disk.files.has(at(folder, to)) || clash(folder, to)) return;
        disk.rename(file, at(folder, to));
        news(folder, to);
        log.push(`  and moved into ${folder === A ? "A" : "B"}/${to}`);
      }
    },
  };
  const NO_RECORD = new Set(["create", "openByPath", "openAlone", "rules", "decide", "recover", "flush", "again", "loose"]);
  async function gallery(folder = null) {
    const what = pick(["open", "open", "open", "save", "save", "rename", "rename", "toOther", "trash", "trash", "create", "create", "openByPath", "openAlone", "openAlone", "rules", "registerThere", "update", "update", "place", "registerOther", "lost", "mark", "forget", "merge", "decide", "keep", "keep", "keep", "recover", "flush", "again", "loose"]);
    const present = recordsNow().filter((record) => (["mark", "forget", "merge", "keep", "update", "place"].includes(what) || (record.state === "present" && !record.trashed)) && (!folder || record.folderId === folder.id));
    if (NO_RECORD.has(what)) await GALLERY[what](null, folder ?? pick(folders));
    else if (present.length) {
      const record = pick(present);
      await GALLERY[what](record, folderOf(record));
    } else return;
    counts[`gallery ${what}`] = (counts[`gallery ${what}`] ?? 0) + 1;
  }

  // The process ended (closed, or in the middle: what it kept in memory lost), things done meanwhile, another started.
  const restart = async () => {
    const closed = chance(0.6);
    log.push(closed ? "stopped" : "ended at once");
    counts[closed ? "stopped" : "ended"] = (counts[closed ? "stopped" : "ended"] ?? 0) + 1;
    await quiet();
    if (closed) for (const side of sides) await side.reg.close();
    else await now.store?.close(); // (nothing written: the database as the process left it)
    for (let n = Math.floor(random() * 4); n > 0; n--) await byHand(pick(folders), pick(["make", "write", "checkout", "replace", "rename", "renameFolder", "remove", "copy", "swap", "across", "pass"]));
    // Files moved to other folders of the same one: a first read taken in part way meets one before the folder it left is read (`defer`).
    for (const folder of folders) if (chance(0.5)) for (let n = 1 + Math.floor(random() * 4); n > 0; n--) await byHand(folder, pick(["rename", "rename", "rename", "copy"]));
    // The shards of a version that wrote no time of a file gone: their records missing are given one by the next reconcile.
    if (closed && chance(0.3)) {
      log.push("  the times gone taken off");
      counts.undated = (counts.undated ?? 0) + 1;
      const store = now.store ? openRegistryStoreSync({ data: now.data, logger: { warn() {} } }) : null;
      for (const folder of folders) {
        const file = path.join(before.data, "folders", folder.id, "files.json");
        if (nodeFs.existsSync(file)) nodeFs.writeFileSync(file, nodeFs.readFileSync(file, "utf8").replace(/,\n\s*"missingSince": "[^"]*"/g, ""));
        if (store) await store.write({ put: [...store.read(folder.id)].map(([id, { missingSince: _, ...record }]) => ({ id, shard: folder.id, record })) });
      }
      await store?.close();
    }
    for (const side of sides) {
      side.reg = side.make();
      side.structure.clear();
    }
    last = new Map();
    const loaded = chance(0.7);
    if (loaded) for (const side of sides) await side.reg.load();
    for (const folder of folders) {
      folder.docs = new ListingMap();
      folder.news.clear();
      folder.explicit = new Map(before.reg.records(folder.id).filter((record) => record.state === "present" && record.explicit).map((record) => [record.relativePath, record.format]));
    }
    compare();
    for (const folder of chance(0.5) ? [A, B] : [B, A]) {
      await firstRead(folder);
      compare();
    }
  };
  // Another process on the same data folder (a command): one thing done, then gone; the first sees it once it looks again.
  const elsewhere = async () => {
    log.push("another process");
    counts.elsewhere = (counts.elsewhere ?? 0) + 1;
    disk.pass(1500);
    const what = pick(["register", "forget", "touch", "read"]);
    const folder = pick(folders);
    const records = before.reg.records(folder.id).filter((record) => record.state === "present");
    const record = records.length ? pick(records) : null;
    const relative = place(folder);
    const free = !disk.files.has(at(folder, relative)) && !clash(folder, relative) && listable(folder, relative);
    if (what === "register" && free) {
      disk.write(at(folder, relative), text(relative));
      news(folder, relative);
    }
    const listing = walk(folder);
    for (const side of sides) {
      const other = side.make();
      if (what === "register" && free) await other.register({ folderId: folder.id, relativePath: relative, evidence: disk.evidence(at(folder, relative)), format: formatOf(relative) });
      else if (what === "forget" && record) await other.forget(record.fileId);
      else if (what === "touch" && record && disk.files.has(at(folder, record.relativePath))) other.touch(record.fileId, seen(folder, record.relativePath));
      else if (what === "read") await other.reconcile(folder.id, new Map(listing), { full: true, partial: [...folder.unread], explicit: null, statOf: async (each) => disk.evidence(at(folder, each)), readOf: async (each) => disk.content(at(folder, each)) });
      await other.close();
    }
    log.push(`  ${what} ${folder === A ? "A" : "B"} ${what === "register" ? relative : record?.relativePath ?? ""}`);
    disk.pass(1500);
    await quiet();
  };

  try {
    for (let n = 2 + Math.floor(random() * 6); n > 0; n--) await byHand(pick(folders), "makeMany");
    for (const folder of folders) await firstRead(folder);
    compare();
    for (let step = 0; step < steps; step++) {
      const what = random();
      if (what < 0.42) await byHand();
      else if (what < 0.8) await gallery();
      else if (what < 0.86) await elsewhere();
      else if (what < 0.93) await restart();
      else await whole(pick(folders));
      if (chance(0.75)) for (const folder of folders) if (folder.news.size) await batch(folder);
      compare();
    }
    for (const folder of folders) await batch(folder, { all: true });
    compare();
    for (const side of sides) await side.reg.close();
    await quiet();
    // origin.json: whatever the reference says the registry says; of a file whose state came later it may say more, never another place than the record's.
    for (const [fileId, origin] of before.origins) same(origin, now.origins.get(fileId), "where a file with something kept is said to be (origin.json)");
    for (const [fileId, { root: _, ...origin }] of now.origins) {
      const record = now.reg.get(fileId);
      if (record && !before.origins.has(fileId)) same({ folderId: record.folderId, relativePath: record.relativePath, nativeId: record.nativeId, recycled: record.recycled ?? null }, origin, "where a file whose state came later is said to be");
    }
    for (const side of sides) side.reg = side.make();
    for (const side of sides) side.structure.clear();
    last = new Map();
    compare();
    for (const side of sides) await side.reg.close();
    return { counts, records: everSeen.size };
  } finally {
    disk.close();
    await Promise.all(sides.map((side) => nodeFs.promises.rm(side.data, { recursive: true, force: true }).catch(() => {})));
  }
}
