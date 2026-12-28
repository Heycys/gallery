import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { folderKey } from "../shared/folders.mjs";
import { saysGone } from "../shared/there.mjs";

// The disk writes of a document's file, the DocumentService's alone (./document-service.mjs; docs/folders.md "Writes", "Writing a data file"): a format plans, the service checks the plan's fence, the
// place and the grant, and these write. Moved here in 1c out of the folder store (./folder-store.mjs write and splice, stages
// P2a to P7), each branch as it was:
//
// writeWhole — a whole new text over a file of the user's folder: written whole to a temp file renamed over it, the temp file in
// `tmp` (the folder's data folder) when that is on the same volume (none seen in the user's folder), else beside the file (a
// dot name, as src/shared/files.mjs writeAtomic does); the file's permissions copied to it, a file with more than one hard
// link never written (written so, its other names would lose it). Checked before every rename, the first and each one tried
// again while another program holds the file: `expect`, the file's text; without it, its size and time as they were at the
// first (changed since: not written, an error, never a silent overwrite).
//
// spliceFile — byte ranges replaced (a data file's cell, row, line), however large the file, never read whole. One cut by
// the branches the folder store had (the repository review of 2026-12-07 lists them; changing one is a change of behaviour,
// its service, its page and its tests together):
//   as many bytes as it replaces, whatever the file's size   written where they stand through one handle that checks the
//                                                           bytes round the cut first, flushed, read back: another program
//                                                           that cut or rewrote the file in the moment between is "TORN"
//                                                           (said, never taken for written); a write or flush that fails
//                                                           half way puts the bytes it wrote over back (read before it)
//                                                           and throws its error, `restored`; put back it cannot be:
//                                                           "BROKEN", `range` the bytes that may hold part of the new ones
//                                                           (Astra's review of 2026-12-12, High 3; no crash rollback)
//   bytes after the last, of a file of SPLICE_IN_PLACE (64 MiB) or more   appended where they go (opened to append: another
//                                                           program's line appended meanwhile is never written over; no
//                                                           read back); one that fails half way cut back to the length
//                                                           it had (what came after it this write's own, else "BROKEN")
//   anything else                                           copied SPLICE_CHUNK (4 MiB) at a time into a temp file, its
//                                                           size checked, then one look for another program's open of the
//                                                           file (heldElsewhere; one open, a sync client's upload or a
//                                                           backup, lets go in a second or two: looked once more after
//                                                           HELD_WAIT_MS, the temp file kept; still open: "HELD"), then the
//                                                           size, the time, the bytes round the cut and the whole file's
//                                                           digest (the bytes the copy read, read again: High 2, another
//                                                           program's write of another row that kept the size and the
//                                                           time) checked again right before each rename (the file
//                                                           changed while it waited: false)
//   `atomic` (a plain text file's edit and every restore,   copied as anything else, never written in place; on a `live`
//   High 3)                                                 file refused at once ("HELD")
//   a file seen appended to a moment ago (`live`)           the same number of bytes alone; anything else refused at once
//                                                           ("HELD"), nothing probed, nothing waited for (a program writing
//                                                           all the while does not let go in a second)
//   read-only                                               "READONLY" at once
// A temp file of a write that is not renamed over the file (its check found the file changed, an error) is taken away, every
// way out (Astra's review, its low: a refusal before the copy left one of no bytes).
// Several cuts (a plan of the DocumentService's of more than one: a data file's paste and its undoing, MF-14) are copied in one
// pass and renamed over, whatever their lengths: a paste is all in the file or none of it, a crash or another program's
// rewrite in the middle never leaving half of it (the one cut in place above has no such half). On a live file several
// cuts are HELD, whatever their lengths (MF-14's review, its #0 and #10: written where they stand one after another, a
// later one refused by another program's lock or the process ended between them left the earlier ones in the file, a half
// of the paste said not written; a copy would be HELD anyway). A copy of many cuts reads the file and writes the new one a
// chunk at a time, not a read and two writes for each cut, and checks the bytes round them read together where they lie
// close (readSpans; the review's #11). `progress` ({ done, total }, bytes of the new file) is told after each chunk a copy
// writes (the page shows how far a large write has gone).
//
// Both take a `guard` (the DocumentService's: the file still reached through plain folders of its folder, reachedPlainly below),
// asked right before the bytes go in (each rename, an in-place write): a folder of the path swapped for a link to one outside
// since the service looked (the review of MF-3, its first) is its error then, nothing written there.

const BUSY = ["EPERM", "EBUSY", "EACCES"];
/** spliceFile(): a file this large or larger has bytes after its last appended where they go, not copied whole. */
export const SPLICE_IN_PLACE = 64 * 1024 * 1024;
/** spliceFile(): the bytes a copy reads and writes at a time. */
export const SPLICE_CHUNK = 4 * 1024 * 1024;
/** readSpans(): the reach of one read that takes several spans at most, and how far apart two of them may be in it. */
export const SPAN_WINDOW = 1024 * 1024;
export const SPAN_GAP = 64 * 1024;

/**
 * The bytes of many small spans of a file open as `handle` (`spans`: [{ at, length }]; a paste's rows, the bytes round its
 * cuts): those that follow one another in the file, no more than `gap` apart and within `window` of the first, read in one
 * read, the others one each (ten thousand rows of a sorted view were ten thousand reads, each a turn of the thread pool:
 * MF-14's review, its #11). Their bytes in the same order (fewer at the file's end), each its own Buffer: one read's
 * buffer is used again for the next (what is held is the spans' bytes, never the gaps between them).
 */
