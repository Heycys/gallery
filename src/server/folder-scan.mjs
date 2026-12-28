import fs from "node:fs/promises";
import path from "node:path";
import ignore from "ignore";
import { FORMATS, formatOf } from "../formats/registry.mjs";
import { LEGACY_PAIRS } from "../core/documents/legacy.mjs";
import { hintedFormats } from "./html-detect.mjs";
import { isWriteTemp } from "./document-writes.mjs";
import { legacySourceIn } from "./legacy-source.mjs";
import { createDiscovery } from "./folder-discover.mjs";
import { customFormatOf } from "../shared/custom-formats.mjs";
import { PREVIEWS, previewOf } from "../shared/format-rows.mjs";
import { sameFile } from "../shared/same-file.mjs";
import { gapKind } from "../shared/tree-rows.mjs";

// What of a local folder Gallery reads (docs/folders.md "What a column lists"): the files of a format it
// knows (src/formats/registry.mjs) and the folders that hold them, never
//   - a name that starts with a dot (.git, .obsidian, .vscode, a write's temp file), nor one of the folders
//     a project's tools fill (SKIPPED: node_modules, a build's output, vendor, Python's caches and venv);
//   - what a .gitignore of the folder names (each .gitignore for its own folder and what is below it, the
//     deepest one that says something deciding, as git does), unless the folder's settings say not to
//     (gitignore false), nor what its settings exclude (exclude: paths and patterns of .gitignore's syntax,
//     from the folder's root);
//   - a file of a format that is never listed (register "open": a code file, src/shared/format-rows.mjs; it has a record when it is
//     opened by its name, never from a scan);
//   - a link (a symbolic link, a Windows junction: Node takes both for links), followed nowhere;
//   - a folder below the root that holds a gallery.json, whole: it is a Gallery workspace, whose documents
//     are in its own column;
//   - a lockfile a package manager writes (SKIPPED_FILES: package-lock.json, npm-shrinkwrap.json, pnpm-lock.yaml) and the root's
//     gallery.json (an old workspace's mark), though their format is one Gallery shows (MF-1: JSON, YAML): skippedFile, asked
//     after the format, never one of the rules (the folder's content source serves them all the same: a page's data);
//   - a folder below the root that is an old Gallery document (2b;
//     MF-16d: src/core/documents/legacy.mjs legacySource, the one rule): doc.html and doc.json (report.html and report.json:
//     one made before 0.1) whose .html reads as one (a <main class="doc-page">, no gallery:format, in its first 64 KB or read on; read only
//     for a folder holding such a pair of names, kept by its time and size: ./legacy-source.mjs), whole: listed as one
//     document of the format gallery-legacy (its record's path its doc.html; its column shows it named as its folder), its
//     assets/ and materials/ none of the column's. A pair whose .html reads as none (a dashboard's report.html and the
//     report.json of its data) is a plain page and a data file, listed as any.
// The rules are asked of a path alone, before anything is looked up on disk of it (rulesOf: a watcher's news
// of a folder of node_modules costs no stat). Reads only.

/** The folders a project's tools fill, passed over by name (upper and lower case alike). */
export const SKIPPED = new Set(["node_modules", "dist", "build", "out", "target", "_site", "coverage", "vendor", "__pycache__", "venv", "bower_components"]);
/** The files of a format Gallery shows that a column never lists, by their name (upper and lower case alike): lockfiles. */
export const SKIPPED_FILES = new Set(["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml"]);
/**
 * The owner files a spreadsheet program keeps beside a workbook it has open (Excel's ~$Book.xlsx, LibreOffice's .~lock files and
 * WPS's .~Book.xlsx): a few bytes naming who has it open, no workbook, gone when it closes. A column never lists one (docs/folders.md
 * "Excel workbooks"); a dot name (.~lock…#) is passed over already, by its name (skippedName).
 */
export const OWNER_FILE = /^(?:~\$|\.~).*\.(?:xlsx|xlsm)$/i;
/**
 * Whether the file at `relative` (posix, of the folder's root), whose format is one Gallery shows, is passed over all the same:
 * a lockfile (SKIPPED_FILES), a spreadsheet program's owner file (OWNER_FILE), or the root's gallery.json. Asked after its format
 * (scanFolder, the runtime's settle), never by the rules (rulesOf), which the content source asks too: a page of the folder still
 * loads them.
 */
export const skippedFile = (relative) => {
  const name = String(relative).split("/").pop().toLowerCase();
  return SKIPPED_FILES.has(name) || OWNER_FILE.test(name) || String(relative).toLowerCase() === "gallery.json";
};
/**
 * A read goes through every folder there is (0.5.4; until then 20,000 at most, which a project with its data passes: what lay past them
 * was in no list and in no search). Two far ends are left, against folders that have none (a link or a junction is never followed, but
 * a network disk can make folders up as they are asked for): DEEPEST levels below the folder's root, and MOST_FOLDERS in one read. What
 * is past them is read as it is opened, no more ("budget" in the gaps, `cut`). Neither says how much a folder costs: that is its
 * documents, and what holds them back (a number of records) belongs where the runtime takes a listing in, not here.
 */
export const DEEPEST = 100;
export const MOST_FOLDERS = 500_000;
/** Whether folder `relative` (posix, from the root) is past DEEPEST levels. */
export function tooDeep(relative) {
  if (relative.length <= DEEPEST * 2) return false; // (a level is a letter and a slash at least)
  let levels = 1;
  for (let at = relative.indexOf("/"); at >= 0; at = relative.indexOf("/", at + 1)) levels++;
  return levels > DEEPEST;
}

/** The old Gallery document's pairs of names (src/core/documents/legacy.mjs, src/formats/registry.mjs gallery-legacy). */
export { LEGACY_PAIRS };
/** The path a column lists a document at (`relative`, its record's): an old Gallery document's its folder, any other its own. */
export const listedPath = (relative, format) => (format === "gallery-legacy" && relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : relative);

/** Whether name `name` is passed over by itself (a dot name, SKIPPED). */
export const skippedName = (name) => name.startsWith(".") || SKIPPED.has(name.toLowerCase());

/**
 * What 「全部文件」 calls a directory entry (./folder-entries.mjs listEntries; the scan's `extra` counts by it too): "symlink" (a symbolic
 * link, a Windows junction: a file row `link: true`, never followed), "directory", or "other" (a file, and anything else: a socket, a device). It
 * lists every name there is, so that what the column does not list of them (a link, a name the rules pass over, a file of no format
 * Gallery scans, a folder holding none) is what 其他文件 stands for (1.3 of the 0.5.2 file tree).
 */
