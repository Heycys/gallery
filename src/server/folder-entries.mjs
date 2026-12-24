import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { SKIPPED, VERSION_STORES, entryKind, readDirents, skippedName } from "./folder-scan.mjs";
import { reachedPlainly } from "./document-writes.mjs";
import { answerPreviewFile } from "./file-preview.mjs";
import { formatOf, looksLike, officeOf, previewLimit, previewOf, typeOf } from "../shared/format-rows.mjs";
import { HEAD_BYTES, JPEG_MOST, imageSize } from "../shared/image-size.mjs";
import { stampOfStat } from "../render/media-ref.mjs";
import { mediaTypeOf } from "../shared/media.mjs";
import { sameFile } from "../shared/same-file.mjs";
import { sniffText } from "./folder-explicit.mjs";

// 「全部文件」 (A4 of the workbench plan, docs/folders.md "All files"): a folder's real folders and files, one level at a time, as the
// disk has them: every name with its extension, empty folders, dot folders (.github, .claude…), whatever the folder's scan passes
// over. Only listed: nothing registered, nothing of a file read, no level watched that nobody looked at. A level holds at most
// MOST_ENTRIES rows (folders first, then files, each by name), the rest said by `cut` (how many more it read); a folder of more than
// READ_MOST names is read that far and said cut all the same (its first rows then those of the names read).
// A version store's folder (.git, .hg, .svn) and a dependency's or a build's (node_modules and the rest of folder-scan.mjs SKIPPED)
// are `dim`: listed when opened, one level at a time, never watched; a level below one is dim too.
// The runtime (./folder-runtime.mjs) answers GET /__gallery/folder/entries?dir= with list(dir), each registered file's row carrying
// its file id, and tells the workbench the levels it listed that changed (`tell(dirs)`): heard() for the news its watcher brings
// (a settled batch, a gitignored path among them), passed() for those the watcher leaves out by name (./folder-watch.mjs `passed`:
// a dot name, node_modules), and, where the folder is watched one folder at a time (Linux), a watch of its own of each listed level
// below such a name (`own`), at most MOST_OWN of them.

/** The rows of a level listed at most. */
export const MOST_ENTRIES = 5000;
/** The names of a folder read at most (a level of more is cut whatever its sort). */
export const READ_MOST = 50000;
/** The levels remembered as listed (the oldest let go: a level listed again is remembered again). */
export const MOST_VIEWED = 2000;
/** The levels below a name the watcher leaves out watched by themselves at most (Linux's per-folder watching). */
export const MOST_OWN = 64;
/** The names of the levels listed kept for quick open at most (2.1: `seen` below), the oldest levels' let go first. */
export const MOST_SEEN = 200_000;
/**
 * The names of a level read at most for its pages (0.5.2, ④ of the file tree's plan: GET folder/level?view=all, ./folder-level-pages.mjs):
 * every row of a level that wide, sorted once and handed out a page at a time; past it, said cut (`more`) as listEntries says it.
 */
export const LEVEL_READ_MOST = 200000;
/** The levels whose version is kept at most (`stamp`; past it every version starts again from one count, so that none comes twice). */
const MOST_STAMPED = 4096;

const collator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });
const HAN = /^\p{Script=Han}/u;
/** Names as a file manager lists them (the column's order, ./folder-runtime.mjs byName): numbers by value, Chinese by pinyin after the rest, case alike. */
export const byName = (a, b) => Number(HAN.test(a.name)) - Number(HAN.test(b.name)) || collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");

/** Why folder name `name` is dim: "vcs" (a version store's own folder), "dependency" (node_modules, a build's output: SKIPPED), or null. */
export const dimName = (name) => {
  const lower = String(name).toLowerCase();
  return VERSION_STORES.has(lower) ? "vcs" : SKIPPED.has(lower) ? "dependency" : null;
};
/** Why the level at `relative` (posix, "" the root) is dim: its nearest dim part's (dimName), or null. */
export const dimOf = (relative) => {
  let found = null;
  for (const part of relative ? relative.split("/") : []) found = dimName(part) ?? found;
  return found;
};
/** Whether `dir` is a level's path: "" (the root) or parts of names, none "." or "..", no backslash, no leading slash. */
export const goodLevel = (dir) => dir === "" || (typeof dir === "string" && !dir.startsWith("/") && !dir.includes("\\") && dir.split("/").every((part) => part && part !== "." && part !== ".."));