export async function readSpans(handle, spans, { window = SPAN_WINDOW, gap = SPAN_GAP } = {}) {
  const out = new Array(spans.length);
  let shared = null;
  for (let first = 0; first < spans.length;) {
    const low = spans[first].at;
    let high = low + spans[first].length;
    let last = first + 1;
    for (; last < spans.length; last++) {
      const { at, length } = spans[last];
      if (at < low || at > high + gap || Math.max(high, at + length) - low > window) break;
      high = Math.max(high, at + length);
    }
    const alone = last === first + 1;
    const buffer = alone ? Buffer.alloc(high - low) : (shared ??= Buffer.allocUnsafe(window)).subarray(0, high - low);
    let got = 0;
    while (got < buffer.length) {
      const { bytesRead } = await handle.read(buffer, got, buffer.length - got, low + got);
      if (bytesRead <= 0) break;
      got += bytesRead;
    }
    if (alone) out[first] = buffer.subarray(0, got);
    else {
      for (let at = first; at < last; at++) {
        const from = Math.min(spans[at].at - low, got);
        out[at] = Buffer.from(buffer.subarray(from, Math.min(from + spans[at].length, got)));
      }
    }
    first = last;
  }
  return out;
}
/**
 * spliceFile(): how long a copy waits once when the look for another program's open finds the file open, before it looks again
 * and, still open, says HELD. A program that only reads it and has it open for a moment (a sync client uploading a file just
 * written, a backup tool, a viewer) lets go in a second or two; one that writes all the while does not (that one is `live`,
 * refused without waiting).
 */
export const HELD_WAIT_MS = 1500;
/**
 * A file seen appended to by another program this long ago or less is taken as one being written (`live`: a logger, held open
 * to append or opening it for each line, which no look at its opens can tell): its writes the same number of bytes alone.
 * Quiet for longer (an Agent's one append, R4-3), its writes are as any file's (Windows and Linux look for another program's
 * open before a rename). Where no open can be told (macOS), the longer LIVE_QUIET_BLIND_MS. A data file's (./folder-data.mjs)
 * and a plain text file's (./folder-text.mjs, MF-3) alike.
 */
export const LIVE_QUIET_MS = 20 * 1000;
export const LIVE_QUIET_BLIND_MS = 10 * 60 * 1000;
/** How long a file seen appended to stays `live` on `platform` (above). */
export const liveFor = (platform = process.platform) => (platform === "win32" || platform === "linux" ? LIVE_QUIET_MS : LIVE_QUIET_BLIND_MS);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// `bytes` written whole through `handle` at `position` (null: where an append handle writes), a short write written on.
async function writeAll(handle, bytes, position) {
  for (let done = 0; done < bytes.length;) {
    const { bytesWritten } = await handle.write(bytes, done, bytes.length - done, position === null ? null : position + done);
    if (!bytesWritten) throw Object.assign(new Error("nothing written"), { code: "SHORT" });
    done += bytesWritten;
  }
}
// `length` bytes of `handle` from `position`, fewer at the file's end.
async function readAt(handle, position, length) {
  const buffer = Buffer.alloc(length);
  let got = 0;
  while (got < length) {
    const { bytesRead } = await handle.read(buffer, got, length - got, position + got);
    if (bytesRead <= 0) break;
    got += bytesRead;
  }
  return buffer.subarray(0, got);
}
/**
 * The error of an in-place write that failed half way and could not be put back as it was (High 3 of Astra's review of
 * 2026-12-12): bytes `from` to `to` of `target` may hold part of the new ones. Code BROKEN, `range` [from, to], `cause` the
 * write's own error: said to the reader as it is (the data file's edit `broken`, writeRefused), never taken for not written.
 */
export const brokenWrite = (target, from, to, cause) => Object.assign(new Error(`${target}: a write failed half way (${cause?.code ?? cause?.message}) and bytes ${from} to ${to} could not be put back as they were: the file may be damaged there`), { code: "BROKEN", range: [from, to], cause });
// An in-place write of `was`'s length at `at` that failed half way: `was` (the bytes it wrote over, read before it) written
// back and read back, through `handle` and, failing that, a handle of its own; neither: BROKEN.
async function putBack(handle, absolute, at, was, cause) {
  for (const own of [false, true]) {
    let using = null;
    try {
      using = own ? await fs.open(absolute, "r+") : handle;
      await writeAll(using, was, at);
      await using.sync();
      if ((await readAt(using, at, was.length)).equals(was)) return;
    } catch {
      // the next way, or BROKEN
    } finally {
      if (own) await using?.close().catch(() => {});
    }
  }
  throw brokenWrite(absolute, at, at + was.length, cause);
}
// An append of `bytes` to a file of `size` bytes that failed half way: the file cut back to `size` when what follows it is a
// part of `bytes` (this write's own; anything else, another program's append meanwhile, is never cut: BROKEN).
async function cutBack(absolute, size, bytes, cause) {
  let handle = null;
  let now = size;
  try {
    handle = await fs.open(absolute, "r+");
    now = (await handle.stat()).size;
    if (now <= size) return;
    const tail = await readAt(handle, size, now - size);
    if (tail.length > bytes.length || !tail.equals(bytes.subarray(0, tail.length))) throw cause;
    await handle.truncate(size);
    await handle.sync();
    if ((await handle.stat()).size === size) return;
  } catch {
    // BROKEN below
  } finally {
    await handle?.close().catch(() => {});
  }
  throw brokenWrite(absolute, size, Math.max(now, size + 1), cause);
}
/** The sha256 of `absolute`'s bytes now and how many there are, read SPLICE_CHUNK at a time (a copy's last check: High 2). */
async function fileDigest(absolute) {
  const handle = await fs.open(absolute, "r");
  try {
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(SPLICE_CHUNK);
    let size = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, size);
      if (bytesRead <= 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      size += bytesRead;
    }
    return { size, digest: hash.digest("hex") };
  } finally {
    await handle.close().catch(() => {});
  }
}
/**
 * The temp files of writeWhole() and spliceFile() (`<pid>.<time>.<6 hex>.tmp`, after `prefix`) in folder `dir` left by a
 * Gallery process gone (ended in the middle of one): taken away; a live process's (or one whose life cannot be told) are left.
 */
