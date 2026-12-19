import fs from "node:fs/promises";
import path from "node:path";
import ignore from "ignore";
import { FORMATS, formatOf } from "../formats/registry.mjs";
import { LEGACY_PAIRS } from "../core/documents/legacy.mjs";
import { hintedFormats } from "./html-detect.mjs";
import { legacySourceIn } from "./legacy-source.mjs";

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
/** The most folders a scan reads: a folder bigger than this is read that far (`cut`). */
export const SCAN_FOLDERS = 20_000;
/** C1: a folder's read gives the server its turn after this many ms of reading (between two folders). */
export const SCAN_SLICE = 40;

/** The old Gallery document's pairs of names (src/core/documents/legacy.mjs, src/formats/registry.mjs gallery-legacy). */
export { LEGACY_PAIRS };
/** The path a column lists a document at (`relative`, its record's): an old Gallery document's its folder, any other its own. */
export const listedPath = (relative, format) => (format === "gallery-legacy" && relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : relative);

/** Whether name `name` is passed over by itself (a dot name, SKIPPED). */
export const skippedName = (name) => name.startsWith(".") || SKIPPED.has(name.toLowerCase());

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

const posix = (relative) => relative.split(path.sep).join("/");

/** The most bytes a folder's own configuration file (a .gitignore, an Obsidian vault's .obsidian/app.json) is read to. */
export const CONFIG_MOST = 1024 * 1024;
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
    if (ours.dev !== theirs.dev || ours.ino !== theirs.ino) return { text: null, problem: "outside" };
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
 * watcher's news before anything is looked up: passed over when either would be).
 */
export function rulesOf(root, settings = {}) {
  const ignores = new Map(); // a folder (posix, relative; "" the root) -> the rules of its .gitignore
  const unread = new Map(); // a folder (posix, relative) -> why its .gitignore was not read ("large", "outside", "unreadable")
  const excluded = ignore().add(settings.exclude ?? []);
  const useGitignore = settings.gitignore !== false;
  const decide = (relative, directory) => {
    if (relative.split("/").some((part) => skippedName(part))) return "name";
    const asked = directory === null ? [relative, `${relative}/`] : [directory ? `${relative}/` : relative];
    if (asked.some((each) => excluded.ignores(each))) return "exclude";
    if (!useGitignore) return null;
    // The deepest .gitignore that says something of it decides (a parent folder ignored ignores it whatever).
    const parts = relative.split("/");
    let verdict = null;
    for (let at = 0; at < parts.length; at++) {
      const base = parts.slice(0, at).join("/");
      const rules = ignores.get(base);
      if (!rules) continue;
      const rest = parts.slice(at).join("/");
      for (const each of directory === null ? [rest, `${rest}/`] : [directory ? `${rest}/` : rest]) {
        const result = rules.test(each);
        if (result.ignored) verdict = "gitignore";
        else if (result.unignored) verdict = null;
      }
    }
    return verdict;
  };
  return {
    async load(dir, names = null) {
      if (!useGitignore) return;
      if (names && !names.includes(".gitignore")) {
        ignores.delete(dir);
        unread.delete(dir);
        return;
      }
      const { text, problem } = await readFolderConfig(root, dir ? `${dir}/.gitignore` : ".gitignore");
      if (problem && problem !== "missing") unread.set(dir, problem);
      else unread.delete(dir);
      if (text === null) ignores.delete(dir);
      else ignores.set(dir, ignore().add(text));
    },
    check: (relative, directory = null) => decide(posix(relative), directory),
    forget(dir) {
      for (const key of [...ignores.keys()]) if (key === dir || key.startsWith(`${dir}/`)) ignores.delete(key);
      for (const key of [...unread.keys()]) if (key === dir || key.startsWith(`${dir}/`)) unread.delete(key);
    },
    problems: () => [...unread].sort(([a], [b]) => a.localeCompare(b)).map(([dir, problem]) => ({ file: dir ? `${dir}/.gitignore` : ".gitignore", problem })),
  };
}