export const entryKind = (entry) => (entry.isSymbolicLink() ? "symlink" : entry.isDirectory() ? "directory" : "other");

/** The folders a version control system keeps its own files in (A3, Q5: a file under one is shown, never written). */
export const VERSION_STORES = new Set([".git", ".hg", ".svn"]);
/** Whether path `relative` (posix, of a folder's root) is in a version control system's own folder (or is its `.git` file). */
export const inVersionStore = (relative) => String(relative).split("/").some((part) => VERSION_STORES.has(part.toLowerCase()));

/**
 * Why the column of a folder passes over path `relative` (posix, a file's), in the words a page says it by (A3: a file opened by
 * its path where the scan does not reach, docs/folders.md "Opened by path"): { why, at, folder } of the part that decides, the
 * folders on its way first (the nearest the root), then the file; null when the column lists it. `why`: "vcs" (a version control
 * system's folder: .git, .hg, .svn), "dot" (another dot name), "dependency" (a folder of SKIPPED: node_modules, a build's
 * output), "gitignore", "exclude" (the folder's settings), "lockfile" (a lockfile, the root's gallery.json: skippedFile). `rules`:
 * rulesOf's, the .gitignore files on its way loaded (the runtime's are, as its scan read them; ../cli/markdown-docs.mjs passedPart
 * loads them itself).
 */
export function exclusionOf(rules, relative) {
  const parts = String(relative).split("/");
  for (let at = 1; at <= parts.length; at++) {
    const part = parts.slice(0, at).join("/");
    const folder = at < parts.length;
    const why = rules.check(part, folder);
    if (!why) continue;
    const name = parts[at - 1];
    const said = why !== "name" ? why : VERSION_STORES.has(name.toLowerCase()) ? "vcs" : name.startsWith(".") ? "dot" : "dependency";
    return { why: said, at: part, folder };
  }
  return skippedFile(relative) ? { why: "lockfile", at: String(relative), folder: false } : null;
}

const posix = (relative) => (path.sep === "/" || !relative.includes(path.sep) ? relative : relative.split(path.sep).join("/"));

/** The most bytes a folder's own configuration file (a .gitignore, an Obsidian vault's .obsidian/app.json) is read to. */
export const CONFIG_MOST = 1024 * 1024;

/** The paths the ignore package is asked of before the answers it keeps are let go (rulesOf below). */
export const RESULTS_KEPT = 10_000;

/**
 * Configuration file `relative` (posix) of folder `root` (a .gitignore, .obsidian/app.json), read once by its handle: opened, its
 * real path still in the folder's real root and the very file the handle holds (a link to a file elsewhere is no configuration of
 * the folder's), a file of `limit` bytes at most, read from that handle a chunk at a time (never more than the limit kept), off
 * the main thread's synchronous reads (Astra's security review of 2026-12-12, its finding on a folder's configuration). Resolves to { text } or { text:
 * null, problem }: "missing" (none there: the defaults, nothing said), "large" (past `limit`), "outside" (its real path out of the
 * folder), "unreadable" (a folder by that name, a file it may not read): the defaults, said in 文件夹设置….
 */
export async function readFolderConfig(root, relative, { limit = CONFIG_MOST } = {}) {
  const target = path.join(root, ...String(relative).split("/").filter(Boolean));
  let handle;
  try {
    handle = await fs.open(target, "r");
  } catch (error) {
    return { text: null, problem: error.code === "ENOENT" || error.code === "ENOTDIR" ? "missing" : "unreadable" };
  }
  try {
    const [realRoot, real] = await Promise.all([fs.realpath(root), fs.realpath(target)]);
    const inner = path.relative(realRoot, real);
    if (!inner || inner.startsWith("..") || path.isAbsolute(inner)) return { text: null, problem: "outside" };
    const [ours, theirs] = await Promise.all([handle.stat({ bigint: true }), fs.stat(real, { bigint: true })]);
    if (!ours.isFile()) return { text: null, problem: "unreadable" };
    if (!sameFile(ours, theirs)) return { text: null, problem: "outside" };
    if (ours.size > BigInt(limit)) return { text: null, problem: "large" };
    const chunks = [];
    let size = 0;
    for (;;) {
      const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, limit + 1 - size));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, size);
      if (!bytesRead) break;
      size += bytesRead;
      if (size > limit) return { text: null, problem: "large" };
      chunks.push(chunk.subarray(0, bytesRead));
    }
    return { text: Buffer.concat(chunks, size).toString("utf8") };
  } catch {
    return { text: null, problem: "unreadable" };
  } finally {
    await handle.close().catch(() => {});
  }
}

/**
 * The rules of folder `root` (settings: shared/folders.mjs folderSettings): { load(dir, names), check(relative,
 * directory) -> null | "name" | "gitignore" | "exclude", forget(dir), problems() }. `load` reads the .gitignore of folder
 * `dir` ("" the root; posix, relative) when `names` (what the folder holds) has one (readFolderConfig: one too large, a link out of
 * the folder or one that does not read counts for nothing, as if it were not there, and `problems` lists it: [{ file, problem }],
 * what 文件夹设置… says); `check` says why a path
 * (posix, relative) is passed over, or null. `directory`: whether it is a folder (null: not known, as for a
 * watcher's news before anything is looked up: passed over when either would be). `{ names: false }`: the names alone not asked (a dot
 * name, SKIPPED), what the settings exclude and the .gitignore files name only: the walk of quick open's names (./folder-names.mjs), which
 * reads a dot folder as 全部文件 lists it and leaves a version store's and a dependency's by itself (2.1 of the 0.5.2 file tree).
 * `{ names: "own" }`: the path's own name asked, not those of the folders above it (readLevel's, which asked them of its folder).
 * What it costs (0.5.4, lf-whole of the large folders' plan): the ignore package is asked only where something is excluded or a
 * .gitignore was read, and it keeps the answer of every path it was asked of (107 MB once a large project was read): they are let go
 * every RESULTS_KEPT paths, and once a read is done (`rest()`, the discovery's); the patterns, compiled, stay.
 * `differing(other)`: the folders whose .gitignore says otherwise in rules `other` than here ("" the root; `texts`: what each says).
 * `customOf(name)`: the folder's own format (settings.formats, none where they say none: ../shared/custom-formats.mjs) a file of
 * that name is of, else the kind Gallery only looks at (0.5.5: a picture, a PDF, a sound, a video: ../shared/format-rows.mjs PREVIEWS),
 * its id, or null (0.5.2, 添加新格式: readLevel lists such a file apart, `custom`, by its name alone).
 */