export async function sweepTemp(dir, prefix = "") {
  const names = await fs.readdir(dir).catch(() => []);
  for (const name of names) {
    if (!name.startsWith(prefix) || !name.endsWith(".tmp")) continue;
    const match = /^(\d+)\.\d+\.[0-9a-f]{6}\.tmp$/.exec(name.slice(prefix.length));
    if (!match) continue;
    const pid = Number(match[1]);
    let alive = pid === process.pid;
    if (!alive) {
      try {
        process.kill(pid, 0);
        alive = true;
      } catch (error) {
        alive = error.code === "EPERM";
      }
    }
    if (!alive) await fs.rm(path.join(dir, name), { force: true }).catch(() => {});
  }
}
// Those left beside a file (its folder on another volume than Gallery's data folder): taken away before the next one is
// made there. Exported for its test (tests/unit/folder-data-edit-races.mjs: a test machine has one volume).
export const sweepBeside = (absolute) => sweepTemp(path.dirname(absolute), `.${path.basename(absolute)}.`);

// Whether another program has file `absolute` open now. A logger that keeps its file open to append, Excel keeping a CSV
// open, a program holding it to write: a file renamed over theirs would leave their next writes in the old file, gone
// (docs/folders.md "Writes"). Windows: an open of it that shares nothing (libuv's UV_FS_O_EXLOCK, share mode 0, passed
// through by node though fs.constants does not name it) is refused while any other handle is open, whatever it shares:
// tried once, closed at once, never waited on (while it is open, another program's own open of the file is refused: the
// third review, R3-2), refused (EBUSY) taken as held. Linux: a link of /proc/<pid>/fd/ to the file, of a process of this
// user's but this one (openedOnLinux). Elsewhere (macOS): false, not known (the caller's `live` says what it knows). Each look
// is that one instant; spliceFile looks twice at most, HELD_WAIT_MS apart (found open the first time).
const EXLOCK = fs.constants?.UV_FS_O_EXLOCK ?? 0x10000000;
export async function heldElsewhere(absolute, { platform = process.platform } = {}) {
  if (platform === "linux" && process.platform === "linux") return openedOnLinux(absolute);
  if (platform !== "win32" || process.platform !== "win32") return false;
  let handle = null;
  try {
    handle = await fs.open(absolute, fs.constants.O_RDONLY | EXLOCK);
    return false;
  } catch (error) {
    return error.code === "EBUSY";
  } finally {
    await handle?.close().catch(() => {});
  }
}
/** Whether a process other than this one has `absolute` open, by its /proc/<pid>/fd links (`proc`, `readlink`: the tests'). */
export async function openedOnLinux(absolute, { proc = "/proc", readlink = (link) => fs.readlink(link), realpath = (target) => fs.realpath(target) } = {}) {
  const target = await realpath(absolute).catch(() => path.resolve(absolute));
  const pids = await fs.readdir(proc).catch(() => []);
  for (const pid of pids) {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
    const fds = await fs.readdir(path.join(proc, pid, "fd")).catch(() => []); // another user's: not to be read, not known
    for (const fd of fds) if ((await readlink(path.join(proc, pid, "fd", fd)).catch(() => null)) === target) return true;
  }
  return false;
}
const held = (target) => Object.assign(new Error(`${target} is open in another program: a write that changes its length would lose what that program writes next`), { code: "HELD" });

// A temp file's name, and where it goes: `tmp` (the folder's, <data>/folders/<id>/tmp) when that is on the file's volume,
// else beside the file (`.<name>.<pid>.<time>.<hex>.tmp`); on Windows always beside it, `tmp` only where the file's folder
// takes no new file (openTemp).
// A Gallery process ended in the middle of a write leaves its temp file (a 1 GB file's copy); a process's leftovers are taken
// away once a process each, never at every write (the recheck's low 10: no folder listed at every write; the recheck's N7):
//   - beside a file: the file's own, at this process's first write of it, wherever this write's temp file goes (a file a
//     process wrote on Windows, or with `tmp` on another volume, has them there);
//   - in `tmp`: as the folder store opens (folder-store.mjs openFolderStore: every start of the folder), and at this
//     process's first temp file there.
// Another process's, or one whose life cannot be told, are left (sweepTemp).
const swept = new Set(); // "beside <file>", "tmp <folder>": what this process has swept
async function sweepOnce(key, sweep) {
  if (swept.has(key)) return;
  swept.add(key);
  await sweep();
}
const sweepTmp = (tmp) => sweepOnce(`tmp ${path.resolve(tmp)}`, () => sweepTemp(tmp));
/**
 * Whether `name` (a file's name, no folder) is the temp file of one of Gallery's own writes beside the file it replaces
 * (`.<name>.<pid>.<time>.<hex>.tmp`, tempFor: a dot name the scan and the watcher pass over): no file of the folder's that anyone
 * made, and no sign that 全部文件 lists more than the column (1.3 of the 0.5.2 file tree).
 */