/**
 * The names of one folder of the disk (`target`, absolute), as 「全部文件」 and the walk of quick open's names (./folder-names.mjs) both
 * read a level (2.1 of the 0.5.2 file tree: one way of reading a level, one way of calling what is there): { entries: [{ name, kind }],
 * more } (`kind` folder-scan.mjs entryKind's: "symlink", "directory", "other"; `more`: the folder held more than `readMost` names, those
 * read kept). Read a batch at a time through a handle (readDirents, told `readMost`), the server's turn given between two batches; the system's error thrown as it is
 * (ENOENT, ENOTDIR, EACCES, EPERM, EBUSY…). Nothing of a file read, no link followed.
 */
export async function readLevelNames(target, { readMost = READ_MOST } = {}) {
  // ③: the one reader of a folder's names (folder-scan.mjs readDirents: its handle, LEVEL_YIELD names at a time, the server's turn given between them).
  const read = await readDirents(target, { most: readMost });
  return { entries: read.map((entry) => ({ name: entry.name, kind: entryKind(entry) })), more: Boolean(read.more) };
}

/**
 * The level `dir` (posix, of `root`; "" the root) as listed: { ok: true, dir, dim, folders: [{ name, path, dim?, link? }], files:
 * [{ name, path, link? }], cut } (cut: how many names past MOST_ENTRIES, or past what was read, 0 for none), or { ok: false, status,
 * reason } (400 "dir": no level's path; 404 "dir": none there, no folder, or reached through a link: a junction to elsewhere lists
 * nothing; 403 "access": one the system keeps from its user). A link (a symbolic link, a junction) is listed as a file `link: true`, never followed.
 */
export async function listEntries(root, dir, { most = MOST_ENTRIES, readMost = READ_MOST, platform = process.platform } = {}) {
  if (!goodLevel(dir)) return { ok: false, status: 400, reason: "dir" };
  const target = dir ? path.join(root, ...dir.split("/")) : root;
  const stat = await fsp.lstat(target).catch(() => null);
  if (!stat?.isDirectory()) return { ok: false, status: 404, reason: "dir" };
  if (dir && !(await reachedPlainly(root, path.join(target, "x"), { platform }).catch(() => false))) return { ok: false, status: 404, reason: "dir" };
  const dim = dimOf(dir);
  const folders = [];
  const files = [];
  let more = false;
  try {
    const read = await readLevelNames(target, { readMost });
    more = read.more;
    for (const { name, kind } of read.entries) {
      const at = dir ? `${dir}/${name}` : name;
      // What each entry is called is folder-scan.mjs entryKind's, which the scan counts the names the column does not list by (其他文件).
      if (kind === "symlink") files.push({ name, path: at, link: true });
      else if (kind === "directory") {
        const own = dim ?? dimName(name);
        folders.push({ name, path: at, ...(own ? { dim: own } : {}) });
      } else files.push({ name, path: at });
    }
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return { ok: false, status: 404, reason: "dir" };
    // A folder the system keeps from its user (no access, held: EACCES, EPERM, EBUSY): said, nothing listed.
    if (error.code === "EACCES" || error.code === "EPERM" || error.code === "EBUSY") return { ok: false, status: 403, reason: "access" };
    throw error;
  }
  folders.sort(byName);
  files.sort(byName);
  const keptFolders = folders.slice(0, most);
  const keptFiles = files.slice(0, Math.max(0, most - keptFolders.length));
  const cut = folders.length + files.length - keptFolders.length - keptFiles.length;
  return { ok: true, dir, ...(dim ? { dim } : {}), folders: keptFolders, files: keptFiles, cut: more ? Math.max(cut, 1) : cut, ...(more ? { more: true } : {}) };
}

/**
 * A folder's 「全部文件」 levels: list(dir) as listEntries (a level not dim remembered as listed), and the levels listed that changed
 * told once quiet (`tell(dirs)`, a level's path each, "" the root; every one listed when a news names none).
 * `own`: a level listed below a name the watcher leaves out watched by itself (Linux's way); `quiet`: how long news is gathered (ms);
 * `most`, `readMost`: listEntries' (the tests' smaller ones).
 * 2.1 of the 0.5.2 file tree (docs/folders.md "Quick open"): the files of each level remembered as listed are kept (`seen`: the rows the
 * reader was shown, no link, nothing of a dim level; a level's pages, `whole`, as any listing), so that quick open finds by its name a
 * file 全部文件 showed, wherever the walk of the folder's names did not reach (a .gitignore'd folder, one past its limit). A level let go
 * (the oldest past `mostViewed`, one that no longer lists), or told changed (its next listing brings its files again), lets its files go;
 * past `mostSeen` names in all, the oldest levels' are let go. Seeing a level never makes the walk read more of the folder (01 §2 of the
 * plan: a level looked at widens no search).
 * Returns { list, whole(dir), stamp(dir), touch(dir), heard(relatives), passed(relative), close(), viewed (the levels remembered), ownWatches
 * (how many), seen (level -> [{ path, name }], read only), seenVersion (counts each change of seen) }. `whole(dir)` (0.5.2, the level's
 * pages: ./folder-level-pages.mjs) is list's of the whole level, every name up to `wholeMost` (LEVEL_READ_MOST), remembered as list's;
 * `stamp(dir)` a version of that level as its news has it (another once the watcher tells of a name in it or of it, `touch(dir)` for one
 * read again by force: a dim level's, which nothing watches).
 */