export function rulesOf(root, settings = {}) {
  const ignores = new Map(); // a folder (posix, relative; "" the root) -> the rules of its .gitignore
  const texts = new Map(); // the same folders -> its text
  const unread = new Map(); // a folder (posix, relative) -> why its .gitignore was not read ("large", "outside", "unreadable")
  const excluded = settings.exclude?.length ? ignore().add(settings.exclude) : null;
  const useGitignore = settings.gitignore !== false;
  const formats = settings.formats ?? [];
  let asked = 0; // the paths the package was asked of since its answers were last let go
  const rest = () => {
    asked = 0;
    // (Rules added to it, none here, make it forget what it answered: its own way, its patterns kept compiled.)
    excluded?.add(ignore());
    for (const each of ignores.values()) each.add(ignore());
  };
  const decide = (relative, directory, names) => {
    if (names === "own" ? skippedName(relative.slice(relative.lastIndexOf("/") + 1)) : names && relative.split("/").some(skippedName)) return "name";
    if (!excluded && !ignores.size) return null;
    if (++asked > RESULTS_KEPT) rest();
    const spelled = directory === null ? ["", "/"] : [directory ? "/" : ""];
    if (excluded && spelled.some((end) => excluded.ignores(relative + end))) return "exclude";
    // The deepest .gitignore that says something of it decides (a parent folder ignored ignores it whatever).
    let verdict = null;
    for (let at = -1; ;) { // (`at`: the slash after the folder whose .gitignore is asked, -1 for the root's)
      const each = ignores.get(at < 0 ? "" : relative.slice(0, at));
      if (each) for (const end of spelled) {
        const result = each.test(relative.slice(at + 1) + end);
        if (result.ignored) verdict = "gitignore";
        else if (result.unignored) verdict = null;
      }
      at = relative.indexOf("/", at + 1);
      if (at < 0) return verdict;
    }
  };
  return {
    async load(dir, names = null) {
      if (!useGitignore) return;
      if (names && !names.includes(".gitignore")) {
        ignores.delete(dir);
        texts.delete(dir);
        unread.delete(dir);
        return;
      }
      const { text, problem } = await readFolderConfig(root, dir ? `${dir}/.gitignore` : ".gitignore");
      if (problem && problem !== "missing") unread.set(dir, problem);
      else unread.delete(dir);
      if (text === null) {
        ignores.delete(dir);
        texts.delete(dir);
      } else {
        ignores.set(dir, ignore().add(text));
        texts.set(dir, text);
      }
    },
    texts,
    differing: (other) => [...new Set([...texts.keys(), ...other.texts.keys()])].filter((dir) => texts.get(dir) !== other.texts.get(dir)),
    check: (relative, directory = null, { names = true } = {}) => decide(posix(relative), directory, names),
    customOf: (name) => (formats.length ? customFormatOf(formats, name) : null) ?? previewOf(name)?.id ?? null,
    rest,
    forget(dir) {
      for (const map of [ignores, texts]) for (const key of [...map.keys()]) if (key === dir || key.startsWith(`${dir}/`)) map.delete(key);
      for (const key of [...unread.keys()]) if (key === dir || key.startsWith(`${dir}/`)) unread.delete(key);
    },
    problems: () => [...unread].sort(([a], [b]) => a.localeCompare(b)).map(([dir, problem]) => ({ file: dir ? `${dir}/.gitignore` : ".gitignore", problem })),
  };
}

/**
 * Why a scan did not read folder `relative` (posix, "" the root) whose listing failed with `error` (a gap's `reason`, docs/folders.md
 * "What a read did not reach"): "denied" (the system keeps it from its user: EACCES, EPERM), "offline" (the root itself not there: a
 * drive away), "changed" (a folder below it gone between its parent's listing and its own), "io" (anything else: EBUSY, an I/O error).
 */
export const gapReason = (error, relative) => (error?.code === "EACCES" || error?.code === "EPERM" ? "denied" : error?.code === "ENOENT" || error?.code === "ENOTDIR" ? (relative ? "changed" : "offline") : "io");

/** ③ of the file tree's plan: a folder's names taken in this many at a time before the server is given its turn (readLevel, readDirents). */
export const LEVEL_YIELD = 500;
/** How long 添加文件夹… and gallery folder add wait for the count of a folder (previewFolder), in ms: one not counted by then is added without it. */
export const PREVIEW_MOST = 1000;

/**
 * The entries of folder `target` (absolute). Read in one go (fs.readdir: since 0.5.4, lf-whole of the large folders' plan): a handle
 * (fs.opendir) asks the system four times for a folder of three names, and a project is tens of thousands of those (32,681 folders,
 * four at once: 2.3 to 2.9 s by handles, 0.9 to 1.0 s so); its entries made in one turn, 14 to 35 ms for 100,000 names. With `most`
 * (全部文件's levels, the walk of quick open's names), through a handle all the same, LEVEL_YIELD names at a time, the server's turn
 * given between two batches: that many at most, the rest left unread (`more` on the array). `signal` (an AbortSignal, or anything with
 * `aborted`): stopped as the names come, or between two batches (an AbortError thrown). Throws the system's error where the folder does
 * not list (ENOENT, EACCES…). The handle is closed whatever happens (its iterator's).
 */
export async function readDirents(target, { signal = null, most = Infinity } = {}) {
  if (most === Infinity) {
    const all = await fs.readdir(target, { withFileTypes: true });
    if (signal?.aborted) throw stopped();
    return all;
  }
  const entries = [];
  let batch = 0;
  for await (const entry of await fs.opendir(target, { bufferSize: 256 })) {
    if (entries.length >= most) {
      entries.more = true;
      break;
    }
    entries.push(entry);
    if (++batch >= LEVEL_YIELD) {
      batch = 0;
      await new Promise((resolve) => setImmediate(resolve));
      if (signal?.aborted) throw stopped();
    }
  }
  return entries;
}
const stopped = () => Object.assign(new Error("the read was stopped"), { name: "AbortError" });