export const isWriteTemp = (name) => /^\..+\.\d+\.\d+\.[0-9a-f]{6}\.tmp$/.test(name);
async function tempFor(absolute, tmp, platform = process.platform) {
  const name = `${process.pid}.${Date.now()}.${randomBytes(3).toString("hex")}.tmp`;
  await sweepOnce(`beside ${absolute}`, () => sweepBeside(absolute));
  // On Windows always beside it (the reviews' F1 mid 3): a file renamed over takes the temp file's rights (its ACL, the data
  // folder's) and loses its alternate streams, so the temp file is made where the file's own folder's rights fall on it, under
  // a hidden name the scan and the watcher pass over, removed when the write fails.
  if (tmp && platform !== "win32" && (await sameVolume(tmp, absolute))) {
    await sweepTmp(tmp);
    return path.join(tmp, name);
  }
  return path.join(path.dirname(absolute), `.${path.basename(absolute)}.${name}`);
}
// Whether folder `tmp` (made if it is not there) is on file `absolute`'s volume: a rename between them never copies.
async function sameVolume(tmp, absolute) {
  await fs.mkdir(tmp, { recursive: true });
  const [here, there] = await Promise.all([fs.stat(tmp), fs.stat(path.dirname(absolute))]);
  return here.dev === there.dev;
}
// The folders whose temp file went to the data folder instead (said once each).
const saidData = new Set();
// The temp file opened for writing: beside the file, or, where its folder takes no new file though the file may be written
// (rights given on the file alone), in `tmp` when that is on the file's volume (the data folder's: its rights taken by the
// file then, as before; on another volume the rename would fail: the folder's own error), said once.
async function openTemp(temp, absolute, tmp) {
  try {
    return { temp, handle: await fs.open(temp, "w") };
  } catch (error) {
    if (!tmp || !["EPERM", "EACCES", "EROFS"].includes(error.code) || path.dirname(temp) !== path.dirname(absolute)) throw error;
    if (!(await sameVolume(tmp, absolute).catch(() => false))) throw error;
    await sweepTmp(tmp);
    const there = path.join(tmp, path.basename(temp).replace(/^\./, ""));
    if (!saidData.has(path.dirname(absolute))) {
      saidData.add(path.dirname(absolute));
      console.warn(`[gallery] ${path.dirname(absolute)} takes no new file (${error.code}): its documents' temp files made in the data folder instead`);
    }
    return { temp: there, handle: await fs.open(there, "w") };
  }
}

// moveNoReplace: in ../shared/files.mjs since 5a-E (a preference's rename uses it too), handed on from here as before.
export { moveNoReplace } from "../shared/files.mjs";

/**
 * Whether file `target` is reached from folder `root` through plain folders alone, as the disk has them now: no folder from
 * `root` down to it, nor the file itself, a link (a symbolic link; Node takes Windows' junction for one too), and the real path
 * of its folder the real path of `root` or inside it (a root that is a link itself, a folder the reader added so, followed). A
 * part that is not there (a file to be made, a folder gone) is no link: what is written there fails on its own. False for a
 * path outside `root`, and for a part whose look fails otherwise (EACCES: nothing known, nothing let through; `unsaid`: what is
 * answered then, for who takes a file for gone on a no: ../shared/there.mjs). The review of
 * MF-3, its first: the folder scan never lists what is behind a link (folder-scan.mjs), but a folder of a document's path
 * swapped for a junction to one outside, before the watcher's batch takes it in, would have Gallery read and write the file
 * of the same name out there. `dirs` (a Map, one question's over many files: ./texts-read.mjs): what a folder on the way
 * answered is taken again for the files beside each other, for a second (DIRS_FOR); the file itself is always looked at.
 */
export async function reachedPlainly(root, target, { platform = process.platform, unsaid = false, dirs = null } = {}) {
  const base = path.resolve(root);
  const absolute = path.resolve(target);
  const relative = path.relative(base, absolute);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return false;
  const dir = path.dirname(relative);
  let way = dirs?.get(dir);
  if (!way || way.until < Date.now()) {
    way = { until: Date.now() + DIRS_FOR, said: folderPlainly(base, dir === "." ? "" : dir, platform) };
    dirs?.set(dir, way);
  }
  const said = await way.said;
  if (said !== true) return said === null ? unsaid : false;
  try {
    return !(await fs.lstat(absolute)).isSymbolicLink();
  } catch (error) {
    return saysGone(error) ? true : unsaid;
  }
}
const DIRS_FOR = 1000;
// reachedPlainly of a folder's own part of the way (`dir` from `base`, "" itself): true, false, or null where the disk does not say.
async function folderPlainly(base, dir, platform) {
  let at = base;
  for (const part of dir ? dir.split(path.sep) : []) {
    at = path.join(at, part);
    let stat;
    try {
      stat = await fs.lstat(at);
    } catch (error) {
      if (saysGone(error)) break;
      return null;
    }
    if (stat.isSymbolicLink()) return false;
  }
  let real;
  let realRoot;
  try {
    [real, realRoot] = await Promise.all([fs.realpath(path.join(base, dir)), fs.realpath(base)]);
  } catch (error) {
    return saysGone(error) ? true : null;
  }
  const [inner, outer] = [folderKey(real, platform), folderKey(realRoot, platform)];
  return inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);
}

/**
 * Whether `target`, which is there and reached plainly from folder `root` (reachedPlainly: no link on its way), is asked for by its
 * own names: its real path is the real path of `root` and the parts asked for, compared as the file system compares them
 * (folderKey: a name in another case is that name on Windows and macOS). False for another spelling the disk takes for a name:
 * Windows' 8.3 short names (GIT~1 is .git, MEETIN~1.MD meeting-notes.md) and NTFS's streams (note.md::$DATA is note.md,
 * .git::$INDEX_ALLOCATION the folder .git; a ":" is in no file's own name there). What goes by names (a version store's, a
 * dependency folder's, the path of a document's record) takes such a path for another file, and what is moved, or put back from
 * a trash, by it would lose its own name. False too where the real path does not read: nothing known, nothing let through.
 */