export function createFolderEntries({ root, tell = () => {}, own = false, quiet = 120, platform = () => process.platform, mostViewed = MOST_VIEWED, mostOwn = MOST_OWN, most = MOST_ENTRIES, readMost = READ_MOST, wholeMost = LEVEL_READ_MOST, mostSeen = MOST_SEEN } = {}) {
  const viewed = new Map(); // level -> true, the oldest first
  const watches = new Map(); // level -> fs.FSWatcher (own)
  const seen = new Map(); // level -> its files as listed ([{ path, name }]), the oldest first
  let seenNames = 0;
  let seenVersion = 0;
  const unsee = (dir) => {
    const files = seen.get(dir);
    if (!files) return;
    seen.delete(dir);
    seenNames -= files.length;
    seenVersion += 1;
  };
  const see = (dir, files) => {
    unsee(dir);
    const kept = files.filter((file) => !file.link).map((file) => ({ path: file.path, name: file.name }));
    seen.set(dir, kept);
    seenNames += kept.length;
    seenVersion += 1;
    while (seenNames > mostSeen && seen.size > 1) unsee(seen.keys().next().value);
  };
  let pending = new Set();
  let all = false;
  let timer = null;
  let closed = false;
  // The versions of the levels asked for one (stamp): level -> the count of news when it last changed; `floor` for one not asked since
  // they were all let go (news of anything, too many kept). Counted whatever is listed (a level's pages ask, the workbench may list none).
  let tick = 0;
  let floor = 0;
  const stamps = new Map();
  const bump = (dir) => { if (stamps.has(dir)) stamps.set(dir, ++tick); };

  const flush = () => {
    timer = null;
    if (closed) return;
    const dirs = all ? null : [...pending].filter((dir) => viewed.has(dir));
    pending = new Set();
    all = false;
    if (dirs === null || dirs.length) tell(dirs);
  };
  const soon = () => { timer ??= setTimeout(flush, quiet); timer.unref?.(); };
  // A path's news: its level (where it is), and itself where it is a level listed (a folder gone, renamed: its own level 404s).
  const note = (relative) => {
    if (closed) return;
    if (relative === null) { stamps.clear(); floor = ++tick; } else { bump(parentOf(relative)); bump(relative); }
    if (!viewed.size) return;
    if (relative === null) {
      all = true;
      for (const dir of [...seen.keys()]) unsee(dir);
      soon();
      return;
    }
    const parent = parentOf(relative);
    let hit = false;
    if (viewed.has(parent)) { pending.add(parent); unsee(parent); hit = true; }
    if (viewed.has(relative)) { pending.add(relative); unsee(relative); hit = true; }
    if (hit) soon();
  };
  const below = (dir) => dir.split("/").some(skippedName);
  const watchOwn = (dir) => {
    if (!own || closed || !dir || !below(dir) || watches.has(dir)) return;
    while (watches.size >= mostOwn) {
      const [oldest, watcher] = watches.entries().next().value;
      watcher.close();
      watches.delete(oldest);
    }
    try {
      const watcher = fs.watch(path.join(root, ...dir.split("/")), (eventType, name) => note(name ? `${dir}/${name.toString()}` : null));
      watcher.on("error", () => { watcher.close(); watches.delete(dir); });
      watches.set(dir, watcher);
    } catch {}
  };
  const remember = (dir) => {
    viewed.delete(dir);
    viewed.set(dir, true);
    while (viewed.size > mostViewed) {
      const oldest = viewed.keys().next().value;
      viewed.delete(oldest);
      unsee(oldest);
      watches.get(oldest)?.close();
      watches.delete(oldest);
    }
    watchOwn(dir);
  };

  return {
    async list(dir, options = {}) {
      const read = await listEntries(root, dir, { platform: platform(), most, readMost, ...options });
      if (read.ok && !read.dim && !closed) {
        remember(dir);
        see(dir, read.files);
      }
      if (!read.ok && viewed.has(dir)) { viewed.delete(dir); unsee(dir); watches.get(dir)?.close(); watches.delete(dir); }
      return read;
    },
    /** Level `dir` whole (0.5.2): list's with every name read, `wholeMost` at most (past it `more`), no row left out. */
    whole(dir) {
      return this.list(dir, { most: Infinity, readMost: wholeMost });
    },
    /** Level `dir`'s version as its news has it (a number). */
    stamp(dir) {
      if (!stamps.has(dir)) {
        if (stamps.size >= MOST_STAMPED) { stamps.clear(); floor = ++tick; }
        stamps.set(dir, floor);
      }
      return stamps.get(dir);
    },
    /** Level `dir` changed for sure (a dim one read again by force): another version. */
    touch(dir) {
      this.stamp(dir);
      stamps.set(dir, ++tick);
    },
    /** News of these paths (relative, posix; null: of any): a settled batch of the watcher's (./folder-runtime.mjs settle). */
    heard(relatives) { for (const relative of relatives) note(relative); },
    /** News of a path the watcher leaves out by name (./folder-watch.mjs `passed`): told where a level below it was listed. */
    passed(relative) { if (!dimOf(parentOf(relative))) note(relative); },
    close() {
      closed = true;
      clearTimeout(timer);
      for (const watcher of watches.values()) watcher.close();
      watches.clear();
      viewed.clear();
      seen.clear();
      seenNames = 0;
      seenVersion += 1;
    },
    get viewed() { return [...viewed.keys()]; },
    get ownWatches() { return watches.size; },
    get seen() { return seen; },
    get seenVersion() { return seenVersion; },
  };
}

