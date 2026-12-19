import { formatById } from "./format-rows.mjs";

// Subpages (docs/folders.md "Subpages"; the user's of 2026-12-17: gallery文档还是要支持像之前一样放置子页面的……要不要搞一个和父页面
// 一样名称的文件夹): a page's subpages are the files of the folder beside it named as the page is without its extension (方案.html and
// 方案/, 笔记.md and 笔记/). The one rule that tells such a pair, which the folder's runtime (its tree; the lifecycle's rename, move and
// delete of a page with its folder), the commands, the migration and the import all go by:
//   - a page is a Gallery document or a Markdown file (PAGE_FORMATS): a plain page, a data file, a text, a workbook, an old Gallery
//     document never has subpages (a static site's about.html beside its about/, a data file beside a folder of its data);
//   - the folder's name is the page's name without its extension as the disk compares names (subpageKey: no case on Windows and
//     macOS, NFC everywhere): Plan.md and plan/ are a pair there;
//   - one page of that name alone (方案.md and 方案.html both, or a .md and a .markdown: neither has the folder, which stays a folder);
//   - no folder of these: an attachments' (assets/, and where the folder's settings or an Obsidian vault put pictures), one the
//     column passes over (a dot name, node_modules and the rest of the scan's SKIPPED, a .gitignore's, the settings' exclusions:
//     the caller's `passed`), a link or a junction, one holding a version store's folder in its first level (.git, .hg, .svn: a
//     project of its own), one holding a gallery.json there (an old workspace), an old Gallery document's (doc.html and doc.json:
//     the caller says it, `legacy`), a name no folder may have (folderNameRefusal);
//   - nothing of this is kept: a pair is worked out each time a level is listed, from what is there.
// Pure: what is on the disk (a folder's first names, whether it is a link, whether the registry lists it as an old document) is
// the caller's to read, the platform the caller's; no Node, so the workbench may import it too.

/** The formats a page with subpages is of: a Gallery document, Markdown. */
export const PAGE_FORMATS = Object.freeze(["gallery-html", "markdown"]);
/** The names in a folder's first level that make it a project of its own, never a page's (folder-scan.mjs VERSION_STORES: tests/unit/subpages.mjs holds them alike). */
export const PROJECT_NAMES = Object.freeze([".git", ".hg", ".svn"]);
/** The name in a folder's first level that makes it an old Gallery workspace (the scan passes such a folder over whole). */
export const WORKSPACE_NAME = "gallery.json";
/** The attachments' folder beside each page (core/resources.mjs UPLOAD_FOLDER), whose pictures the column never lists. */
export const ATTACHMENTS_NAME = "assets";
/** At most this many bytes of UTF-8 in a folder's name (as a file's name: server/document-lifecycle.mjs nameRefusal). */
export const FOLDER_NAME_BYTES = 240;

const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f]/;
const encoder = new TextEncoder();
const PAGE_EXTENSIONS = new Map(PAGE_FORMATS.map((id) => [id, formatById(id)?.match.extensions ?? []]));
const herePlatform = () => globalThis.process?.platform ?? "linux";
const joined = (dir, name) => (dir ? `${dir}/${name}` : name);

/** Whether format `format` (a format id: a row's `format`, as its column shows it) is a page's that may have subpages. */
export const isPageFormat = (format) => PAGE_FORMATS.includes(format);

/** A name (or a path) as the disk of `platform` compares it: NFC, and no case on Windows and macOS (src/migrations/names.mjs nameKey's rule). */
export const subpageKey = (name, platform = herePlatform()) => {
  const plain = String(name ?? "").normalize("NFC");
  return platform === "win32" || platform === "darwin" ? plain.toLowerCase().normalize("NFC") : plain;
};

/**
 * The name page `name` (a file's name) of format `format` gives its subpages' folder: its name without its extension (one of its
 * format's, any case: 方案.html → 方案, 笔记.MD → 笔记), or null: no page's format, no such extension, nothing before it.
 */
export function pageStem(name, format) {
  const extensions = PAGE_EXTENSIONS.get(format);
  if (!extensions) return null;
  const written = String(name ?? "");
  const lower = written.toLowerCase();
  const extension = extensions.find((each) => lower.endsWith(each) && lower.length > each.length);
  return extension ? written.slice(0, -extension.length) : null;
}