export async function namedPlainly(root, target, { platform = process.platform } = {}) {
  const base = path.resolve(root);
  const absolute = path.resolve(target);
  const relative = path.relative(base, absolute);
  if (platform === "win32" && relative.includes(":")) return false;
  try {
    const [real, realRoot] = await Promise.all([fs.realpath(absolute), fs.realpath(base)]);
    return folderKey(real, platform) === folderKey(path.join(realRoot, relative), platform);
  } catch {
    return false;
  }
}

/**
 * Write `text` (a string or bytes) over the file at `target`, atomically (above); with `expect` (its text), only while
 * the file still holds it (resolves false when it does not). `tmp`: where the temp file goes when it can (null: beside).
 * `guard`: asked right before each rename (above: its error the write's). `landed()`: called right after the rename, nothing
 * awaited between (the DocumentService's, which never throws: whoever kept something for this text is told it is the file's
 * before anything that follows the write can be read).
 */
export async function writeWhole(target, text, { expect, tmp = null, guard = null, landed = null } = {}) {
  const absolute = path.resolve(target);
  const before = await fs.stat(absolute).catch(() => null);
  if (before?.nlink > 1) throw Object.assign(new Error(`${target} has more than one name (a hard link): Gallery does not write it`), { code: "LINKED" });
  let temp = await tempFor(absolute, tmp);
  let renamed = false;
  try {
    // Written whole and flushed to the disk before it replaces the file (a crash right after the rename never leaves an
    // empty or torn file in its place); a write that fails half way takes its temp file away (the review's L11).
    const opened = await openTemp(temp, absolute, tmp);
    temp = opened.temp;
    const handle = opened.handle;
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (before) await fs.chmod(temp, before.mode).catch(() => {});
    let stamp = null;
    for (let attempt = 0; ; attempt++) {
      if (expect !== undefined) {
        // A file another program holds so that it cannot even be read (FileShare.None): not known to differ, an error
        // (the commit answered "server", the page trying again), never false (read again as missing: saving stopped).
        // Compared byte for byte (the reviews' F1 mid 2): a file of bytes that read as no UTF-8 is never taken for the text a
        // lossy reading of it gave (its bytes written over with U+FFFD).
        const now = await fs.readFile(absolute).catch((error) => (BUSY.includes(error.code) ? Symbol.for("held") : null));
        if (now === Symbol.for("held")) throw Object.assign(new Error(`${target} cannot be read now (another program holds it)`), { code: "EBUSY" });
        if (expect === null ? now !== null : !now || !now.equals(Buffer.from(expect))) return false;
      } else {
        const now = await fs.stat(absolute).catch(() => null);
        const seen = now ? `${now.size}:${now.mtimeMs}` : "none";
        if (stamp !== null && seen !== stamp) throw Object.assign(new Error(`${target} was written by another program while it held it`), { code: "EBUSY" });
        stamp = seen;
      }
      if (guard) await guard();
      try {
        await fs.rename(temp, absolute);
        renamed = true;
        landed?.();
        return true;
      } catch (error) {
        if (attempt >= 9 || !BUSY.includes(error.code)) throw error;
        await pause(40 * (attempt + 1));
      }
    }
  } finally {
    // Not renamed over the file (its check found it changed, an error): its temp file taken away, every way out.
    if (!renamed) await fs.rm(temp, { force: true }).catch(() => {});
  }
}

// The bytes a splice's `expect` names round its cuts: [{ at, bytes }] (a plan's `around`, or the one `at` and `bytes` of before).
const aroundOf = (expect) => (Array.isArray(expect?.around) ? expect.around : expect?.bytes ? [{ at: expect.at ?? 0, bytes: expect.bytes }] : []);

/**
 * Bytes `start` to `end` of `target` replaced by `bytes` (`cut`; or several such, `cuts`, in order and apart), the rest byte
 * for byte, by the branches above. `expect` ({ size, mtimeMs, around: [{ at, bytes }] }, or { size, mtimeMs, at, bytes } as
 * the folder store took it): only while the file is still that one (resolves false when it is not). `live`: a file seen
 * appended to a moment ago. `atomic`: never written in place (a plain text file's edit, a restore: High 3). `tmp`: where a
 * copy goes when it can. `progress({ done, total })`: told as a copy goes (above). `guard`: asked right before the bytes go in
 * (the in-place write, each rename: above). `platform`, `heldWait` (ms, HELD_WAIT_MS): the tests'.
 */