/**
 * One level of folder `root`'s read (③ of the file tree's plan, docs/folders.md "Scanning"): folder `dir` (posix, "" the root) read by
 * the column's rules, the one read every reader of the folder's documents shares (scanFolder and through it a command's list, the
 * runtime's discovery and its batches' reads of a folder again). `rules`: rulesOf's, the .gitignore files of the folders above `dir`
 * loaded (a read from the root loads them on its way down). Resolves to { files: [[relative path, format id]] (the documents it lists
 * here), dirs: [relative path] (its folders the rules let in, each read on its own), custom: [[relative path, format id]] (the files of
 * the folder's own formats and the pictures, PDFs, sounds and videos, rules.customOf's; never registered, listed as files), extra (how many names 全部文件 lists
 * that the column cannot: scanFolder's `extra`), gitignored (how many a .gitignore passed over), others (0.5.4: the names
 * of its files that are none of `files` and that neither the settings nor a .gitignore leave out: quick open's, ./folder-names.mjs), passed
 * (the names of its folders passed over by their name alone, a dot folder's, a dependency's) }, and besides: `workspace` (a folder below the
 * root holding a gallery.json: none of it listed, the folder itself one name of 全部文件's), `legacy` (an old Gallery document's folder:
 * its doc.html its one file, listed as such), `error` (gapReason's: "denied", "changed", "offline", "io"; `code` the system's) where it
 * did not list, or `cancelled` where `signal` stopped it. Reads only.
 */
export async function readLevel(root, dir, rules, { signal = null, order: ordered = false } = {}) {
  let entries;
  try {
    if (signal?.aborted) return { cancelled: true };
    entries = await readDirents(dir ? path.join(root, dir) : root, { signal });
  } catch (error) {
    if (error?.name === "AbortError" || signal?.aborted) return { cancelled: true };
    return { files: [], dirs: [], extra: 0, gitignored: 0, error: gapReason(error, dir), code: error?.code ?? null };
  }
  const names = entries.map((entry) => entry.name);
  // A Gallery workspace below the root: its documents are its own column's (the folder itself a name 全部文件 lists).
  if (dir && names.some((name) => name.toLowerCase() === "gallery.json")) return { files: [], dirs: [], extra: 1, gitignored: 0, workspace: true };
  // An old Gallery document below the root (its doc.html and doc.json, its .html one: ./legacy-source.mjs): one document, nothing in
  // it listed apart.
  const legacy = dir ? await legacySourceIn(path.join(root, ...dir.split("/")), entries.filter((entry) => entry.isFile()).map((entry) => entry.name)) : null;
  if (legacy) return { files: [[`${dir}/${legacy}`, "gallery-legacy"]], dirs: [], extra: 0, gitignored: 0, legacy: true };
  await rules.load(dir, names);
  const named = dir.split("/").some((part) => part && skippedName(part)) ? true : "own"; // (the folder's own path asked once, not of each name in it)
  const files = [];
  const dirs = [];
  const custom = [];
  const others = [];
  const passed = [];
  // `order` (asked: scanFolder's): the folders and documents kept, as the system listed them (both, one list), so that its `docs` are
  // in the order a walk depth first lists them, as before ③.
  const order = ordered ? [] : null;
  let extra = 0;
  let gitignored = 0;
  let checked = 0;
  for (const entry of entries) {
    // The rules asked of each name (a .gitignore's patterns): the server's turn given every LEVEL_YIELD of them too.
    if (++checked % LEVEL_YIELD === 0) {
      await new Promise((resolve) => setImmediate(resolve));
      if (signal?.aborted) return { cancelled: true };
    }
    const kind = entryKind(entry);
    if (kind === "symlink") {
      extra++;
      continue;
    }
    const folder = kind === "directory";
    if (!folder && !entry.isFile()) {
      extra++;
      continue;
    }
    const child = dir ? `${dir}/${entry.name}` : entry.name;
    const why = rules.check(child, folder, { names: named });
    if (why) {
      if (why === "gitignore") gitignored++;
      if (isWriteTemp(entry.name)) continue;
      extra++;
      if (why === "name" && !rules.check(child, folder, { names: false })) (folder ? passed : others).push(entry.name);
      continue;
    }
    if (folder) {
      dirs.push(child);
      order?.push(child);
    } else {
      const format = formatOf(entry.name);
      if (format && format.register === "scan" && !skippedFile(child)) {
        files.push([child, format.id]);
        order?.push(child);
        continue;
      }
      // A file of the folder's own formats (a code file's extension, one of no format: never a column's built-in one), or a preview's.
      const own = format?.register === "scan" ? null : rules.customOf?.(entry.name) ?? null;
      if (own) custom.push([child, own]);
      else extra++;
      others.push(entry.name);
    }
  }
  return { files, dirs, custom, extra, gitignored, others, passed, ...(order ? { order } : {}) };
}

/** How many gaps a coverage names by their paths at most (coverageOf; `count` says how many there are). */
export const GAPS_SAID = 20;
const depthOf = (relative) => (relative ? relative.split("/").length : 0);
/**
 * What of a folder a read reached (① of the file tree's plan, docs/folders.md "What a read did not reach"), from the gaps it left
 * (`gaps`: scanFolder's, [{ path, reason }]): { state: "complete" } where it read every folder, else { state: "partial", cut (one at
 * least past the read's limit: reason "budget"), count (how many folders it did not read), reasons ({ budget: 3, denied: 1 }: how
 * many of each), gaps (the first `most` of them, the shallowest first, then by path) }. `dir` (posix, "" the root): only the gaps at
 * or below that folder, or above it (a folder above it not read: none of it read). Pure; one pass, the first `most` kept as it goes (a
 * read cut in a folder of 100,000 folders leaves about as many gaps: no sort of them all for each level the column reads).
 */
export function coverageOf(gaps, { dir = "", most = GAPS_SAID } = {}) {
  const before = (a, b) => a.depth - b.depth || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const reasons = {};
  const first = [];
  let count = 0;
  for (const { path: at, reason } of gaps ?? []) {
    if (dir && at && at !== dir && !at.startsWith(`${dir}/`) && !dir.startsWith(`${at}/`)) continue;
    count++;
    reasons[reason] = (reasons[reason] ?? 0) + 1;
    const gap = { path: at, reason, depth: depthOf(at) };
    if (first.length >= most && before(gap, first[first.length - 1]) >= 0) continue;
    let place = first.length;
    while (place > 0 && before(gap, first[place - 1]) < 0) place--;
    first.splice(place, 0, gap);
    if (first.length > most) first.pop();
  }
  if (!count) return { state: "complete" };
  return { state: "partial", cut: Boolean(reasons.budget), count, reasons, gaps: first.map(({ path: at, reason }) => ({ path: at, reason })) };
}