/**
 * Why `stem` cannot name a page's subpages' folder in folder `dir` ("" the root), or null when it can: "empty", "illegal" (\ / : *
 * ? " < > | or a control character), "dot" (a dot first: the column lists no such folder), "end" (a dot or a blank last: Windows
 * drops it), "reserved" (CON, PRN, AUX, NUL, COM1–9, LPT1–9, with an extension or not), "long" (past FOLDER_NAME_BYTES), "assets"
 * (the attachments' folder, any case), "passed" (`passed(<its path>)` true: the column passes it over, the scan's SKIPPED, a
 * .gitignore, the settings' exclusions). A page whose name gives such a stem has no subpages (none paired, none made).
 */
export function folderNameRefusal(stem, { dir = "", passed = () => false } = {}) {
  const name = String(stem ?? "");
  if (!name) return "empty";
  if (ILLEGAL.test(name)) return "illegal";
  if (name.startsWith(".")) return "dot";
  if (/[.\s]$/.test(name)) return "end";
  if (RESERVED.test(name)) return "reserved";
  if (encoder.encode(name).length > FOLDER_NAME_BYTES) return "long";
  if (name.toLowerCase() === ATTACHMENTS_NAME) return "assets";
  if (passed(joined(dir, name))) return "passed";
  return null;
}

/**
 * Why a folder whose facts are `facts` (what the caller read of it: { link, names (its first level's), legacy (an old Gallery
 * document by the registry: doc.html and doc.json there), unread (its names could not be read) }, null when nothing is there) is
 * no page's subpages' folder, or null: "missing", "link", "unread", "legacy", "project" (a .git, .hg or .svn in it: PROJECT_NAMES,
 * any case), "workspace" (a gallery.json in it).
 */
export function folderFactsRefusal(facts) {
  if (!facts) return "missing";
  if (facts.link) return "link";
  if (facts.unread) return "unread";
  if (facts.legacy) return "legacy";
  const names = (facts.names ?? []).map((name) => String(name).toLowerCase());
  if (names.some((name) => PROJECT_NAMES.includes(name))) return "project";
  if (names.includes(WORKSPACE_NAME)) return "workspace";
  return null;
}

/**
 * The pairs of one level by the names alone: [{ doc, folder }], each `doc` of `documents` ({ name, format, … }: the level's rows) and
 * `folder` of `folders` ({ name, path, … }) as given. `dir`: the level's path ("" the root); `platform`: the disk's; `attachments`:
 * the paths (posix, of the root) of the attachments' folders for a page of this level (where the settings or the vault put its
 * pictures); `passed(path)`: whether the column passes a folder's path over; `on`: the folder's 同名文件夹作为子页面 (its settings'
 * `subpages`), none when false. What the disk says of each (folderFactsRefusal) is pairLevel's.
 */
export function pairCandidates({ dir = "", folders = [], documents = [], platform = herePlatform(), attachments = [], passed = () => false, on = true } = {}) {
  if (!on) return [];
  const key = (name) => subpageKey(name, platform);
  const pages = new Map(); // a stem's key -> the pages of it
  for (const doc of documents) {
    const stem = pageStem(doc.name, doc.format);
    if (stem === null) continue;
    pages.set(key(stem), [...(pages.get(key(stem)) ?? []), doc]);
  }
  const attached = new Set(attachments.filter((each) => typeof each === "string").map(key));
  const out = [];
  for (const folder of folders) {
    const same = pages.get(key(folder.name));
    if (same?.length !== 1) continue;
    if (folderNameRefusal(folder.name, { dir, passed }) || attached.has(key(folder.path ?? joined(dir, folder.name)))) continue;
    out.push({ doc: same[0], folder });
  }
  return out;
}

/**
 * The pairs of one level (pairCandidates' arguments), those whose folder's facts (`facts(path)`: folderFactsRefusal's, read by the
 * caller for pairCandidates' folders alone) refuse none; with no `facts`, by the names alone.
 */
export function pairLevel({ facts = null, ...level } = {}) {
  const candidates = pairCandidates(level);
  return facts ? candidates.filter(({ folder }) => !folderFactsRefusal(facts(folder.path ?? joined(level.dir ?? "", folder.name)))) : candidates;
}