export async function spliceFile(target, cut, { expect, live = false, atomic = false, tmp = null, progress = null, guard = null, platform = process.platform, heldWait = HELD_WAIT_MS } = {}) {
  const cuts = Array.isArray(cut) ? cut : [cut];
  const absolute = path.resolve(target);
  if (!(await fs.access(absolute, fs.constants.W_OK).then(() => true, (error) => error.code === "ENOENT"))) throw Object.assign(new Error(`${target} is read-only`), { code: "READONLY" });
  const same = (stat) => !expect || (stat && stat.size === expect.size && stat.mtimeMs === expect.mtimeMs);
  const around = aroundOf(expect);
  // The bytes `expect` names, read through `handle` (a fresh one when none): still those?
  const holds = async (handle = null) => {
    if (!around.length) return true;
    const own = handle ?? (await fs.open(absolute, "r").catch(() => null));
    if (!own) return false;
    try {
      // Read together where they lie close (a paste's ten thousand cuts: a few reads, not ten thousand).
      const now = await readSpans(own, around.map(({ at, bytes }) => ({ at: at ?? 0, length: bytes.length })));
      return around.every(({ bytes }, index) => now[index].length === bytes.length && now[index].equals(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)));
    } finally {
      if (!handle) await own.close().catch(() => {});
    }
  };
  const before = await fs.stat(absolute);
  if (before.nlink > 1) throw Object.assign(new Error(`${target} has more than one name (a hard link): Gallery does not write it`), { code: "LINKED" });
  const one = cuts.length === 1 ? cuts[0] : null;
  const bytesOf = (each) => Buffer.from(each.bytes);
  // A file seen appended to a moment ago (`live`: a logger, held open or opening it for each line) takes one cut of as many
  // bytes as it replaces alone; anything else (several cuts too: above) refused at once, nothing probed (a logger appending
  // all the while changes the size under every try: said so, not "busy").
  const sameLength = cuts.every((each) => each.bytes.length === each.end - each.start);
  // `atomic` (a plain text file's edit, a restore) on a live file: no write in place, and a rename would lose the logger's next
  // lines (High 3 of Astra's review: written in place, a write that failed half way left half of it).
  if (live && (atomic || !(one && sameLength))) throw held(target);
  // Live, the file grown since (the log appended to: its time moves on with every line) is still the one read, the bytes
  // round the cut checked as ever; else its size and time as they were.
  const fits = live && sameLength ? (stat) => !expect || (stat && stat.size >= expect.size) : same;
  if (!fits(before) || cuts.some(({ start, end }, index) => start < 0 || end < start || end > before.size || (index > 0 && start < cuts[index - 1].end))) return false;
  // As many bytes as they replace, whatever the file's size, and bytes after the last (a row put at the end) of a large
  // file: written where they go (no copy, no rename: nothing another program holds or appends meanwhile is written over,
  // and no probe of its open).
  const appending = Boolean(one) && one.start === one.end && one.start === before.size;
  if (one && !atomic && (sameLength || (appending && before.size >= SPLICE_IN_PLACE))) {
    const bytes = bytesOf(one);
    const append = appending && !sameLength;
    if (guard) await guard();
    // A handle that shares (one that shared nothing would refuse every other program's open, a reader's too, while it
    // checks, writes and flushes: the fourth review's R4-1 is said instead, below).
    const handle = await fs.open(absolute, append ? "a+" : "r+");
    try {
      const stat = await handle.stat();
      if (!fits(stat) || !(await holds(handle))) return false;
      // What it writes over, read first: put back when the write fails half way (High 3 of Astra's review: a short write and
      // then an error left the first bytes of it in the file, the edit said not written).
      const was = append ? null : await readAt(handle, one.start, bytes.length);
      if (was && was.length !== bytes.length) return false;
      try {
        await writeAll(handle, bytes, append ? null : one.start);
        await handle.sync();
      } catch (error) {
        if (append) await cutBack(absolute, stat.size, bytes, error);
        else await putBack(handle, absolute, one.start, was, error);
        throw Object.assign(error, { restored: true });
      }
      // Read back: the bytes round the cut as this write leaves them, the file no shorter than they reach. Not so (another
      // program cut and rewrote it in the moment between the check and the write: R4-1): said, never taken for written.
      const covering = around.find(({ at = 0, bytes: seen }) => one.start >= at && one.start + bytes.length <= at + seen.length);
      if (sameLength && covering) {
        const at = covering.at ?? 0;
        const now = Buffer.alloc(covering.bytes.length);
        const { bytesRead } = await handle.read(now, 0, now.length, at);
        const meant = Buffer.from(covering.bytes);
        bytes.copy(meant, one.start - at);
        if (bytesRead !== now.length || !now.equals(meant)) throw Object.assign(new Error(`${target} was cut or rewritten by another program while it was written`), { code: "TORN" });
      }
      return true;
    } finally {
      await handle.close().catch(() => {});
    }
  }
  let temp = await tempFor(absolute, tmp);
  let renamed = false;
  // The whole file as the copy read it (High 2 of Astra's review: another program's write of another row in the middle of the
  // copy, its size and time put back as a sync client puts them, is in no byte round the cut): its digest, checked against the
  // file read again right before each rename. Not where `expect` names every byte of it already (a plain text file's edit).
  const named = around.some(({ at = 0, bytes }) => at === 0 && bytes.length === before.size);
  let read = null; // { size, digest }: what the copy read
  try {
    const from = await fs.open(absolute, "r");
    const opened = await openTemp(temp, absolute, tmp).catch(async (error) => {
      await from.close().catch(() => {});
      throw error;
    });
    temp = opened.temp;
    const to = opened.handle;
    try {
      if (!(await holds(from))) return false;
      const hash = named ? null : createHash("sha256");
      // The file read SPLICE_CHUNK at a time from where the copy is (`ahead`: the bytes from `aheadAt`), the new file's bytes
      // gathered in `out` and written SPLICE_CHUNK at a time: the gaps between ten thousand small cuts (a paste's rows) a
      // few reads and writes of the disk's, not three each (MF-14's review, its #11).
      const chunk = Math.min(SPLICE_CHUNK, Math.max(1, before.size));
      const ahead = Buffer.allocUnsafe(chunk);
      const out = Buffer.allocUnsafe(chunk);
      let aheadAt = 0;
      let aheadEnd = 0;
      let kept = 0; // bytes in `out`
      let written = 0; // bytes of the new file on the disk
      const total = cuts.reduce((sum, each) => sum - (each.end - each.start) + each.bytes.length, before.size);
      const tell = () => {
        try {
          progress?.({ done: written, total });
        } catch {} // what the caller makes of it is never the write's
      };
      const flush = async () => {
        if (!kept) return;
        await writeAll(to, out.subarray(0, kept), written);
        written += kept;
        kept = 0;
        tell();
      };
      const put = async (bytes) => {
        if (bytes.length >= out.length / 2) {
          // Large (a whole chunk of the file): written as it is, after what `out` holds.
          await flush();
          await writeAll(to, bytes, written);
          written += bytes.length;
          tell();
          return;
        }
        if (kept + bytes.length > out.length) await flush();
        bytes.copy(out, kept);
        kept += bytes.length;
      };
      // Bytes `first` to `last` of the file read (each into the digest) and, `keep`, written into the new file; a cut's own
      // bytes are read for the digest alone.
      const copy = async (first, last, keep = true) => {
        for (let at = first; at < last;) {
          if (at < aheadAt || at >= aheadEnd) {
            const { bytesRead } = await from.read(ahead, 0, Math.min(ahead.length, before.size - at), at);
            if (bytesRead <= 0) throw Object.assign(new Error(`${target} ended before its ${last} bytes`), { code: "SHORT" });
            aheadAt = at;
            aheadEnd = at + bytesRead;
          }
          const take = Math.min(last, aheadEnd) - at;
          const part = ahead.subarray(at - aheadAt, at - aheadAt + take);
          hash?.update(part);
          if (keep) await put(part);
          at += take;
        }
      };
      let at = 0;
      for (const each of cuts) {
        await copy(at, each.start);
        if (hash) await copy(each.start, each.end, false);
        const bytes = bytesOf(each);
        if (bytes.length) await put(bytes);
        at = each.end;
      }
      await copy(at, before.size);
      await flush();
      await to.sync();
      if (hash) read = { size: before.size, digest: hash.digest("hex") };
    } finally {
      await Promise.all([from.close().catch(() => {}), to.close().catch(() => {})]);
    }
    const size = cuts.reduce((total, each) => total - (each.end - each.start) + each.bytes.length, before.size);
    if ((await fs.stat(temp)).size !== size) throw Object.assign(new Error(`${temp}: ${size} bytes were to be written`), { code: "SHORT" });
    await fs.chmod(temp, before.mode).catch(() => {});
    // No other program having it open now (an open of it refused to others for that moment), else `HELD`: found open, once
    // more after `heldWait` (a sync client uploading the file, a backup, a viewer: let go by then), the temp file kept, no
    // handle of this process's on the file meanwhile. Then, right before every rename (the first, and each one tried again
    // while Windows finds the file held), the file as the copy read it (its size, its time, the bytes round the cut, and the
    // whole of it by its digest: read once more, High 2), nothing between them but those checks: whatever another program
    // wrote while this copied or waited is found there, never renamed over. What another program writes between the last
    // read and the rename is lost (the moment of a whole write's: docs/folders.md "Writes").
    if (await heldElsewhere(absolute, { platform })) {
      await pause(heldWait);
      if (await heldElsewhere(absolute, { platform })) throw held(target);
    }
    for (let attempt = 0; ; attempt++) {
      if (!same(await fs.stat(absolute).catch(() => null)) || !(await holds())) return false;
      if (read) {
        const now = await fileDigest(absolute).catch(() => null);
        if (!now || now.size !== read.size || now.digest !== read.digest) return false;
      }
      if (guard) await guard();
      try {
        await fs.rename(temp, absolute);
        renamed = true;
        return true;
      } catch (error) {
        if (attempt >= 9 || !BUSY.includes(error.code)) throw error;
        await pause(40 * (attempt + 1));
      }
    }
  } finally {
    // Not renamed over the file (a check found it changed, before the copy or after it; an error): its temp file taken away,
    // every way out (Astra's review, its low: a refusal before the copy left one of no bytes beside the file).
    if (!renamed) await fs.rm(temp, { force: true }).catch(() => {});
  }
}