/**
 * Read folder `root`'s documents (above): { docs: Map of relative path (posix) to its format's id, folders: the
 * folders holding a document (posix, relative), gitignored: how many files and folders a .gitignore passed
 * over, obsidian: whether it has an .obsidian folder (an Obsidian vault), cut: whether it stopped at `limit`
 * folders, partial: the folders (posix, relative; "" the root) it did not read whole: one that did not read (its root not
 * there: a drive away, a folder it may not read), and those it did not reach for the cut, so that a document under them it
 * does not list may be there all the same (the FileRegistry gives none of theirs up), complete: none such, workspaces: the folders
 * below the root passed over whole as Gallery workspaces (posix, relative: a gallery.json in them, by its name alone) }. `dir`: a folder in it to read alone (posix, relative), its parents' .gitignore files read first;
 * `rules`: rulesOf's, shared with whoever reads it again. Reads only. C1 (docs/folders.md "Scanning"): the server's turn given back
 * every SCAN_SLICE ms of reading (another request answered between two folders); `signal` (an AbortSignal: the runtime closed)
 * stops it between two folders, answering `cancelled` (and "" among `partial`: nothing of it to be given up).
 */
export async function scanFolder(root, { settings = {}, rules = rulesOf(root, settings), dir = "", limit = SCAN_FOLDERS, signal = null } = {}) {
  const docs = new Map();
  let slice = Date.now();
  let cancelled = false;
  const workspaces = [];
  let gitignored = 0;
  let read = 0;
  let cut = false;
  const partial = [];
  // The .gitignore files of the folders above `dir`, which say what below them counts.
  const above = dir ? dir.split("/") : [];
  for (let at = 0; at < above.length; at++) {
    const parent = above.slice(0, at).join("/");
    const names = await fs.readdir(path.join(root, ...above.slice(0, at))).catch(() => []);
    await rules.load(parent, names);
  }
  const walk = async (relative) => {
    if (cancelled || signal?.aborted) {
      cancelled = true;
      return;
    }
    if (Date.now() - slice > SCAN_SLICE) {
      await new Promise((resolve) => setImmediate(resolve));
      slice = Date.now();
    }
    if (read >= limit) {
      cut = true;
      partial.push(relative);
      return;
    }
    read++;
    const entries = await fs.readdir(path.join(root, ...relative.split("/").filter(Boolean)), { withFileTypes: true }).catch(() => {
      partial.push(relative);
      return [];
    });
    const names = entries.map((entry) => entry.name);
    // A Gallery workspace below the root: its documents are its own column's.
    if (relative && names.some((name) => name.toLowerCase() === "gallery.json")) {
      workspaces.push(relative);
      return;
    }
    // An old Gallery document below the root (its doc.html and doc.json, its .html one: ./legacy-source.mjs): one document,
    // nothing in it listed apart.
    const legacy = relative ? await legacySourceIn(path.join(root, ...relative.split("/")), entries.filter((entry) => entry.isFile()).map((entry) => entry.name)) : null;
    if (legacy) {
      docs.set(`${relative}/${legacy}`, "gallery-legacy");
      return;
    }
    await rules.load(relative, names);
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const folder = entry.isDirectory();
      if (!folder && !entry.isFile()) continue;
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      const why = rules.check(child, folder);
      if (why) {
        if (why === "gitignore") gitignored++;
        continue;
      }
      if (folder) await walk(child);
      else {
        const format = formatOf(entry.name);
        if (format && format.register === "scan" && !skippedFile(child)) docs.set(child, format.id);
      }
    }
  };
  await walk(dir);
  if (cancelled) partial.push("");
  const obsidian = await fs.stat(path.join(root, ".obsidian")).then((stat) => stat.isDirectory(), () => false);
  return { docs, folders: foldersHolding([...docs].map(([relative, format]) => listedPath(relative, format))), workspaces, gitignored, obsidian, cut, partial, complete: partial.length === 0, ...(cancelled ? { cancelled } : {}) };
}

/** The folders (posix, relative) holding the documents `paths`, every one up to the root's children ("" is never among them). */
export function foldersHolding(paths) {
  const folders = new Set();
  for (const relative of paths) {
    const parts = relative.split("/");
    for (let at = 1; at < parts.length; at++) folders.add(parts.slice(0, at).join("/"));
  }
  return folders;
}