/** How many gaps of one kind gapsListed names at most. */
export const GAPS_LISTED = 200;
/**
 * The folders not read, to list by their paths (the card at the sidebar's notice and in 添加文件夹…: docs/folders.md "What a read did not
 * reach"): { denied: { count, gaps }, other: { count, gaps } }, a kind (tree-rows.mjs gapKind) with none left out, `gaps` the first
 * `most` of it as coverageOf orders them. "budget" is none of them, as the sidebar says none; nor is a root not read, said as such.
 */
export function gapsListed(gaps, most = GAPS_LISTED) {
  const listed = {};
  for (const kind of ["denied", "other"]) {
    const said = coverageOf((gaps ?? []).filter((gap) => gap.path && gapKind(gap.reason) === kind), { most });
    if (said.count) listed[kind] = { count: said.count, gaps: said.gaps };
  }
  return listed;
}

/**
 * Read folder `root`'s documents (above): { docs: Map of relative path (posix) to its format's id, folders: the
 * folders holding a document (posix, relative), gitignored: how many files and folders a .gitignore passed
 * over, obsidian: whether it has an .obsidian folder (an Obsidian vault), cut: whether it stopped at `limit`
 * folders (MOST_FOLDERS; or at DEEPEST levels), partial: the folders (posix, relative; "" the root) it did not read whole: one that did not read (its root not
 * there: a drive away, a folder it may not read), and those it did not reach for the cut, so that a document under them it
 * does not list may be there all the same (the FileRegistry gives none of theirs up), gaps: the same folders, each with why
 * ([{ path, reason }], by path: "budget" past the limit, else gapReason's, "cancelled" for "" of a read stopped; coverageOf says
 * them), complete: none such, workspaces: the folders
 * below the root passed over whole as Gallery workspaces (posix, relative: a gallery.json in them, by its name alone), extra: how many
 * names it passed that 全部文件 lists all the same (a link, a name the rules pass over, a file of no format it scans, a workspace's
 * folder: 1.3 of the 0.5.2 file tree, docs/folders.md "Other files"), dirs: the folders below the root it read (posix, relative; the
 * runtime tells which of them the column lists not, an empty one or one of other files alone), custom: a Map of the files of the folder's
 * own formats (relative path to the format's id: readLevel's, 0.5.2's 添加新格式) }. `dir`: a folder in it to read alone (posix, relative), its parents' .gitignore files read first;
 * `rules`: rulesOf's, shared with whoever reads it again. Reads only. ③ of the file tree's plan: read by a discovery of its own
 * (./folder-discover.mjs, no gate: READS_AT_ONCE levels at once), the root, then its first-level folders in turn, each breadth first,
 * so that past `limit` it is the deepest folders of the largest branches that are not read (before ③ a walk depth first: one folder of
 * 20,000 folders read first left every folder after it unread). `docs`, `dirs` and `workspaces` are in the order a walk depth first
 * lists them (each level as the system lists it: readLevel's `order`), as before ③, so that what a command prints is as it was;
 * a folder that did not read is a gap alone (before ③ among `dirs` too). The server's turn given back as it reads (a level of thousands of names taken in 500 at a time: readLevel); `signal`
 * (an AbortSignal: the runtime closed) stops it between two levels, answering `cancelled` (and "" among `partial`: nothing of it to be
 * given up). A folder that fails with a passing error (EBUSY) is not waited for: a gap ("io"), as before. `gate` (the server's,
 * ./folder-discover.mjs createReadGate; `key` the folder's in it): its levels read through it as the background's (a runtime's batch that
 * reads a folder come or renamed again: 0.5.2's Linux watching), none by default (a command's). `before(dir)`: told each level as it is
 * about to be read (the runtime's watcher watches it first: ./folder-watch.mjs addDirs), `tell(dir, level)` each as it was (readLevel's
 * answer: quick open's names, ./folder-names.mjs). `above(dir)`: the names of a folder above `dir`, for whoever has them already (a batch's
 * levels, ./folder-news.mjs: many folders come in one).
 */
export async function scanFolder(root, { settings = {}, rules = rulesOf(root, settings), dir = "", limit = MOST_FOLDERS, signal = null, gate = null, key = root, before = null, tell = null, above: namesOf = null } = {}) {
  // The .gitignore files of the folders above `dir`, which say what below them counts.
  const above = dir ? dir.split("/") : [];
  for (let at = 0; at < above.length; at++) {
    const parent = above.slice(0, at).join("/");
    const names = await (namesOf ? namesOf(parent) : fs.readdir(path.join(root, ...above.slice(0, at))).catch(() => []));
    await rules.load(parent, names);
  }
  const levels = new Map();
  const read = (at, options) => {
    before?.(at);
    return readLevel(root, at, rules, { ...options, order: true }).then(({ others, passed, ...level }) => {
      levels.set(at, level);
      tell?.(at, { ...level, others, passed });
      return level;
    });
  };
  // What it found, given out by the discovery a few hundred levels at a time as they are read (all of 100,000 at once: a quarter of a second in one turn).
  const found = { files: [], dirs: [], workspaces: [], custom: [], extra: 0, gitignored: 0 };
  const gather = () => {
    const some = discovery.drain();
    for (const kind of ["files", "dirs", "workspaces", "custom"]) for (const each of some[kind]) found[kind].push(each);
    found.extra += some.extra;
    found.gitignored += some.gitignored;
  };
  const discovery = createDiscovery({ root, rules, read, gate, key, budget: limit, start: dir, signal, onLevel: () => { if (discovery.heldCount() >= LEVEL_YIELD) gather(); } });
  await discovery.settled();
  gather();
  const left = discovery.unresolvedMap();
  discovery.close();
  const cancelled = Boolean(signal?.aborted);
  const { docs, dirs, workspaces } = await depthFirst(dir, levels, found);
  const gaps = [];
  for (const [at, reason] of left) if (!cancelled || reason !== "pending") gaps.push({ path: at, reason: reason === "pending" ? "budget" : reason });
  gaps.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (cancelled) gaps.push({ path: "", reason: "cancelled" });
  const partial = gaps.map((gap) => gap.path);
  const obsidian = await fs.stat(path.join(root, ".obsidian")).then((stat) => stat.isDirectory(), () => false);
  return withFolders({ docs, workspaces, gitignored: found.gitignored, obsidian, cut: gaps.some((gap) => gap.reason === "budget"), partial, gaps, complete: partial.length === 0, extra: found.extra, dirs, custom: new Map(found.custom), ...(cancelled ? { cancelled } : {}) });
}