// What Windows keeps beside a file that came from elsewhere (its Zone.Identifier stream: a download, a mail's attachment), put beside
// `temp` too: a workbook without it opens in Excel with its macros and links no longer held back. A file with none, a disk that keeps
// none: nothing.
async function markedAs(absolute, temp, platform) {
  if (platform !== "win32") return;
  const mark = await fs.readFile(`${absolute}:Zone.Identifier`).catch(() => null);
  if (mark) await fs.writeFile(`${temp}:Zone.Identifier`, mark);
}

/**
 * A data file's whole-file rewrite (docs/folders.md "Changing a data file's structure": a CSV's column put in, moved or
 * taken out, a JSONL's key renamed or taken out, an option renamed): `edit({ handle, size, copy, skip, read, put })` says the
 * new file from the old one read through `handle` (open on the file, `size` bytes): `copy(first, last)` its bytes `first`
 * to `last` as they are, `put(bytes)` new bytes, `skip(first, last)` bytes left out, `read(first, last)` bytes left out
 * that it resolves (a Buffer: what the changes are worked out from, so that they are of the bytes the digest has); each
 * byte of the old file copied, skipped or read once, in order, from 0 to `size`. Copied into a temp file (every byte read into a digest), the temp file renamed over the file
 * as spliceFile's copy is: another program's open looked for first (HELD), and right before every rename the file's size,
 * time and whole digest held to what the copy read (another program's write while it copied: false, nothing written).
 * `expect` { size, mtimeMs }: the file it was planned on; `digest`: the sha256 the file must have (a journal's step that
 * undoes one: the file as that one left it; else none). `live` (a file seen appended to a moment ago): refused at once,
 * HELD. What `edit` throws (a row it cannot write: `refusal`) goes to the caller, nothing written. `progress({ done, total })`
 * as it copies. Resolves { size, digest (the new file's), read (the old one's), mtimeMs, ino (the new file's own, looked at before its
 * rename: a file at the path with others is another program's, written since) } or false. What Windows noted of where the file came
 * from goes over with it (markedAs).
 */
