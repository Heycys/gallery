import { realpathSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { FORMATS, extensionsOf, formatById, formatOf } from "../formats/registry.mjs";
import { lineOf as lineAt, lineRange, lineStarts, mergedLines } from "../formats/markdown/lines.mjs";
import { placeholderStat } from "../server/folder-backlinks.mjs";
import { formatOfFile } from "../server/html-detect.mjs";
import { oldLayoutSource } from "./arguments.mjs";
import { lightFilesOf } from "../server/folder-light.mjs";
import { SKIPPED, detectDialect, rulesOf, scanFolder } from "../server/folder-scan.mjs";
import { ListingMap } from "../server/folder-tree-index.mjs";
import { fileLanguage, htmlLang } from "../shared/file-language.mjs";
import { createDocumentStates, SHADOW_IDS_FILE } from "../server/document-states.mjs";
import { contentEvidence, evidenceAt, sharedFileRegistry } from "../server/file-registry.mjs";
import { reachedPlainly } from "../server/document-writes.mjs";
import { migrateAlone } from "../server/state-migration.mjs";
import { mountFile, takeLooseIn } from "../server/file-mount.mjs";
import { looseStateDirectory } from "../server/loose-files.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { FOLDER_READ_LIMIT, GALLERY_READ_LIMIT, dialectOf, folderEntry, folderKey, folderRoot, folderSettings, folderStateDirectory, foldersEnabled, readFolders, rootReplaced } from "../shared/folders.mjs";
import { UNSAID, lookAt, saysGone } from "../shared/there.mjs";
import { namedPlace } from "../shared/page-address.mjs";
import { pageId, pageLink } from "../shared/page-links.mjs";
import { PROJECT_ID, bareFolderId, folderProjectId, isFolderId } from "../shared/project-id.mjs";
import { readAnnouncement } from "../shared/preview-server.mjs";
import { localPath, projectOfPath } from "../shared/workspace-address.mjs";

// What the gallery commands share of a local folder's Markdown document (stage P4a, docs/folders.md "The commands"):
// gallery read, status, history, check and list take a .md by
// its path (absolute, or from the folder the command runs in) or by its address in the workbench (~fp-<id>/<link>, a
// whole address of one), as an Agent is handed one. A document is found as the folder's runtime knows it: the registry
// (shared/folders.mjs), the FileRegistry (src/server/file-registry.mjs: its file id; a file the registry has no record of
// yet is taken in as the runtime takes it, the folder read and reconciled, so that a file moved while no server ran is
// followed and a new one is given its id once), whether the folder's column lists it (the same rules: folder-scan.mjs
// rulesOf), the folder's dialect (detected as the runtime detects it, unless its settings keep one). Its view is the
// format's (src/formats/markdown/), with the shadow ids its page has (editor/formats.mjs markdownFormat over the ids the
// DocumentStateStore keeps, documents/<file id>/ids/, read only: no shadow id is written), so that a block the page names
// (gallery status) is found in the file by the view's map: its unit's range, as the file's lines. Needs no server; writes
// nothing of the user's (the registry's records are Gallery's own, written under its lock as the server writes them). While
// a server runs, a command reads the registry alone (no reconcile: the server's watcher takes the folder in, and only it knows
// the moves Gallery is making itself); a file it has not taken in yet has no file id for the command.

/**
 * What the commands call a plain text file of format `format` (MF-1: text, json, yaml, and a code file, the registry's rows of
 * planner "text": shown as their text, no review; MF-3, MF-7, MF-8: edited, their versions kept): 文本文件, JSON 文件, YAML 文件,
 * LaTeX 源文件, 代码文件; null for a format of another kind. Written to follow 是 ("是 JSON 文件": a Latin word keeps its spaces, as " Markdown 文件" in notes.mjs does), so the
 * JSON, YAML and LaTeX ones start with a space.
 */
export const textKind = (format) => (formatById(format)?.planner === "text" ? ({ json: " JSON 文件", yaml: " YAML 文件", latex: " LaTeX 源文件", code: "代码文件" })[format] ?? "文本文件" : null);
/** Whether a plain text file of format `format` edits on its page (its row's textEdit: MF-3 a .txt or .log, MF-7 a .json): its versions kept, listed and restored. */
export const textEdits = (format) => Boolean(textKind(format)) && formatById(format)?.textEdit === true;

/** A file name Gallery reads as Markdown (registry.mjs: .md, .markdown, any case). */
export const isMarkdownName = (name) => formatOf(String(name ?? "").replace(/^["']|["']$/g, ""))?.id === "markdown";
/**
 * A file name Gallery shows as a plain text file (registry.mjs, the rows of planner "text": .txt, .log, .json, .yaml, .yml, any
 * case). The commands that take one by its path ask for it (namesFile's and fileNamed's `text`: read, check, history; MF-16a, D17).
 */
export const isTextName = (name) => formatOf(String(name ?? "").trim().replace(/^["']|["']$/g, ""))?.planner === "text";
const ADDRESS = new RegExp(`^(?:.*/)?#?~(${PROJECT_ID})/(.+)$`);
const HASH = new RegExp(`^#~(${PROJECT_ID})/(.+)$`);

/**
 * Whether a word of a command line names a local folder's Markdown document (no file read): a .md path, or an address
 * of a local folder's (~fp-…/). gallery.mjs asks it before it makes a workspace a command does not need.
 */
export const namesMarkdown = (word) => isMarkdownName(word) || /~fp-[a-z2-7]{26}\//.test(String(word ?? ""));

/** What the commands say of a folder whose root is another folder now than the one added (src/shared/folders.mjs rootReplaced). */
export const REPLACED_SAID = (root) => `${root} 现在是另一个文件夹了，不是当初添加的那个：在侧边栏那一栏里选「接回」或「重新添加」。`;

/** What the commands say while local folders are off (the release, until stage P4b takes the switch away). */
export const FOLDERS_OFF = "本地文件夹关着（设了 GALLERY_FOLDERS=0），去掉这个环境变量才能用";

// A local folder's address: { id, rest } (rest: what shared/page-address.mjs namedPlace reads), or null.
function folderAddress(written) {
  if (/^https?:/i.test(written)) {
    try {
      const url = new URL(written);
      if (!["127.0.0.1", "localhost"].includes(url.hostname)) return null;
      const project = projectOfPath(url.pathname);
      if (project && isFolderId(project)) return { id: project, rest: `${url.origin}${localPath(url.pathname)}${url.hash}` };
      const hash = HASH.exec(decodeURIComponent(url.hash));
      return hash && isFolderId(hash[1]) ? { id: hash[1], rest: hash[2] } : null;
    } catch {
      return null;
    }
  }
  const bare = ADDRESS.exec(written);
  return bare && isFolderId(bare[1]) ? { id: bare[1], rest: bare[2] } : null;
}

const real = (target) => {
  try {
    return realpathSync.native(target);
  } catch {
    return path.resolve(target);
  }
};
const within = (inner, outer) => {
  const [a, b] = [folderKey(inner), folderKey(outer)];
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
};
const posix = (relative) => relative.split(path.sep).join("/");

// A command's warnings (the one-time move's): on stderr, the answer on stdout left as it is.
const quietly = { info() {}, warn: (line) => console.error(line), notice: (line) => console.error(`提示：${line}`) };
// Whether a server runs for this data folder now (its announcement, its process running): asked once a command.
let served = null;
const serverRuns = () => (served ??= readAnnouncement().then(Boolean, () => false));

/** The documents the FileRegistry knows of folder `id` (its project id) there now: a Map of file id to { path, format, born }. */
export async function knownDocs(id) {
  await migrateAlone({ logger: quietly });
  const docs = new Map();
  for (const record of sharedFileRegistry().records(bareFolderId(id))) {
    if (record.state === "present" && !record.trashed) docs.set(record.fileId, { path: record.relativePath, format: record.format ?? "markdown", born: record.created });
  }
  return docs;
}

/**
 * The documents of folder `id` at `root` as its runtime knows them once it reads the folder: the folder read (`present`:
 * scanFolder's docs, else read now) and taken in by the FileRegistry as the runtime takes it (reconcile: a file moved told by
 * its evidence, a new one given its file id, one gone kept "missing"; in a folder of very many files its JSON, YAML and text files none before they
 * are used: ../server/folder-light.mjs). A Map as knownDocs'. `known`: not needed (kept for the
 * callers that hand knownDocs' answer).
 */
export async function scannedDocs(id, root, known = null, present = null, partial = []) {
  const began = Date.now();
  void known;
  if ((await serverRuns()) || rootReplaced(folderEntry(id))) return knownDocs(id);
  if (!present) {
    const read = await scanFolder(root, { settings: folderSettings(id) });
    present = read.docs;
    partial = read.partial;
  }
  const file = (relative) => path.join(root, ...relative.split("/"));
  // A Gallery document Gallery found so (made, or opened: its record's format) stays one: a listing tells an .html by its name
  // alone (a plain page), never by what it holds (3d: a command's listing never undoes what an opening found).
  const records = sharedFileRegistry();
  // A file of it opened by itself before it was added: its loose record taken in first (its id and history kept), as the
  // server takes it, never a second record made by the reconcile (the 3d review's mid 2).
  await takeLooseIn({ id: bareFolderId(id), root }, { files: records, states: createDocumentStates() }).catch(() => {});
  present = new Map([...present].map(([relative, format]) => [relative, format === "web-html" && records.at(bareFolderId(id), relative)?.format === "gallery-html" ? "gallery-html" : format]));
  // A3 (docs/folders.md "Opened by path"): the files opened by their path where the scan does not reach (explicit records: a
  // .agent/plan.md opened in Gallery), each there still as a plain file (a file, no link on its way: reachedPlainly) taken in
  // beside what the scan lists, as the folder's runtime takes them (its explicitPresent): a read of the whole folder with no
  // server (gallery list) never makes them missing (the review of A3). One gone is gone as any (missing, told by its inode).
  const light = lightFilesOf(records, bareFolderId(id));
  await light.ended(present.size, !partial.length);
  const listing = new ListingMap();
  // One the disk does not say of now (`unsaid`: src/shared/there.mjs) stays as it is.
  const explicit = new Set();
  const unsaid = new Set();
  for (const record of records.records(bareFolderId(id))) {
    if (record.state !== "present" || record.trashed || !record.explicit || present.has(record.relativePath)) continue;
    const target = file(record.relativePath);
    const stat = await lookAt(target);
    const plain = stat === UNSAID ? UNSAID : Boolean(stat?.isFile()) && (await reachedPlainly(root, target, { unsaid: UNSAID }).catch(() => UNSAID));
    if (plain === UNSAID) unsaid.add(record.relativePath);
    if (plain !== true) continue;
    present.set(record.relativePath, record.format ?? "markdown");
    explicit.add(record.relativePath);
  }
  await listing.replaceAll(present);
  const { present: listed, ...parted } = light.part(listing);
  const done = await records.reconcile(bareFolderId(id), listed, {
    full: true, partial, explicit, unsaid, ...parted,
    statOf: (relative) => evidenceAt(file(relative), { unsaid: UNSAID }),
    readOf: async (relative) => {
      const stat = await lookAt(file(relative), { follow: true });
      if (stat === UNSAID) return UNSAID;
      // (One only in the cloud: never downloaded for it. A Gallery document as large as its page reads one: who it is stands in it.)
      if (!stat || placeholderStat(stat) || stat.size > (/\.html?$/i.test(relative) ? GALLERY_READ_LIMIT : FOLDER_READ_LIMIT)) return null;
      const bytes = await fs.readFile(file(relative)).catch((error) => (saysGone(error) ? null : UNSAID));
      return bytes && bytes !== UNSAID ? contentEvidence(bytes, relative) : bytes;
    },
  });
  if (!done.skipped) await light.saw(began, true).catch(() => {});
  return knownDocs(id);
}

/**
 * Why the column of folder `root` (its settings `settings`) does not list document `relative` (posix): "name" (a dot
 * name, node_modules, a build folder on its way), "exclude" (the folder's settings), "gitignore", "workspace" (a
 * folder on its way holds a gallery.json); null when it lists it. The rules of folder-scan.mjs, the .gitignore files
 * of the folders on its way read.
 */
export async function passedOver(root, relative, settings) {
  return (await passedPart(root, relative, settings))?.why ?? null;
}

/**
 * passedOver's answer with the part of `relative` that decides it (5a-S: what gallery new and gallery import say when they refuse
 * a place): { why, at (posix, relative: the folder on its way, or the file itself), folder (whether `at` is a folder) }, or null.
 * The folders on its way first, the nearest the root deciding; then the file.
 */
export async function passedPart(root, relative, settings) {
  const rules = rulesOf(root, settings);
  const parts = relative.split("/");
  for (let at = 0; at < parts.length; at++) {
    const names = await fs.readdir(path.join(root, ...parts.slice(0, at))).catch(() => []);
    if (at > 0 && names.some((name) => name.toLowerCase() === "gallery.json")) return { why: "workspace", at: parts.slice(0, at).join("/"), folder: true };
    await rules.load(parts.slice(0, at).join("/"), names);
  }
  for (let at = 1; at < parts.length; at++) {
    const why = rules.check(parts.slice(0, at).join("/"), true);
    if (why) return { why, at: parts.slice(0, at).join("/"), folder: true };
  }
  const why = rules.check(relative, false);
  return why ? { why, at: relative, folder: false } : null;
}

/**
 * Which folder (or file) of folder `root` passedPart's `part` is, and why the column passes over it, in words: as gallery open
 * says a file the column does not list (不在侧栏列出的范围里). gallery new and gallery import refusing a place add what that means
 * and where to go instead (5a-S).
 */
export function passedPlace(root, { why, at, folder }) {
  const name = at.slice(at.lastIndexOf("/") + 1);
  const reason = why === "name"
    ? (name.startsWith(".") ? `以点开头的${folder ? "文件夹" : "文件"} Gallery 不看` : `${name} 是构建输出、依赖一类的文件夹，Gallery 不看这类文件夹：${[...SKIPPED].join("、")}`)
    : why === "gitignore" ? ".gitignore 里写了它；文件夹设置里关掉「按 .gitignore 跳过」才列出"
      : why === "exclude" ? "文件夹设置排除了它"
        : why === "workspace" ? "它是旧版 Gallery 的工作区，里面有 gallery.json，迁移以前不列出里面的文件"
          : why;
  return `${path.join(root, ...at.split("/"))} 不在侧栏列出的范围里（${reason}）`;
}

/**
 * What a command that would make a file at `relative` (posix) of registered folder `folder` ({ id, root }) says when its column
 * does not list that place (5a-S: gallery new, gallery import), or null: passedPlace's words, then `after(instead)`. `instead`:
 * { folder (absolute: the one holding the folder passed over), file (the same name in it) }, or null when the file itself is
 * passed over. `file`: false, the folders on its way alone are asked (gallery import with no name: its files named later).
 */
export async function leftOutLine(folder, relative, after, { file = true } = {}) {
  const part = await passedPart(folder.root, relative, folderSettings(folder.id));
  if (!part || (!file && !part.folder)) return null;
  const above = path.join(folder.root, ...part.at.split("/").slice(0, -1));
  return `${passedPlace(folder.root, part)}：${after(part.folder ? { folder: above, file: path.join(above, relative.slice(relative.lastIndexOf("/") + 1)) } : null)}`;
}

/** The Markdown dialect of folder `root` (`settings` its settings, or null): what its runtime reads its documents with. */
export async function dialectFor(root, settings = null) {
  if (settings?.dialect?.detected === false) return settings.dialect;
  return dialectOf({ ...(await detectDialect(root)), detected: true });
}

// The folder a .md outside every local folder is read from (its links' "/…", Obsidian's vault): the nearest folder up
// holding .obsidian or .git, else its own (a file called .obsidian a mark too, as before K2: where its links are read
// from stays as it was; the vault is told by its dialect alone, dialectFor: folder-scan.mjs vaultOf, an .obsidian folder).
// Any number of folders up: the vault found is the root itself, nothing above it read (a local folder's vault above it,
// looked for VAULT_UP folders up, is read from outside the folder: detectDialect). Its dialect is that folder's
// (dialectFor), a vault above it found too (a repository in a vault).
async function baseOf(file) {
  for (let folder = path.dirname(file); ; folder = path.dirname(folder)) {
    for (const mark of [".obsidian", ".git"]) if (await fs.stat(path.join(folder, mark)).then(() => true, () => false)) return folder;
    if (path.dirname(folder) === folder) return path.dirname(file);
  }
}

/**
 * A document of folder `id` (its project id) at `root`, its path `relative` (posix): { file, root, id, relative, name, docId
 * (its file id, the FileRegistry's: given now, the folder read and reconciled, when it has none yet; null for one its
 * column does not list that was never opened by its path), passed (passedOver's: also of one opened by its path, A3, whose
 * record is "explicit": read, check and history say the column does not list it, and use its record), settings, dialect, state
 * (the folder's data folder), states (the DocumentStateStore, where what is kept of it is) }.
 */
export async function folderDocument(id, root, relative, { docs = null } = {}) {
  void docs;
  const settings = folderSettings(id);
  const registry = sharedFileRegistry();
  const file = path.join(root, ...relative.split("/"));
  let record = registry.at(bareFolderId(id), relative);
  // A3: a file opened by its path where the column does not list it (an explicit record: .agent/plan.md opened in Gallery) is
  // still one the column passes over: its record used (its history, its id), its `passed` said. One never opened so has no
  // record, and none is made here (read, check and history make no record; gallery open does, through the server's locate).
  const passed = record && !record.explicit ? null : await passedOver(root, relative, settings);
  let docId = record?.fileId ?? null;
  let mount = null;
  // One the registry has no record of yet (an Agent's file just written): that one file taken in (3d: the light mount,
  // src/server/file-mount.mjs mountFile: registered now where no server runs, asked of the running server where one does),
  // never a read of the whole folder.
  if (!record && !passed) {
    mount = await mountFile(file).catch(() => null);
    if (mount && !mount.refused) {
      docId = mount.fileId;
      record = registry.at(bareFolderId(id), relative);
    } else mount = null;
  }
  return {
    file, root, id, relative: record ? record.relativePath : relative, name: path.posix.basename(relative),
    docId, passed, settings, dialect: await dialectFor(root, settings), state: folderStateDirectory(id), states: createDocumentStates(),
    format: record?.format ?? null, scope: docId ? "folder" : null, project: id, mount,
  };
}

// What a command says of a file of bytes (an Excel workbook, by its path or its folder's address) that is none of those it takes (fileNamed):
// Its cells are changed on the page and by gallery cells; no versions are kept of it, it has no 批注, no export; read, check, open and
// status take it too (X5: ./sheet-docs.mjs).
const BYTES_SAID = (file) => `${file} 是 Excel 工作簿：不支持这条命令（没有历史版本、批注、导出）。认它的命令是 read、check、open（--cell 表名!B12）、status 和改格子的 cells。`;
/**
 * What `name` (a word of a command line) names of the local folders' Markdown: null when it names none of them (no .md,
 * no address of a folder's: the command reads it as it reads a document of its workspace); { refused } (what to say,
 * after 问题：) when it names one that is not there; else the document (folderDocument's), with `block` (an address's)
 * and, for a .md in no local folder, `root` and `id` null, `base` the folder its links are read from.
 */
export async function markdownNamed(name, { cwd = process.cwd(), loose = false } = {}) {
  const written = String(name ?? "").trim().replace(/^["'](.*)["']$/, "$1");
  if (!folderAddress(written) && !isMarkdownName(written)) return null;
  return fileNamed(name, { cwd, loose });
}

/**
 * Whether a word of a command line names a file of a format Gallery shows (3d; no file read but a doc.html's or report.html's
 * folder listed and, beside a doc.json or report.json, its first 64 KB, read on where they say nothing yet): a .md, an .html (./gallery-file.mjs isHtmlWord's rule: a page's address is a workspace's
 * page, an old document's source, ./arguments.mjs oldLayoutSource, is none: it is migrated first), a .csv, .tsv, .jsonl or
 * .ndjson, a plain text file (.txt, .log, .json, .yaml, .yml: isTextName), or an address of a local folder's (~fp-…/). Every
 * command that names a file there takes a text file's path too (MF-16c; MF-16a gave read, check and history it): open shows it,
 * set gives it an icon, and the others say what such a file has none of (批注, a review, an export). An Excel workbook (.xlsx, .xlsm:
 * bytes, never text) is a file word too: a command that takes none says so (fileNamed). `creating`: gallery new's
 * first word, a file to be: never a text file's nor a workbook's here (MF-1's second review: gallery new x.json must never go the way of a
 * Gallery document; ./new.mjs asks isTextName and isBytesName for those).
 */
export const namesFile = (word, { creating = false } = {}) => {
  if (typeof word !== "string" || /^--?/.test(word)) return false;
  if (namesMarkdown(word) || DATA_NAME.test(word.trim())) return true;
  if (!creating && (isTextName(word) || isBytesName(word))) return true;
  return htmlWord(word, creating);
};
// A file of bytes' name (an Excel workbook's: a row of `binary`), a quote after it or not.
export const isBytesName = (word) => formatOf(word.trim().replace(/^["']|["']$/g, ""))?.binary === true;
// A table's or records' name: an extension of a row of planner "data" (.csv, .tsv, .jsonl, .ndjson), a quote after it or not.
const DATA_NAME = new RegExp(`(?:${extensionsOf(FORMATS.filter((row) => row.planner === "data")).map((extension) => extension.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})["']?$`, "i");
// An .html's word: any but a page's whole address (http://…, an old workspace's /generated/<slug>.html) and an old document's
// source (./arguments.mjs oldLayoutSource: doc.html with doc.json beside it, its .html one, or in an old workspace; MF-16c,
// MF-16d: a doc.html or report.html anywhere else is a plain page, its name nothing to go by).
const htmlWord = (word, creating) => {
  const bare = word.trim().replace(/^["']|["']$/g, "");
  if (!/\.html?$/i.test(bare) || /^(?:[a-z][a-z0-9+.-]*:\/\/|\/generated\/)/i.test(bare)) return false;
  return creating || !oldLayoutSource(bare);
};

// The format of the file at `file` (3d): the one rule the light mount and the folder runtime go by (src/server/html-detect.mjs
// formatOfFile: its name's, an .html's by what it holds), null for a file of none.
export { formatOfFile };

/**
 * What `name` (a word of a command line) names of the files Gallery shows (every command that takes a document takes its path):
 * null when it names none (no file of a format Gallery shows, no
 * address of a local folder's: the command reads it as a document of its workspace); { refused } (what to say after 问题：)
 * when it names one that is not there; else the document, as folderDocument has it, with
 *   - `format` (formatOfFile's: markdown, gallery-html, web-html, csv, jsonl),
 *   - `scope` "folder" (a registered folder's), "loose" (a file opened by itself, registered in the FileRegistry's loose shard),
 *     or null (in no folder, and not opened by itself: read and checked as it is, nothing kept of it),
 *   - `project` the project id whose runtime answers its edit routes (fp-<folder id>, fp-<its file id> for a loose one), or null,
 *   - `mount` (mountFile's, when this command took it in: its runtime() the one a command with no server asks).
 * A file of a folder that has no record yet is taken in now (the light mount: registered where no server runs, asked of the
 * server where one runs), never the whole folder read. A file in no folder is opened by itself (registered in the loose shard,
 * as gallery open does) only when `loose` (the commands that keep something of it: history, revert, notes, set, open); a read or
 * a check of it registers nothing. For a file in no folder, `root` and `id` stay null (what the Markdown commands read as "in no
 * folder") and `base` is the folder its links are read from. A plain text file's path (.txt, .log, .json, .yaml, .yml) is found
 * as any other file's (MF-16a for read, check and history; MF-16c for every command: namesFile).
 */
/**
 * A file opened by itself as its address names it (`address`: folderAddress's): its own project id and its file id again, the
 * second alone or with what may follow a document's name (a block, a view), ~fp-<file id>/<the same file id>. { file } (its
 * absolute path) where the loose shard has its record, not in the trash and its file there; { refused } where its record says
 * it is gone; null where the address is not one (two ids that differ, a link: a folder's address).
 */
async function looseAddressed(address) {
  const fileId = bareFolderId(address.id);
  if (/^([a-z2-7]{26})(?:[/?].*)?$/s.exec(address.rest)?.[1] !== fileId) return null;
  const record = sharedFileRegistry().get(fileId);
  if (!record || record.folderId !== null) return null;
  if (record.trashed || record.state !== "present") return { refused: `单独打开的文件 ${address.id} 已经不在了（移到了回收站，或者文件被删除、移走了）。` };
  if (!(await fs.stat(record.relativePath).then((stat) => stat.isFile(), () => false))) return { refused: `没有这个文件：${record.relativePath}` };
  return { file: record.relativePath };
}

export async function fileNamed(name, { cwd = process.cwd(), loose = false, bytes = false } = {}) {
  const written = String(name ?? "").trim().replace(/^["'](.*)["']$/, "$1");
  const address = folderAddress(written);
  if (!address && !namesFile(written)) return null;
  const enabled = foldersEnabled();
  if (!enabled && (address || isMarkdownName(written))) return { refused: `${FOLDERS_OFF}（${written}）。` };
  if (address) {
    const root = folderRoot(address.id);
    if (!root) {
      // A file opened by itself named by its address (0.5.2: ~fp-<its file id>/<its file id>, the ref an extension's resolve gives it):
      // the file its record of the loose shard says, named by its path from here on.
      const loose = await looseAddressed(address);
      if (loose?.file) return fileNamed(loose.file, { cwd, loose: false, bytes });
      if (loose?.refused) return loose;
      return { refused: `本机没有添加编号是 ${address.id} 的本地文件夹（gallery folder list 列出添加了哪些）。` };
    }
    if (rootReplaced(folderEntry(address.id))) return { refused: REPLACED_SAID(root) };
    let docs = await knownDocs(address.id);
    const linksOf = () => new Map([...docs.keys()].map((docId) => [docId, pageLink({ slug: docId })]));
    let place = namedPlace(address.rest, linksOf());
    if (!place) {
      // One the registry has no record of yet: the folder read and taken in, as its runtime takes it (reconcile).
      docs = await scannedDocs(address.id, root, docs);
      place = namedPlace(address.rest, linksOf());
    }
    if (!place) return { refused: `本地文件夹 ${root} 里没有 ${address.rest} 这篇（gallery list --folder ${address.id} 列出它的文档）。` };
    // Two documents whose page ids are alike (eight characters of a hash of their file ids): said, never the first taken.
    const alike = address.rest.includes(place.slug) ? [place.slug] : [...docs.keys()].filter((docId) => pageId(docId) === pageId(place.slug));
    if (alike.length > 1) return { refused: `本地文件夹 ${root} 里有 ${alike.length} 篇的地址都是 ${address.rest}（${alike.map((docId) => docs.get(docId).path).join("、")}），用文件的路径来指定。` };
    const doc = await folderDocument(address.id, root, docs.get(place.slug).path, { docs });
    const format = doc.format ?? (await formatOfFile(doc.file));
    // A file of bytes (an Excel workbook: its row's binary): no command reads it as text, keeps it or writes it (docs/folders.md
    // "Excel workbooks"); the ones that read it say `bytes` (read, check, open, status: ./sheet-docs.mjs).
    if (formatById(format)?.binary && !bytes) return { refused: BYTES_SAID(doc.file) };
    return { ...doc, format, block: place.block };
  }
  const file = path.resolve(cwd, written);
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) return { refused: stat ? `${file} 不是文件。` : `没有这个文件：${file}` };
  const truly = real(file);
  const format = await formatOfFile(truly);
  if (formatById(format)?.binary && !bytes) return { refused: BYTES_SAID(file) };
  if (enabled) {
    await migrateAlone({ logger: quietly });
    for (const entry of readFolders().folders) {
      const root = real(entry.root);
      if (!within(truly, root) || folderKey(truly) === folderKey(root)) continue;
      if (rootReplaced(entry)) return { refused: REPLACED_SAID(entry.root) };
      const doc = await folderDocument(folderProjectId(entry.id), entry.root, posix(path.relative(root, truly)));
      // An .html read whole here is said for sure (verdict): its record told so where no server runs (as an opening tells it,
      // the folder runtime's detectOpened), so that its runtime (the light mount's) takes it as what it is.
      if (doc.docId && (format === "gallery-html" || format === "web-html") && doc.format !== format && !doc.mount?.served) {
        if (!(await serverRuns())) await sharedFileRegistry().update(doc.docId, { format }).catch(() => {});
        // A server runs: its record is its own to correct (an Agent's file its watcher took in by its name, a plain page, before
        // anything opened it: the 3d review's mid 3). Asked to say it for sure (its locate: detectOpened), so that what its
        // routes go by (set, revert, notes) is what the file holds.
        else await mountFile(truly).catch(() => null);
      }
      return { ...doc, format, block: null };
    }
  }
  // In no folder: a file opened by itself where it is one already (its record of the loose shard), or opened now (`loose`).
  const base = await baseOf(file);
  const none = { file, root: null, id: null, relative: path.basename(file), name: path.basename(file), docId: null, passed: null, settings: null, dialect: await dialectFor(base), state: null, states: null, base, block: null, format, scope: null, project: null, mount: null };
  if (!enabled) return none;
  let record = sharedFileRegistry().at(null, truly);
  if (record && record.folderId !== null) record = null;
  let mount = null;
  if (!record && loose) {
    mount = await mountFile(truly).catch(() => null);
    if (!mount || mount.refused) return mount?.refused === "path" ? none : mount?.refused ? { refused: mount.message ?? `${truly} 没能单独打开（${mount.refused}）` } : none;
  }
  const fileId = record?.fileId ?? mount?.fileId ?? null;
  if (!fileId) return none;
  return { ...none, docId: fileId, scope: "loose", project: folderProjectId(fileId), state: looseStateDirectory(dataDirectory(), fileId), states: createDocumentStates(), mount };
}

/**
 * Document `doc`'s file as its page reads it: { text (its BOM kept), bytes, stat, problem (null, "large": over 2 MB, the
 * size Gallery edits; "encoding": not strictly UTF-8, then `text` read loosely), eol ("\n", "\r\n", "\r" or "mixed"),
 * bom }, or null when it cannot be read. Its size is asked first: past `limit` bytes it is not read at all, { stat, problem:
 * "large", skipped: true } (MF-1's review: a plain text file of 1 GB is never read whole by gallery read).
 */
export async function readMarkdown(file, { limit = Infinity, large = FOLDER_READ_LIMIT } = {}) {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat) return null;
  if (stat.size > limit) return { stat, problem: "large", skipped: true };
  const bytes = await fs.readFile(file).catch(() => null);
  if (!bytes) return null;
  let text;
  // Past `large` (FOLDER_READ_LIMIT; a plain text file's, the size it edits up to: src/shared/text-tiers.mjs) said "large", read all the same.
  let problem = stat.size > large ? "large" : null;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
    problem = "encoding";
  }
  const md = text.replace(/^﻿/, "");
  const endings = new Set(md.match(/\r\n|\n|\r/g) ?? []);
  return { text, md, bytes, stat, problem, bom: md.length !== text.length, eol: endings.size > 1 ? "mixed" : [...endings][0] ?? "\n" };
}

/** A line ending as said: LF, CRLF, CR, 混合. */
export const endingSaid = (eol) => ({ "\n": "LF", "\r\n": "CRLF", "\r": "CR", mixed: "混着几种" })[eol] ?? "LF";

/**
 * The lines of `md` (a .md's text, no BOM): { count (a last empty line after the final line ending not counted, as an
 * editor numbers them), lineOf(offset) (1-based), text(line), rangeOf(start, end) ({ line, endLine }: the lines a range
 * stands on, its end exclusive) }. A line ends at CRLF, LF or CR.
 */
export function linesOf(md) {
  // The lines as src/formats/markdown/lines.mjs counts them (CommonMark's endings), which the source view's places are too.
  const starts = lineStarts(md);
  const count = starts.length > 1 && starts.at(-1) === md.length ? starts.length - 1 : starts.length;
  const lineOf = (offset) => lineAt(starts, offset);
  const text = (line) => (line < 1 || line > starts.length ? "" : md.slice(starts[line - 1], line < starts.length ? starts[line] : md.length).replace(/(?:\r\n|\n|\r)$/, ""));
  return { count, lineOf, text, rangeOf: (start, end) => lineRange(starts, start, end) };
}

/** Line ranges merged where they touch or overlap: [{ line, endLine }], in order. */
export const mergedRanges = mergedLines;

/** A range as a place of the file: wiki/a.md:12, wiki/a.md:12-15. */
export const placeSaid = (relative, { line, endLine }) => `${relative}:${line}${endLine > line ? `-${endLine}` : ""}`;

/** Numbered lines of `lines` (linesOf's), from `from` to `to`: `  12 │ text` each, the numbers right-aligned to `width` (the widest's). */
export function numberedLines(lines, from = 1, to = lines.count, width = String(to).length) {
  const out = [];
  for (let line = from; line <= to; line++) out.push(`${String(line).padStart(width)} │ ${lines.text(line)}`.trimEnd());
  return out;
}

/**
 * How a command names document `doc` in a line it prints: its path from the folder the command runs in when it is below
 * it, else whole; "/" between its parts (every shell takes it, Git Bash's too), quoted when it holds a space.
 */
export function fileArgument(doc, cwd = process.cwd()) {
  const relative = path.relative(cwd, doc.file);
  const written = (relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? relative : doc.file).split(path.sep).join("/");
  return /\s/.test(written) ? `"${written}"` : written;
}

/** The view's options for document `doc`: its id, its file's name, the files' language, its folder's dialect. */
export const viewOptions = (doc) => ({ doc: doc.docId ?? "", name: doc.name, lang: htmlLang(fileLanguage()), dialect: doc.dialect ?? {} });

/**
 * Document `doc`'s view of `text` (its file's text, BOM and all): the format's, its units given the shadow ids its page
 * has (the ids folder state keeps for that text, else matched to the newest version's, as the runtime would: read only,
 * nothing kept), plain ids for a document of no local folder.
 */
export async function markdownView(doc, text) {
  // The format's adapter as the server loads it (each job in a worker within a time: a file too costly to read is its text as it
  // is, the view's `costly` set: src/formats/markdown/bounded.mjs).
  const adapter = await import("../formats/markdown/bounded.mjs");
  const options = viewOptions(doc);
  if (!doc.docId || !doc.states) return adapter.view(text, options);
  const [{ markdownFormat }, { normalForm }] = await Promise.all([import("../editor/formats.mjs"), import("../formats/markdown/inline.mjs")]);
  const format = markdownFormat({
    adapter: { view: adapter.view, render: adapter.renderView, put: adapter.put, normalForm },
    optionsOf: () => options,
    idsFileOf: (slug) => path.join(doc.states.for(slug).ids, SHADOW_IDS_FILE),
    write: () => Promise.reject(new Error("gallery's commands write no shadow ids")),
  });
  return format.view(text, doc.docId).view;
}

/** Document `doc`'s icon as Gallery keeps it (documents/<file id>/meta.json), or null. */
export async function iconOf(doc) {
  if (!doc.states || !doc.docId) return null;
  try {
    const icon = JSON.parse(await fs.readFile(doc.states.for(doc.docId).meta, "utf8"))?.icon;
    return typeof icon === "string" ? icon : null;
  } catch {
    return null;
  }
}

/** Why the column does not list a document, in words (passedOver's reasons). */
export const passedSaid = (why) => ({
  name: "它在点开头的文件夹、node_modules 或构建输出里",
  exclude: "文件夹设置排除了它",
  gitignore: ".gitignore 排除了它",
  workspace: "它在一个 Gallery 工作区里（那个工作区自己的栏列出它的文档）",
})[why] ?? why;

/**
 * The line that says where a document is: its local folder, or none (a .md Gallery does not show). Of a file the sidebar does not list (in
 * none of its folders, or left out of one) and nothing opened, no command that only reads it keeps a version (./markdown-edits.mjs
 * keepFile: it has no file id): said, with what does, for an Agent that reads it before it changes it (a workbook has no versions anyway).
 */
export function folderLine(doc) {
  if (doc.scope === "loose") return `不在已添加的本地文件夹里：Gallery 单独打开了这一个文件（侧栏的「临时文件」；要整个文件夹：gallery folder add ${path.dirname(doc.file)}）。`;
  const unkept = doc.docId || doc.format === "xlsx" ? "" : `没有存它的版本：改了以后要能退回去，就在改之前运行 gallery open ${fileArgument(doc)} --no-browser`;
  if (!doc.root) return `不在已添加的本地文件夹里：Gallery 里看不到它（gallery folder add <文件夹> 添加，用户要时才添加）。${unkept ? `也${unkept}。` : ""}`;
  return `本地文件夹：${doc.root}（${doc.id}）${doc.passed ? `；侧栏不列出这篇：${passedSaid(doc.passed)}${unkept ? `。也${unkept}` : ""}` : ""}`;
}

/** The status entry's document (~fp-<folder id>/<file id>) as folderDocument has it, or null (no such folder or document). */
export async function entryDocument(slug) {
  const match = new RegExp(`^~(${PROJECT_ID})/([a-z2-7]{26})$`).exec(String(slug ?? ""));
  if (!match || !isFolderId(match[1])) return null;
  const root = folderRoot(match[1]);
  if (!root) {
    // A file opened by itself (3d): its project fp-<its file id>, its record the loose shard's.
    const record = sharedFileRegistry().get(match[2]);
    if (!record || record.folderId !== null || folderProjectId(record.fileId) !== match[1]) return null;
    return { ...(await fileNamed(record.relativePath)), block: null };
  }
  const docs = await knownDocs(match[1]);
  const record = docs.get(match[2]);
  return record ? folderDocument(match[1], root, record.path, { docs }) : null;
}