// `read` (scanFolder's answer) with its `folders`, made as they are asked for: a folder of 100,000 folders' take a while, and few ask.
// (Here, not in scanFolder: a function made there would keep every level it read for as long as its answer is kept.)
function withFolders(read) {
  let folders = null;
  return Object.defineProperty(read, "folders", { enumerable: true, configurable: true, get: () => (folders ??= foldersHolding([...read.docs].map(([relative, format]) => listedPath(relative, format)))) });
}

// What a discovery found (`found`: its drain()), in the order a walk depth first from `start` lists it, each level (`levels`: the
// folder's readLevel answer, with its `order`) as the system listed it: { docs: Map, dirs: [], workspaces: [] }. A stack, not a
// recursion (a folder of thousands of levels deep); the server's turn given every few thousand of them.
async function depthFirst(start, levels, found) {
  const files = new Map(found.files);
  const drained = new Set(found.dirs);
  const kept = new Set(found.workspaces);
  const docs = new Map();
  const dirs = [];
  const workspaces = [];
  const stack = [];
  const enter = (at) => {
    const level = levels.get(at);
    if (!level || level.cancelled || level.error) return;
    if (level.workspace) {
      if (kept.has(at)) workspaces.push(at);
      return;
    }
    if (level.legacy) {
      for (const [relative] of level.files) if (files.has(relative)) docs.set(relative, files.get(relative));
      return;
    }
    if (at && drained.has(at)) dirs.push(at);
    stack.push({ order: level.order ?? [], next: 0 });
  };
  enter(start);
  let walked = 0;
  while (stack.length) {
    if (++walked % (LEVEL_YIELD * 10) === 0) await new Promise((resolve) => setImmediate(resolve));
    const top = stack[stack.length - 1];
    if (top.next >= top.order.length) {
      stack.pop();
      continue;
    }
    const child = top.order[top.next++];
    if (files.has(child)) docs.set(child, files.get(child));
    else enter(child);
  }
  // Whatever the walk did not come to (none: each level it found is below another it found), after it.
  for (const [relative, format] of files) if (!docs.has(relative)) docs.set(relative, format);
  const listed = new Set(dirs);
  for (const at of found.dirs) if (!listed.has(at)) dirs.push(at);
  const named = new Set(workspaces);
  for (const at of found.workspaces) if (!named.has(at)) workspaces.push(at);
  return { docs, dirs, workspaces };
}

/** The folders (posix, relative) holding the documents `paths`, every one up to the root's children ("" is never among them). */
export function foldersHolding(paths) {
  const folders = new Set();
  for (const relative of paths) {
    const fresh = []; // the nearest first; one in already has those above it in
    for (let at = relative.lastIndexOf("/"); at >= 0; at = relative.lastIndexOf("/", at - 1)) {
      const folder = relative.slice(0, at);
      if (folders.has(folder)) break;
      fresh.push(folder);
      if (!at) break;
    }
    while (fresh.length) folders.add(fresh.pop());
  }
  return folders;
}

/**
 * What 添加本地文件夹… says of folder `root` before it is added (the card's preview): { documents: how many
 * documents (Markdown and, from stage P5, plain .html, from stage P7 CSV and JSONL, from 2b old Gallery documents), html: how
 * many of them are .html, data: how many are tables (DATA_FORMATS: CSV, JSONL, an Excel workbook), legacy: how many are old Gallery documents (doc.html and doc.json
 * in a folder, the .html one: an Agent migrates them), media (0.5.5; only where there are some): { image, pdf, audio, video }, how many of
 * each the column lists besides (attachmentsApart's left out, by the vault's place for them), folders: in how many folders those documents
 * are, or where there are none these (the root counted when it holds one), gitignored,
 * obsidian, cut, workspaces: how many folders below it are old Gallery workspaces,
 * passed over whole (an Agent migrates them too: stage 3c's card says so) }. Of each file its name alone (and its folder's entries' kinds), never its content: a file a
 * cloud drive keeps online only is never fetched for it (stage 3c; an
 * .html is a page here whatever it holds, the Gallery documents among them told only as one is opened). The .gitignore files
 * alone are read, as the column reads them, for what it lists, a vault's app.json (where its attachments go), and of a folder holding an old document's pair of names its
 * .html's first 64 KB, read on where they say nothing yet (MF-16d: ./legacy-source.mjs, a placeholder never read). `heads` (gallery folder add's, 5a-D): each .html's first 8 KB
 * read too, as the column reads them (./html-detect.mjs hintedFormats: a placeholder never read, HINTS_MOST of them at most),
 * `gallery` then how many of the .html are Gallery documents, no one opened yet among them (the card says its count by names).
 * `text`: how many are plain text files (MF-1: .txt and .log, JSON, YAML). No file of a folder's own formats is counted (0.5.2, 添加新格式: a
 * folder not yet added has none; what one adds is in its settings.json, which the preview never reads). The formats
 * the settings hide (`hidden`: 显示哪些格式) are counted as none, as the column lists none of them (a hidden .html a Gallery document by
 * its first 8 KB, with `heads`, counted).
 * `coverage` (①, coverageOf's): what of it the count did not read (the card says it under the count, not in its tip alone).
 *
 * A count is given PREVIEW_MOST ms (`most`) and no longer, and no time once nobody waits for it (`signal`: the card's request
 * gone): { counted: false } then, at once, and nothing else said of the folder (添加文件夹… adds it all the same). The read
 * stops between its folders and between two batches of names (createDiscovery's `signal`, readDirents'); what the system is
 * still answering ends on its own and is not asked again.
 */
export async function previewFolder(root, settings = { exclude: [], gitignore: true }, { heads = false, signal = null, most = PREVIEW_MOST } = {}) {
  const late = AbortSignal.timeout(most);
  const stop = signal ? AbortSignal.any([signal, late]) : late;
  const none = { counted: false };
  if (stop.aborted) return none;
  let gaveUp;
  const over = new Promise((resolve) => stop.addEventListener("abort", (gaveUp = () => resolve(none)), { once: true }));
  const counting = countFolder(root, settings, heads, stop).then((count) => count ?? none, (error) => {
    if (stop.aborted) return none;
    throw error;
  });
  try {
    return await Promise.race([counting, over]);
  } finally {
    stop.removeEventListener("abort", gaveUp);
  }
}