export async function rewriteFile(target, edit, { expect, digest = null, live = false, tmp = null, progress = null, guard = null, platform = process.platform, heldWait = HELD_WAIT_MS } = {}) {
  const absolute = path.resolve(target);
  if (!(await fs.access(absolute, fs.constants.W_OK).then(() => true, (error) => error.code === "ENOENT"))) throw Object.assign(new Error(`${target} is read-only`), { code: "READONLY" });
  if (live) throw held(target);
  const same = (stat) => !expect || (stat && stat.size === expect.size && stat.mtimeMs === expect.mtimeMs);
  const before = await fs.stat(absolute);
  if (before.nlink > 1) throw Object.assign(new Error(`${target} has more than one name (a hard link): Gallery does not write it`), { code: "LINKED" });
  if (!same(before)) return false;
  // The file's bytes before `edit` reads any: what it reads to work out its changes (a walk through the handle, not through
  // copy and skip) and what it copies must both be these, and the file still these when the copy is renamed over it. Another
  // program's write in between (its time put back, its size the same) is never written over by changes worked out from bytes
  // it replaced.
  const first = await fileDigest(absolute);
  if (first.size !== before.size) return false;
  let temp = await tempFor(absolute, tmp);
  let renamed = false;
  try {
    const from = await fs.open(absolute, "r");
    const opened = await openTemp(temp, absolute, tmp).catch(async (error) => {
      await from.close().catch(() => {});
      throw error;
    });
    temp = opened.temp;
    const to = opened.handle;
    let read;
    let made;
    try {
      const hash = createHash("sha256");
      const out = createHash("sha256");
      const chunk = Math.min(SPLICE_CHUNK, Math.max(1, before.size));
      const ahead = Buffer.allocUnsafe(chunk);
      const pending = Buffer.allocUnsafe(chunk);
      let aheadAt = 0;
      let aheadEnd = 0;
      let kept = 0;
      let written = 0;
      let at = 0; // the old file's bytes copied or skipped so far
      // How far it has gone: the old file's bytes read (the new one may be longer or shorter).
      const tell = () => {
        try {
          progress?.({ done: Math.min(at, before.size), total: before.size });
        } catch {} // what the caller makes of it is never the write's
      };
      const flush = async () => {
        if (!kept) return;
        await writeAll(to, pending.subarray(0, kept), written);
        written += kept;
        kept = 0;
        tell();
      };
      const put = async (bytes) => {
        if (!bytes?.length) return;
        out.update(bytes);
        if (bytes.length >= pending.length / 2) {
          await flush();
          await writeAll(to, bytes, written);
          written += bytes.length;
          tell();
          return;
        }
        if (kept + bytes.length > pending.length) await flush();
        Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).copy(pending, kept);
        kept += bytes.length;
      };
      const take = async (first, last, keep, into = null) => {
        if (first !== at || last < first || last > before.size) throw Object.assign(new Error(`${target}: a rewrite's bytes ${first} to ${last} out of order (at ${at})`), { code: "PLAN" });
        for (let place = first; place < last;) {
          if (place < aheadAt || place >= aheadEnd) {
            const { bytesRead } = await from.read(ahead, 0, Math.min(ahead.length, before.size - place), place);
            if (bytesRead <= 0) throw Object.assign(new Error(`${target} ended before its ${last} bytes`), { code: "SHORT" });
            aheadAt = place;
            aheadEnd = place + bytesRead;
          }
          const length = Math.min(last, aheadEnd) - place;
          const part = ahead.subarray(place - aheadAt, place - aheadAt + length);
          hash.update(part);
          if (keep) await put(part);
          if (into) part.copy(into, place - first);
          place += length;
        }
        at = last;
        return into;
      };
      await edit({ handle: from, size: before.size, copy: (first, last) => take(first, last, true), skip: (first, last) => take(first, last, false), read: (first, last) => take(first, last, false, Buffer.allocUnsafe(Math.max(0, last - first))), put });
      if (at !== before.size) throw Object.assign(new Error(`${target}: a rewrite left bytes ${at} to ${before.size} unread`), { code: "PLAN" });
      await flush();
      await to.sync();
      read = { size: before.size, digest: hash.digest("hex") };
      made = { size: written, digest: out.digest("hex") };
    } finally {
      await Promise.all([from.close().catch(() => {}), to.close().catch(() => {})]);
    }
    // The file a journal's step was kept for (the one the rewrite it undoes left): else no step of it.
    if (digest && read.digest !== digest) return false;
    if (read.digest !== first.digest) return false;
    await markedAs(absolute, temp, platform);
    const own = await fs.stat(temp);
    if (own.size !== made.size) throw Object.assign(new Error(`${temp}: ${made.size} bytes were to be written`), { code: "SHORT" });
    await fs.chmod(temp, before.mode).catch(() => {});
    if (await heldElsewhere(absolute, { platform })) {
      await pause(heldWait);
      if (await heldElsewhere(absolute, { platform })) throw held(target);
    }
    for (let attempt = 0; ; attempt++) {
      if (!same(await fs.stat(absolute).catch(() => null))) return false;
      const now = await fileDigest(absolute).catch(() => null);
      if (!now || now.size !== read.size || now.digest !== read.digest) return false;
      if (guard) await guard();
      try {
        await fs.rename(temp, absolute);
        renamed = true;
        return { ...made, read: read.digest, mtimeMs: own.mtimeMs, ino: Number(own.ino) || 0 };
      } catch (error) {
        if (attempt >= 9 || !BUSY.includes(error.code)) throw error;
        await pause(40 * (attempt + 1));
      }
    }
  } finally {
    if (!renamed) await fs.rm(temp, { force: true }).catch(() => {});
  }
}
