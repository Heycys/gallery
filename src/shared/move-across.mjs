import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { moveNoReplace } from "./files.mjs";
import { UNSAID, lookIn } from "./there.mjs";

const BUSY = ["EPERM", "EBUSY", "EACCES"];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A rename on one volume, tried again briefly when Windows finds the file held (an editor, an indexer, the watcher).
export async function moveWithin(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.rename(from, to);
    } catch (error) {
      if (attempt >= 9 || !BUSY.includes(error.code)) throw error;
      await pause(40 * (attempt + 1));
    }
  }
}

// What the entry at `file` is: its kind, its volume and inode (what tells it from another made at its path), a file's size
// and time to the ns (what tells it was written since). Null for nothing there; one the disk does not say of now throws (UNSAID).
async function entryAt(file) {
  const stat = await lookIn(file, { bigint: true });
  if (!stat) return null;
  const kind = stat.isDirectory() ? "d" : stat.isSymbolicLink() ? "l" : "f"; // a folder, a link, a file
  return { kind, dev: stat.dev, ino: stat.ino, size: kind === "d" ? 0n : stat.size, time: kind === "d" ? 0n : stat.mtimeNs };
}
// What `target` is, entry by entry (entryAt's; a folder's each by its path below it, "" itself). Null for nothing there; a
// folder that does not read throws, and so does an entry gone while it is read (nothing is taken away by what cannot be told).
async function treeOf(target) {
  const top = await entryAt(target);
  if (!top) return null;
  const tree = new Map([["", top]]);
  const walk = async (relative) => {
    for (const name of (await fs.readdir(path.join(target, relative))).sort()) {
      const child = relative ? path.join(relative, name) : name;
      const seen = await entryAt(path.join(target, child));
      if (!seen) throw Object.assign(new Error(`${path.join(target, child)}: gone while it was read`), { code: "CHANGED" });
      tree.set(child, seen);
      if (seen.kind === "d") await walk(child);
    }
  };
  if (top.kind === "d") await walk("");
  return tree;
}
const sameEntry = (a, b) => Boolean(a && b) && a.kind === b.kind && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.time === b.time;
const sameTrees = (a, b) => Boolean(a && b) && a.size === b.size && [...a].every(([relative, entry]) => sameEntry(entry, b.get(relative)));
// Whether `copy` holds byte for byte what `original` holds as `tree` says it is (each file read in pieces: a 1 GB file never
// whole in memory twice), a link the same link, a folder the same names.
async function sameBytes(original, copy, tree) {
  const CHUNK = 1 << 20;
  const sameFile = async (a, b) => {
    const x = await fs.open(a, "r");
    let y;
    try {
      y = await fs.open(b, "r");
      const [p, q] = [Buffer.alloc(CHUNK), Buffer.alloc(CHUNK)];
      for (;;) {
        const [{ bytesRead: m }, { bytesRead: n }] = await Promise.all([x.read(p, 0, CHUNK, null), y.read(q, 0, CHUNK, null)]);
        if (m !== n || !p.subarray(0, m).equals(q.subarray(0, n))) return false;
        if (m === 0) return true;
      }
    } finally {
      await x.close().catch(() => {});
      if (y) await y.close().catch(() => {});
    }
  };
  for (const [relative, entry] of tree) {
    const a = relative ? path.join(original, relative) : original;
    const b = relative ? path.join(copy, relative) : copy;
    const stat = await fs.lstat(b).catch(() => null);
    if (!stat) return false;
    if (entry.kind === "d") {
      if (!stat.isDirectory() || (await fs.readdir(b)).length !== (await fs.readdir(a)).length) return false;
    } else if (entry.kind === "l") {
      if (!stat.isSymbolicLink() || (await fs.readlink(b)) !== (await fs.readlink(a))) return false;
    } else if (!stat.isFile() || BigInt(stat.size) !== entry.size || !(await sameFile(a, b))) return false;
  }
  return true;
}
// An entry of the original taken away (unlink; a folder by rmdir, which leaves one holding anything), tried again briefly
// while Windows finds it held.
async function takeOne(target, kind) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await (kind === "d" ? fs.rmdir(target) : fs.unlink(target));
    } catch (error) {
      if (attempt >= 4 || !BUSY.includes(error.code)) throw error;
      await pause(40 * (attempt + 1));
    }
  }
}

// A move that may cross volumes (Gallery's data folder on C:, the user's folder on D:): renamed where it can be, else (S3-1
// of the cross check, 2026-12-13) copied whole (each file's times kept) under a hidden temp name of Gallery's own beside
// `to`, the copy checked byte for byte against the original and the original as it was before and after (else CHANGED: what
// another program wrote meanwhile is never lost), moved to its name never over anything there (EEXIST: another program came
// there meanwhile; only the temp copy is ever taken away on a failure, never what is at `to`), and only then the original
// taken away, entry by entry, deepest first, each only while it is what was copied (`treeOf`'s entry: its inode, size and
// time). A file another program holds, one written since, a folder still holding one, are left where they are: never a
// recursive delete by its path. Resolves to { taken, changed, left }: how many entries were taken away, whether one was left
// for being written since (or another at its path), the paths (below `from`, posix, "" itself) left; once the copy is at
// `to`, nothing throws, and `to` is never taken away here. What is left open: an entry written in the moment between its look
// and its unlink, or rewritten in place to the same size and the same time to the ns (docs/folders.md "Not yet").
export async function moveAcross(from, to, { noReplace = false, sweepBeside } = {}) {
  try {
    await (noReplace ? moveNoReplace(from, to) : moveWithin(from, to));
    return { taken: 1, changed: false, left: [] };
  } catch (error) {
    if (error.code === "EEXIST") throw error;
    if (error.code !== "EXDEV" && !BUSY.includes(error.code)) throw error;
  }
  if (sweepBeside) await sweepBeside(to); // a Gallery process gone in the middle of one leaves its temp copy (a file's; a folder's stays)
  const temp = path.join(path.dirname(to), `.${path.basename(to)}.${process.pid}.${Date.now()}.${randomBytes(3).toString("hex")}.tmp`);
  let tree;
  try {
    await fs.cp(from, temp, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true });
    tree = await treeOf(from);
    if (!tree || !(await sameBytes(from, temp, tree)) || !sameTrees(tree, await treeOf(from))) throw Object.assign(new Error(`${from}: written while it was copied`), { code: "CHANGED" });
    await moveNoReplace(temp, to);
  } catch (error) {
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  let taken = 0;
  let changed = false;
  const left = [];
  for (const relative of [...tree.keys()].sort((a, b) => b.length - a.length)) {
    const target = relative ? path.join(from, relative) : from;
    const was = tree.get(relative);
    const now = await entryAt(target).catch(() => UNSAID);
    if (!now) continue; // gone meanwhile: nothing to take
    if (now === UNSAID) {
      left.push(relative); // not to be said now: there, for all that is known
      continue;
    }
    if (!sameEntry(was, now)) {
      left.push(relative); // another one at its path now, or written since: left where it is
      changed = true;
      continue;
    }
    try {
      await takeOne(target, was.kind);
      taken += 1;
    } catch {
      left.push(relative); // held by another program, or a folder still holding what was left
    }
  }
  return { taken, changed, left: left.map((relative) => relative.split(path.sep).join("/")) };
}