// previewFolder's count, whole; null where `signal` stopped it.
async function countFolder(root, settings, heads, signal) {
  const { docs: found, custom, gitignored, cut, workspaces, gaps, cancelled } = await scanFolder(root, { settings, signal });
  if (cancelled) return null;
  // An Obsidian vault's folder (the vault, or since K2 a folder of one added alone: vaultOf).
  const { vault, app } = await readVaultApp(root);
  const obsidian = Boolean(vault);
  const hinted = heads ? await hintedFormats(root, found, { signal }) : null;
  if (signal.aborted) return null;
  const hidden = new Set(settings.hidden ?? []);
  const docs = new Map([...found].filter(([relative, format]) => !hidden.has(hinted?.get(relative) ?? format)));
  const apart = attachmentsApart(settings.attachments ?? (vault ? vaultPlace(app.attachmentFolderPath, vault.inner) : ""));
  const seen = [...custom].filter(([relative, format]) => isPreview(format) && !hidden.has(format) && !apart(relative));
  const media = {};
  for (const [, format] of seen) media[format] = (media[format] ?? 0) + 1;
  const parents = new Set((docs.size ? [...docs] : seen).map(([relative, format]) => listedPath(relative, format)).map((relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "")));
  const html = [...docs.values()].filter((format) => format === "web-html").length;
  const data = [...docs.values()].filter((format) => DATA_FORMATS.has(format)).length;
  const text = [...docs.values()].filter((format) => TEXT_FORMATS.has(format)).length;
  const legacy = [...docs.values()].filter((format) => format === "gallery-legacy").length;
  const gallery = heads ? { gallery: [...docs.keys()].filter((relative) => hinted.get(relative) === "gallery-html").length } : {};
  return { documents: docs.size, html, ...gallery, data, text, legacy, ...(seen.length ? { media } : {}), folders: parents.size, gitignored, obsidian, cut, coverage: coverageOf(gaps), ...(gaps.length ? { unread: gapsListed(gaps) } : {}), workspaces: workspaces.length };
}
/** Whether path `relative` (posix) is in an attachments' folder (assets/, any case, on any level): the column draws none of it. */
export const inAttachments = (relative) => String(relative).split("/").slice(0, -1).some((part) => part.toLowerCase() === "assets");
/**
 * Which of a folder's pictures, PDFs, sounds and videos are a document's attachments, not files a person put there to find again (0.5.5; docs/folders.md
 * "Which formats show"): the column lists none of them. (relative path, posix) -> boolean: one in a folder `assets`, `<a note>.assets` (Typora's) or
 * `<a page>_files` (a web page a browser saved), on any level; one in the folder `place` names (the settings' `attachments`, else the
 * vault's attachmentFolderPath, as Obsidian writes it: "附件" from the root, "./附件" beside whichever note). A place that is the root or
 * the note's own folder tells nothing apart. Case never told.
 */
