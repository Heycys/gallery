import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { LEGACY_HEAD_BYTES, LEGACY_READ_MOST, legacyCandidate, legacyMarks, legacySource } from "../core/documents/legacy.mjs";

// The disk's side of the one rule of an old Gallery document (src/core/documents/legacy.mjs legacySource; MF-16d): the folder
// scan (./folder-scan.mjs scanFolder, the runtime's news, ./folder-runtime.mjs inWorkspace), the commands
// (src/cli/arguments.mjs oldLayoutSource), the migration (src/migrations/: what it finds, plans and counts for the card) and the
// default folder (./default-folder.mjs oldLayoutOf) all ask it here. Of a folder its names alone are looked at first (the
// caller's listing: nothing read for a folder holding no pair, which is nearly every one); of a candidate its .html's first
// LEGACY_HEAD_BYTES (never the .json beside it), read on, four times as much each time, to LEGACY_READ_MOST at most only where
// that part says nothing yet (its head not closed in it, or no <main> after it: an old document whose head holds an embedded
// font, MF-16d's review; a plain page whose head holds its whole script), as far as the migration reads one, kept by the
// file's path, time and size (`marksOf`), so that a scan of a folder read again reads none of them again until one changes. A
// file a cloud drive keeps online only (no blocks of its own for its size: ./html-detect.mjs headHint's rule) is never read for
// it, so never downloaded: none until it is here (not kept, so that the next look reads it). Reads only.

/** How many files' marks are kept (each a few numbers: a folder of thousands of old documents read again costs no read). */
export const MARKS_KEPT = 4096;
const kept = new Map(); // absolute path -> { mtimeMs, size, marks }

// Whether a file's stat says it is not on this computer (a cloud drive's placeholder): read, it would download.
const notHere = (stat) => stat.size > 1024 && stat.blocks === 0;
const keptFor = (file, stat) => {
  const known = kept.get(file);
  if (!known || known.mtimeMs !== stat.mtimeMs || known.size !== stat.size) return null;
  kept.delete(file); // the last read the last to go
  kept.set(file, known);
  return known.marks;
};
const keep = (file, stat, marks) => {
  kept.delete(file);
  if (kept.size >= MARKS_KEPT) kept.delete(kept.keys().next().value);
  kept.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, marks });
  return marks;
};
// How many bytes of a file of `size` are read next, `read` read so far: LEGACY_HEAD_BYTES first, then four times as much, to
// LEGACY_READ_MOST (or the file's end).
const nextLength = (read, size) => Math.min(size, LEGACY_READ_MOST, read ? read * 4 : LEGACY_HEAD_BYTES);
// What the bytes read of a file of `size` say (legacyMarks), or null where more of it is to be read. `ended`: the file ended
// sooner than its stat said (read no further).
const judged = (buffer, size, ended) => {
  const last = ended || buffer.length >= Math.min(size, LEGACY_READ_MOST);
  const said = legacyMarks(buffer.toString("utf8"), { part: !last });
  return last || !said.more ? { declared: said.declared, marked: said.marked } : null;
};

/**
 * What the .html at absolute `file` says of itself (legacyMarks: { declared, marked }), read of its first LEGACY_HEAD_BYTES (on
 * to LEGACY_READ_MOST where they say nothing yet), or null where it is not read (not there, not a file, unreadable, not on this
 * computer). Kept by its time and size.
 */
export async function marksOf(file) {
  const at = path.resolve(file);
  const stat = await fsp.stat(at).catch(() => null);
  if (!stat?.isFile() || notHere(stat)) return null;
  const known = keptFor(at, stat);
  if (known) return known;
  let handle = null;
  try {
    handle = await fsp.open(at, "r");
    let buffer = Buffer.alloc(0);
    for (;;) {
      const grown = Buffer.alloc(nextLength(buffer.length, stat.size));
      buffer.copy(grown);
      const { bytesRead } = await handle.read(grown, buffer.length, grown.length - buffer.length, buffer.length);
      const ended = buffer.length + bytesRead < grown.length;
      buffer = grown.subarray(0, buffer.length + bytesRead);
      const marks = judged(buffer, stat.size, ended);
      if (marks) return keep(at, stat, marks);
    }
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

/** marksOf, read at once (a command's, the default folder's look at every start). */
export function marksOfSync(file) {
  const at = path.resolve(file);
  let stat = null;
  try {
    stat = fs.statSync(at);
  } catch {
    return null;
  }
  if (!stat.isFile() || notHere(stat)) return null;
  const known = keptFor(at, stat);
  if (known) return known;
  let descriptor = null;
  try {
    descriptor = fs.openSync(at, "r");
    let buffer = Buffer.alloc(0);
    for (;;) {
      const grown = Buffer.alloc(nextLength(buffer.length, stat.size));
      buffer.copy(grown);
      const bytesRead = fs.readSync(descriptor, grown, buffer.length, grown.length - buffer.length, buffer.length);
      const ended = buffer.length + bytesRead < grown.length;
      buffer = grown.subarray(0, buffer.length + bytesRead);
      const marks = judged(buffer, stat.size, ended);
      if (marks) return keep(at, stat, marks);
    }
  } catch {
    return null;
  } finally {
    if (descriptor !== null) fs.closeSync(descriptor);
  }
}

// `root` given as a question (a command's: whether the folder is a registered folder's root, which reads the registry), asked
// only of a folder holding a candidate.
const rootOf = (root) => (typeof root === "function" ? root() : root);

/**
 * The name of the source (as folder `dir` writes it) of the old document that folder `dir` (absolute) holding `names` (its
 * listing, as written) is, or null: legacySource, its .html read (marksOf). `workspace`: the folder is one of an old
 * workspace's; `root`: it is the root of a folder added to the sidebar (a boolean, or a function asked only of a candidate).
 */
export async function legacySourceIn(dir, names, { workspace = false, root = false } = {}) {
  const candidate = legacyCandidate(names, { alone: workspace });
  if (!candidate || (!workspace && rootOf(root))) return null;
  const marks = await marksOf(path.join(dir, candidate.html));
  return legacySource({ names, marks: () => marks, workspace });
}

/** legacySourceIn, read at once. */
export function legacySourceInSync(dir, names, { workspace = false, root = false } = {}) {
  const candidate = legacyCandidate(names, { alone: workspace });
  if (!candidate || (!workspace && rootOf(root))) return null;
  const marks = marksOfSync(path.join(dir, candidate.html));
  return legacySource({ names, marks: () => marks, workspace });
}

/** The marks kept, forgotten (the tests'). */
export const forgetMarks = () => kept.clear();