/**
 * What 添加本地文件夹… says of folder `root` before it is added (the card's preview): { documents: how many
 * documents (Markdown and, from stage P5, plain .html, from stage P7 CSV and JSONL, from 2b old Gallery documents), html: how
 * many of them are .html, data: how many are CSV or JSONL, legacy: how many are old Gallery documents (doc.html and doc.json
 * in a folder, the .html one: an Agent migrates them), folders: in how many folders (the root counted when it holds one), gitignored,
 * obsidian, cut, workspaces: how many folders below it are old Gallery workspaces,
 * passed over whole (an Agent migrates them too: stage 3c's card says so) }. Of each file its name alone (and its folder's entries' kinds), never its content: a file a
 * cloud drive keeps online only is never fetched for it (stage 3c; an
 * .html is a page here whatever it holds, the Gallery documents among them told only as one is opened). The .gitignore files
 * alone are read, as the column reads them, for what it lists, and of a folder holding an old document's pair of names its
 * .html's first 64 KB, read on where they say nothing yet (MF-16d: ./legacy-source.mjs, a placeholder never read). `heads` (gallery folder add's, 5a-D): each .html's first 8 KB
 * read too, as the column reads them (./html-detect.mjs hintedFormats: a placeholder never read, HINTS_MOST of them at most),
 * `gallery` then how many of the .html are Gallery documents, no one opened yet among them (the card says its count by names).
 * `text`: how many are plain text files (MF-1: .txt and .log, JSON, YAML). The formats the settings hide (`hidden`: 显示哪些格式)
 * are counted as none, as the column lists none of them (a hidden .html a Gallery document by its first 8 KB, with `heads`, counted).
 */
export async function previewFolder(root, settings = { exclude: [], gitignore: true }, { heads = false } = {}) {
  const { docs: found, gitignored, cut, workspaces } = await scanFolder(root, { settings });
  // An Obsidian vault's folder (the vault, or since K2 a folder of one added alone: vaultOf).
  const obsidian = Boolean(await vaultOf(root));
  const hinted = heads ? await hintedFormats(root, found) : null;
  const hidden = new Set(settings.hidden ?? []);
  const docs = new Map([...found].filter(([relative, format]) => !hidden.has(hinted?.get(relative) ?? format)));
  const parents = new Set([...docs].map(([relative, format]) => listedPath(relative, format)).map((relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "")));
  const html = [...docs.values()].filter((format) => format === "web-html").length;
  const data = [...docs.values()].filter((format) => format === "csv" || format === "jsonl").length;
  const text = [...docs.values()].filter((format) => TEXT_FORMATS.has(format)).length;
  const legacy = [...docs.values()].filter((format) => format === "gallery-legacy").length;
  const gallery = heads ? { gallery: [...docs.keys()].filter((relative) => hinted.get(relative) === "gallery-html").length } : {};
  return { documents: docs.size, html, ...gallery, data, text, legacy, folders: parents.size, gitignored, obsidian, cut, workspaces: workspaces.length };
}
/** The plain text formats a scan lists (the registry's rows of planner "text" it makes records of: MF-1; no code file), as a count tells them apart. */
export const TEXT_FORMATS = new Set(FORMATS.filter((row) => row.planner === "text" && row.register === "scan").map((row) => row.id));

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

/**
 * The files of folder `root` called `name` (upper and lower case alike), where a column would look (the same
 * rules: no dot names, no build folders, no .gitignore'd paths, no links, no workspace inside), at most `most` of
 * them, read at most `limit` folders: [relative path (posix)]. An embed's picture written by its name alone
 * (Obsidian's ![[图.png]]) is found so. Reads only.
 */
export async function filesNamed(root, name, { settings = {}, rules = rulesOf(root, settings), limit = SCAN_FOLDERS, most = 2 } = {}) {
  const wanted = String(name).toLowerCase();
  const found = [];
  let read = 0;
  const queue = [""];
  while (queue.length && found.length < most && read < limit) {
    const relative = queue.shift();
    read++;
    const entries = await fs.readdir(path.join(root, ...relative.split("/").filter(Boolean)), { withFileTypes: true }).catch(() => []);
    const names = entries.map((entry) => entry.name);
    if (relative && names.some((each) => each.toLowerCase() === "gallery.json")) continue;
    await rules.load(relative, names);
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      const folder = entry.isDirectory();
      if (rules.check(child, folder)) continue;
      if (folder) queue.push(child);
      else if (entry.isFile() && entry.name.toLowerCase() === wanted) found.push(child);
    }
  }
  return found;
}