export function attachmentsApart(place) {
  const written = typeof place === "string" ? place.trim() : "";
  const named = written.toLowerCase().split(/[\\/]+/).filter((part) => part && part !== "." && part !== "..").join("/");
  const beside = written.startsWith(".");
  return (relative) => {
    const end = relative.lastIndexOf("/");
    if (end < 0) return false;
    const folder = `/${relative.slice(0, end).toLowerCase()}/`;
    if (/(?:\/|\.)assets\/|_files\//.test(folder)) return true;
    return named !== "" && (beside ? folder.includes(`/${named}/`) : folder.startsWith(`/${named}/`));
  };
}
const PREVIEW_IDS = new Set(PREVIEWS.map((row) => row.id));
/** Whether `format` (rules.customOf's) is a kind Gallery only looks at, none of the folder's own. */
export const isPreview = (format) => PREVIEW_IDS.has(format);
/** The plain text formats a scan lists (the registry's rows of planner "text" it makes records of: MF-1; no code file), as a count tells them apart. */
export const TEXT_FORMATS = new Set(FORMATS.filter((row) => row.planner === "text" && row.register === "scan").map((row) => row.id));
/** The tables a scan lists (CSV, JSONL, Excel workbooks), as a count tells them apart. */
export const DATA_FORMATS = new Set(FORMATS.filter((row) => row.group === "data" && row.register === "scan").map((row) => row.id));

/** How many folders above a folder its Obsidian vault is looked for (vaultOf): eight, the folder itself first. */
export const VAULT_UP = 8;

const isFolder = (target) => fs.stat(target).then((stat) => stat.isDirectory(), () => false);

/**
 * The Obsidian vault folder `root` is in (K2 of the Obsidian alignment, 2026-12-16: a folder of a vault added alone is still
 * the vault's, as Obsidian has it): the nearest folder holding an .obsidian folder (a file of that name is none), `root`
 * itself first, then the folders above it, VAULT_UP of them at most and never past the drive's root, by the path as given (no
 * link worked out). { dir (absolute), up (how many folders above `root`: 0 for `root` itself), inner (`root`'s path in the
 * vault, posix: "" for the vault itself) }, or null for none. Reads nothing but whether each of those `.obsidian` is a folder.
 */
export async function vaultOf(root) {
  const own = path.resolve(root);
  let dir = own;
  for (let up = 0; up <= VAULT_UP; up++) {
    if (await isFolder(path.join(dir, ".obsidian"))) return { dir, up, inner: path.relative(dir, own).split(path.sep).join("/") };
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

/**
 * What the .obsidian/app.json of the vault folder `root` is in (vaultOf) says: { vault (vaultOf's, or null), app (its JSON
 * object, as written; null for no vault, {} for one with none, or one too large, out of the vault, unreadable or no
 * object: Obsidian's defaults), problem (readFolderConfig's: null, or why it counted for nothing: "large", "outside",
 * "unreadable"), file (where it is from `root`, posix: ".obsidian/app.json", "../../.obsidian/app.json" for a vault two
 * folders up) }. A vault at `root` reads it as the folder's own configuration (readFolderConfig: its real path in the
 * folder's real root, the very file). A vault above reads nothing outside `root` but its .obsidian folder, itself no link
 * (a link there counts as out of the vault: "outside"), and the app.json right in it (readFolderConfig with that folder its
 * root: the very file, no link out of it).
 */
export async function readVaultApp(root) {
  const vault = await vaultOf(root);
  if (!vault) return { vault: null, app: null, problem: null, file: null };
  const file = `${"../".repeat(vault.up)}.obsidian/app.json`;
  let read;
  if (!vault.up) read = await readFolderConfig(vault.dir, ".obsidian/app.json");
  else {
    const own = await fs.lstat(path.join(vault.dir, ".obsidian")).catch(() => null);
    read = !own ? { text: null, problem: "missing" } : own.isSymbolicLink() || !own.isDirectory() ? { text: null, problem: "outside" } : await readFolderConfig(path.join(vault.dir, ".obsidian"), "app.json");
  }
  let app = {};
  try {
    const value = read.text === null ? null : JSON.parse(read.text);
    if (value && typeof value === "object" && !Array.isArray(value)) app = value;
  } catch {}
  return { vault, app, problem: read.problem === "missing" ? null : read.problem ?? null, file };
}

/**
 * A place of a vault's settings (app.json's attachmentFolderPath: "/" its root, "./…" from a note's folder, anything else a
 * folder from its root) as folder `inner` of the vault (vaultOf's `inner`: "" the vault itself) has it: as written for
 * the vault itself and for one from a note's folder; else from the folder's root, "/" for the folder's root itself and
 * for a place outside the folder (the vault's root among them: a folder added alone keeps its pictures in it, its links
 * and attachments read in it alone). Upper and lower case alike on Windows and macOS.
 */
export function vaultPlace(written, inner, platform = process.platform) {
  const value = typeof written === "string" ? written.trim() : "";
  if (!inner || value === "." || value.startsWith("./")) return written;
  const parts = [];
  for (const part of value.split(/[\\/]+/)) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return "/";
      parts.pop();
    } else parts.push(part);
  }
  const key = (text) => (platform === "win32" || platform === "darwin" ? text.toLowerCase() : text);
  const own = inner.split("/");
  const below = parts.length > own.length && own.every((part, at) => key(part) === key(parts[at]));
  return below ? parts.slice(own.length).join("/") : "/";
}

/**
 * The Markdown dialect of folder `root` (3.4 of the plan), worked out from what is in it: an Obsidian vault (an
 * .obsidian folder: at `root`, or since K2 of the Obsidian alignment in a folder above it, vaultOf) has wikilinks ([[链接]],
 * ![[嵌入]]), and its soft line breaks shown as line breaks unless its .obsidian/app.json says strictLineBreaks: true;
 * `attachments`, its attachmentFolderPath ("./x" from a note's folder, else from the root: vaultPlace's, a vault above's
 * read into the folder), where an embed's picture is looked for after its own folder and the root; `vault`, for a vault
 * above `root`, the way up to it ("../..": the machine's settings.json alone keeps it). Reads only (readVaultApp's): {
 * obsidian, wikilinks, breaks, attachments?, vault? }.
 */
export async function detectDialect(root) {
  const { vault, app } = await readVaultApp(root);
  if (!vault) return { obsidian: false, wikilinks: false, breaks: false };
  const place = vaultPlace(app.attachmentFolderPath, vault.inner);
  const attachments = typeof place === "string" && place.trim() && place.trim() !== "/" ? place.trim() : null;
  return { obsidian: true, wikilinks: true, breaks: app.strictLineBreaks !== true, ...(attachments ? { attachments } : {}), ...(vault.up ? { vault: Array(vault.up).fill("..").join("/") } : {}) };
}

/** How many folders a walk for names reads at once (namedIn). */
const NAMED_AT_ONCE = 8;

// The files of folder `root` called as `names` say (a Set, lower case), `most` of each at most: a Map of each name found to its
// paths. One walk for them all, breadth first, NAMED_AT_ONCE folders read at once, over once every name has its `most`.
async function namedIn(root, names, { settings = {}, rules = rulesOf(root, settings), limit = MOST_FOLDERS, most = 2 } = {}) {
  const found = new Map();
  let full = 0;
  const queue = [""];
  const entriesOf = (relative) => fs.readdir(path.join(root, ...relative.split("/").filter(Boolean)), { withFileTypes: true }).catch(() => []);
  for (let at = 0; at < queue.length && at < limit && full < names.size; ) {
    const some = queue.slice(at, Math.min(limit, at + NAMED_AT_ONCE));
    at += some.length;
    const read = await Promise.all(some.map(entriesOf));
    for (const [each, relative] of some.entries()) {
      if (relative && read[each].some((entry) => entry.name.toLowerCase() === "gallery.json")) continue;
      await rules.load(relative, read[each].map((entry) => entry.name));
      for (const entry of read[each]) {
        const folder = entry.isDirectory();
        const name = folder ? null : entry.name.toLowerCase();
        if (entry.isSymbolicLink() || (!folder && !names.has(name))) continue;
        const child = relative ? `${relative}/${entry.name}` : entry.name;
        if (rules.check(child, folder)) continue;
        if (folder) {
          if (!tooDeep(child)) queue.push(child);
        } else if (entry.isFile() && (found.get(name)?.length ?? 0) < most) {
          if (!found.has(name)) found.set(name, []);
          found.get(name).push(child);
          if (found.get(name).length === most) full++;
        }
      }
    }
  }
  rules.rest?.();
  return found;
}
/**
 * The files of folder `root` called `name` (upper and lower case alike), where a column would look (the same
 * rules: no dot names, no build folders, no .gitignore'd paths, no links, no workspace inside), at most `most` of
 * them, the nearest to the root first, every folder looked through (as far as a read goes: MOST_FOLDERS, DEEPEST):
 * [relative path (posix)]. An embed's picture written by its name alone (Obsidian's ![[图.png]]) is found so. Reads only.
 */
export async function filesNamed(root, name, options = {}) {
  const wanted = String(name).toLowerCase();
  return (await namedIn(root, new Set([wanted]), options)).get(wanted) ?? [];
}
/**
 * The same for somebody who asks for many (the runtime: each picture and link of a page by its name alone): find(name). One walk at a
 * time: the names asked while one is on its way are looked for together by the next, so that a page of a hundred such names goes through
 * a folder of 100,000 folders twice, not a hundred times. `now()`: { settings, rules } as they are when a walk begins.
 */
export function createNameFinder(root, now) {
  let next = null; // the walk to come: { names, answer }
  let last = Promise.resolve();
  return (name) => {
    const wanted = String(name).toLowerCase();
    if (!next) {
      const names = new Set();
      const answer = last.then(() => {
        next = null;
        return namedIn(root, names, now());
      });
      next = { names, answer };
      last = answer.catch(() => {});
    }
    next.names.add(wanted);
    return next.answer.then((found) => found.get(wanted) ?? []);
  };
}