/** The size of a picture its file's facts offer to show at most (a larger one: its facts alone). */
export const PREVIEW_MOST = 20 * 1024 * 1024;
const pictured = (name) => mediaTypeOf(name).startsWith("image/");
// Whether `target` (absolute, below `root`) is reached through plain folders of the root, itself never asked about.
const placedPlainly = (root, target, platform) => (path.dirname(target) === path.resolve(root) ? Promise.resolve(true) : reachedPlainly(root, path.join(path.dirname(target), "x"), { platform }).catch(() => false));

/**
 * GET /__gallery/folder/entry?path= (A4, the workbench's FileInfo page): the facts of the entry at `relative` (posix, of the place's
 * root), as [status, answer]: { ok, name, path, kind ("file", "dir", "link", "other"), size, mtime (ms), format? (the format its
 * name says, src/shared/format-rows.mjs formatOf), text? (a file of no format whose first 8 KB read as UTF-8 text: ./folder-explicit.mjs
 * sniffText, what folder/locate opens read only, so the workbench opens it rather than this page), image? (a picture its route below
 * shows), to? (where a link leads, as the system says it), doc? (its row where the registry knows it: `docOf`), preview? (a file of a
 * preview's kind: previewFacts, never sniffed as text: an ASCII PDF is a PDF; a picture's `writes`, "save" or "copy", what the picture
 * view may write of it once turned or cropped: ./picture-write.mjs mayOf, none where nothing may be), office? ("xls", "xlsb": an old Excel file by its name,
 * officeOf; never sniffed as text, so the workbench shows its information page and never a text page) }. 400 "path", 404 "missing" (none there, or reached
 * through a link). Nothing else of the file read. `place`: { root, platform, docOf(relative), writes(relative, stat) }.
 */
export async function entryFacts({ root, platform = process.platform, docOf = () => null, writes = () => null }, relative) {
  if (!relative || !goodLevel(relative)) return [400, { ok: false, reason: "path", message: "要文件夹里的一个文件的路径" }];
  const target = path.join(root, ...relative.split("/"));
  const stat = await fsp.lstat(target).catch(() => null);
  if (!stat || !(await placedPlainly(root, target, platform))) return [404, { ok: false, reason: "missing", message: "找不到这个文件" }];
  const link = stat.isSymbolicLink();
  const plain = !link && stat.isFile();
  const kind = link ? "link" : stat.isDirectory() ? "dir" : plain ? "file" : "other";
  const name = path.basename(target);
  const row = plain ? formatOf(name) : null;
  const preview = plain && !row ? previewOf(name) : null;
  const office = plain && !row ? officeOf(name) : null;
  const text = plain && !row && !preview && !office && !pictured(name) ? await sniffText(target) : false;
  const to = link ? await fsp.readlink(target).catch(() => null) : null;
  const doc = plain ? await docOf(relative) : null;
  const may = preview?.sized ? await writes(relative, stat) : null; // a picture's alone: its row says sized
  return [200, {
    ok: true, name, path: relative, kind, size: stat.size, mtime: stat.mtimeMs,
    ...(row ? { format: row.id } : {}), ...(text ? { text: true } : {}), ...(plain && pictured(name) && stat.size <= PREVIEW_MOST ? { image: true } : {}),
    ...(to ? { to } : {}), ...(doc ? { doc } : {}),
    ...(preview ? { preview: { ...(await previewFacts(preview, target, name, stat)), ...(may ? { writes: may } : {}) } } : {}),
    ...(office ? { office } : {}),
  }];
}

// The first `length` bytes of `target` (absolute), read through a handle that is still the file its path names (its device and
// inode: a file swapped for another meanwhile gives nothing), or null.
async function headOf(target, length) {
  let handle;
  try {
    handle = await fsp.open(target, "r");
    const [ours, theirs] = await Promise.all([handle.stat({ bigint: true }), fsp.lstat(target, { bigint: true })]);
    if (!ours.isFile() || !theirs.isFile() || !sameFile(ours, theirs)) return null;
    const buffer = Buffer.alloc(Math.max(0, Math.min(length, Number(ours.size))));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return new Uint8Array(buffer.buffer, buffer.byteOffset, bytesRead);
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

/** How much of a file of a preview's kind its facts read: a picture's head for its size (image-size.mjs), another's for its signature. */
export const LOOK_BYTES = 4096;

/**
 * The facts of a file of preview row `row` (src/shared/format-rows.mjs PREVIEWS: a picture, a PDF, a sound, a video; docs/folders.md
 * "Previews") at `target` (`name` its name, `stat` its lstat): { kind (the row's id), type (the media type its extension says), stamp
 * (its size and times' stamp: render/media-ref.mjs stampOfStat, the ETag its bytes are sent with), looks (whether its first bytes are
 * of its kind: looksLike; a .png that holds a page's HTML does not), width?, height?, format?, animated? (a picture's, from its header
 * alone: image-size.mjs, never decoded; a JPEG read up to JPEG_MOST to find it), large? ("bytes", "pixels": previewLimit, said before
 * anything decodes it) }. Its head alone is read, through a handle that is still the file.
 */
export async function previewFacts(row, target, name, stat) {
  const picture = row.sized === true;
  let head = await headOf(target, picture ? HEAD_BYTES : LOOK_BYTES);
  let size = picture && head ? imageSize(head) : null;
  if (size?.more && stat.size > (head?.length ?? 0)) {
    head = (await headOf(target, JPEG_MOST)) ?? head;
    size = imageSize(head);
  }
  const measured = size && !size.more ? size : null;
  const large = previewLimit(row, { name, size: stat.size, width: measured?.width ?? 0, height: measured?.height ?? 0 });
  return {
    kind: row.id, type: typeOf(row, name), stamp: stampOfStat(stat), looks: head ? looksLike(row, head, name) : false,
    ...(measured ? { width: measured.width, height: measured.height, format: measured.format, ...(measured.animated ? { animated: true } : {}) } : {}),
    ...(large ? { large } : {}),
  };
}

/**
 * GET /__gallery/folder/entry-file?path=<relative>[&v=<stamp>] (A4; the media plan's P2): the file at `relative` of a preview's kind (a
 * picture, a PDF, a sound, a video: its name's, src/shared/format-rows.mjs PREVIEWS) reached through plain folders of the root, itself no
 * link, sent by ./file-preview.mjs answerPreviewFile (the workbench's own page alone, what its kind is shown by alone, its kind's limits
 * and headers, a range, `v=` pinning the version: docs/folders.md "Previews") through one handle that is still that file. Anything
 * else: 404.
 */
export async function entryFileAnswer({ root, platform = process.platform }, request, response, relative) {
  const target = relative && goodLevel(relative) && previewOf(relative) ? path.join(root, ...relative.split("/")) : null;
  const still = async () => {
    if (!target) return null;
    const stat = await fsp.lstat(target).catch(() => null);
    return stat?.isFile() && (await reachedPlainly(root, target, { platform }).catch(() => false)) ? target : null;
  };
  return answerPreviewFile(request, response, { file: target, still, name: path.posix.basename(relative ?? "") });
}
