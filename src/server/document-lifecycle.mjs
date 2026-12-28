import { createHash, randomBytes } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { newNativeId } from "../core/ids.mjs";
import { UPLOAD_FOLDER, linkPlan } from "../core/resources.mjs";
import { makePlace } from "../core/documents/place.mjs";
import { keepVersionIn, listVersionsIn } from "../editor/history.mjs";
import { csvReading, eolOf, wordsIn } from "../formats/csv/index.mjs";
import { EXTENSION_OF, converts, keepsOriginal, sameFormatByName, targetExtensions, typedName } from "../shared/conversions.mjs";
import { diskFiles } from "../shared/disk-files.mjs";
import { GALLERY_EDIT_LIMIT } from "../shared/folders.mjs";
import { SHEET_CONVERT_LIMIT, TEXT_CONVERT_LIMIT, TEXT_LINE_LIMIT } from "../shared/text-tiers.mjs";
import { said } from "../shared/i18n/index.mjs";
import { COPY_FILE, NEW_FOLDER, UNTITLED_FILE, fileWords } from "../shared/file-language.mjs";
import { newKindOf } from "../shared/new-kinds.mjs";
import { statusOf } from "../shared/note-status.mjs";
import { UNSAID, goneSync, lookAt, lookAtSync, lookIn, mayBeThereSync } from "../shared/there.mjs";
import { referenceOf } from "../shared/resource-rules.mjs";
import { moveNoReplace, namedPlainly, reachedPlainly, sweepBeside } from "./document-writes.mjs";
import { looseItemOf, sameLoose } from "./folder-store.mjs";
import { allItems, changeCollections, hintFor } from "./collections.mjs";
import { contentEvidence, evidenceAt } from "./file-registry.mjs";
import { folderEntryKey, moveReferences, referencesTo } from "./file-references.mjs";
import { freeName } from "./folder-attachments.mjs";
import { inVersionStore } from "./folder-scan.mjs";
import { beyondRoots, mentionsOf, movesOf, referencesTo as markdownReferences, relinkAcross, relinkHtml, relinkMarkdown } from "./folder-relink.mjs";
import { notMadeSaid, starterOf } from "./new-files.mjs";
import { headSplices, verdict, withSplices } from "../formats/gallery-html/index.mjs";
import { decodeText, detectTextEncoding } from "../formats/text/encoding.mjs";
import { PUT_MANY_MOST, putEach, systemTrash } from "./system-trash.mjs";
import { AGAIN_AFTER, eachAtOnce, eachText } from "./texts-read.mjs";
import { fitsGallery } from "./trash-policy.mjs";
import { folderFactsRefusal, folderNameRefusal, isPageFormat, pageStem } from "../shared/subpages.mjs";

// The lifecycle of a document's file (3p, made before 3d and 4a started;
// F2's M5; docs/internals.md "Core contracts", docs/folders.md "The lifecycle"): new, renamed, moved in its folder or into
// another registered folder, deleted (into the system's recycle bin, or Gallery's own trash where there is none) and put back.
// One module, the server's (a folder's runtime: its routes call it) and a command's with no server (a file mount's side:
// ./file-mount.mjs) alike, so that the collections of 3b, the commands of 3d and the migration of 4a make, move and delete
// files one way.
//
// What it works on is a folder's side (FolderSide): what its runtime gives of it (./folder-runtime.mjs side(); a light mount's,
// ./file-mount.mjs):
//   id, folderId, root          its project id (fp-<folder id>), its folder id, its root
//   store                       the folder store (./folder-store.mjs): the fence every file write and rename goes through, the
//                               FileRegistry's view of the folder (moveDoc, expectMove, expectArrival, creating, add, trash…)
//   mount                       its DocumentService Mount (./document-service.mjs): the locks (coordinate), its writes
//   textOf(fileId)              a document's text as Gallery reads it ({ text, problem } or null)
//   rewrite(fileId, change, o)  a change of its text written as the reader's (the edit engine's rewriteFile: through expect,
//                               its versions before and after, its review's baseline taking it, its pages told): { ok, wrote,
//                               before, after }
//   mentions(names, docs)       which of documents `docs` ([{ id, format }]) are to be read by who looks for those whose text may name one
//                               of `names` (optional: a light mount's has none): a byte each, null for all of them
//   linking()                   the folder's dialect a Markdown link is read and written by (relinkMarkdown's)
//   registeredRoots()           the roots of the registered folders (absolute; optional: none, a light mount's): a link of a
//                               document that moves, out of its folder into another of them, written for its new place (3e)
//   detect(fileId)              an .html not opened yet said for sure what it is (optional: its opening's detection)
//   namesIn(dir), nameKey(n)    the names in a folder of it (keys as the disk compares names)
//   passedOver(relative, dir)   whether its column passes over a path (optional: a light mount's has none): create, rename,
//                               move and moveAcross put nothing there (409 or 400 `passed`, `name`: 5a-S, passedAt)
//   isGallery(id), isLegacy(id) what a document is
//   subpages(), pageFormat(id), folderFacts(r), attachmentsAt(dir), platform
//                               subpages (docs/folders.md "Subpages"; optional: a side with none pairs nothing, a light mount's):
//                               whether its column pairs a page with the folder of its name, a document's format as its column
//                               shows it, a folder's facts (folder-runtime subfolderFacts), the attachments' places of a level,
//                               the disk's platform (a path's length on Windows)
//   hooks                       { moved(list, info), left(list, info), came(list, info), gone(entry), back(entry), wrote(id) }:
//                               (moved's `info` of a page renamed with its folder: { kind: "page", from, to, dir: { from, to } };
//                               of its folder left away from its old name, the page not moved: { kind: "dir", from, to, dest,
//                               left: true }, whatever kind the operation's own calls are)
//                               the runtime's bookkeeping (its tree, order, icons, index, the workbench told, pages told), each
//                               called where the operation is (moved: the records moved, before any link is written)
// Every operation holds what it changes, through the DocumentService's coordinate (its locks by file id in lockOrder, after the
// mounts): the folder's tree (`<folder id>-tree`) and the documents it moves or writes; a caller holding them already (a
// runtime's route, own()) is not asked again (holding). Each tells the FileRegistry before it renames (expectMove, or
// expectArrival for a file that comes back: the watcher's news of it is Gallery's own move, never another program's), moves
// the record after (its file id the same: what is kept of it, documents/<file id>/, goes with it untouched), and writes the
// links of the documents that move and of the others that name them (relinkHtml, relinkMarkdown; across folders linkPlan).
// Failures leave the original where it was: a name taken (409 taken), a folder that takes no new file (the disk's error), a
// copy across volumes cut short (the copy taken away, never the original: a crash leaves at most a hidden temp file beside
// the copy's name, which the next write there sweeps).
//
//   create(side, { dir, under?, format, name?, title?, stem? }) -> { ok, fileId, relativePath, name, madeDir? } | refusal (`under`: a
//                                                              page's file id, made in its subpages' folder: docs/folders.md "Subpages";
//                                                              `stem`: named by it, " 2" when taken, no draft: a page block's new subpage)
//   pageFolder(side, fileId)                                -> { ok, dir, name, stem, there, format } | { ok: false, reason, … }
//   subfolderOf(side, under)                                -> { ok, dir, made } | refusal (a page's subpages' folder, made when not there)
//   retitle(side, { fileId, stem })                         -> { ok, renamed, from, to, folder? } (a draft's first title: its folder along)
//   duplicate(side, { fileId })                              -> { ok, fileId, relativePath, name, format, from } | refusal
//   rename(side, { fileId | dir, name, links?, folder? })   -> { ok, ask? | renamed, from, to, moved, updated, missed, propsLeft,
//                                                              folder? } (a page's subpages' folder along: { ok, ask: "mixed", … }
//                                                              where it holds files of others', `folder` "with" | "without")
//   move(side, { fileId | dir, to, links? })                -> { ok, ask? | moved, kind, from, dest, inside, files, updated, missed, propsLeft }
//   moveMany(side, { items, to, links?, cancelled?, step? }) -> { ok, ask? | items: [each's state], moved, files, updated, missed, propsLeft }
//                                                              (batch-core: one hold, one link plan; ./folder-batch.mjs)
//   moveFile(side, { file, seen?, to, links? })             -> { ok, ask? | moved, kind: "file", from, dest, files, updated, missed, propsLeft }
//                                                              (loose-files: a file no document is, by the store's moveLoose)
//   moveAcross(from, to, { fileId | dir, dir: toDir, links? }) -> { ok, ask? | moved, inside, copied, updated, broken, missed }
//                                                              (one of a batch's: `seen`, `batch`: ./folder-batch-across.mjs)
//   remove(side, { fileId | dir | file, gallery?, seen?, references? }) -> { ok, where: "system", undo, references } | { ok, ask:
//                                                              "confirm", reason } | { ok, where: "gallery", entry, references }
//   removeFile(side, { file, seen?, gallery?, confirm? })  -> remove's (loose-files: Gallery's trash's entry of kind "folder-file")
//   removeMany(side, items, { cancelled?, step? })         -> { ok, items: [{ key, …remove's answer | cancelled }] } (trash-many: the
//                                                              system's bin a block of PUT_MANY_MOST at a time, one hold a block)
//   restore(side, { undo } | { entry, name? })              -> { ok, docs, … } | refusal (409 taken: `free`, a name not taken)
//   convert(side, { fileId, to, confirm?, name?, links?, folder? }) -> { ok, from, made, undo, lossless, losses, updated?, missed?, propsLeft?, folder?,
//                                                              versions? } | { ok, ask: "lossy", losses, version } | { ok, ask: true,
//                                                              count, names, pages?, props?, propsOnly? } (a rename that converts: links to it) | refusal (MF-18a: 转换为 ›;
//                                                              MF-18b: a CSV and a JSONL, a JSON and a YAML into each other, 409
//                                                              `unreadable` for a source that is none)
//   unconvert(side, { undo })                               -> { ok, from, made, left, folder?, folderLeft? } | refusal (a conversion's 撤销)
//   makeFolder(side, { dir, under? | name? })               -> { ok, dir, name, madeDir? } | refusal
// A refusal is { ok: false, status, reason, message } (the UI's words, said()).

/** How long a delete into the system's bin keeps its 撤销 (in memory: a server started again has none; the bin still has it). */
export const UNDO_FOR = 10 * 60 * 1000;
const MARKDOWN = /\.(?:md|markdown)$/i;
const RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

const refusal = (status, reason, message, extra = {}) => ({ ok: false, status, reason, message, ...extra });
// Subpages (docs/folders.md "Subpages", 4.7 of the plan: 只放页面): what a page's subpages' folder may hold for it to go along with
// its page with no question: the column's documents (of any format), pictures, anything of an assets/ folder, the small files a
// system leaves (.DS_Store, Thumbs.db, desktop.ini). Anything else (code, a PDF, an archive, a link, a file of a format the column
// does not list) is another's: the reader is asked first.
const SUBPAGE_PICTURE = /\.(?:png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;
const SYSTEM_SMALL = new Set([".ds_store", "thumbs.db", "desktop.ini"]);
/** At most this many entries of a page's folder looked at: more, and it counts as holding other files (cut short). */
export const SUBPAGE_LOOK_MOST = 5000;
/** The longest path (in characters) Gallery gives a page or a subpage on Windows (the plan's 5: the system's 260, a margin kept). */
export const PATH_MOST = 250;
// Why a subpages' folder cannot have stem `stem` (shared/subpages.mjs folderNameRefusal's reason `why`), in the reader's words: a
// page of that name has no subpages, and a page with subpages is renamed to no such name.
function folderNameSaid(why, stem) {
  switch (why) {
    case "passed": return said("侧栏不列出叫「{0}」的文件夹（构建输出、依赖一类的文件夹，写在 .gitignore 里，或者文件夹设置排除了它），子页面不能放在那里", stem);
    case "dot": return said("「{0}」以点开头，Gallery 不列出这样的文件夹，子页面不能放在那里", stem);
    case "end": return said("文件夹的名字不能以点或空格结尾（「{0}」），子页面不能放在那里", stem);
    case "reserved": return said("「{0}」是系统保留的名字，不能当文件夹的名字，子页面不能放在那里", stem);
    case "long": return said("「{0}」太长了，不能当文件夹的名字，子页面不能放在那里", stem);
    case "assets": return said("「{0}」是放图片的文件夹，不能当子页面的文件夹", stem);
    default: return said("「{0}」不能当文件夹的名字，子页面不能放在那里", stem);
  }
}
/** A target that is a page of a folder (a document): what a move across folders never copies (6.4: it would be another document). */
export const PAGE = /\.(?:md|markdown|html?)$/i;

// The pictures Markdown file `text` of document `docId` embeds by a bare name (Obsidian's `![[图.png]]`, its vault's
// shortest link), each as the vault finds it by its name (the side's wikiPicture: folder-runtime pictureOf), its path in the
// folder: a Map, or null for none (no vault, no such embed). Found before what moves goes (a move takes them along: copied,
// or written to where they went), as `staticRefs`'s `named` (./folder-batch-across.mjs linksOf too).
export async function barePictures(side, docId, text) {
  if (!side.linking?.()?.wikilinks || !side.wikiPicture || !text.includes("![[")) return null;
  const { wikiPictureNames } = await import("../transfer/convert/wiki-pictures.mjs");
  const found = new Map();
  for (const name of wikiPictureNames(text)) {
    if (/[\\/]/.test(name)) continue;
    const real = await side.wikiPicture(docId, name).catch(() => null);
    const relative = real ? path.relative(side.root, real) : "";
    if (relative && !relative.startsWith("..") && !path.isAbsolute(relative)) found.set(name, relative.split(path.sep).join("/"));
  }
  return found.size ? found : null;
}

// One of linkPlan's refusals (src/core/resources.mjs: its words for a maintainer) in the reader's words, of document `name`.
function planRefusal(name, why) {
  const taken = /^(.+) is in the new folder already$/.exec(why);
  if (taken) return said("「{0}」的附件 {1} 在新文件夹里已经有同名的了，不会覆盖", name, taken[1]).message;
  const twice = /^two files would be called (.+?) \(/.exec(why);
  if (twice) return said("「{0}」的两个附件都叫 {1}，放进同一个 assets/ 会互相覆盖", name, twice[1]).message;
  const secret = /^(.+) may not be copied/.exec(why);
  if (secret) return said("「{0}」的附件 {1} 不能复制：它的真实路径在文件夹外，或者是隐藏、机密的文件", name, secret[1]).message;
  return said("「{0}」的附件没法带过去：{1}", name, why).message;
}
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);
const absolute = (side, relative) => path.join(side.root, ...relative.split("/").filter(Boolean));
// The kind of a moveMany item that is a file no document is (`{ file }`, loose-files; beside "doc" and "dir"), as moveFile answers it.
const LOOSE = "file";
// The folder of a Gallery trash entry that holds what it took (`<state>/trash/<id>/item/<name>`; a folder-page entry's two).
const TRASH_ITEM = "item";
// Folder `dir` ("" the root) of `side` is there on the disk (the runtime may not have read it gone yet: another program removed it).
const dirThere = (side, dir) => !dir || mayBeThereSync(absolute(side, dir)); // (not said now: what is made in it says so itself)
const NO_DIR = "找不到这个文件夹";

/**
 * Why `name` cannot name a file or folder (what no file name holds on Windows or macOS, a dot name the column would list no
 * more), or null.
 */
export function nameRefusal(name) {
  if (!name) return "名字不能是空的";
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) return "名字里不能有 \\ / : * ? \" < > | 这些字符";
  if (name.startsWith(".")) return "名字不能以点开头（Gallery 不列出这样的文件）";
  if (/[.\s]$/.test(name)) return "名字不能以点或空格结尾";
  if (RESERVED_NAME.test(name)) return "这个名字是系统保留的";
  if (Buffer.byteLength(name) > 240) return "名字太长了";
  return null;
}

// The system bin's answers that do not say what it did (./system-trash.mjs put: the shell's operation failed, the item still
// there after an operation said done, PowerShell not answering): part of the item may be in the bin (S3-2 of the cross check).
const UNSURE = new Set(["put", "still", "shell"]);
// r7-trash-fix: a refusal of Gallery's own trash for a reason of its own storage, not of the item (a file with another name, a hard
// link, or a link; the data folder's disk full; no permission; a file held across volumes): marked by this key (never on the wire:
// JSON leaves a symbol out), so that a delete Gallery's trash was chosen for by the per-item limit alone goes to the system's bin
// instead, as one over the limit does. Each said in the reader's words (`name` the item's), never the disk's English.
const STORED = Symbol("stored");
/** What an answer says of the notes it did not see (docs/folders.md "Not whole, said"), for the batch's own answer. */
export const unseenOf = ({ partial, reading }) => ({ ...(partial ? { partial: true } : {}), ...(reading ? { reading: true } : {}) });
/** How something the disk does not say of now is said to be left alone (a batch's plan and its 撤销 too: ./folder-batch.mjs). */
export const unsaidSaid = (name) => said("「{0}」现在读不到（可能正被别的程序占用）：什么都没动，可以重试", name);
function storeRefusal(error, name) {
  const code = error?.code ?? "";
  if (code === "UNSAID") return unsaidRefusal(name); // (nothing was tried: no reason of the storage's, the bin is not asked instead)
  const message = code === "LINKED" ? said("「{0}」有不止一个名字（硬链接）或者是一个链接，Gallery 的回收区收不下它", name)
    : code === "ENOSPC" ? said("Gallery 存数据的磁盘满了，「{0}」没能移进 Gallery 的回收区", name)
    : code === "EPERM" || code === "EACCES" ? said("没有权限把「{0}」移进 Gallery 的回收区", name)
    : code === "EBUSY" ? said("「{0}」正被别的程序占用，没能移进 Gallery 的回收区", name)
    : said("「{0}」没能移进 Gallery 的回收区（{1}）", name, code || "error");
  return refusal(409, "move", message, { [STORED]: true });
}
/**
 * What the disk refused as item `name` was renamed or moved (`moving`), in the reader's words, nothing of it done: another program holds
 * it, it is not Gallery's to change, a file of more than one name; what the store's fence refused (a folder on its way swapped for a
 * link to one outside, before the watcher says so): the item not there (`missing`: how that is said), or the folder it was to go into.
 * Null for another error (thrown on, as a fault of Gallery's own).
 */
function diskRefusal(error, name, { moving = false, missing = "找不到这份文档" } = {}) {
  const code = error?.code ?? "";
  if (code === "UNSAID") return unsaidRefusal(name);
  if (code === "FENCE") return error.away === "from" ? refusal(404, "missing", missing) : refusal(404, "dir", NO_DIR);
  if (code === "LINKED") return refusal(409, "hardlink", said("「{0}」还有别的名字（硬链接）：Gallery 不改它的名字，也不移动它", name));
  if (!["EBUSY", "EPERM", "EACCES"].includes(code)) return null;
  return refusal(409, "busy", moving ? said("「{0}」没能移动：可能正被别的程序打开着（例如 Excel），或者没有权限。什么都没动，关掉那个程序再试", name) : said("「{0}」没能改名：可能正被别的程序打开着（例如 Excel），或者没有权限。什么都没改，关掉那个程序再试", name));
}
const lstatOf = (target) => fs.lstat(target).catch(() => null);
// Three answers (../shared/there.mjs): what the disk does not say of now is neither moved, renamed nor deleted, nor said to be gone.
const unsaidRefusal = (name) => refusal(409, "unsaid", unsaidSaid(name));
const quietAt = (side, relative) => (lookAtSync(absolute(side, relative)) === UNSAID ? unsaidRefusal(nameOf(relative)) : null);
// Why file `relative` of `side` is not there to act on: gone (`missing`: how that is said), or not said; null where it is there.
const whyAway = (side, relative, missing) => {
  const seen = lookAtSync(absolute(side, relative), { follow: true });
  return seen === UNSAID ? unsaidRefusal(nameOf(relative)) : seen ? null : refusal(404, "missing", missing);
};
// What item `target` is, to tell it from another put at its path (S3-2): its own kind, volume and inode, and a folder's paths
// below it with their kinds. What is written in it meanwhile (an atomic save's new inode among it, a file added) is still the
// item; another made at its path (a new inode), or one of its paths gone, is not. Null for nothing there.
export async function itemOf(target) {
  const kindOf = (stat) => (stat.isDirectory() ? "d" : stat.isSymbolicLink() ? "l" : "f");
  const top = await fs.lstat(target, { bigint: true }).catch(() => null);
  if (!top) return null;
  const paths = new Map();
  // A folder's names read with their kinds, several folders at once: each name looked at by itself, one after another, took a folder of
  // 20,000 files two seconds and a project minutes, before anything was asked. (Only what is said to be a link is looked at: a file
  // kept in the cloud says so of itself too, and is none.)
  let level = top.isDirectory() ? [""] : [];
  while (level.length) {
    const below = [];
    await eachAtOnce(level, async (relative) => {
      for (const entry of await fs.readdir(path.join(target, relative), { withFileTypes: true }).catch(() => [])) {
        const child = relative ? `${relative}/${entry.name}` : entry.name;
        const seen = entry.isSymbolicLink() ? await fs.lstat(path.join(target, child)).catch(() => null) : entry;
        if (!seen) continue;
        paths.set(child, kindOf(seen));
        if (seen.isDirectory()) below.push(child);
      }
    });
    level = below;
  }
  return { top: `${kindOf(top)}:${top.dev}:${top.ino}`, paths };
}
const sameItem = (asked, now) => Boolean(asked && now) && asked.top === now.top && [...asked.paths].every(([relative, kind]) => now.paths.get(relative) === kind);
/**
 * Whether `now` is item `asked` (itemOf's) with nothing added below it either (batch-core, docs/folders.md "Batch operations": a
 * folder chosen before a file came into it is moved or deleted only while it holds what it held then, never more).
 */
export const sameWhole = (asked, now) => sameItem(asked, now) && asked.paths.size === now.paths.size;

/**
 * The lifecycle (above), over the FileRegistry `files` (the process's), the DocumentStateStore `states`, the system's
 * recycle bin `trash` (./system-trash.mjs), `data` (whose favorites a move renames), `copy` (a file copied across folders: a
 * picture, a document across volumes) and `rename` (a document or folder renamed into another folder): the tests', to cut a
 * copy short, to say EXDEV of a test machine's one volume, or EACCES of a folder that takes no new file. `subpageLookMost`: how many
 * entries of a page's subpages' folder are looked at for files of others' (SUBPAGE_LOOK_MOST; the tests' fewer).
 */
export function createDocumentLifecycle({ files, states = null, trash = systemTrash(), data = files?.data, logger = console, copy = (from, to) => fs.copyFile(from, to, constants.COPYFILE_EXCL), rename: renameAcross = (from, to) => moveNoReplace(from, to), convertRun = null, subpageLookMost = SUBPAGE_LOOK_MOST } = {}) {
  const undos = new Map(); // a delete's 撤销: id -> { at, side id, handle, docs, relative, kind }
  const prune = () => {
    for (const [key, kept] of undos) if (Date.now() - kept.at > UNDO_FOR) undos.delete(key);
  };
  const asks = new Map(); // a delete's question (the bin could not take it): token -> { at, side id, relative, item (itemOf) }
  const pruneAsks = () => {
    for (const [key, kept] of asks) if (Date.now() - kept.at > UNDO_FOR) asks.delete(key);
  };

  // The documents of `side` whose links a rename or move may write (its Markdown and Gallery documents): held with what moves,
  // so that no commit writes one meanwhile (as the runtime's routes held them before 3p).
  const linkers = (side) => side.store.list().filter((doc) => doc.format === "markdown" || doc.format === "gallery-html").map((doc) => doc.id);
  // `task` holding the trees of `sides` and documents `ids` (each of the side that has it): the DocumentService's coordinate,
  // unless the caller holds them all already (a command that holds them for longer: holding).
  function held(sides, ids, task) {
    const service = sides[0].mount.documents;
    const keys = [...new Set([...sides.map((side) => `${side.mount.id}-tree`), ...ids.map((id) => ((sides.length > 1 && sides.find((side) => side.store.recordOf(id))) || sides[0]).mount.key(id))])];
    if (service.holding?.(keys)) return task();
    return service.coordinate(keys, task, { mounts: [...new Set(sides.map((side) => side.mount.id))] });
  }

  // ---------- links ----------
  // Of `docs` those to read for who looks for the ones whose text may name one of `names` (mentionsOf): those the side's index knows not to
  // left out (`side.mentions`: ./mention-index.mjs, a folder's runtime's; it answers for sure or not at all), and every one `always` says.
  const mayName = async (side, names, docs, always = () => false) => {
    const asked = docs.filter((doc) => !always(doc));
    const wanted = (await side.mentions?.(names, asked).catch(() => null)) ?? null;
    if (!wanted) return docs;
    let at = 0;
    return docs.filter((doc) => always(doc) || wanted[at++] === 1);
  };
  /**
   * The documents of `side` whose links lead to a path that moves (`moves` [{ from, to }]: a document, or a folder and what it
   * holds), with what each would write: [{ docId, from, to, change, own }] (`change(text)`: { file, splices } or null). A file
   * is parsed only when its text names one of the moving names, however it escapes them (mentionsOf). `own`: the ids of
   * documents that move themselves, each in the plan whatever its text names (its own relative links written from where it
   * stands after the move). `skip`: one left out, or a Set of them (a delete's own documents: never read for it).
   * `before`: the documents as they were before the moves (store.list()'s), for a plan made after the files moved (moveMany's,
   * of those that did move); else the store's now.
   * A plain page (web-html, trash-many: the review of loose-files) whose static references (relinkHtml's: an <img>'s src, an
   * <a>'s href…) lead to what moves is in the plan too, `page: true`: counted where the others are (a move's question, a
   * delete's 受影响的引用), never written (relinkAll: Gallery writes no plain page's addresses, which its own scripts and a
   * <base> may read otherwise; said in `missed`). One that moves itself is not (its own references are left as written).
   * A Markdown file whose relink leaves links of its front matter as written (relinkMarkdown's `kept`: an anchor or a type tag of
   * the value, an escape, a rewrite the YAML would read otherwise) is in the plan too, `left` how many (`leftOnly`: nothing else of
   * it to write), so that a move's question counts it and its answer names it (`propsLeft`), never leaving them silently.
   * `notes` (notesOf's): told each file that does not read now, and each of no UTF-8 whose links would be written were it one
   * (Gallery writes none: a UTF-16 or GBK note's; by its words as the text view reads them), never in the plan; and each that has an
   * address with a bare space to what moves (relinkMarkdown's `spaced`: no link, so never written), in the plan for its links alone.
   */
  async function relinkPlan(side, moves, { skip = null, own = null, before: given = null, notes = null } = {}) {
    // One that moves, an .html not opened yet (its record a plain page's): what it is said for sure first (its opening's
    // detection, side.detect), so that a Gallery document's own links are written for its new place (3e's review).
    // One that does not read is asked once more, after one wait, then told (`notes`): nobody knows whether its links are Gallery's to write.
    const detectOwn = async (docIds) => {
      const unsaid = [];
      await eachAtOnce(docIds, async (docId) => { if ((await side.detect?.(docId).catch(() => null)) === false) unsaid.push(docId); });
      return unsaid;
    };
    let undetected = await detectOwn([...(own ?? [])].filter((docId) => side.store.recordOf(docId)?.format === "web-html"));
    if (notes && undetected.length) {
      await new Promise((resolve) => setTimeout(resolve, AGAIN_AFTER));
      undetected = await detectOwn(undetected);
      for (const docId of undetected) notes.silent({ docId, name: nameOf(side.store.recordOf(docId)?.path ?? ""), known: true, own: true });
    }
    const moved = movesOf(moves);
    await new Promise((resolve) => setImmediate(resolve)); // (what waits on the server first: every document of the folder was just held)
    const before = given ?? side.store.list({ light: true });
    const after = before.map((doc) => ({ ...doc, path: moved(doc.path) ?? doc.path }));
    const exists = (relative) => mayBeThereSync(absolute(side, relative)); // (a link to one not said now leads there still)
    const there = (relative) => exists(relative) || Boolean(moved(relative) && exists(moved(relative)));
    const linking = side.linking();
    const beyond = beyondRoots(side.root, (await side.registeredRoots?.().catch(() => null)) ?? []);
    const names = moves.map(({ from }) => nameOf(from).replace(MARKDOWN, ""));
    const mentioned = mentionsOf(names);
    const plan = [];
    const mineOf = (doc) => Boolean(own?.has(doc.id));
    const reads = await mayName(side, names, before.filter((doc) => {
      const page = doc.format === "web-html";
      if ((doc.format !== "markdown" && doc.format !== "gallery-html" && !page) || doc.id === skip || (skip instanceof Set && skip.has(doc.id))) return false;
      return !(page && (mineOf(doc) || moved(doc.path) !== null)); // a plain page that moves: nothing of it written, as before
    }), mineOf);
    await eachText(side, reads, (doc, got) => {
      const page = doc.format === "web-html";
      const mine = mineOf(doc);
      const foreign = got?.problem === "encoding" && Boolean(notes?.foreign);
      if (!got || (got.problem && !foreign)) return;
      const says = (words) => mentioned(words, { html: doc.format !== "markdown" });
      const text = foreign ? foreignText(got.bytes, says) : got.text;
      if (!mine && !says(text)) return;
      const to = moved(doc.path) ?? doc.path;
      const relink = doc.format !== "markdown"
        ? (text) => relinkHtml(text, { from: doc.path, to, moved, beyond })
        : (text) => relinkMarkdown(text, { from: doc.path, to, moved, dialect: linking, docsBefore: before, docsAfter: after, exists: there, beyond, html: true });
      const change = (text) => splicedOf(relink(text));
      const out = relink(text);
      const left = out.kept?.length ?? 0;
      // (An address with a bare space makes no link: never written, its file named to who moves what it leads to.)
      if (out.spaced?.length || (foreign && (out.changes.length || left))) notes?.foreign?.({ name: nameOf(to), own: mine });
      if (foreign) return;
      if (out.changes.length || left) plan.push({ docId: doc.id, from: doc.path, to, change, own: mine, ...(page ? { page: true } : {}), ...(left ? { left, ...(out.changes.length ? {} : { leftOnly: true }) } : {}) });
    }, { silent: notes ? (doc, got) => notes.silent({ docId: doc.id, name: nameOf(moved(doc.path) ?? doc.path), known: got.known, own: mineOf(doc) }) : null });
    // An .html that links to it and was never opened here has a plain page's record until it is (side.detect): said for sure now, so that
    // a Gallery document's links are written like the others' (0.5.5: one come by git, or written by an Agent, kept its dead links).
    await eachAtOnce(plan.filter((entry) => entry.page), async (entry) => {
      await side.detect?.(entry.docId).catch(() => null);
      if (side.store.recordOf(entry.docId)?.format === "gallery-html") delete entry.page;
    });
    return plan;
  }
  // `labels`: the splices of them that are texts of links (relinkMarkdown's `label` changes, in a vault): those alone the other way
  // of the move (its 撤销 of a file written since, folder-batch.mjs linksBack) puts back, never a text of the reader's.
  // The words of a file of no UTF-8, for who looks for links in them: as UTF-8 with what is none of it left out of account where that names
  // what is looked for (one of a few broken bytes), else in the encoding the text view would read it in.
  const foreignText = (bytes, names) => {
    const loose = decodeText(bytes, "utf-8");
    return names(loose) ? loose : decodeText(bytes, detectTextEncoding(bytes).encoding);
  };
  const splicedOf = (out) => {
    if (!out.changes.length) return null;
    const labels = out.changes.filter((change) => change.label).map(({ start, end, after }) => ({ start, end, after }));
    return { file: out.text, splices: out.changes.map(({ start, end, after }) => ({ start, end, after })), ...(labels.length ? { labels } : {}) };
  };
  // One entry of a plan written (the side's rewrite: the reader's change, its versions kept, its pages told), with `splices`.
  async function relinkOne(side, { docId, change }) {
    const made = new Map();
    const done = await side.rewrite(docId, (text) => {
      const out = change(text);
      if (out) made.set(out.file, { before: text, splices: out.splices, labels: out.labels ?? [] });
      return out;
    }, { kind: "links" }).catch(() => ({ ok: false }));
    if (done.ok && done.wrote) {
      side.hooks?.wrote?.(docId);
      const kept = made.get(done.after);
      return { ...done, ...(kept?.before === done.before ? { splices: kept.splices, labels: kept.labels } : { splices: null, labels: [] }) };
    }
    return done;
  }
  /**
   * The links `plan` says written: { count, missed: [names], written: [{ docId, from, to, own, before, after, splices, labels }],
   * propsLeft: [names] }. A plain page's (`page`, relinkPlan's) never: its name in `missed`, its pictures and links to what moved
   * left as they are. `propsLeft`: the files written (or with nothing else to write) whose front matter keeps links as written
   * (relinkPlan's `left`, as the plan found them).
   */
  async function relinkAll(side, plan) {
    let count = 0;
    const missed = [];
    const written = [];
    const propsLeft = [];
    for (const entry of plan) {
      if (entry.page) {
        missed.push(nameOf(entry.to));
        continue;
      }
      const done = await relinkOne(side, entry);
      if (done.ok && entry.left) propsLeft.push(nameOf(entry.to));
      if (done.ok && done.wrote) {
        count++;
        written.push({ docId: entry.docId, from: entry.from, to: entry.to, own: Boolean(entry.own), before: done.before, after: done.after, splices: done.splices, labels: done.labels ?? [] });
      } else if (!done.ok) missed.push(nameOf(entry.to));
    }
    return { count, missed, written, propsLeft };
  }
  // Where the documents it wrote are now (`relinked` of a rename's and a move's answer: gallery move names them).
  const pathsOf = ({ written = [] }) => written.map(({ to }) => to);
  // `pages` (batch-ui): how many of them are plain pages (relinkPlan's `page`), never written: the workbench says so apart (only
  // pages: no 一并更新 to offer), never as one that could not be written.
  const pagesOf = (plan) => plan.filter((entry) => entry.page).length;
  // `props`, `propsOnly` (ob-relink): how many of them keep links of their front matter as written (relinkPlan's `left`), and of
  // those how many have nothing else to write: the workbench says so (only those and pages: no 一并更新 to offer).
  const leftOf = (plan) => ({ props: plan.filter((entry) => entry.left).length, propsOnly: plan.filter((entry) => entry.leftOnly).length });
  // What a count over all of the notes of `sides` says of itself (docs/folders.md "Not whole, said"): { partial: true, reading?: true }
  // where one of them is not read whole (`side.unread()`: "reading" its read on its way, "gaps" done with folders it did not reach,
  // null whole), else {}. In a question, in what a rename or a move answers, in a delete's references.
  const notWhole = (...sides) => {
    const said = sides.map((side) => side.unread?.() ?? null).filter(Boolean);
    return said.length ? { partial: true, ...(said.includes("reading") ? { reading: true } : {}) } : {};
  };
  /**
   * What an act over all of the notes of `sides` did not see of them, from before its first plan to its answer: a read that ended in between
   * left what it read then out of the plan, and a note another program held as it was read is in none.
   * said(): notWhole's, of the whole time (one not read, or a plan given up (`broke`): `partial`). missed(links): the names for the
   * answer's `missed`: of what moves itself always, of the others unless their links were to be left; those of no UTF-8 too (relinkPlan's
   * `foreign`: seen, so nothing `partial`). One Gallery has no right to and never
   * read is not named (every rename would name it again).
   */
  const notesOf = (...sides) => {
    const states = [notWhole(...sides)];
    const quiet = [];
    const foreign = [];
    let broken = false;
    return {
      silent: (note) => { quiet.push(note); },
      foreign: (note) => { foreign.push({ ...note, known: true }); },
      broke: () => { broken = true; return []; },
      said: () => {
        states.push(notWhole(...sides));
        return { ...(broken || quiet.length ? { partial: true } : {}), ...Object.assign({}, ...states) };
      },
      missed: (links = null) => [...new Set([...quiet, ...foreign].filter(({ known, own }) => own || (known && links !== "keep")).map(({ name }) => name))],
    };
  };
  // What is changed of `side` read first where no read reached it yet (docs/folders.md "A folder never read"; `side.readFirst`): folders `dirs`
  // with everything in them, the subpages' folders of documents `fileIds`, the levels all of these are in, the one they go `into`. Its links,
  // its documents' ids and how many there are, are then known before anything is asked or moved. Resolves to what did not read all the
  // same, for the answer: { unread: [three paths at most], unreadCount } or {}.
  const readFirst = async (side, { fileIds = [], dirs = [], into = null } = {}) => {
    if (!side.readFirst) return {};
    const paths = fileIds.map((id) => side.store.recordOf(id)?.path).filter(Boolean);
    const stems = pairsOn(side) ? paths.map((relative) => relative.replace(/\.[^./]+$/, "")) : [];
    const missed = await side.readFirst([...dirs, ...stems], [...new Set([...[...paths, ...dirs].map(parentOf), ...(into === null ? [] : [into])])]);
    return missed.length ? { unread: missed.slice(0, 3).map((each) => each.path || path.basename(side.root)), unreadCount: missed.length } : {};
  };
  const ownOf = ({ fileId = null, dir = null } = {}) => ({ fileIds: typeof fileId === "string" ? [fileId] : [], dirs: typeof dir === "string" && dir ? [dir] : [] });
  const withMissed = (done, missed) => (done.ok ? { ...done, ...missed, ...(done.references && missed.unread ? { references: { ...done.references, ...missed } } : {}) } : done);
  /**
   * What of `paths` (documents' and folders' of `side`) may not be changed now (docs/folders.md "Three answers"): another program changed names
   * and one of them does not say, so that the records stand where they stood until it does; a file moved by such a record would take another
   * document's history along. `side.waiting(paths)` looks at what is waited for once more and gives what still is. Asked before any hold
   * (a batch's news takes its own). Resolves to a function: a path -> its refusal (409 `unsaid`, the item at or below it named), or null.
   */
  const waitingAt = async (side, paths) => {
    const still = paths.length ? (await side.waiting?.(paths)) ?? [] : [];
    const under = (relative, dir) => side.nameKey(relative) === side.nameKey(dir) || side.nameKey(relative).startsWith(`${side.nameKey(dir)}/`);
    return (relative) => {
      const found = still.length && typeof relative === "string" ? still.find((each) => under(each, relative)) : null;
      return found ? unsaidRefusal(nameOf(found)) : null;
    };
  };
  const waitingFor = async (side, { fileIds, dirs }) => {
    const paths = fileIds.map((id) => side.store.recordOf(id)?.path).filter(Boolean);
    const all = [...paths, ...(pairsOn(side) ? paths.map((relative) => relative.replace(/\.[^./]+$/, "")) : []), ...dirs];
    const quiet = await waitingAt(side, all);
    for (const relative of all) if (quiet(relative)) return quiet(relative);
    return null;
  };
  const saidBefore = (change) => async (side, options = {}) => (await waitingFor(side, ownOf(options))) ?? change(side, options);
  const readBefore = (change) => async (side, options = {}) => {
    // (Into a folder a move makes: the nearest of its way that is there.)
    let into = change === move && typeof options.to === "string" ? options.to : null;
    while (into && !dirThere(side, into)) into = parentOf(into);
    const missed = await readFirst(side, { ...ownOf(options), ...(into === null ? {} : { into }) });
    return withMissed(await saidBefore(change)(side, options), missed);
  };
  const asked = (notes, plan) => {
    const { props, propsOnly } = leftOf(plan);
    return { ok: true, ask: true, ...notes.said(), count: plan.length, names: plan.slice(0, 5).map(({ from }) => nameOf(from)), ...(pagesOf(plan) ? { pages: pagesOf(plan) } : {}), ...(props ? { props, propsOnly } : {}) };
  };
  // 5a-S (docs/folders.md "What a column lists"): the part of path `relative` (posix) of `side` its column passes over (the side's
  // passedOver: the folder's rules, ./folder-scan.mjs rulesOf: a build's output, node_modules and the rest SKIPPED, a dot name,
  // .gitignore, the settings), the folders on its way first, then it (`directory`: whether it is a folder); or null. A document
  // made, renamed or moved there would be listed by no column and heard by no watcher: create, rename, move and moveAcross refuse
  // it, one rule. A side with no rules (a light mount's) passes nothing over.
  function passedAt(side, relative, directory) {
    if (!side.passedOver) return null;
    const parts = relative.split("/");
    for (let at = 1; at <= parts.length; at++) {
      const part = parts.slice(0, at).join("/");
      if (side.passedOver(part, at < parts.length || directory)) return part;
    }
    return null;
  }
  /** Whether what a move puts at `dest` of `side` (a document, or a folder and the documents `inside` it at their new paths) is passed over there. */
  const movedOut = (side, dest, kind, inside) => Boolean(passedAt(side, dest, kind === "dir") || (kind === "dir" && inside.some(({ to }) => passedAt(side, to, false))));
  /**
   * What a delete undone would put back where its column passes over now (a .gitignore or the settings changed since the delete):
   * the part passed over of `relative` (a document, `kind` "folder-doc", or a folder) or of a document's path `docs` in it; null.
   * A file no document is (`kind` "folder-file", loose-files) none: no record of it is lost there, the 全部文件 list shows it.
   */
  const passedBack = (side, relative, kind, docs) => (kind === "folder-file" ? null : passedAt(side, relative, kind === "folder-dir") ?? docs.map((doc) => passedAt(side, doc, false)).find(Boolean) ?? null);
  /**
   * A3 (docs/folders.md "Opened by path"): what is in a version control system's own folder (.git, .hg, .svn: ./folder-scan.mjs
   * inVersionStore; a file of it opened by its path, or such a folder itself) is shown and never touched: no rename, move, copy,
   * conversion or delete of it, here or across folders (a .git/HEAD moved or a .git/description deleted breaks the repository;
   * the review of A3). Its refusal (409 "readonly"), or null. The write gate refuses a write of its content (the mount's readOnly).
   */
  const versionStoreRefusal = (relative) => (typeof relative === "string" && inVersionStore(relative)
    ? refusal(409, "readonly", said("「{0}」在版本库自己的文件夹里（例如 .git），Gallery 只读：不改名、不移动、不复制、不转换、不删除", nameOf(relative)))
    : null);
  /**
   * loose-files (docs/folders.md "Files and folders"): why file `relative` of `side` (posix) is no file Gallery moves or deletes
   * as one it does not know, as the disk has it now: no path of the folder, or nothing there (404 missing); a document's (409
   * registered: a present record holds its path, a batch does it as that document, planned again); a link, or reached through one
   * (409 link); no plain file (404 missing); a file of more than one name (409 hardlink: its other names would lose it); another
   * spelling of a file's name (an 8.3 short name, a stream: namedPlainly; 404 missing: no file is called so). Null for one it
   * may. What its column passes over is no refusal of a file no record follows (a .gitignore's *.log moved or deleted as the
   * 全部文件 list shows it); a version store's is versionStoreRefusal's.
   */
  async function looseRefusal(side, relative) {
    if (typeof relative !== "string" || !relative || relative.includes("\\") || relative.includes("\u0000") || relative.startsWith("/") || relative.split("/").some((part) => !part || part === "." || part === "..")) return refusal(404, "missing", "找不到这个文件");
    const target = absolute(side, relative);
    const known = side.store.idOf(target);
    if (known && side.store.recordOf(known) && !side.store.recordOf(known).gone) return refusal(409, "registered", said("「{0}」现在是 Gallery 认得的文档了，没有按普通文件处理，可以重试", nameOf(relative)));
    const stat = await lookAt(target);
    if (stat === UNSAID) return unsaidRefusal(nameOf(relative));
    if (!stat) return refusal(404, "missing", "找不到这个文件");
    if (stat.isSymbolicLink() || !(await reachedPlainly(side.root, target))) return refusal(409, "link", said("「{0}」是一个链接（快捷方式），或者在链接里面：不能批量移动或删除", nameOf(relative)));
    if (!stat.isFile()) return refusal(404, "missing", "找不到这个文件");
    if (stat.nlink > 1) return refusal(409, "hardlink", said("「{0}」还有别的名字（硬链接）：Gallery 不移动、也不删除它", nameOf(relative)));
    if (!(await namedPlainly(side.root, target))) return refusal(404, "missing", "找不到这个文件");
    return null;
  }

  // ---------- subpages (docs/folders.md "Subpages"; S2a of the plan of 2026-12-17) ----------
  // A page's format as its column shows it ("gallery-html", "markdown"), or null: the side's pageFormat (a runtime's: an .html by
  // its hint too, as the tree pairs it), else its record's.
  const pageFormatOf = (side, docId) => {
    if (side.pageFormat) return side.pageFormat(docId);
    const format = side.isGallery?.(docId) ? "gallery-html" : side.store.recordOf(docId)?.format ?? null;
    return isPageFormat(format) ? format : null;
  };
  // Whether the column of `side` pairs pages with folders at all (文件夹设置's 同名文件夹作为子页面; a side with no runtime: never).
  const pairsOn = (side) => Boolean(side.subpages?.());
  // The column's own rule for a folder's path (`passedOver`): what folderNameRefusal's `passed` asks.
  const passedFolder = (side) => (relative) => Boolean(side.passedOver?.(relative, true));
  // The documents of `side` in folder `dir` whose names without their extension are `stem` as the disk compares names: by a table made once
  // for as long as no record of the folder changes (its `structure`): a batch asks this of each of its pages, in a folder of thousands.
  const beside = new WeakMap(); // a store -> { version, table: Map(key -> [documents]) }
  function besideAt(side, dir, stem) {
    const keyOf = (folder, name) => `${side.nameKey(folder)}/${side.nameKey(name)}`;
    const version = side.store.structure?.() ?? null;
    let kept = beside.get(side.store);
    if (!kept || version === null || kept.version !== version) {
      kept = { version, table: new Map() };
      for (const doc of side.store.list()) {
        const key = keyOf(parentOf(doc.path), nameOf(doc.path).replace(/\.[^.]*$/, ""));
        kept.table.set(key, [...(kept.table.get(key) ?? []), doc]);
      }
      beside.set(side.store, kept);
    }
    return kept.table.get(keyOf(dir, stem)) ?? [];
  }
  /** The present pages (Gallery documents, Markdown files the column shows) of folder `dir` of `side` whose stem is `stem` as the disk compares names, but `except`'s. */
  function pagesNamed(side, dir, stem, except = null) {
    const key = side.nameKey(stem);
    return besideAt(side, dir, stem).filter((doc) => {
      if (doc.id === except) return false;
      const format = pageFormatOf(side, doc.id);
      if (!format || side.shows?.(format) === false) return false;
      const own = pageStem(nameOf(doc.path), format);
      return own !== null && side.nameKey(own) === key;
    });
  }
  // What is at `name` in folder `dir` of `side` as the disk spells it ("" the root's), as the disk compares names: { name (its own
  // spelling), kind: "dir" | "link" | "plain" (a file) } or null.
  async function entryNamed(side, dir, name) {
    const names = await fs.readdir(absolute(side, dir)).catch(() => []);
    const real = names.find((each) => side.nameKey(each) === side.nameKey(name));
    if (real === undefined) return null;
    const stat = await fs.lstat(absolute(side, joinPath(dir, real))).catch(() => null);
    if (!stat) return null;
    return { name: real, kind: stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "dir" : "plain" };
  }
  /**
   * The subpages' folder of page `fileId` of `side` (docs/folders.md "Subpages": the folder beside it of its name without its
   * extension, shared/subpages.mjs's one rule, the disk looked at now): { ok: true, dir (its path: the disk's spelling when it is
   * there, else the page's stem beside it), name, stem, there (a folder of it is there now), format, page (the page's path) }, or
   * { ok: false, reason } where it can have none: "missing" (no such document), "off" (同名文件夹作为子页面 off, or a side with no
   * column), "format" (no page: a plain page, a data file…), "name" (`why`: no folder may have its stem), "ambiguous" (another page
   * of its name beside it: neither has one), "attachments" (that name is where its pictures go), "occupied" (a file of that name is
   * there), and folderFactsRefusal's for a folder there that is no page's ("link", "unread", "legacy", "project", "workspace").
   * The tree's (folder-runtime withSubpages) and this one agree: the same rule, the same facts (the side's folderFacts).
   */
  async function pageFolder(side, fileId) {
    const record = typeof fileId === "string" ? side.store.recordOf(fileId) : null;
    if (!record || record.gone) return { ok: false, reason: "missing" };
    if (!pairsOn(side)) return { ok: false, reason: "off" };
    if (record.format === "web-html") await side.detect?.(fileId).catch(() => {}); // an .html not opened yet said for sure
    const page = side.store.recordOf(fileId)?.path ?? record.path;
    const format = pageFormatOf(side, fileId);
    const stem = format ? pageStem(nameOf(page), format) : null;
    if (stem === null) return { ok: false, reason: "format" };
    const dir = parentOf(page);
    const why = folderNameRefusal(stem, { dir, passed: passedFolder(side) });
    if (why) return { ok: false, reason: "name", why, stem };
    if (pagesNamed(side, dir, stem, fileId).length) return { ok: false, reason: "ambiguous", stem };
    if ((side.attachmentsAt?.(dir) ?? []).some((each) => side.nameKey(each) === side.nameKey(joinPath(dir, stem)))) return { ok: false, reason: "attachments", stem };
    const there = await entryNamed(side, dir, stem);
    if (!there) return { ok: true, dir: joinPath(dir, stem), name: stem, stem, there: false, format, page };
    if (there.kind === "plain") return { ok: false, reason: "occupied", stem, name: there.name };
    const folder = joinPath(dir, there.name);
    const refused = there.kind === "link" ? "link" : folderFactsRefusal(await side.folderFacts?.(folder) ?? { names: await fs.readdir(absolute(side, folder)).catch(() => []) });
    if (refused) return { ok: false, reason: refused, stem, name: there.name };
    return { ok: true, dir: folder, name: there.name, stem, there: true, format, page };
  }
  /**
   * What folder `folder` of `side` holds, looked at down to SUBPAGE_LOOK_MOST entries (`most`): { others (how many files are no
   * page's: 4.7 of the plan), names (the first three of them), cut (more entries than that: counted as others'), longest (the longest
   * path below it, in characters), count (the entries looked at) }. A link, a junction, or a folder it cannot read is another's.
   */
  async function folderHolds(side, folder, most = subpageLookMost) {
    const out = { others: 0, names: [], cut: false, longest: 0, count: 0 };
    const other = (name) => {
      out.others++;
      if (out.names.length < 3) out.names.push(name);
    };
    const walk = async (relative, attached) => {
      let entries;
      try {
        entries = await fs.readdir(absolute(side, relative), { withFileTypes: true });
      } catch {
        other(nameOf(relative));
        return;
      }
      for (const entry of entries) {
        if (out.count >= most) {
          out.cut = true;
          return;
        }
        out.count++;
        const child = joinPath(relative, entry.name);
        out.longest = Math.max(out.longest, child.length - folder.length);
        if (entry.isSymbolicLink()) other(entry.name);
        else if (entry.isDirectory()) await walk(child, attached || entry.name.toLowerCase() === "assets");
        else if (attached || SYSTEM_SMALL.has(entry.name.toLowerCase()) || SUBPAGE_PICTURE.test(entry.name)) continue;
        else {
          const id = side.store.idOf(absolute(side, child));
          if (id ? side.store.recordOf(id)?.gone : !side.store.light?.has(child)) other(entry.name); // (0.5.4: one it lists with no record yet is none of others')
        }
        if (out.cut) return;
      }
    };
    await walk(folder, false);
    return out;
  }
  // The documents of `side` in folder `folder` and below it (present records), with their paths.
  const docsIn = (side, folder) => side.store.list().filter((doc) => side.nameKey(doc.path).startsWith(`${side.nameKey(folder)}/`));
  // Whether the path `relative` of `side` (or a path of `longest` more characters below it) is past what Windows' programs open.
  const tooLong = (side, relative, longest = 0) => (side.platform ?? process.platform) === "win32" && absolute(side, relative).length + longest > PATH_MOST;
  const TOO_LONG = "路径太长（Windows 最多 260 个字符），别的程序可能打不开：换个短点的名字，或少放几层";
  // The question asked before a page goes along with a folder of files of others' (4.7 of the plan): { ok, ask: "mixed", folder, others, names, cut? }.
  const mixedAsk = (folder, holds) => ({ ok: true, ask: "mixed", folder: nameOf(folder), others: holds.others, names: holds.names, ...(holds.cut ? { cut: true } : {}) });
  /**
   * A refusal of page `fileId`'s subpages' folder (pageFolder's `{ ok: false }`), for what makes a subpage in it (create, makeFolder,
   * the import's `under`).
   */
  function subpagesRefusal(found) {
    const stem = found.stem ?? "";
    switch (found.reason) {
      case "missing": return refusal(404, "missing", "找不到这份文档");
      case "off": return refusal(409, "off", "这个文件夹的设置里关掉了「同名文件夹作为子页面」");
      case "format": return refusal(400, "format", "只有 Gallery 文档和 Markdown 能放子页面");
      case "name": return refusal(found.why === "passed" ? 400 : 409, found.why === "passed" ? "passed" : "name", folderNameSaid(found.why, stem));
      case "ambiguous": return refusal(409, "ambiguous", said("这里有两个叫「{0}」的页面，认不出子页面是谁的：先给其中一个改名", stem));
      case "attachments": return refusal(409, "name", folderNameSaid("assets", stem));
      case "occupied": return refusal(409, "taken", said("这里已经有叫「{0}」的文件了，放不了子页面的文件夹", found.name ?? stem));
      case "link": return refusal(409, "taken", said("「{0}」是一个链接（快捷方式），不能当子页面的文件夹", found.name ?? stem));
      case "project": return refusal(409, "taken", said("「{0}」文件夹是一个项目（里面有 .git 这类版本库），不能当子页面的文件夹", found.name ?? stem));
      default: return refusal(409, "taken", said("「{0}」文件夹不能当子页面的文件夹（它是旧版 Gallery 的文档或工作区，或者读不出来）", found.name ?? stem));
    }
  }
  /**
   * The subpages' folder of page `under` of `side`, made when it is not there yet (an empty folder, never over anything; not kept
   * in made.json: it holds what is made in it next, and empty again it is still the page's though the column lists it no more):
   * { ok, dir, made } or a refusal (subpagesRefusal's; 400 long past PATH_MOST on Windows). The caller holds the folder's tree.
   */
  async function subfolderOf(side, under) {
    const found = await pageFolder(side, under);
    if (!found.ok) return subpagesRefusal(found);
    if (found.there) return { ok: true, dir: found.dir, made: false };
    if (tooLong(side, found.dir, 1 + fileWords(UNTITLED_FILE).length + 5)) return refusal(400, "long", TOO_LONG);
    if (!(await reachedPlainly(side.root, absolute(side, found.dir)))) return refusal(404, "dir", NO_DIR); // (its page's folder a link to one outside now)
    let made;
    try {
      made = await side.store.makeDir(found.dir);
    } catch (error) {
      if (error?.code === "ENOENT") return refusal(404, "dir", NO_DIR);
      if (error?.code === "FENCE" || error?.code === "UNSAID") return diskRefusal(error, nameOf(found.dir));
      throw error;
    }
    if (!made) return subpagesRefusal(await pageFolder(side, under).then((again) => (again.ok ? { reason: "occupied", stem: found.stem } : again)));
    return { ok: true, dir: found.dir, made: true };
  }
  // A folder subfolderOf made taken away again (what was to be made in it was not): only while empty, never recursively.
  const unmakeFolder = (side, made) => (made?.made ? fs.rmdir(absolute(side, made.dir)).catch(() => {}) : Promise.resolve());
  // The ids of the documents in the folder page `relative` (its path) of `side` would have: its stem beside it, by the name alone
  // (what a hold takes before the disk is looked at: pageFolder's, in the hold, says whether it is the page's).
  const docsInStem = (side, relative) => {
    const name = nameOf(relative);
    const dot = name.lastIndexOf(".");
    return dot > 0 ? docsIn(side, joinPath(parentOf(relative), name.slice(0, dot))).map((doc) => doc.id) : [];
  };
  // The documents of folder `pair.from` at their paths once it is `pair.to`.
  const movedInside = (side, pair) => docsIn(side, pair.from).map((doc) => ({ docId: doc.id, from: doc.path, to: `${pair.to}${doc.path.slice(pair.from.length)}` }));
  // Why page `fileId`'s subpages' folder cannot be named `stem` in folder `dir`: another page of that stem there (neither would have the
  // folder), or the place its pictures go; or null.
  const stemRefusal = (side, dir, stem, fileId) => {
    const twin = pagesNamed(side, dir, stem, fileId)[0];
    if (twin) return refusal(409, "ambiguous", said("这里已经有「{0}」了：两个同名的页面认不出子页面是谁的，换个名字", nameOf(twin.path)));
    return (side.attachmentsAt?.(dir) ?? []).some((each) => side.nameKey(each) === side.nameKey(joinPath(dir, stem))) ? refusal(409, "name", folderNameSaid("assets", stem)) : null;
  };
  /**
   * Whether page `fileId`'s subpages' folder goes along with it renamed to `name` (its new file name, in the same folder), and to
   * where: { ok: true, pair: { from, to } | null } (null: no folder of its there, or the new name's stem that folder's very name),
   * or the reader asked first ({ ok: true, ask: "mixed", … }: it holds files of others', 4.7 of the plan) unless `choice` says
   * ("with": along; "without": the page alone, its folder left where it is, the pair parted), or a refusal: a name no folder may
   * have (409 name), a folder or a file of the new stem there (409 taken), another page of the new stem beside it (409 ambiguous:
   * neither would have the folder), the attachments' place (409 name), a path inside it past PATH_MOST on Windows (400 long).
   * Only the case of its name changed (Plan.md → plan.md): its folder's case with it. `format`: the new name's (a rename that
   * converts: convert's `name`), else the page's own.
   */
  async function folderAlong(side, fileId, { name, choice = null, format = null }) {
    const found = await pageFolder(side, fileId);
    if (!found.ok || !found.there || choice === "without") return { ok: true, pair: null };
    const stem = pageStem(name, format ?? found.format);
    if (stem === null || stem === found.name) return { ok: true, pair: null };
    const dir = parentOf(found.dir);
    const why = folderNameRefusal(stem, { dir, passed: passedFolder(side) });
    if (why) return refusal(409, "name", folderNameSaid(why, stem));
    if (side.nameKey(stem) !== side.nameKey(found.name)) {
      const there = await entryNamed(side, dir, stem);
      if (there?.kind === "dir") return refusal(409, "taken", said("这里已经有「{0}」文件夹了：换个名字（子页面的文件夹要跟着改成同名）", there.name));
      if (there) return refusal(409, "taken", said("这里已经有叫「{0}」的文件了：换个名字（子页面的文件夹要跟着改成同名）", there.name));
      const unfit = stemRefusal(side, dir, stem, fileId);
      if (unfit) return unfit;
    }
    const holds = await folderHolds(side, found.dir);
    if ((holds.others || holds.cut) && choice !== "with") return mixedAsk(found.dir, holds);
    const to = joinPath(dir, stem);
    if (tooLong(side, to, holds.longest)) return refusal(400, "long", TOO_LONG);
    return { ok: true, pair: { from: found.dir, to } };
  }
  /**
   * Whether page `fileId`'s subpages' folder goes along with it moved or deleted (docs/folders.md "Subpages"; S2b, 4.6 of the plan): {
   * ok: true, pair: { dir, name, format, holds } | null } (null: no folder of its there, no page, its column pairing none, or `choice`
   * "without": the page alone, the pair parted), or the reader asked first ({ ok: true, ask: "mixed", folder, others, names, cut? }:
   * it holds files of others', 4.7 of the plan) unless `choice` says ("with": along whatever it holds).
   */
  async function pageAlong(side, fileId, choice = null) {
    const found = await pageFolder(side, fileId);
    if (!found.ok || !found.there || choice === "without") return { ok: true, pair: null };
    const holds = await folderHolds(side, found.dir);
    if ((holds.others || holds.cut) && choice !== "with") return mixedAsk(found.dir, holds);
    return { ok: true, pair: { dir: found.dir, name: found.name, format: found.format, holds } };
  }
  // Folder `pair.from` of `side` renamed to `pair.to` (a page's subpages' folder, before its page): { ok: true } or a refusal, nothing done.
  // `moving`: a move's (S2b: its words say so), else a rename's.
  async function renameFolderOf(side, pair, { moving = false } = {}) {
    try {
      if (await side.store.renameDir(pair.from, pair.to)) return { ok: true };
    } catch (error) {
      logger.warn?.(`[gallery] ${pair.from}: not ${moving ? "moved" : "renamed"} (${error.message})`);
      if (error.code === "UNSAID" || error.code === "FENCE") return diskRefusal(error, nameOf(pair.from), { missing: NO_DIR });
      return refusal(409, "busy", moving ? said("「{0}」文件夹没能移动（可能有文件正被别的程序打开）：什么都没动", nameOf(pair.from)) : said("「{0}」文件夹没能改名（可能有文件正被别的程序打开）：什么都没改", nameOf(pair.from)));
    }
    if (goneSync(absolute(side, pair.from))) return refusal(409, "gone", moving ? said("「{0}」文件夹刚被移走或删掉了：什么都没动", nameOf(pair.from)) : said("「{0}」文件夹刚被移走或删掉了：什么都没改", nameOf(pair.from)));
    if (moving) return refusal(409, "taken", said("要移到的地方刚有了「{0}」：什么都没动", nameOf(pair.to)));
    return refusal(409, "taken", said("这里已经有「{0}」了：换个名字（子页面的文件夹要跟着改成同名）", nameOf(pair.to)));
  }
  /**
   * Folder `pair.to` of `side` put back at `pair.from` (renameFolderOf's, its page not renamed after it): { ok: true }. Where it cannot
   * go back (another program made something at its old name meanwhile, or holds a file in it): beside its old name under a free one
   * (" 2"), else left where it went; its documents' records (`inside`, movedInside's) follow it there; a refusal (409 left, `left` its
   * path) that says where. Told as one folder's move, its page not with it: `hooks.moved(inside, { kind: "dir", from, to, dest, left:
   * true })` (`to` a rename's word for where it is, `dest` a move's: each caller's own hook reads it; a batch's, whose own calls are
   * kind "many", too), so that its order, its icons and its documents follow it whoever's hook it is (the review of S2b: a move's
   * hook read `dest` alone, a batch's `items`).
   */
  async function folderBack(side, pair, inside, { moving = false } = {}) {
    try {
      if (await side.store.renameDir(pair.to, pair.from)) return { ok: true };
    } catch (error) {
      logger.warn?.(`[gallery] ${pair.to}: not put back at ${pair.from} (${error.message})`);
    }
    const dir = parentOf(pair.from);
    const names = await side.namesIn(dir);
    const free = joinPath(dir, freeName(nameOf(pair.from), "", (each) => names.has(side.nameKey(each))));
    let at = pair.to;
    try {
      if (await side.store.renameDir(pair.to, free)) at = free;
    } catch {}
    if (at === pair.from) return { ok: true }; // its old name free after all (what held it let go): back where it was
    const moved = inside.map(({ docId, from }) => ({ docId, from, to: `${at}${from.slice(pair.from.length)}` }));
    for (const { docId, to } of moved) await side.store.moveDoc(docId, to, { carried: true }).catch(() => null);
    side.store.moveDirs(pair.from, at);
    await side.hooks?.moved?.(moved, { kind: "dir", from: pair.from, to: at, dest: at, left: true });
    if (moving) return refusal(409, "left", said("没能移动，子页面的文件夹也没能放回原处：它现在在「{0}」", at), { left: at });
    return refusal(409, "left", said("没能改名，子页面的文件夹也没能改回原来的名字：它现在叫「{0}」", nameOf(at)), { left: at });
  }
  /**
   * After a rename that converts (convert's `name`) took page `from`'s subpages' folder to `pair.to` (and the original went): the
   * records of what it holds (`inside`, movedInside's) moved there, the folder's bookkeeping (hooks.moved: its order, its icons), the
   * links of what it holds (`plan`: the own entries of the plan made before) and those of the new file `made` ({ id, relative }:
   * written from the original's text, its links into the folder by the old name) written from where they stand, asked of no one.
   * Resolves to what was written of the new file (relinkAll's `written` entry: its `before`, `after`), or null.
   */
  async function pageFollowed(side, { pair, inside, from, made, plan }) {
    for (const { docId, to } of inside) await side.store.moveDoc(docId, to, { carried: true }).catch(() => null);
    side.store.moveDirs(pair.from, pair.to);
    await side.hooks?.moved?.(inside, { kind: "dir", from: pair.from, to: pair.to });
    if (plan.length) await relinkAll(side, plan);
    if (!made?.id) return null;
    const before = side.store.list({ light: true }).map((doc) => {
      const moved = inside.find((each) => each.docId === doc.id);
      return moved ? { ...doc, path: moved.from } : doc.id === made.id ? { ...doc, path: from } : doc;
    });
    const own = (await relinkPlan(side, [{ from, to: made.relative }, pair], { own: new Set([made.id]), before })).filter((entry) => entry.own);
    if (!own.length) return null;
    return (await relinkAll(side, own)).written.find((entry) => entry.docId === made.id) ?? null;
  }
  /**
   * A rename that converts undone (unconvert) that took its page's subpages' folder along (`kept.folder`: { from, to }): the folder
   * back at its old name, the records of what it holds with it; their links (and, `kept.relinked`, the others' that were written to
   * the new names) written back. The folder that cannot go back (its old name taken meanwhile, a file in it held by another program)
   * is left where it is, its documents' links still written to the original: resolves to its path then, else null.
   */
  async function folderUnfollowed(side, kept) {
    const pair = { from: kept.folder.to, to: kept.folder.from }; // the way back
    const inside = movedInside(side, pair);
    let back = false;
    const dones = inside.map(({ from, to }) => side.store.expectMove(from, to));
    try {
      back = await side.store.renameDir(pair.from, pair.to).catch((error) => {
        logger.warn?.(`[gallery] ${pair.from}: not put back at ${pair.to} (${error.message})`);
        return false;
      });
      if (back) {
        for (const { docId, to } of inside) await side.store.moveDoc(docId, to, { carried: true }).catch(() => null);
        side.store.moveDirs(pair.from, pair.to);
      }
    } finally {
      for (const done of dones) done();
    }
    if (back) await side.hooks?.moved?.(inside, { kind: "dir", from: pair.from, to: pair.to });
    const before = side.store.list({ light: true }).map((doc) => {
      const moved = back ? inside.find((each) => each.docId === doc.id) : null;
      return moved ? { ...doc, path: moved.from } : doc;
    });
    const ids = new Set(inside.map(({ docId }) => docId));
    const plan = (await relinkPlan(side, [{ from: kept.made.relative, to: kept.from.relative }, ...(back ? [pair] : [])], { skip: kept.made.id, own: ids, before }).catch(() => [])).filter((entry) => entry.own || kept.relinked);
    if (plan.length) await relinkAll(side, plan).catch((error) => logger.warn?.(`[gallery] ${kept.from.relative}: links not written back: ${error.message}`));
    return back ? null : pair.from;
  }
  // Whether `each` (a name 新建, a copy or a first title would give a page) is taken as a page's name in folder `names` (a Set of the
  // disk's names as nameKey has them): the file of that name, or a folder of its stem (the user's 2026-12-17 rule, the main session's:
  // 同名文件夹也算被占, so that a new page never pairs with a folder it has nothing to do with); `own`: a folder's key that is the
  // page's own (a draft's subpages': its first title takes it along).
  const takenAsPage = (side, names, format, own = null) => (each) => {
    if (names.has(side.nameKey(each))) return true;
    const stem = isPageFormat(format) ? pageStem(each, format) : null;
    return stem !== null && side.nameKey(stem) !== own && names.has(side.nameKey(stem));
  };

  // ---------- new ----------
  /**
   * A new document in folder `dir` of `side` ("" its root): `format` one of src/shared/new-kinds.mjs: "gallery-html" (Gallery's
   * starter), "markdown" (`# title`, or empty), "csv" and "jsonl" (a table of four columns over three empty rows: a CSV's header and lines of empty cells, a JSONL's records of four keys holding ""), "text" (an empty file), named
   * `name` (its extension the format's, the one spelling or two it has; taken: 409, never written over) or 新建's free name
   * (未命名.html, 未命名.csv…, " 2" when taken; a Gallery document's and a Markdown note's a draft its first title may rename
   * once, its record's placeholder; the others have no title, the sidebar's row goes into its rename: MF-17). Holds the
   * folder's tree. Resolves to { ok, fileId, relativePath, name, format } or a refusal.
   * 新建's free name of a page is never one whose stem a folder beside it has (未命名/ there: 未命名 2.html; the plan's 4.6, the main
   * session's 2026-12-17: 同名文件夹也算被占, so that no new page pairs with a folder it has nothing to do with); a name given is the
   * caller's (a command's: gallery new 方案.html beside 方案/ is that folder's page, as the reader asked).
   * `under` (a page's file id; docs/folders.md "Subpages"): made in that page's subpages' folder instead of `dir`, the folder made
   * first where it is not there (its answer's `madeDir`, taken away again when nothing could be made in it), refused as subfolderOf
   * refuses (off, format, name, passed, ambiguous, taken, long).
   * `stem` (a name its title gave: the runtime's stemOfTitle; S4 of the subpages' plan, a page block's new subpage, a Markdown page's
   * "/" 子页面): the free name of that stem (" 2" when taken, a folder of the stem beside it taken too), no draft its first title renames.
   */
  async function create(side, { dir: asked = "", under = null, format, name: given = null, title = "", stem: named = null } = {}) {
    const kind = newKindOf(format);
    if (!kind) return refusal(400, "format", "不能新建这种文档");
    if (given !== null) {
      const refused = typeof given === "string" ? nameRefusal(given) : "名字不能是空的";
      if (refused) return refusal(400, "name", refused);
      if (!kind.name.test(given)) return refusal(400, "name", kind.refusal);
    }
    return held([side], [], async () => {
      // A subpage (`under`, docs/folders.md "Subpages"): in its page's folder, made first where it is not there yet, taken away
      // again (empty) when nothing could be made in it.
      let folder = null;
      if (under !== null) {
        folder = await subfolderOf(side, under);
        if (!folder.ok) return folder;
      } else if (!dirThere(side, asked)) return refusal(404, "dir", NO_DIR);
      const dir = folder ? folder.dir : asked;
      let out;
      try {
        out = await createIn(side, { dir, kind, format, given, title, under: folder !== null, named: given === null && typeof named === "string" && named ? named : null });
      } finally {
        if (!out?.ok) await unmakeFolder(side, folder);
      }
      return out.ok && folder?.made ? { ...out, madeDir: folder.dir } : out;
    });
  }
  // create's file made in folder `dir` (there, held): its name given or 新建's free one (no name whose stem a folder beside it has,
  // for a page: 同名文件夹也算被占), its starter written, its record made. `under`: a subpage's (its path held to PATH_MOST on Windows).
  async function createIn(side, { dir, kind, format, given, title, under, named = null }) {
    const stem = named ?? fileWords(UNTITLED_FILE);
    const extension = kind.extension;
    const words = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
    for (let attempt = 0; attempt < (given ? 1 : 5); attempt++) {
      const names = await side.namesIn(dir);
      const taken = takenAsPage(side, names, format);
      const name = given ?? freeName(stem, extension, (each) => taken(each) || Boolean(side.store.idOf(absolute(side, joinPath(dir, each)))));
      if (given && (names.has(side.nameKey(given)) || mayBeThereSync(absolute(side, joinPath(dir, given))))) return refusal(409, "taken", "这个文件已经有了，不会覆盖它");
      const relative = joinPath(dir, name);
      // A named one's folder need not be listed (gallery new <file>): never one its column passes over (5a-S), nor the file.
      const passed = passedAt(side, relative, false);
      if (passed) return refusal(400, "passed", said("「{0}」不在侧栏列出的范围里（构建输出、依赖一类的文件夹，以点开头，写在 .gitignore 里，或者文件夹设置排除了它），Gallery 不在这里建文档", passed));
      if (under && tooLong(side, relative)) return refusal(400, "long", TOO_LONG);
      const done = side.store.creating(relative);
      try {
        // Its folder swapped for a link to one outside (before the watcher says so): nothing made there, as putConverted has it.
        if (!(await reachedPlainly(side.root, absolute(side, relative)))) return refusal(404, "dir", NO_DIR);
        if (await side.store.create(relative, await starterOf(format, { title: words }))) {
          const fileId = await side.store.add(relative, format, { placeholder: !given && !named && kind.titled });
          return { ok: true, fileId, relativePath: relative, name, format };
        }
      } catch (error) {
        if (error?.code === "ENOENT" && !dirThere(side, dir)) return refusal(404, "dir", NO_DIR); // removed since the check
        const why = notMadeSaid(error);
        if (why) return refusal(403, "access", why);
        throw error;
      } finally {
        done();
      }
    }
    return refusal(409, "taken", "没能新建文档：这个文件夹里的名字一直被占用");
  }

  // ---------- copied ----------
  /**
   * 创建副本 (5a; gallery duplicate <path>): a copy of document `fileId` of `side`, a Gallery document or a Markdown file, beside
   * it in the same folder. Named the original's name with 副本 (" copy" on a system whose language is not Chinese: the file's
   * words, ../shared/file-language.mjs; " 2" and on when taken, as 新建's names are: 周报 副本.html, 周报 副本 2.html; a folder of
   * that stem beside it takes the name too: docs/folders.md "Subpages", the copy is only this page, none of its subpages); its bytes
   * the original's, but for a Gallery document's Native ID (<head>'s gallery:id, main's data-doc-id), new: another document,
   * never the original's identity twice. Its attachments (assets/ beside it) are shared, never copied; its title the
   * original's (the column lists a folder's files by name); nothing kept of the original (history, notes) goes with it. An
   * old Gallery document, a data file and a plain page are refused. Holds the folder's tree and the original (no commit writes
   * it meanwhile). Resolves to { ok, fileId, relativePath, name, format, from } or a refusal.
   */
  async function duplicate(side, { fileId = null } = {}) {
    const record = typeof fileId === "string" ? side.store.recordOf(fileId) : null;
    if (!record || record.gone) return refusal(404, "missing", "找不到这份文档");
    const readonly = versionStoreRefusal(record.path);
    if (readonly) return readonly;
    if (side.isLegacy(fileId)) return refusal(400, "legacy", "旧版 Gallery 文档在这里只能看：可以让 Agent 迁移成单个 .html");
    if (record.format === "web-html") await side.detect?.(fileId).catch(() => {}); // an .html not opened yet said for sure
    const format = side.isGallery(fileId) ? "gallery-html" : side.store.recordOf(fileId)?.format === "markdown" ? "markdown" : null;
    if (!format) return refusal(400, "format", "只有 Gallery 文档和 Markdown 能创建副本");
    return held([side], [fileId], async () => {
      const file = side.store.fileOf(fileId);
      const from = side.store.recordOf(fileId)?.path ?? null;
      // (behind a link, a folder on its way swapped for one: none, nothing out there read)
      if (!file || from === null || !(await reachedPlainly(side.root, file))) return refusal(404, "missing", "找不到这份文档");
      let bytes;
      try {
        bytes = await fs.readFile(file);
      } catch (error) {
        if (error?.code === "ENOENT") return refusal(404, "missing", "找不到这份文档");
        throw error;
      }
      if (format === "gallery-html") {
        const text = bytes.toString("utf8");
        let splices;
        try {
          splices = headSplices(text, { nativeId: newNativeId(), syncMain: true });
        } catch {
          return refusal(400, "format", "这份文档的 <head> 读不出来，没法创建副本");
        }
        bytes = Buffer.from(withSplices(text, splices), "utf8");
      }
      const dir = parentOf(from);
      const original = nameOf(from);
      const extension = path.extname(original);
      const stem = `${original.slice(0, original.length - extension.length)}${fileWords(COPY_FILE)}`;
      for (let attempt = 0; attempt < 5; attempt++) {
        const names = await side.namesIn(dir);
        // No name whose stem a folder beside it has (its copy is no page of that folder's: 同名文件夹也算被占, the plan's 4.6).
        const taken = takenAsPage(side, names, format);
        const name = freeName(stem, extension, (each) => taken(each) || Boolean(side.store.idOf(absolute(side, joinPath(dir, each)))));
        const refused = nameRefusal(name);
        if (refused) return refusal(409, "name", refused);
        const relative = joinPath(dir, name);
        const done = side.store.creating(relative);
        try {
          if (!(await reachedPlainly(side.root, absolute(side, relative)))) return refusal(404, "dir", NO_DIR); // (swapped since it was read)
          if (await side.store.create(relative, bytes)) {
            const copy = await side.store.add(relative, format);
            return { ok: true, fileId: copy, relativePath: relative, name, format, from };
          }
        } catch (error) {
          if (error?.code === "ENOENT" && !dirThere(side, dir)) return refusal(404, "dir", NO_DIR); // removed meanwhile
          throw error;
        } finally {
          done();
        }
      }
      return refusal(409, "taken", "没能创建副本：这个文件夹里的名字一直被占用");
    });
  }

  // ---------- converted ----------
  // What a file Gallery shows read only is (the page's reasons: ./folder-text.mjs, the runtime's editable): none converts.
  const LOCKED = {
    large: "这个文件太大，只能看、不能改，所以不能转换",
    encoding: "这个文件不是 UTF-8 编码，只能看、不能改，所以不能转换",
    other: "这个文件只能看、不能改，所以不能转换",
    // A CSV and a JSONL edit past 2 MB and in other encodings, a .txt, JSON and YAML up to 20 MB (the size tiers of 2026-12-12):
    // it is the conversion that reads the whole file as UTF-8 text (MF-18b), up to 2 MB (src/shared/text-tiers.mjs TEXT_CONVERT_LIMIT).
    dataLarge: "这个文件超过 2 MB，转换要把整个文件读进来，所以不能转换",
    dataEncoding: "这个文件不是 UTF-8 编码，转换只读 UTF-8 的文字，所以不能转换",
    sheetLarge: "这个文件超过 20 MB，转换要把整个文件读进来，所以不能转换",
  };
  const DATA_LOCKED = { csv: { large: "dataLarge", encoding: "dataEncoding" }, jsonl: { large: "dataLarge", encoding: "dataEncoding" }, text: { large: "dataLarge" }, json: { large: "dataLarge" }, yaml: { large: "dataLarge" } };
  // The longest line of `text` in UTF-8 bytes (a plain text file's 1 MB a line: src/shared/text-tiers.mjs TEXT_LINE_LIMIT).
  const longestLine = (text) => text.split(/\r\n|\r|\n/).reduce((most, line) => Math.max(most, line.length * 3 > TEXT_LINE_LIMIT ? Buffer.byteLength(line) : line.length), 0);
  // (A CSV into a workbook: up to SHEET_CONVERT_LIMIT, in any encoding the table reads.)
  function lockedWhy(from, read, to = null) {
    if (to === "xlsx") return read.problem === "large" ? "sheetLarge" : read.stat.nlink > 1 ? "other" : null;
    if (read.problem) return read.problem === "encoding" ? "encoding" : "large";
    if (read.bytes.length > (from === "gallery-html" ? GALLERY_EDIT_LIMIT : TEXT_CONVERT_LIMIT)) return "large";
    if (read.stat.nlink > 1) return "other";
    if (from === "text" && (read.text.includes("\u0000") || longestLine(read.text) > TEXT_LINE_LIMIT)) return "other";
    return null;
  }
  const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
  // How many notes (批注) the reader left on file `fileId` not resolved yet (未处理; one of before kept as 待你确认 and 0.4's `done: true` read as resolved: 已完成): they stay with it (its state, by its id).
  async function notesOn(fileId) {
    if (!states) return 0;
    try {
      const kept = JSON.parse(await fs.readFile(states.for(fileId).annotations, "utf8"));
      return Array.isArray(kept?.items) ? kept.items.filter((item) => item && statusOf(item) !== "resolved").length : 0;
    } catch {
      return 0;
    }
  }
  // What names file `fromId` by its id outside its folder (its favorites, its collections' references) names `toId` instead.
  async function followReferences(side, fromId, toId) {
    await moveReferences(new Map([[folderEntryKey(side.id, fromId), folderEntryKey(side.id, toId)]]), { data }).catch((error) => logger.warn?.(`[gallery] favorites not followed: ${error.message}`));
    await changeCollections((value) => {
      let changed = false;
      for (const collection of value.list) {
        for (const item of allItems(collection.items)) {
          if (item.file !== fromId) continue;
          item.file = toId;
          const hint = hintFor(files, toId);
          if (hint) item.hint = hint;
          changed = true;
        }
      }
      return changed ? { changed } : { unchanged: true };
    }, { data }).catch((error) => logger.warn?.(`[gallery] collections not followed: ${error.message}`));
  }
  // The identity of the file at `file` (its volume and its file id), or null where the disk gives none (0: some network shares).
  const identityOf = async (file) => {
    const stat = await fs.stat(file, { bigint: true }).catch(() => null);
    return stat && stat.ino ? { dev: String(stat.dev), ino: String(stat.ino) } : null;
  };
  /**
   * Picture `bytes` of a conversion put at `target` (in assets/ beside the converted file: S3-11 of the 2026-12-13 cross-check,
   * the pictures part of the conversion): written whole under a hidden name of its own beside it (`.<name>.<pid>.<time>.<hex>.tmp`,
   * a write's temp file: a process ended in the middle leaves no part of it at its name, and the next write there sweeps it,
   * sweepBeside), then moved to its name by a move that never replaces (moveNoReplace). Resolves to "made" (written now),
   * "there" (a file of that name holding these very bytes: the import names a picture by its bytes, so the same picture) or
   * "other" (a file of that name holding other bytes, or one it cannot read: never written over, never taken for it). The
   * folder it made (assets/) into `mine.dir`. Throws where it cannot be written (its temp file taken away again).
   */
  async function placePicture(target, bytes, mine) {
    const same = async () => ((await fs.readFile(target).catch(() => null))?.equals(bytes) ? "there" : "other");
    if (await fs.lstat(target).catch(() => null)) return same();
    const dir = await fs.mkdir(path.dirname(target), { recursive: true });
    if (dir && !mine.dir) mine.dir = dir;
    await sweepBeside(target);
    const temp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${Date.now()}.${randomBytes(3).toString("hex")}.tmp`);
    try {
      await fs.writeFile(temp, bytes, { flag: "wx" });
      await moveNoReplace(temp, target);
      return "made";
    } catch (error) {
      if (error.code === "EEXIST" && (await fs.lstat(target).catch(() => null))) return same(); // put at its name meanwhile
      throw error;
    } finally {
      await fs.rm(temp, { force: true }).catch(() => {});
    }
  }
  /**
   * The file a conversion made (`made`: { id, relative, name }) taken away again (a conversion undone, by its rollback or its
   * 撤销), only while it is still what the conversion wrote (Astra's review of 2026-12-12, High 1: the rollback took away by its
   * name whatever was there, an editor's save of it since too). `hash`: the sha256 of the bytes it wrote; `identity`: the file
   * as it was made (identityOf), another one at its name since (an editor that saves by renaming a file of its own over it) not
   * the conversion's. First moved aside under a hidden name beside it (one volume: a rename, nothing copied; a program that
   * writes the path after that writes a file of its own there), then its bytes read there: the conversion's, it is taken away
   * and its record forgotten (what is kept of it set aside: ./document-states.mjs archive), never through the bin (its bytes
   * the conversion's own); not, it goes back where it was, or, the name taken meanwhile, beside it under a free name (its record
   * moved there), said. Resolves to { discarded: true }, { gone: true } (no file there: its record forgotten), or { kept:
   * relative } (another's, left at `relative`, its folder's). Throws where it cannot be moved aside (another program holding
   * it): the caller says so. What a program that kept the file open writes through its handle between the read and the
   * removal is lost (docs/folders.md "Converting"); a process ended between the move and the read leaves the hidden file.
   */
  async function discardMade(side, made, { hash, identity = null }) {
    const file = absolute(side, made.relative);
    const forget = async () => {
      const tag = `convert-${randomBytes(4).toString("hex")}`;
      await side.store.trashDocs([made.id], tag);
      await side.store.dropTrashed(tag);
    };
    const there = await identityOf(file);
    if (!there && !(await fs.lstat(file).catch(() => null))) {
      await forget();
      return { gone: true };
    }
    if (identity && there && (there.dev !== identity.dev || there.ino !== identity.ino)) return { kept: made.relative };
    const aside = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${Date.now()}.${randomBytes(3).toString("hex")}.discard`);
    await moveNoReplace(file, aside);
    const bytes = await fs.readFile(aside).catch(() => null);
    if (bytes && sha(bytes) === hash) {
      await fs.rm(aside, { force: true }).catch((error) => logger.warn?.(`[gallery] ${aside}: not taken away (${error.message})`));
      await forget();
      return { discarded: true };
    }
    // Another's: back where it was, never over a file that came at its name meanwhile (beside it under a free name then).
    try {
      await moveNoReplace(aside, file);
      return { kept: made.relative };
    } catch (error) {
      if (error.code !== "EEXIST") {
        logger.warn?.(`[gallery] ${aside}: not moved back to ${file} (${error.message})`);
        throw Object.assign(new Error(`${made.relative}, changed since it was converted, left as ${aside}`), { code: "ASIDE", aside });
      }
    }
    const dir = parentOf(made.relative);
    const extension = path.extname(made.name);
    for (let attempt = 0; attempt < 5; attempt++) {
      const names = await side.namesIn(dir);
      const name = freeName(made.name.slice(0, made.name.length - extension.length), extension, (each) => names.has(side.nameKey(each)) || Boolean(side.store.idOf(absolute(side, joinPath(dir, each)))));
      const relative = joinPath(dir, name);
      const done = side.store.expectMove(made.relative, relative);
      try {
        await moveNoReplace(aside, absolute(side, relative));
        await side.store.moveDoc(made.id, relative).catch(() => null);
        return { kept: relative };
      } catch (error) {
        if (error.code !== "EEXIST") throw Object.assign(new Error(`${made.relative}, changed since it was converted, left as ${aside}`), { code: "ASIDE", aside });
      } finally {
        done();
      }
    }
    throw Object.assign(new Error(`${made.relative}, changed since it was converted, left as ${aside}`), { code: "ASIDE", aside });
  }
  // Why the system's bin takes no file (./system-trash.mjs REASONS): it has none there, or it said no (another program holds the file).
  const NO_BIN = new Set(["network", "drive", "policy", "nuke", "size", "cloud", "long", "refused", "off"]);
  const unconverts = new Map(); // a conversion's 撤销: id -> { at, side id, handle, original, made } (a workbook's: { at, side, book, files })

  /**
   * 转换为 › (MF-18a; docs/folders.md "Converting"): document `fileId` of `side` converted into format `to` (src/shared/conversions.mjs:
   * a Gallery document, a Markdown file and a plain text file into each other), in place: a new file beside it, its name the
   * original's with the target's extension (" 2" and on when taken, as 新建's), the original into the system's recycle bin (as a
   * delete puts it: restorable there, its records "missing" and `recycled`, its history and notes kept by its id), what names the
   * original (its favorites, its collections' references) naming the new one, the new one's history begun with what it was made
   * as (kind "convert"). What the converter says it loses (src/transfer/convert/), and the notes the original keeps: when any,
   * nothing done but { ok, ask: "lossy", losses, version } (`version`: the original's bytes' hash), done when asked again with
   * `confirm` that version (a file changed since is asked about again). A file Gallery shows read only (too large, not UTF-8, a
   * hard link, a plain text's NUL or long line) is refused, and so is a target its folder's settings hide. Holds the folder's
   * tree and the original (no commit writes it meanwhile); the original read again before it goes, and the bin's refusal, undo the
   * new file (taken away, its record forgotten): never two files and a success, never the original gone with no file for it.
   * `hooks.converted({ from, to })`. Resolves to { ok, from: { id, relative, format }, made: { id, relative, name, format }, undo,
   * lost, lossless, losses } or a refusal.
   * A workbook (src/shared/conversions.mjs keepsOriginal) is another story: convertBook, its CSV files beside it, `sheets` which of its sheets.
   * `name` (a rename that converts, the user's 2026-12-16: 重命名的时候……如果修改后是支持转换的格式，那就一起转换了; src/shared/conversions.mjs
   * renamePlan): the converted file's name, its extension one of `to`'s (".htm" a Gallery document's too; else 400 name), the stem the
   * converters name it by (a text's Gallery document titled by it, a Gallery document's title line kept in a text when it differs);
   * taken in its folder (by another file: the original's own name never is, its extension another format's): 409 taken, asked before
   * anything converts and again as it is made, never " 2" and never written over. One step: the original's name and file back by its 撤销.
   * A rename's links (the tree-menus review, 2026-12-16: a rename asks about them, so a rename that converts does too): other documents
   * whose links lead to the original are asked about first, as rename asks (`links` absent: { ask: true, count, names, pages?, props?,
   * propsOnly? }, nothing done, before the lossy question); "update" writes them to the new name once it is made (`updated`, `missed`,
   * `propsLeft`, as rename's: a vault's front matter links left as written named, ob-relink), "keep" leaves them; its 撤销 writes them
   * back (unconvert). `versions`: how many versions the original's history keeps (they stay with it,
   * by its id, back with its 撤销: the workbench says so). An icon of its own (meta.json's) a Gallery document does not keep there (its
   * header's is its own): one of a Markdown file or a text converted into a Gallery document is among `losses` (页面图标); into any other
   * format the runtime's `converted` hook gives the new file the original's icon and look.
   */
  async function convert(side, { fileId = null, to = null, confirm = null, name = null, links = null, folder: choice = null, sheets = null } = {}) {
    const record = typeof fileId === "string" ? side.store.recordOf(fileId) : null;
    if (!record || record.gone) return refusal(404, "missing", "找不到这份文档");
    const readonly = versionStoreRefusal(record.path);
    if (readonly) return readonly;
    if (side.isLegacy(fileId)) return refusal(400, "legacy", "旧版 Gallery 文档在这里只能看：可以让 Agent 迁移成单个 .html");
    if (record.format === "web-html") await side.detect?.(fileId).catch(() => {}); // an .html not opened yet said for sure
    const from = side.isGallery(fileId) ? "gallery-html" : side.store.recordOf(fileId)?.format ?? null;
    if (typeof to !== "string" || !converts(from, to)) return refusal(400, "format", "这种文件不能转换成这个格式");
    if (side.shows && !side.shows(to)) return refusal(409, "hidden", "文件夹设置里没有显示这种格式：转换出的文件不会列在侧栏里，没有转换");
    // The name a rename gave it: whole, its extension the target's.
    const given = name === null ? null : typeof name === "string" ? name.trim() : "";
    if (given !== null) {
      const refused = nameRefusal(given);
      if (refused) return refusal(409, "name", refused);
      if (!targetExtensions(to).includes(path.extname(given).toLowerCase())) return refusal(400, "name", "名字的扩展名和要转换成的格式对不上");
    }
    if (keepsOriginal(from)) return convertBook(side, { fileId, from, to, given, sheets });
    // A rename's: the documents whose links it may write held with it (as rename holds them: no commit writes one meanwhile), and
    // those in its subpages' folder (docs/folders.md "Subpages": the folder goes along with its new name).
    const inFolder = given !== null && pairsOn(side) ? docsInStem(side, record.path) : [];
    return held([side], given !== null ? [fileId, ...inFolder, ...linkers(side)] : [fileId], async () => {
      const relative = side.store.recordOf(fileId)?.path ?? null;
      const file = side.store.fileOf(fileId);
      const read = file && relative !== null ? await side.textOf(fileId, to === "xlsx" ? { limit: SHEET_CONVERT_LIMIT } : undefined) : null;
      if (!read) return refusal(404, "missing", "找不到这份文档");
      const why = lockedWhy(from, read, to);
      if (why) return refusal(409, "locked", LOCKED[DATA_LOCKED[from]?.[why] ?? why]);
      const version = sha(read.bytes);
      const dir = parentOf(relative);
      const original = nameOf(relative);
      const stem = given !== null ? given.slice(0, given.length - path.extname(given).length) : original.slice(0, original.length - path.extname(original).length) || original;
      // Its name taken by another file: said before anything is read or asked (a lossy question answered, then refused, would be one too many).
      if (given !== null && (await side.namesIn(dir)).has(side.nameKey(given))) return refusal(409, "taken", said("这个文件夹里已经有「{0}」了", given));
      // A rename's subpages' folder (docs/folders.md "Subpages"): along with the new name, as rename takes it (folderAlong: asked
      // first where it holds files of others', refused where the new stem cannot be its name). Into a format that is no page's (a text):
      // the new file has no subpages, the folder left where it is.
      const along = given !== null && isPageFormat(to) ? await folderAlong(side, fileId, { name: given, format: to, choice }) : { ok: true, pair: null };
      if (!along.ok || along.ask) return along;
      const pair = along.pair;
      const inside = pair ? movedInside(side, pair) : [];
      // A rename's links: asked first (before the lossy question: the rename itself is what they are asked about), as rename's. Those
      // of what is in its folder are its own (written once it is converted, asked of no one).
      const unseen = notesOf(side);
      const plan = given !== null ? await relinkPlan(side, [{ from: relative, to: joinPath(dir, given) }, ...(pair ? [pair] : [])], { skip: fileId, notes: unseen, ...(pair ? { own: new Set(inside.map(({ docId }) => docId)) } : {}) }) : [];
      const others = plan.filter((entry) => !entry.own);
      if (others.length && links !== "update" && links !== "keep") return asked(unseen, others);
      const { convertDocument } = await import("../transfer/convert/index.mjs");
      const { iconLost, lossWords } = await import("../transfer/convert/losses.mjs");
      let converted;
      let broken = 0; // the characters of a CSV its table shows as U+FFFD: bytes that are none of its encoding's
      try {
        const place = makePlace({ fileId, folderId: side.folderId, sourcePath: file, baseDir: path.dirname(file), resourceRoot: side.root, locationRevision: "convert", relativePath: relative });
        // A CSV's read as its table shows it: the dialect and the encoding its open table has or the reader chose (side.tableDialect), else
        // those worked out as the table works them out (src/formats/csv/ csvReading), whatever else its bytes might be read as.
        const reading = from === "csv" ? csvReading(read.bytes, { name: original, held: (await side.tableDialect?.(fileId, read.stat).catch(() => null)) ?? null }) : null;
        const csv = reading ? wordsIn(read.bytes, reading.dialect.encoding) : null;
        broken = csv?.broken ?? 0;
        // A Markdown file's: its folder's dialect (a vault's Obsidian syntax, wikilinks, line breaks) and the pictures its embeds name,
        // found here as the folder finds them (the worker has no index of the folder: ./wiki-pictures.mjs). A Gallery document into
        // Markdown: its folder's dialect too (a vault's ==highlight==, its line breaks, ![[embed]]: src/transfer/markdown.mjs).
        const markdown = from === "markdown" && to === "gallery-html";
        const markdownOut = from === "gallery-html" && to === "markdown";
        const linking = markdown || markdownOut ? side.linking?.() ?? {} : null;
        const wikiTargets = markdown && linking?.wikilinks ? await (await import("../transfer/convert/wiki-pictures.mjs")).wikiTargetsOf(read.text, file, (name) => side.wikiPicture?.(fileId, name)) : {};
        const dialect = reading ? { ...reading.dialect, eol: eolOf(reading.sample, reading.dialect.quote) } : linking;
        const source = csv ? csv.text : read.text;
        // (into a workbook: what Gallery keeps of its columns with it)
        const kept = to === "xlsx" ? await side.columnsOf?.(fileId).catch(() => null) ?? null : null;
        converted = await convertDocument({ from, to, text: source.replace(/^﻿/, ""), file, stem, place, root: side.root, dialect, wikiTargets, ...(kept ? { kept } : {}), ...(convertRun ? { run: convertRun } : {}) });
      } catch (error) {
        logger.warn?.(`[gallery] ${file} not converted to ${to}: ${error.stack ?? error.message}`);
        // Past its time (or its worker's heap) both ways: said so, the original where it was.
        if (error?.limit) return refusal(409, "slow", "这个文件转换得太久，没有转换（原文件没动）");
        return refusal(500, "convert", "没能转换这个文件");
      }
      // The source reads as no file of its format (a JSON with a syntax error, a JSONL line that is no JSON): nothing converted.
      if (converted.unreadable) return refusal(409, "unreadable", converted.unreadable);
      const notes = await notesOn(fileId);
      // Its own icon (meta.json's) into a Gallery document, whose icon is its header's: not kept (the converter writes none).
      const icon = to === "gallery-html" && from !== "gallery-html" && (await ownIconOf(fileId)) ? 1 : 0;
      const lossless = converted.lossless && notes === 0 && icon === 0 && broken === 0;
      const losses = [...converted.losses, ...lossWords([["csv-bytes", broken]]), ...(notes ? lossWords([["annotations", notes]]) : []), ...(icon ? [iconLost()] : [])];
      if (!lossless && confirm !== version) return { ok: true, ask: "lossy", losses, version };
      // The conversion itself (the new file made, checked, the original into the bin): its answer.
      const convertOn = async () => {
        const bytes = converted.same ? read.bytes : converted.bytes ?? Buffer.from(converted.text, "utf8");
        const extension = given !== null ? path.extname(given) : EXTENSION_OF[to];
        const placed = await putConverted(side, { dir, given, stem, extension, to, bytes });
        if (!placed.ok) return placed;
        const { made } = placed;
        const madeFile = absolute(side, made.relative);
        const hash = sha(bytes);
        // The pictures it puts into assets/ and those it finds there ({ name, target, hash, made }), and assets/ when it made it:
        // what the last check holds it to, and, undone, what it takes away again (its own alone, while they hold what it wrote;
        // assets/ while it is empty). S3-11 of the 2026-12-13 cross-check.
        const pictures = [];
        const mine = { dir: null };
        const unplace = async () => {
          for (const each of pictures) {
            if (!each.made) continue;
            const now = await fs.readFile(each.target).catch(() => null);
            if (now && sha(now) === each.hash) await fs.rm(each.target, { force: true }).catch((error) => logger.warn?.(`[gallery] ${each.target}: not taken away (${error.message})`));
          }
          if (mine.dir) await fs.rmdir(mine.dir).catch(() => {});
        };
        // Undone: the new file taken away while it is the conversion's (said when it is not, or could not be: never two files
        // and a success, never another program's save of it taken away: High 1 of Astra's review), its pictures with it (one
        // it left, another's or written over since: they stay, it names them).
        const undoMade = async (message) => {
          let out;
          try {
            out = await discardMade(side, made, { hash, identity: made.identity });
          } catch (error) {
            logger.warn?.(`[gallery] ${made.relative}, converted, not taken away again: ${error.message}`);
            if (error.code === "ASIDE") return refusal(409, "left", said("没有转换。转换出的「{0}」在这期间被别的程序改过，没有删；它没能放回原处，留在同一个文件夹里的隐藏文件「{1}」里", made.name, path.basename(error.aside)));
            const now = await fs.readFile(madeFile).catch(() => null);
            if (now && sha(now) !== hash) return refusal(409, "left", said("没有转换。转换出的「{0}」在这期间被别的程序改过，留着没有删", made.name), { kept: made.relative });
            return refusal(409, "left", said("没有转换，但转换出的「{0}」没能删掉，请自己删掉它", made.name));
          }
          if (out.kept === made.relative) return refusal(409, "left", said("没有转换。转换出的「{0}」在这期间被别的程序改过，留着没有删", made.name), { kept: out.kept });
          if (out.kept) return refusal(409, "left", said("没有转换。转换出的「{0}」在这期间被别的程序改过，原来的名字又被占用了，它留在了「{1}」", made.name, out.kept), { kept: out.kept });
          await unplace();
          return refusal(409, "undone", message);
        };
        // The original no longer where it was (another program moved or deleted it, or the bin's answer unclear with it gone from
        // its place): the new file kept, said, never taken away; what it holds may be all there is of those words outside the bin.
        const keepMade = (message) => refusal(409, "left", message, { kept: made.relative });
        const ORIGINAL_GONE = () => said("原文件在转换的时候不见了（可能被别的程序移走或删掉了），转换出的「{0}」留着没有删", made.name);
        const CHANGED = "文件刚被改过（例如 Agent 正在写入），没有转换：请再试一次";
        // The original as it was read: "same", "changed" (an Agent's write since: converted is not what it holds now; one that
        // cannot be read now, held by another program, as well), or "gone".
        const originalNow = async () => {
          const now = await fs.readFile(file).catch(() => null);
          if (now) return sha(now) === version ? "same" : "changed";
          return (await fs.lstat(file).catch(() => null)) ? "changed" : "gone";
        };
        const first = await originalNow();
        if (first === "gone") return keepMade(ORIGINAL_GONE());
        if (first === "changed") return undoMade(CHANGED);
        // Pictures the Markdown names that the conversion could not find again where they are (a picture of the web the import
        // downloaded): beside it in assets/ (named by their bytes), each written whole or found there with its very bytes; one that
        // cannot be (a write that fails, a disk full, a file of its name with other bytes, a place the folder's fence does not
        // let Gallery write): nothing converted, never a document that names a picture not there (S3-11).
        for (const { name, bytes: picture } of converted.copies ?? []) {
          const target = path.join(absolute(side, dir), "assets", name);
          let placed = "fenced";
          if (side.store.allowed(target)) {
            try {
              placed = await placePicture(target, picture, mine);
            } catch (error) {
              logger.warn?.(`[gallery] ${target}: a converted file's picture not written (${error.message})`);
              placed = "failed";
            }
          }
          if (placed === "made" || placed === "there") pictures.push({ name, target, hash: sha(picture), made: placed === "made" });
          else if (placed === "other") return undoMade(said("没有转换：assets 文件夹里已经有一个叫「{0}」的文件，和转换出的文档要用的图片不一样", name));
          else return undoMade(said("没有转换：转换出的文档要用的图片「{0}」没能写进 assets 文件夹", name));
        }
        if (states && !converted.bytes) await keepVersionIn(states.for(made.id).history, bytes.toString("utf8"), { by: "reader", kind: "convert" }, { extension }).catch(() => null);
        // Right before the bin (S3-11): the original still what was converted, the new file still the conversion's (its bytes,
        // its identity), its pictures still as they were written or found; else nothing converted, the original gone keeping the
        // new file. What another program writes into the original between this and the bin taking it goes to the bin with it (its
        // 撤销 brings that back: docs/folders.md "Not yet").
        const last = await originalNow();
        if (last === "gone") return keepMade(ORIGINAL_GONE());
        if (last === "changed") return undoMade(CHANGED);
        const holds = await fs.readFile(madeFile).catch(() => null);
        const there = holds ? await identityOf(madeFile) : null;
        if (!holds || sha(holds) !== hash || (made.identity && there && (there.dev !== made.identity.dev || there.ino !== made.identity.ino))) return undoMade(said("没有转换：转换出的「{0}」在这期间被移走或删掉了", made.name));
        for (const each of pictures) {
          const now = await fs.readFile(each.target).catch(() => null);
          if (!now || sha(now) !== each.hash) return undoMade(said("没有转换：转换出的文档要用的图片「{0}」在这期间被移走或改过了", each.name));
        }
        // A bin that throws (its own records not written: a freedesktop bin's info file, say) is one that said no: the new file
        // undone while the original is still in its place; no longer there (gone right before the bin, or a bin that took it and
        // then failed: its answer unclear), the new file kept and said (S3-11).
        const put = await trash.put(file).catch((error) => ({ ok: false, reason: "put", message: error.message }));
        if (!put.ok) {
          if (!(await fs.lstat(file).catch(() => null))) {
            return keepMade(put.reason === "missing" ? ORIGINAL_GONE() : said("系统回收站没有说清楚原文件进去了没有，原文件已经不在原处（可能在系统回收站里），转换出的「{0}」留着没有删", made.name));
          }
          if (put.reason === "missing") return undoMade(CHANGED); // not there for the bin, there again now: saved by a rename
          return undoMade(NO_BIN.has(put.reason)
            ? "原文件进不了系统回收站（它在网络位置或移动盘上，或者这台电脑设置了删除时不进回收站），所以没有转换"
            : "原文件没能移到系统回收站（可能正被别的程序占用），所以没有转换");
        }
        await files.update(fileId, { state: "missing", recycled: new Date().toISOString(), placeholder: null, trashed: null }).catch(() => {});
        await followReferences(side, fileId, made.id);
        prune();
        const undo = put.handle ? randomBytes(9).toString("base64url") : null;
        const answer = { from: { id: fileId, relative, format: from }, made: { id: made.id, relative: made.relative, name: made.name, format: to } };
        // A rename's links written to the new name (its 撤销 writes them back: `relinked`).
        const updated = links === "update" && others.length ? await relinkAll(side, others) : { count: 0, missed: [], propsLeft: [] };
        const versions = given !== null && states ? (await listVersionsIn(states.for(fileId).history).catch(() => [])).length : 0;
        // Its subpages' folder renamed with it (`folder`): back with its 撤销 (unconvert).
        if (undo) unconverts.set(undo, { at: Date.now(), side: side.id, handle: put.handle, ...answer, hash, identity: made.identity, relinked: updated.count > 0, ...(pair ? { folder: { from: pair.from, to: pair.to } } : {}) });
        // Converted by now (the original in the bin, the new file there): what the column does after is no failure of it (the
        // answer, its 撤销 with it, still given).
        await Promise.resolve(side.hooks?.converted?.(answer)).catch((error) => logger.warn?.(`[gallery] ${made.relative}, converted, not listed: ${error.message}`));
        return { ok: true, ...answer, undo, lost: Boolean(put.lost), lossless, losses: lossless ? [] : losses, ...(given !== null ? { updated: updated.count, missed: [...updated.missed, ...unseen.missed(links)], propsLeft: updated.propsLeft ?? [], versions, ...unseen.said() } : {}) };
      };
      // Its subpages' folder renamed first (the more likely to fail: a file another program holds open in it), then the conversion;
      // the original still where it was after it (not converted), the folder back (folderBack); gone (converted, or the new file kept
      // with the original gone), the records of what the folder holds follow it there and their links, and the new file's into the
      // folder, are written (pageFollowed).
      const dones = inside.map(({ from: was, to: next }) => side.store.expectMove(was, next));
      try {
        if (pair) {
          const first = await renameFolderOf(side, pair);
          if (!first.ok) return first;
        }
        let result;
        try {
          result = await convertOn();
        } catch (error) {
          if (pair && (await fs.lstat(file).catch(() => null))) await folderBack(side, pair, inside);
          throw error;
        }
        if (!pair) return result;
        if (await fs.lstat(file).catch(() => null)) {
          const back = await folderBack(side, pair, inside);
          return back.ok ? result : back;
        }
        const madeNow = result.ok ? result.made : result.kept ? { id: side.store.idOf(absolute(side, result.kept)), relative: result.kept } : null;
        const wrote = await pageFollowed(side, { pair, inside, from: relative, made: madeNow, plan: plan.filter((entry) => entry.own) });
        // The new file's links into its folder written after it was made: its 撤销 knows it by what it holds now (what this wrote over
        // the conversion's own bytes; another's write meanwhile still refuses it, "changed").
        const kept = result.ok && result.undo ? unconverts.get(result.undo) : null;
        if (kept && wrote && sha(Buffer.from(wrote.before, "utf8")) === kept.hash) {
          const madeFile = absolute(side, result.made.relative);
          const now = await fs.readFile(madeFile).catch(() => null);
          if (now && now.toString("utf8") === wrote.after) {
            kept.hash = sha(now);
            kept.identity = (await identityOf(madeFile)) ?? kept.identity;
          }
        }
        return result.ok ? { ...result, folder: { from: pair.from, to: pair.to } } : result;
      } finally {
        for (const done of dones) done();
      }
    });
  }
  // Document `fileId`'s own icon as its meta.json keeps it (the reader's: an emoji, an icon, a picture), or null.
  async function ownIconOf(fileId) {
    if (!states) return null;
    const kept = await fs.readFile(states.for(fileId).meta, "utf8").then(JSON.parse, () => null);
    return kept && typeof kept.icon === "string" && kept.icon ? kept.icon : null;
  }

  // A converted file written in folder `dir` under the name `given` (taken: 409), or `stem` and `extension` (" 2" when taken): { ok,
  // made: { id, relative, name, identity } } (`identity`: the file as it was made, what its rollback and its 撤销 hold it to besides
  // its bytes: High 1), or a refusal.
  async function putConverted(side, { dir, given = null, stem, extension, to, bytes }) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const names = await side.namesIn(dir);
      const taken = (each) => names.has(side.nameKey(each)) || Boolean(side.store.idOf(absolute(side, joinPath(dir, each))));
      if (given !== null && taken(given)) return refusal(409, "taken", said("这个文件夹里已经有「{0}」了", given));
      const name = given ?? freeName(stem, extension, taken);
      const refused = nameRefusal(name);
      if (refused) return refusal(409, "name", refused);
      const target = joinPath(dir, name);
      const passed = passedAt(side, target, false);
      if (passed) return refusal(400, "passed", said("「{0}」不在侧栏列出的范围里（构建输出、依赖一类的文件夹，以点开头，写在 .gitignore 里，或者文件夹设置排除了它），Gallery 不在这里建文档", passed));
      const done = side.store.creating(target);
      try {
        // Its folder swapped for a link to one outside since the original was read: nothing written there (as moveAcross has it).
        if (!(await reachedPlainly(side.root, absolute(side, target)))) return refusal(404, "dir", NO_DIR);
        if (await side.store.create(target, bytes)) return { ok: true, made: { id: await side.store.add(target, to), relative: target, name, identity: await identityOf(absolute(side, target)) } };
      } catch (error) {
        if (error?.code === "ENOENT" && !dirThere(side, dir)) return refusal(404, "dir", NO_DIR); // removed meanwhile
        const why = notMadeSaid(error);
        if (why) return refusal(403, "access", why);
        throw error;
      } finally {
        done();
      }
    }
    return refusal(409, "taken", "没能转换：这个文件夹里的名字一直被占用");
  }

  /**
   * A workbook's sheets as CSV files beside it (docs/folders.md "Converting"): the workbook stays where it is, untouched (a CSV has no
   * other sheet, no formula and no look), so nothing is asked of what is lost, of links to it, nor put in the bin. Read by the
   * workbooks' own workers (./sheet-worker.mjs csv), a sheet a file: `<workbook>.csv` of its one sheet, `<workbook>-<sheet>.csv` where it
   * has more, `given` (a rename that converts) the workbook's part of those names, or the whole name of the one file made. `sheets`
   * the places of those asked for; none said and more than one there: { ok, ask: "sheets", sheets: [{ index, name, hidden }], active },
   * nothing done. All of them made, or none (one that could not be: those before it taken away again).
   * `hooks.made({ from, made })`. Resolves to { ok, kept: true, from, made: [{ id, relative, name, format }], uncalculated (the cells
   * whose formula has no result in the file, left empty), undo } or a refusal.
   */
  async function convertBook(side, { fileId, from, to, given = null, sheets = null }) {
    return held([side], [fileId], async () => {
      const relative = side.store.recordOf(fileId)?.path ?? null;
      const read = relative !== null ? await side.textOf(fileId) : null; // (its stat alone: a file of bytes; none for one behind a link)
      if (!read) return refusal(404, "missing", "找不到这份文档");
      const dir = parentOf(relative);
      const ending = given !== null ? path.extname(given) : EXTENSION_OF[to];
      const whole = given ?? nameOf(relative);
      const stem = whole.slice(0, whole.length - path.extname(whole).length) || whole;
      const [{ runSheet }, { limitsOf }, { notConvertedSaid }] = await Promise.all([import("./sheet-pool.mjs"), import("../formats/xlsx/index.mjs"), import("./sheet-said.mjs")]);
      const asked = Array.isArray(sheets) && sheets.length ? sheets.filter(Number.isInteger) : null;
      const { result } = await runSheet("csv", { file: side.store.fileOf(fileId), sheets: asked }, { key: `csv ${fileId}`, limits: limitsOf(process.env) }).done;
      if (!result?.ok) return refusal(409, result?.problem ?? "complex", notConvertedSaid(result?.problem ?? "complex", { sheet: result?.sheet }));
      if (!result.csvs) return { ok: true, ask: "sheets", sheets: result.sheets, active: result.active };
      const alone = result.sheets.length === 1 || (given !== null && result.csvs.length === 1);
      const made = [];
      const undone = async (answer) => {
        for (const each of made) await discardMade(side, each, each).catch((error) => logger.warn?.(`[gallery] ${each.relative}, converted, not taken away again: ${error.message}`));
        return answer;
      };
      try {
        for (const csv of result.csvs) {
          const bytes = Buffer.from(csv.bytes.buffer, csv.bytes.byteOffset, csv.bytes.byteLength);
          // (what a sheet's name may hold and a file's may not)
          const placed = await putConverted(side, { dir, given: alone ? given : null, stem: alone ? stem : `${stem}-${csv.name.replace(/[<>|"]/g, "_").trim()}`, extension: ending, to, bytes });
          if (!placed.ok) return await undone(placed);
          made.push({ ...placed.made, format: to, hash: sha(bytes) });
          if (states && bytes.length <= TEXT_CONVERT_LIMIT) await keepVersionIn(states.for(placed.made.id).history, bytes.toString("utf8"), { by: "reader", kind: "convert" }, { extension: ending }).catch(() => null);
        }
      } catch (error) {
        await undone(null);
        throw error;
      }
      prune();
      const undo = randomBytes(9).toString("base64url");
      const answer = { from: { id: fileId, relative, format: from }, made: made.map(({ id, relative: at, name, format }) => ({ id, relative: at, name, format })) };
      unconverts.set(undo, { at: Date.now(), side: side.id, book: answer.from, files: made });
      await Promise.resolve(side.hooks?.made?.(answer)).catch((error) => logger.warn?.(`[gallery] ${relative}, converted, not listed: ${error.message}`));
      return { ok: true, kept: true, ...answer, uncalculated: result.csvs.reduce((sum, each) => sum + each.uncalculated, 0), undo };
    });
  }
  // Its 撤销: the CSV files it made taken away, each while it holds what the conversion wrote (one written to since stays, `left` their
  // names; all of them so: refused); the workbook was never touched. `hooks.unmade({ from, made })` (those gone).
  async function unconvertBook(side, undo, kept) {
    return held([side], kept.files.map(({ id }) => id), async () => {
      const gone = [];
      const left = [];
      for (const each of kept.files) {
        const record = side.store.recordOf(each.id);
        const relative = record && !record.gone ? record.path : null;
        const bytes = relative !== null ? await fs.readFile(absolute(side, relative)).catch(() => null) : null;
        if (relative !== null && bytes && sha(bytes) !== each.hash) {
          left.push(nameOf(relative));
          continue;
        }
        if (relative === null) continue; // taken away by the reader already
        const out = await discardMade(side, { ...each, relative }, each).catch((error) => {
          logger.warn?.(`[gallery] ${relative}, converted, not taken away by its undo: ${error.message}`);
          return { kept: relative };
        });
        if (out.kept) left.push(nameOf(out.kept));
        else gone.push({ id: each.id, relative });
      }
      if (!gone.length && left.length) return refusal(409, "changed", "转换之后这个文件又改过了，没有撤销，免得丢掉这些修改（工作簿一直没动）");
      unconverts.delete(undo);
      const answer = { from: kept.book, made: gone };
      await Promise.resolve(side.hooks?.unmade?.(answer)).catch((error) => logger.warn?.(`[gallery] ${kept.book.relative}: its CSV files taken away, not listed: ${error.message}`));
      return { ok: true, kept: true, ...answer, left };
    });
  }

  /**
   * A conversion undone (its toast's 撤销, for UNDO_FOR, `undo` convert's): the original back from the system's bin where it was
   * (its records present again, expectArrival first: its id, history and notes with it), then the converted file taken away,
   * and what named it naming the original again. Only while the converted file holds what the conversion wrote (its bytes'
   * hash): one changed since is refused (409 changed), and so is one gone (409 gone), the original left in the bin to restore
   * by hand. `hooks.unconverted({ from, made, left })` (`left`: the converted file could not be taken away; "changed": it was
   * written to while the original came back, and is kept). Resolves to { ok,
   * from, made, left, folder?, folderLeft? } (a rename that converts took its subpages' folder along: `folder` the way it went back,
   * `folderLeft` where it stays, its old name taken meanwhile) or a refusal.
   */
  async function unconvert(side, { undo = null } = {}) {
    for (const [key, kept] of unconverts) if (Date.now() - kept.at > UNDO_FOR) unconverts.delete(key);
    const kept = typeof undo === "string" ? unconverts.get(undo) : null;
    if (!kept || kept.side !== side.id) return refusal(404, "undo", "这次转换已经没法撤销了（原文件在系统回收站里，可以从那里还原）");
    if (kept.files) return unconvertBook(side, undo, kept);
    // A rename that converts took its page's subpages' folder along (`folder`): what it holds held too, its links written back.
    const inFolder = kept.folder ? docsIn(side, kept.folder.to).map((doc) => doc.id) : [];
    return held([side], [kept.made.id, kept.from.id, ...inFolder, ...(kept.relinked || kept.folder ? linkers(side) : [])], async () => {
      const record = side.store.recordOf(kept.made.id);
      const relative = record && !record.gone ? record.path : null;
      const file = relative !== null ? side.store.fileOf(kept.made.id) : null;
      const bytes = file ? await fs.readFile(file).catch(() => null) : null;
      if (!bytes) return refusal(409, "gone", "转换出的文件已经不在了，没有撤销（原文件可以从系统回收站还原）");
      if (sha(bytes) !== kept.hash) return refusal(409, "changed", "转换之后这个文件又改过了，没有撤销，免得丢掉这些修改（原文件还在系统回收站里，可以从那里还原）");
      const out = passedAt(side, kept.from.relative, false);
      if (out) return refusal(409, "passed", said("「{0}」不在侧栏列出的范围里（构建输出、依赖一类的文件夹，以点开头，写在 .gitignore 里，或者文件夹设置排除了它），Gallery 不在这里建文档", out));
      const arrival = side.store.expectArrival(kept.from.relative, kept.from.id);
      try {
        const back = await trash.restore(kept.handle, absolute(side, kept.from.relative));
        if (!back.ok) return refusal(409, back.reason, back.reason === "taken" ? said("「{0}」那里已经有同名的了，没有撤销（可以在系统回收站里换个地方还原）", kept.from.relative) : "系统回收站里已经没有它了");
        unconverts.delete(undo);
        await side.store.untrash(kept.from.id, kept.from.relative);
      } finally {
        arrival();
      }
      let left = false;
      let keptAt = relative;
      // Its rollback's check (discardMade, High 1 of Astra's review): the bin's restore takes a while (a PowerShell on Windows),
      // and what an Agent wrote into the converted file meanwhile is never taken away with it (both files left, said by `left`:
      // "changed", `keptAt` where it is); one gone meanwhile is nothing to take.
      const still = await fs.readFile(file).catch(() => null);
      if (still && sha(still) !== kept.hash) left = "changed";
      else if (still) {
        try {
          const out = await discardMade(side, { id: kept.made.id, relative, name: nameOf(relative) }, { hash: kept.hash, identity: kept.identity ?? null });
          if (out.kept) {
            left = "changed";
            keptAt = out.kept;
          }
        } catch (error) {
          left = error.code === "ASIDE" ? "changed" : true;
          if (error.code === "ASIDE") keptAt = joinPath(parentOf(relative), path.basename(error.aside));
          logger.warn?.(`[gallery] ${relative}, converted, not taken away by its undo: ${error.message}`);
        }
      }
      await followReferences(side, kept.made.id, kept.from.id);
      // A rename that converts wrote the links to it (`relinked`): written back to the original's name (the converted file gone, or kept
      // as another's: they named the conversion's name, the original's again now).
      // Its subpages' folder (`folder`): back at its old name with what it holds, their links and the others' written back (folderUnfollowed).
      // `folder` the way it went back ({ from, to }, as a rename's: the sidebar's open folder follows it), `folderLeft` where it stays.
      const folderLeft = kept.folder ? await folderUnfollowed(side, kept) : null;
      const folder = kept.folder && !folderLeft ? { from: kept.folder.to, to: kept.folder.from } : null;
      if (kept.relinked && !kept.folder) await relinkAll(side, await relinkPlan(side, [{ from: kept.made.relative, to: kept.from.relative }], { skip: kept.made.id }).catch(() => [])).catch((error) => logger.warn?.(`[gallery] ${kept.from.relative}: links not written back: ${error.message}`));
      const answer = { from: kept.from, made: { ...kept.made, relative }, left, ...(left === "changed" && keptAt !== relative ? { keptAt } : {}), ...(folder ? { folder } : {}), ...(folderLeft ? { folderLeft } : {}) };
      await Promise.resolve(side.hooks?.unconverted?.(answer)).catch((error) => logger.warn?.(`[gallery] ${kept.from.relative}, put back, not listed: ${error.message}`));
      return { ok: true, ...answer };
    });
  }

  /**
   * A new empty folder 新建文件夹 (" 2" when taken) in folder `dir` of `side`, kept in made.json. Resolves to { ok, dir, name }.
   * No name a page beside it has as its stem (新建文件夹.md there: 新建文件夹 2; the new folder is no page's subpages, docs/folders.md
   * "Subpages"). `under` (a page's file id): in that page's subpages' folder, made first where it is not there (`madeDir`), as create's.
   */
  async function makeFolder(side, { dir: asked = "", under = null } = {}) {
    return held([side], [], async () => {
      let folder = null;
      if (under !== null) {
        folder = await subfolderOf(side, under);
        if (!folder.ok) return folder;
      } else if (!dirThere(side, asked)) return refusal(404, "dir", NO_DIR);
      const dir = folder ? folder.dir : asked;
      const stem = fileWords(NEW_FOLDER);
      let out = null;
      try {
        for (let attempt = 0; attempt < 5 && !out; attempt++) {
          const names = await side.namesIn(dir);
          const name = freeName(stem, "", (each) => names.has(side.nameKey(each)) || (pairsOn(side) && pagesNamed(side, dir, each).length > 0));
          const relative = joinPath(dir, name);
          let made;
          try {
            made = await side.store.makeDir(relative);
          } catch (error) {
            if (error?.code === "ENOENT" && !dirThere(side, dir)) { out = refusal(404, "dir", NO_DIR); break; } // removed since the check
            if (error?.code === "FENCE" || error?.code === "UNSAID") { out = diskRefusal(error, nameOf(dir)); break; } // a link to one outside since
            throw error;
          }
          if (!made) continue;
          side.store.addDir(relative);
          await side.store.save().catch(() => {});
          out = { ok: true, dir: relative, name, ...(folder?.made ? { madeDir: folder.dir } : {}) };
        }
        out ??= refusal(409, "taken", "没能新建文件夹：这个文件夹里的名字一直被占用");
      } finally {
        if (!out?.ok) await unmakeFolder(side, folder);
      }
      return out;
    });
  }

  // ---------- dropped in (tree-drop; docs/folders.md "Files dropped in") ----------
  /**
   * What the system's file manager dropped into folder `dir` of `side` ("" its root; the sidebar's, the user's 2026-12-18 item 76:
   * 就像vscode一样…不需要提示直接移入即可): one file (`kind` "file": `files[0].file`, the upload's temporary file) or one folder
   * (`kind` "dir": `dirs` below it, parents first, and `files` [{ path below it, file }]) named `name`, copied in, never over
   * anything there: a name taken gets " 2", " 3" (freeName, as 创建副本 and 新建文件夹 name theirs; a page's stem a folder beside it
   * has is taken too, takenAsPage; a folder's a page's stem, as makeFolder's). Each file copied exclusively (`copy`) through the
   * store's fence (creating, allowed: nothing in a version store's folder), its bytes as they came, no conversion. What of a folder
   * cannot be written (two names the disk tells apart by case alone, the disk full) is left out and said (`left` [{ path, why }],
   * the request's own before them); its folders left empty kept in made.json (listed though empty, as 新建文件夹's), and the folder
   * itself. A name the folder's rules pass over (.gitignore, node_modules: passedAt) refused: the column would never list it.
   * Holds the folder's tree. Resolves to { ok, relativePath, name, kind, left } or a refusal.
   */
  async function dropIn(side, { dir = "", name, kind, files = [], dirs = [], left: given = [] } = {}) {
    return held([side], [], async () => {
      if (!dirThere(side, dir)) return refusal(404, "dir", NO_DIR);
      if (dir) {
        const destination = absolute(side, dir);
        if (!(await reachedPlainly(side.root, destination)) || !(await namedPlainly(side.root, destination))) return refusal(404, "dir", NO_DIR);
      }
      const left = [...given];
      const extension = kind === "file" ? path.extname(name) : "";
      const stem = name.slice(0, name.length - extension.length);
      const format = kind !== "file" ? null : /\.(?:md|markdown)$/i.test(name) ? "markdown" : /\.html?$/i.test(name) ? "gallery-html" : null;
      for (let attempt = 0; attempt < 5; attempt++) {
        const names = await side.namesIn(dir);
        const taken = kind === "file" ? takenAsPage(side, names, format) : (each) => names.has(side.nameKey(each)) || (pairsOn(side) && pagesNamed(side, dir, each).length > 0);
        const chosen = freeName(stem, extension, taken);
        const refused = nameRefusal(chosen);
        if (refused) return refusal(409, "name", refused);
        const relative = joinPath(dir, chosen);
        const passed = passedAt(side, relative, kind === "dir");
        if (passed) return refusal(409, "passed", said("「{0}」会被这个文件夹的规则跳过（例如 .gitignore），侧栏不会列出，所以没有放进去", name));
        if (kind === "file") {
          const why = await copyIn(side, files[0].file, relative);
          if (why === "taken") continue;
          if (why && !dirThere(side, dir)) return refusal(404, "dir", NO_DIR);
          if (why) return refusal(409, "copy", why);
          return { ok: true, relativePath: relative, name: chosen, kind, left };
        }
        let made;
        try {
          made = await side.store.makeDir(relative);
        } catch (error) {
          if (error?.code === "ENOENT" && !dirThere(side, dir)) return refusal(404, "dir", NO_DIR); // removed since the check
          if (error?.code === "FENCE" || error?.code === "UNSAID") return diskRefusal(error, nameOf(dir)); // a link to one outside since
          throw error;
        }
        if (!made) continue;
        // Parents come first. Report a failed branch once, including an empty folder, and never record it in made.json.
        const available = new Set([""]);
        const created = new Map();
        for (const sub of dirs) {
          if (!available.has(parentOf(sub))) continue;
          const target = joinPath(relative, sub);
          const key = side.nameKey(sub);
          try {
            if (await side.store.makeDir(target)) created.set(key, target);
            // A second spelling by case of a folder made by this drop: put its files in the same folder.
            else if (!created.has(key) || !(await lstatOf(absolute(side, target)))?.isDirectory()) {
              left.push({ path: `${name}/${sub}`, why: said("没能复制：{0}", "EEXIST") });
              continue;
            }
            available.add(sub);
          } catch (error) {
            left.push({ path: `${name}/${sub}`, why: copyFailure(error) });
          }
        }
        const filled = new Set();
        for (const { path: below, file } of files) {
          if (!available.has(parentOf(below))) continue;
          const why = await copyIn(side, file, joinPath(relative, below));
          if (why) {
            left.push({ path: `${name}/${below}`, why: why === "taken" ? said("同一个文件夹里有只差大小写的同名文件，这一个没有复制") : why });
            continue;
          }
          const parts = below.split("/");
          for (let at = 1; at < parts.length; at++) filled.add(side.nameKey(parts.slice(0, at).join("/")));
        }
        side.store.addDir(relative);
        for (const [key, target] of created) if (!filled.has(key)) side.store.addDir(target);
        await side.store.save().catch(() => {});
        return { ok: true, relativePath: relative, name: chosen, kind, left };
      }
      return refusal(409, "taken", "没能放进去：这个文件夹里的名字一直被占用");
    });
  }
  const copyFailure = (error) => error?.code === "ENOSPC" ? said("磁盘空间不够") : said("没能复制：{0}", error?.code ?? error?.message ?? "");
  // File `from` copied to `relative` of `side` (posix), never over one there: null when done, "taken" when a file is there, else why
  // not in the reader's words (said()'s: the fence refused it, the disk full, the system's error).
  async function copyIn(side, from, relative) {
    const done = side.store.creating(relative);
    try {
      if (!side.store.allowed(absolute(side, relative))) return said("Gallery 不往这里写文件");
      await copy(from, absolute(side, relative));
      return null;
    } catch (error) {
      if (error?.code === "EEXIST") return "taken";
      return copyFailure(error);
    } finally {
      done();
    }
  }

  // ---------- renamed ----------
  /** The whole file name a document called `current` takes from `typed` (trimmed): { wanted, refused: why no file may have it, or null }. */
  function nameTaken(typed, current) {
    // The box selects the stem alone (RenameInput.tsx, the whole name's own `selection`), so a name typed with the file's own
    // extension leaves the old one still after it (未命名.txt typed over as 笔记.txt, MF-17 found, made 笔记.txt.txt in the
    // box): one trailing copy of the own extension is dropped first when a second one is still under it, so the box's literal
    // value never doubles it (src/shared/conversions.mjs typedName). What is left is the whole name when it ends in the file's own
    // extension, or in another of its format's (a Markdown note's either spelling, an .html's either, a YAML's .yml and .yaml:
    // sameFormatByName); else the file's extension is put after it, so that a rename never changes what a file is. Until
    // 2026-12-16 any name ending in .md was taken as it was, so that a Gallery document, a plain page or a text renamed so
    // became a Markdown file of the same bytes; a name of a format the file converts into is the workbench's to convert
    // (renamePlan, convert's `name`: docs/folders.md "A rename that converts"), never this rename's.
    const own = path.extname(current).toLowerCase();
    const deduped = typedName(typed, own);
    const wanted = sameFormatByName(deduped, current) || (own !== "" && deduped.length > own.length && deduped.toLowerCase().endsWith(own)) ? deduped : `${deduped}${path.extname(current) || ".md"}`;
    return { wanted, refused: nameRefusal(typed) ?? nameRefusal(wanted) };
  }
  const folderUnlisted = (name) => refusal(409, "name", said("叫「{0}」的文件夹不在侧栏列出的范围里（构建输出、依赖一类的文件夹，写在 .gitignore 里，或者文件夹设置排除了它），里面的文档就不再列出：换个名字", name));
  /**
   * A document's file (`fileId`) or a folder (`dir`) of `side` renamed to `name` in the folder it is in (a name in another case
   * too; a document's extension kept when `name` has none). Other documents whose links lead to it are asked about first
   * (`links` absent: { ask, count, names }, nothing done); "update" writes them again, "keep" leaves them. The records moved
   * (expectMove first; their ids, and so their history, notes and icons, the same), `hooks.moved(list, { kind, from, to })`
   * before any link is written. Resolves to { ok, renamed, from, to, moved: [{ docId, from, to }], updated, missed }.
   * A page with its subpages' folder (docs/folders.md "Subpages": folderAlong) is renamed with it, one thing: the folder first, then
   * the file (the file not renamed: the folder back, nothing done; folderBack), the documents in the folder moved with it, the page's
   * own links and theirs written from where they stand (no question; one with no such folder too: `[节](目标.md#节)`), the others' asked about once for both;
   * `hooks.moved(list, { kind: "page", from, to, dir: { from, to } })`, the answer's `folder: { from, to }`. A folder holding files of
   * others' asks first ({ ask: "mixed", folder, others, names, cut? }, nothing done): `folder` "with" or "without" its answer.
   */
  async function rename(side, { fileId = null, dir = null, name, links = null, folder: choice = null } = {}) {
    if (typeof name !== "string") return refusal(400, "name", "名字不能是空的");
    const typed = name.trim();
    if (fileId !== null) {
      const record = side.store.recordOf(fileId);
      if (!record || record.gone) return refusal(404, "missing", "找不到这份文档");
      if (side.isLegacy(fileId)) return refusal(400, "legacy", "旧版 Gallery 文档在这里只能看：可以让 Agent 迁移成单个 .html");
      const from = record.path;
      const readonly = versionStoreRefusal(from);
      if (readonly) return readonly;
      const current = nameOf(from);
      const { wanted, refused } = nameTaken(typed, current);
      if (refused) return refusal(409, "name", refused);
      const to = joinPath(parentOf(from), wanted);
      if (to === from) return { ok: true, renamed: false, from, to, moved: [] };
      // Never to a name its column passes over (5a-S: `*.tmp.md` in a .gitignore, the settings' exclusions): listed no more.
      if (passedAt(side, to, false)) return refusal(409, "name", said("叫「{0}」的文件不在侧栏列出的范围里（写在 .gitignore 里、文件夹设置排除了它，或者是 package-lock.json 这类锁文件），改了侧栏就不再列出它：换个名字", wanted));
      // Its subpages' folder (docs/folders.md "Subpages"): the documents in it held with it, as a folder's rename holds them.
      const inFolder = pairsOn(side) ? docsInStem(side, from) : [];
      return held([side], [fileId, ...inFolder, ...linkers(side)], async () => {
        if (side.nameKey(wanted) !== side.nameKey(current) && (await side.namesIn(parentOf(from))).has(side.nameKey(wanted))) return refusal(409, "taken", said("这个文件夹里已经有「{0}」了", wanted));
        const quiet = quietAt(side, from);
        if (quiet) return quiet;
        const along = await folderAlong(side, fileId, { name: wanted, choice });
        if (!along.ok || along.ask) return along;
        const pair = along.pair;
        const inside = pair ? movedInside(side, pair) : [];
        // The links: the page's own and those of what is in its folder written from where they stand after (theirs: no question,
        // a subpage's ../方案.html is its own link), the others' asked about first (rename's question).
        const moves = [{ from, to }, ...(pair ? [pair] : [])];
        const notes = notesOf(side);
        // (Renamed alone it stays where it is: its own links are read only where its text names it, a link to a heading of its own by its name.)
        const mine = new Set([fileId, ...inside.map(({ docId }) => docId)]);
        const plan = await relinkPlan(side, moves, { notes, ...(pair ? { own: mine } : {}) });
        const others = plan.filter((entry) => !mine.has(entry.docId));
        if (others.length && links !== "update" && links !== "keep") return asked(notes, others);
        const dones = [side.store.expectMove(from, to), ...inside.map(({ from: was, to: next }) => side.store.expectMove(was, next))];
        try {
          // Its folder first (the one more likely to fail: on Windows a file another program holds open in it), then the file; the
          // file not renamed, its folder back where it was: nothing done (never one of the two renamed and a success).
          if (pair) {
            const first = await renameFolderOf(side, pair);
            if (!first.ok) return first;
          }
          let renamed = false;
          let failed = null;
          try {
            renamed = await side.store.rename(fileId, to);
          } catch (error) {
            failed = error;
          }
          if (!renamed) {
            if (pair) {
              const back = await folderBack(side, pair, inside);
              if (!back.ok) return back;
            }
            const refused = failed ? diskRefusal(failed, nameOf(from)) : refusal(409, "taken", said("这个文件夹里已经有「{0}」了", wanted));
            if (!refused) throw failed;
            return refused;
          }
          await side.store.moveDoc(fileId, to);
          for (const { docId, to: next } of inside) await side.store.moveDoc(docId, next, { carried: true });
          if (pair) side.store.moveDirs(pair.from, pair.to);
        } finally {
          for (const done of dones) done();
        }
        const moved = [{ docId: fileId, from, to }, ...inside];
        await side.hooks?.moved?.(moved, pair ? { kind: "page", from, to, dir: { from: pair.from, to: pair.to } } : { kind: "doc", from, to });
        const own = await relinkAll(side, plan.filter((entry) => mine.has(entry.docId)));
        const updated = links === "update" ? await relinkAll(side, others) : { count: 0, missed: [], propsLeft: [] };
        return { ok: true, renamed: true, from, to, moved, updated: updated.count, relinked: pathsOf(updated), missed: [...own.missed, ...updated.missed, ...notes.missed(links)], propsLeft: [...own.propsLeft, ...updated.propsLeft], ...(pair ? { folder: { from: pair.from, to: pair.to } } : {}), ...notes.said() };
      });
    }
    const readonly = versionStoreRefusal(dir);
    if (readonly) return readonly;
    const refused = nameRefusal(typed);
    if (refused) return refusal(409, "name", refused);
    const to = joinPath(parentOf(dir), typed);
    if (to === dir) return { ok: true, renamed: false, from: dir, to, moved: [] };
    // Never to a name its column passes over (5a-S: node_modules, build, target… any case; .gitignore, the settings): what it holds
    // would be listed no more, its writes heard by no watcher.
    if (passedAt(side, to, true)) return folderUnlisted(typed);
    const under = (relative) => side.nameKey(relative) === side.nameKey(dir) || side.nameKey(relative).startsWith(`${side.nameKey(dir)}/`);
    const insideIds = side.store.list().filter((doc) => under(doc.path)).map((doc) => doc.id);
    return held([side], [...insideIds, ...linkers(side)], async () => {
      if (side.nameKey(typed) !== side.nameKey(nameOf(dir)) && (await side.namesIn(parentOf(dir))).has(side.nameKey(typed))) return refusal(409, "taken", said("这个文件夹里已经有「{0}」了", typed));
      const quiet = quietAt(side, dir);
      if (quiet) return quiet;
      const inside = side.store.list().filter((doc) => under(doc.path)).map((doc) => ({ docId: doc.id, from: doc.path, to: `${to}${doc.path.slice(dir.length)}` }));
      const notes = notesOf(side);
      const plan = await relinkPlan(side, [{ from: dir, to }], { notes });
      if (plan.length && links !== "update" && links !== "keep") return asked(notes, plan);
      const dones = inside.map(({ from, to: next }) => side.store.expectMove(from, next));
      try {
        let failed = null;
        const renamed = await side.store.renameDir(dir, to).catch((error) => { failed = error; return false; });
        if (!renamed) {
          const refused = failed ? diskRefusal(failed, nameOf(dir), { missing: NO_DIR }) : refusal(409, "taken", said("这个文件夹里已经有「{0}」了", typed));
          if (!refused) throw failed;
          return refused;
        }
        for (const { docId, to: next } of inside) await side.store.moveDoc(docId, next, { carried: true });
        side.store.moveDirs(dir, to);
      } finally {
        for (const done of dones) done();
      }
      await side.hooks?.moved?.(inside, { kind: "dir", from: dir, to });
      const updated = links === "update" ? await relinkAll(side, plan) : { count: 0, missed: [], propsLeft: [] };
      return { ok: true, renamed: true, from: dir, to, moved: inside, updated: updated.count, relinked: pathsOf(updated), missed: [...updated.missed, ...notes.missed(links)], propsLeft: updated.propsLeft, ...notes.said() };
    });
  }

  // ---------- a new document's first title ----------
  /**
   * The rename once (docs/folders.md "New documents"): draft `fileId` of `side` (its record's placeholder: renamed by nobody since
   * 新建 made it) renamed by its first title, `stem` (folder-attachments.mjs stemOfTitle's) and its extension, " 2" and on where the
   * name is taken, by a file or by a folder of that stem beside it (同名文件夹也算被占: a new page never pairs with a folder it has
   * nothing to do with), never to one its column passes over (it keeps the name it has then). Its placeholder gone either way.
   * A draft with subpages already (docs/folders.md "Subpages": its folder made under it before its title) takes its folder along as
   * rename does (the folder first, then the file; the file not renamed, the folder back), the folder named as the file, both free and
   * the folder's a name a folder may have (else " 2"); their links (the draft's into its folder, its subpages' to it) written from
   * where they stand, asked of no one (just made). One whose folder holds files of others' (4.7 of the plan) keeps its name: the
   * reader renames it, and is asked then. Holds the folder's tree, the draft and what is in its folder (the runtime's titled route
   * is out of its queue for that: a hold of its own). Resolves to { ok, renamed, from, to, folder? }.
   */
  async function retitle(side, { fileId = null, stem = "" } = {}) {
    const record = typeof fileId === "string" ? side.store.recordOf(fileId) : null;
    const unchanged = { ok: true, renamed: false };
    if (!record || record.gone || typeof stem !== "string" || !stem) return unchanged;
    const inFolder = pairsOn(side) ? docsInStem(side, record.path) : [];
    return held([side], [fileId, ...inFolder], async () => {
      if (!side.store.placeholder(fileId)) return unchanged;
      const from = side.store.recordOf(fileId).path;
      const dir = parentOf(from);
      const current = nameOf(from);
      const extension = path.extname(current) || ".md";
      const format = pageFormatOf(side, fileId);
      const found = await pageFolder(side, fileId);
      const own = found.ok && found.there ? found : null;
      const holds = own ? await folderHolds(side, own.dir) : null;
      if (holds && (holds.others || holds.cut)) return unchanged;
      // A name its folder could not have (a stem no folder may have, another page of it beside it) is taken for a draft with subpages.
      const unfit = (each) => {
        const folder = pageStem(each, format);
        return folder === null || Boolean(folderNameRefusal(folder, { dir, passed: passedFolder(side) })) || pagesNamed(side, dir, folder, fileId).length > 0;
      };
      for (let attempt = 0; attempt < 3; attempt++) {
        const names = await side.namesIn(dir);
        const taken = takenAsPage(side, names, format, own ? side.nameKey(own.name) : null);
        let tries = 0;
        const name = freeName(stem, extension, (each) => ++tries <= 100 && ((side.nameKey(each) !== side.nameKey(current) && taken(each)) || Boolean(own && unfit(each))));
        if (own && unfit(name)) return unchanged;
        const to = joinPath(dir, name);
        // 5a-S: never to a name its column passes over (a .gitignore's `*.tmp.md`, the settings'): it keeps the one it has.
        if (to !== from && passedAt(side, to, false)) return unchanged;
        const folderTo = own ? joinPath(dir, pageStem(name, format)) : null;
        const pair = own && folderTo !== own.dir ? { from: own.dir, to: folderTo } : null;
        if (pair && tooLong(side, pair.to, holds.longest)) return unchanged;
        const inside = pair ? movedInside(side, pair) : [];
        const plan = pair ? (await relinkPlan(side, [{ from, to }, pair], { own: new Set([fileId, ...inside.map(({ docId }) => docId)]) })).filter((entry) => entry.own) : [];
        const dones = [side.store.expectMove(from, to), ...inside.map(({ from: was, to: next }) => side.store.expectMove(was, next))];
        try {
          if (pair) {
            const first = await renameFolderOf(side, pair);
            if (!first.ok) {
              if (first.reason === "taken") continue; // made there a moment ago: the next name
              return unchanged;
            }
          }
          if (to !== from) {
            let renamed = false;
            try {
              renamed = await side.store.rename(fileId, to);
            } catch (error) {
              if (pair) await folderBack(side, pair, inside);
              if (error.code === "FENCE") return unchanged; // (its folder a link to one outside now: nothing out there renamed)
              throw error;
            }
            if (!renamed) {
              if (pair && !(await folderBack(side, pair, inside)).ok) return unchanged;
              continue;
            }
          }
          // The watcher may have taken the rename as said already (its record at `to`): the move is the same move.
          await side.store.moveDoc(fileId, to);
          for (const { docId, to: next } of inside) await side.store.moveDoc(docId, next, { carried: true });
          if (pair) side.store.moveDirs(pair.from, pair.to);
        } finally {
          for (const done of dones) done();
        }
        if (to !== from || pair) await side.hooks?.moved?.([{ docId: fileId, from, to }, ...inside], pair ? { kind: "page", from, to, dir: { ...pair } } : { kind: "doc", from, to });
        else await side.store.save().catch(() => {});
        if (plan.length) await relinkAll(side, plan);
        return { ok: true, renamed: to !== from, from, to, ...(pair ? { folder: { ...pair } } : {}) };
      }
      return unchanged;
    });
  }

  // ---------- moved in its folder ----------
  /**
   * Folder `to` of `side` for a move that makes what of it is not there (`make`), nothing made yet: { ok, to (as the disk spells what is
   * there), missing (the folders to be made, the outermost first) }, or a refusal (`named`: the part a name's refusal is of).
   */
  async function wayTo(side, to) {
    let at = "";
    const missing = [];
    for (const part of to.split("/").filter(Boolean)) {
      const there = missing.length ? null : await entryNamed(side, at, part);
      if (there && there.kind !== "dir") return refusal(409, "taken", said("这个文件夹里已经有「{0}」了", there.name));
      const refused = there ? null : nameRefusal(part);
      if (refused) return refusal(409, "name", refused, { named: part });
      at = joinPath(at, there?.name ?? part);
      if (passedAt(side, at, true)) return folderUnlisted(part);
      if (!there) missing.push(at);
    }
    return { ok: true, to: at, missing };
  }
  /**
   * A document's file (`fileId`) or a folder (`dir`) with all it holds moved into folder `to` ("" the root) of the same `side`,
   * its name kept (409 taken where that folder has it; a folder never into itself: 409 inside). The moving documents' own
   * relative links are written again from where they stand (no question: their pictures never break); other documents whose
   * links lead to what moves are asked about first (`links` absent: { ask, count, names }, nothing done). `hooks.moved(inside,
   * { kind, from, dest })` before any link is written. Resolves to { ok, moved, kind, from, dest, inside, files (each file it
   * wrote as it was and as written: 撤销's), updated, missed }.
   * Subpages (docs/folders.md "Subpages", S2b of the plan of 2026-12-17): `under` (a page's file id) instead of `to`: into that
   * page's subpages' folder (成为子页面), made first where it is not there (the answer's `madeDir`; taken away again, empty, when
   * nothing moved into it), refused as subfolderOf refuses one (off, format, name, ambiguous, taken, long); never a page into itself,
   * a folder into a page of its own, a page into its own subpages (409 inside). A page with its subpages' folder (pageAlong) moves
   * with it, one thing: both names free where it goes (409 taken), the folder first, then the file (the file not moved: the folder
   * back, nothing done; folderBack), the documents in the folder moved with it and their links written from where they stand as the
   * page's own are (relinkPlan's `own`), the others' asked about once for both; a folder holding files of others' asks first ({ ask:
   * "mixed", … }, `folder` "with" | "without" the answer). `hooks.moved(inside, { kind: "page", from, dest, dir: { from, to } })`,
   * the answer's `folder: { from, to }`. A path past PATH_MOST on Windows of a page made a subpage, or of its folder: 400 long.
   * gallery move's, one thing with the move (0.5.5: in steps of its own, one refused left the others done): `name`, the name it has there
   * (a rename's rules; its subpages' folder named after it), and `make`, the folders of `to` that are not there made (wayTo's; taken
   * away again, empty, where nothing moves into them). Every name is looked at before anything is made.
   */
  async function move(side, { fileId = null, dir = null, to = "", under: page = null, links = null, folder: choice = null, name = null, make = false } = {}) {
    const within = (relative, folder) => side.nameKey(relative) === side.nameKey(folder) || side.nameKey(relative).startsWith(`${side.nameKey(folder)}/`);
    let from;
    let ids;
    if (fileId !== null) {
      const record = side.store.recordOf(fileId);
      if (!record || record.gone) return refusal(404, "missing", "找不到这份文档");
      if (side.isLegacy(fileId)) return refusal(400, "legacy", "旧版 Gallery 文档在这里只能看：可以让 Agent 迁移成单个 .html");
      from = record.path;
      // Its subpages' folder (docs/folders.md "Subpages"): the documents in it held with it, as a folder's move holds them.
      ids = [fileId, ...(pairsOn(side) ? docsInStem(side, from) : [])];
    } else {
      if (page === null && within(to, dir)) return refusal(409, "inside", "文件夹不能移到它自己里面");
      from = dir;
      ids = side.store.list().filter((doc) => within(doc.path, dir)).map((doc) => doc.id);
    }
    const readonly = versionStoreRefusal(from);
    if (readonly) return readonly;
    let called = nameOf(from);
    if (name !== null) {
      const typed = String(name).trim();
      const { wanted, refused } = fileId !== null ? nameTaken(typed, called) : { wanted: typed, refused: nameRefusal(typed) };
      if (refused) return refusal(409, "name", refused, { named: typed });
      called = wanted;
    }
    const newName = called !== nameOf(from);
    let missing = [];
    if (make && page === null) {
      const way = await wayTo(side, to);
      if (!way.ok) return way;
      ({ to, missing } = way);
    }
    if (page !== null) {
      const parent = typeof page === "string" ? side.store.recordOf(page) : null;
      if (!parent || parent.gone) return refusal(404, "missing", "找不到这份文档");
      if (page === fileId) return refusal(409, "inside", "页面不能放进它自己里面");
      if (fileId === null && within(parent.path, dir)) return refusal(409, "inside", "文件夹不能移到它自己里面");
    }
    const kind = fileId !== null ? "doc" : "dir";
    if (page === null && side.nameKey(parentOf(from)) === side.nameKey(to)) return { ok: true, moved: false, kind, from, dest: from, inside: [] };
    return held([side], [...ids, ...linkers(side)], async () => {
      const quiet = quietAt(side, from);
      if (quiet) return quiet;
      const along = fileId !== null ? await pageAlong(side, fileId, choice) : { ok: true, pair: null };
      if (!along.ok || along.ask) return along;
      const pair = along.pair;
      if (pair && page !== null && within(side.store.recordOf(page)?.path ?? "", pair.dir)) return refusal(409, "inside", "页面不能放进它自己的子页面里");
      // 成为子页面: the page's subpages' folder, made where it is not there (taken away again where nothing moves into it).
      let sub = null;
      if (page !== null) {
        sub = await subfolderOf(side, page);
        if (!sub.ok) return sub;
        to = sub.dir;
        if (fileId === null && within(to, dir)) {
          await unmakeFolder(side, sub);
          return refusal(409, "inside", "文件夹不能移到它自己里面");
        }
      }
      if (pair && within(to, pair.dir)) {
        await unmakeFolder(side, sub);
        return refusal(409, "inside", "页面不能移进它自己的子页面文件夹里");
      }
      const ours = []; // the folders of the way made for it
      const left = async (answer) => {
        await unmakeFolder(side, sub);
        for (const relative of ours.splice(0).reverse()) await unmakeFolder(side, { made: true, dir: relative });
        return answer;
      };
      // Its subpages' folder is named after it there, by the rules a rename goes by.
      if (pair && newName) {
        const stem = pageStem(called, pair.format) ?? pair.name;
        const why = folderNameRefusal(stem, { dir: to, passed: passedFolder(side) });
        const unfit = why ? refusal(409, "name", folderNameSaid(why, stem)) : stemRefusal(side, to, stem, fileId);
        if (unfit) return left(unfit);
        pair.name = stem;
      }
      const dest = joinPath(to, called);
      if (side.nameKey(parentOf(from)) === side.nameKey(to)) return left({ ok: true, moved: false, kind, from, dest: from, inside: [] });
      const where = to ? nameOf(to) : path.basename(side.root);
      const names = await side.namesIn(to);
      if (names.has(side.nameKey(called))) return left(refusal(409, "taken", said("「{0}」里已经有「{1}」了", where, called)));
      if (pair && names.has(side.nameKey(pair.name))) return left(refusal(409, "taken", said("「{0}」里已经有「{1}」了，「{2}」的子页面文件夹放不进去", where, pair.name, nameOf(from))));
      const folderPair = pair ? { from: pair.dir, to: joinPath(to, pair.name) } : null;
      const carried = folderPair ? movedInside(side, folderPair) : [];
      const inside = kind === "doc" ? [{ docId: fileId, from, to: dest }, ...carried] : side.store.list().filter((doc) => within(doc.path, dir)).map((doc) => ({ docId: doc.id, from: doc.path, to: `${dest}${doc.path.slice(dir.length)}` }));
      if (movedOut(side, dest, kind, inside) || (folderPair && passedAt(side, folderPair.to, true))) return left(refusal(409, "passed", said("移到「{0}」以后，侧栏不再列出「{1}」（那里的 .gitignore 写了它，或者文件夹设置排除了它）：换个地方", where, called)));
      if ((sub || folderPair) && (tooLong(side, dest) || (folderPair && tooLong(side, folderPair.to, pair.holds.longest)))) return left(refusal(400, "long", TOO_LONG));
      const moves = [{ from, to: dest }, ...(folderPair ? [folderPair] : [])];
      const notes = notesOf(side);
      const plan = await relinkPlan(side, moves, { own: new Set(inside.map(({ docId }) => docId)), notes });
      const others = plan.filter((entry) => !entry.own);
      if (others.length && links !== "update" && links !== "keep") return left(asked(notes, others));
      // The folders of the way, now that nothing is asked any more (one that came there meanwhile is as good).
      for (const relative of missing) {
        let failed = null;
        if (await side.store.makeDir(relative).catch((error) => { failed = error; return false; })) ours.push(relative);
        if (!failed) continue;
        const refused = await left(diskRefusal(failed, nameOf(relative), { moving: true }));
        if (!refused) throw failed;
        return refused;
      }
      const dones = inside.map(({ from: was, to: next }) => side.store.expectMove(was, next));
      try {
        // Its folder first (the one more likely to fail: on Windows a file another program holds open in it), then the file; the
        // file not moved, its folder back where it was: nothing done (never one of the two moved and a success).
        if (folderPair) {
          const first = await renameFolderOf(side, folderPair, { moving: true });
          if (!first.ok) return left(first);
        }
        let made = false;
        let failed = null;
        try {
          made = kind === "doc" ? await side.store.rename(fileId, dest) : await side.store.renameDir(from, dest);
        } catch (error) {
          failed = error;
        }
        if (!made) {
          if (folderPair) {
            const back = await folderBack(side, folderPair, carried, { moving: true });
            if (!back.ok) return back; // left beside its old name or where it went: said, the folder made for it kept (it may hold it)
          }
          const refused = await left(failed ? diskRefusal(failed, nameOf(from), { moving: true, ...(kind === "dir" ? { missing: NO_DIR } : {}) }) : refusal(409, "taken", said("「{0}」里已经有「{1}」了", where, called)));
          if (!refused) throw failed;
          return refused;
        }
        for (const { docId, to: next } of inside) await side.store.moveDoc(docId, next, { carried: docId !== fileId });
        if (kind === "dir") side.store.moveDirs(from, dest);
        if (folderPair) side.store.moveDirs(folderPair.from, folderPair.to);
        for (const relative of ours) side.store.addDir(relative); // listed as 新建文件夹's is, should it be empty one day
      } finally {
        for (const done of dones) done();
      }
      await side.hooks?.moved?.(inside, { kind: folderPair ? "page" : kind, from, dest, ...(folderPair ? { dir: { ...folderPair } } : {}), ...(sub ? { under: sub.dir } : {}) });
      const own = await relinkAll(side, plan.filter((entry) => entry.own));
      const updated = links === "update" ? await relinkAll(side, others) : { count: 0, missed: [], written: [], propsLeft: [] };
      return {
        ok: true, moved: true, ...notes.said(), kind, from, dest, inside, files: [...own.written, ...updated.written], updated: updated.count, relinked: pathsOf(updated), missed: [...own.missed, ...updated.missed, ...notes.missed(links)], propsLeft: [...own.propsLeft, ...updated.propsLeft],
        ...(folderPair ? { folder: { ...folderPair } } : {}), ...(sub?.made ? { madeDir: sub.dir } : {}),
      };
    });
  }

  // ---------- many moved in their folder (batch-core: ./folder-batch.mjs) ----------
  /**
   * Several documents and folders of `side` moved into folder `to` ("" the root) at once: the sidebar's 移动到… of a selection
   * (docs/folders.md "Batch operations"). `items` [{ key, fileId, path } | { key, dir, seen } | { key, file, seen }], each as the
   * batch's plan saw it: a document by its file id and the path it had (its record at another path now, renamed or moved since:
   * skipped, never moved by its new name), a folder by itemOf (another at its path, one of its paths gone or one added below it:
   * skipped), a file no document is by looseItemOf (loose-files: another at its path or written since: skipped `changed`; a
   * record holding it now: skipped `registered`; a link or a hard link: failed; renamed by the store's moveLoose, its column's
   * rules no refusal of it, its own content never written).
   * One hold for the whole: the tree, every document that moves and every Markdown and Gallery document (whose links it may
   * write). Each refused as a move refuses one (missing, legacy, readonly, inside, taken, passed), and `clash`: two of the
   * batch would land on one name (every one of them refused). Other documents whose links lead to what moves are asked about
   * first, over the whole (`links` absent: { ask, count, names }, nothing done). The rest renamed one by one, a failure (a file
   * another program holds) said for that one and the next moved on; `cancelled()` asked before each (those after it
   * `cancelled`, never one cut short), `step()` told after each. Then `hooks.moved(inside of all, { kind: "many", items })`
   * and one link plan over what did move (a plan of before the renames, the documents as they were: `before`): each document
   * written once, its own links and its links to what moved with it alike (one of the batch that was stopped or failed, never
   * asked about, its links to what did move as the batch's own, `links` or not). Resolves to { ok, items: [{ key, state: "done" |
   * "skipped" | "failed" | "cancelled", reason?, message?, kind, from, dest, inside }], moved (the done), files (each file it
   * wrote as it was and as written: 撤销's), updated, missed }.
   * Subpages (docs/folders.md "Subpages", S2b): a document's item with `folder` ({ dir, seen }: its subpages' folder as the batch's plan
   * saw it, itemOf's) moves with that folder as move moves a page with it: looked at again under the hold (no longer the page's folder,
   * or holding more or less than it did: skipped `changed`), both names free where they go (failed taken), never into the folder
   * itself (failed inside), the two names counted for `clash`; the folder first, then the file (the file not moved: the folder
   * back); the answer's item `dir` { from, to } (hooks.moved's items too).
   */
  async function moveMany(side, { items = [], to = "", links = null, cancelled = () => false, step = () => {} } = {}) {
    const under = (relative, folder) => side.nameKey(relative) === side.nameKey(folder) || side.nameKey(relative).startsWith(`${side.nameKey(folder)}/`);
    const ids = new Set();
    for (const item of items) {
      if (item.fileId) ids.add(item.fileId);
      const folder = item.fileId ? item.folder?.dir : item.dir;
      if (typeof folder === "string") for (const doc of side.store.list()) if (under(doc.path, folder)) ids.add(doc.id);
    }
    const quiet = await waitingAt(side, items.flatMap((item) => [item.fileId ? item.path : item.dir, item.folder?.dir]).filter((each) => typeof each === "string"));
    return held([side], [...ids, ...linkers(side)], async () => {
      const where = to ? nameOf(to) : path.basename(side.root);
      const names = await side.namesIn(to);
      const results = new Map();
      const note = (item, state, answer) => results.set(item.key, { key: item.key, state, reason: answer.reason, message: answer.message });
      const ready = [];
      for (const item of items) {
        const waits = typeof item.file === "string" ? null : quiet(item.fileId ? item.path : item.dir) ?? quiet(item.folder?.dir);
        if (waits) { note(item, "failed", waits); continue; }
        let from;
        let kind;
        let seenFile = null;
        let pair = null; // a page's subpages' folder going with it: { from, to }
        if (item.fileId) {
          const record = side.store.recordOf(item.fileId);
          if (!record || record.gone) { note(item, "skipped", refusal(404, "missing", "找不到这份文档")); continue; }
          if (record.path !== item.path) { note(item, "skipped", refusal(409, "renamed", said("「{0}」在选中以后被改了名或移走了，没有动它", nameOf(item.path)))); continue; }
          if (side.isLegacy(item.fileId)) { note(item, "failed", refusal(400, "legacy", "旧版 Gallery 文档在这里只能看：可以让 Agent 迁移成单个 .html")); continue; }
          from = record.path;
          kind = "doc";
          if (item.folder) {
            const found = await pageFolder(side, item.fileId);
            const now = found.ok && found.there && side.nameKey(found.dir) === side.nameKey(item.folder.dir) ? await itemOf(absolute(side, found.dir)) : null;
            if (!now || !sameWhole(item.folder.seen, now)) { note(item, "skipped", refusal(409, "changed", said("「{0}」的子页面文件夹在选中以后有了变化（里面多了或少了东西，或者被换掉了），没有动它，可以重试", nameOf(from)))); continue; }
            if (under(to, found.dir)) { note(item, "failed", refusal(409, "inside", "页面不能移进它自己的子页面文件夹里")); continue; }
            if (names.has(side.nameKey(found.name))) { note(item, "failed", refusal(409, "taken", said("「{0}」里已经有「{1}」了，「{2}」的子页面文件夹放不进去", where, found.name, nameOf(from)))); continue; }
            pair = { from: found.dir, to: joinPath(to, found.name) };
          }
        } else if (typeof item.file === "string") {
          // loose-files: a file no document is, by what it was as it was chosen (looseItemOf: its inode, size and time).
          const refused = await looseRefusal(side, item.file);
          if (refused) { note(item, refused.reason === "missing" || refused.reason === "registered" ? "skipped" : "failed", refused); continue; }
          const now = await looseItemOf(absolute(side, item.file));
          if (!now) { note(item, "skipped", refusal(404, "missing", "找不到这个文件")); continue; }
          if (item.seen && !sameLoose(item.seen, now)) { note(item, "skipped", refusal(409, "changed", said("「{0}」在选中以后被改过或者被换掉了，没有动它，可以重试", nameOf(item.file)))); continue; }
          from = item.file;
          kind = LOOSE;
          seenFile = item.seen ?? now;
        } else {
          const quiet = quietAt(side, item.dir);
          if (quiet) { note(item, "failed", quiet); continue; }
          const now = await itemOf(absolute(side, item.dir));
          if (!now) { note(item, "skipped", refusal(404, "missing", NO_DIR)); continue; }
          if (!sameWhole(item.seen, now)) { note(item, "skipped", refusal(409, "changed", said("「{0}」在选中以后有了变化（里面多了或少了东西，或者被换掉了），没有动它，可以重试", nameOf(item.dir)))); continue; }
          from = item.dir;
          kind = "dir";
        }
        const readonly = versionStoreRefusal(from);
        if (readonly) { note(item, "failed", readonly); continue; }
        if (side.nameKey(parentOf(from)) === side.nameKey(to)) { note(item, "skipped", refusal(409, "noop", said("「{0}」已经在「{1}」里了", nameOf(from), where))); continue; }
        if (kind === "dir" && under(to, from)) { note(item, "failed", refusal(409, "inside", "文件夹不能移到它自己里面")); continue; }
        if (names.has(side.nameKey(nameOf(from)))) { note(item, "failed", refusal(409, "taken", said("「{0}」里已经有「{1}」了", where, nameOf(from)))); continue; }
        const dest = joinPath(to, nameOf(from));
        const inside = kind === "doc" ? [{ docId: item.fileId, from, to: dest }, ...(pair ? movedInside(side, pair) : [])] : kind === LOOSE ? [] : side.store.list().filter((doc) => under(doc.path, from)).map((doc) => ({ docId: doc.id, from: doc.path, to: `${dest}${doc.path.slice(from.length)}` }));
        // A file no record follows loses nothing where its column passes over (looseRefusal): only a document's or a folder's move asks.
        if (kind !== LOOSE && (movedOut(side, dest, kind, inside) || (pair && passedAt(side, pair.to, true)))) { note(item, "failed", refusal(409, "passed", said("移到「{0}」以后，侧栏不再列出「{1}」（那里的 .gitignore 写了它，或者文件夹设置排除了它）：换个地方", where, nameOf(from)))); continue; }
        ready.push({ key: item.key, kind, fileId: kind === "doc" ? item.fileId : null, from, dest, inside, ...(pair ? { dir: pair } : {}), ...(kind === LOOSE ? { seen: seenFile } : {}) });
      }
      // Two of the batch that would land on one name: every one of them refused (which would win is no one's choice). A page with
      // its folder lands on two.
      const byName = new Map();
      for (const each of ready) for (const name of [nameOf(each.from), ...(each.dir ? [nameOf(each.dir.from)] : [])]) byName.set(side.nameKey(name), [...(byName.get(side.nameKey(name)) ?? []), each]);
      const clashing = new Set([...byName.values()].filter((group) => group.length > 1).flat());
      for (const each of clashing) note(each, "failed", refusal(409, "clash", said("这一批里有几项都叫「{0}」，移到「{1}」会重名，都没有移动", nameOf(each.from), where)));
      const going = ready.filter((each) => !clashing.has(each));
      const answer = (done, extra = {}) => ({
        ok: true,
        items: items.map((item) => {
          const made = done.find((each) => each.key === item.key);
          if (made) return { key: item.key, state: "done", kind: made.kind, from: made.from, dest: made.dest, inside: made.inside, ...(made.dir ? { dir: made.dir } : {}) };
          return results.get(item.key) ?? { key: item.key, state: "failed", reason: "move" };
        }),
        moved: done,
        ...extra,
      });
      if (!going.length) return answer([], { files: [], updated: 0, missed: [], propsLeft: [] });
      const before = side.store.list({ light: true });
      const moves = (list) => list.flatMap(({ from, dest, dir: pair }) => [{ from, to: dest }, ...(pair ? [{ ...pair }] : [])]);
      const ownOf = (list) => new Set(list.flatMap(({ inside }) => inside.map(({ docId }) => docId)));
      const notes = notesOf(side);
      let seen = notes;
      const plan = await relinkPlan(side, moves(going), { own: ownOf(going), before, notes });
      const others = plan.filter((entry) => !entry.own);
      if (others.length && links !== "update" && links !== "keep") return { ...asked(notes, others), items: [] };
      const done = [];
      // A page's subpages' folder left away from its old name (folderBack's `left`: its page not moved, the folder not back): where
      // its documents are now, for the plan of what did move (their links to it written from where they stand).
      const shifted = new Map();
      for (const each of going) {
        if (cancelled()) {
          results.set(each.key, { key: each.key, state: "cancelled" });
          continue;
        }
        const dones = each.inside.map(({ from: was, to: next }) => side.store.expectMove(was, next));
        try {
          // A page's folder first, then its file (move's order); the file not moved, the folder back.
          if (each.dir) {
            const first = await renameFolderOf(side, each.dir, { moving: true });
            if (!first.ok) {
              note(each, first.reason === "gone" ? "skipped" : "failed", first);
              continue;
            }
          }
          const folderBackOf = async () => {
            if (!each.dir) return;
            const back = await folderBack(side, each.dir, each.inside.slice(1), { moving: true });
            if (!back.ok) logger.warn?.(`[gallery] ${absolute(side, each.dir.from)}: ${back.message?.message ?? back.message}`);
            if (back.reason === "left") for (const { docId } of each.inside.slice(1)) shifted.set(docId, side.store.recordOf(docId)?.path);
            return back;
          };
          let made;
          try {
            made = each.kind === "doc" ? await side.store.rename(each.fileId, each.dest)
              : each.kind === LOOSE ? await side.store.moveLoose(each.from, each.dest, { seen: each.seen })
              : await side.store.renameDir(each.from, each.dest);
          } catch (error) {
            const back = await folderBackOf();
            if (back && !back.ok) { note(each, "failed", back); continue; }
            // A file no document is, another or written since its look above (the store's own look, right before it moves it): skipped.
            if (each.kind === LOOSE && error.code === "CHANGED") note(each, "skipped", refusal(409, "changed", said("「{0}」在选中以后被改过或者被换掉了，没有动它，可以重试", nameOf(each.from))));
            else if (each.kind === LOOSE && error.code === "ENOENT") note(each, "skipped", refusal(404, "missing", "找不到这个文件"));
            else if (each.kind !== LOOSE && error.code === "FENCE") note(each, error.away === "from" ? "skipped" : "failed", diskRefusal(error, nameOf(each.from), each.kind === "dir" ? { missing: NO_DIR } : {}));
            else note(each, "failed", error.code === "UNSAID" ? unsaidRefusal(nameOf(each.from)) : refusal(409, "move", said("没能移动「{0}」：{1}", nameOf(each.from), error.message)));
            continue;
          }
          if (!made) {
            const back = await folderBackOf();
            note(each, "failed", back && !back.ok ? back : refusal(409, "taken", said("「{0}」里已经有「{1}」了", where, nameOf(each.from))));
            continue;
          }
          done.push(each);
          // Its records after it (moveDoc's TAKEN answers null, never throws); another failure is logged: the file has moved.
          try {
            for (const { docId, to: next } of each.inside) await side.store.moveDoc(docId, next, { carried: docId !== each.fileId });
            if (each.kind === "dir") side.store.moveDirs(each.from, each.dest);
            if (each.dir) side.store.moveDirs(each.dir.from, each.dir.to);
          } catch (error) {
            logger.warn?.(`[gallery] ${absolute(side, each.dest)}: moved, its records not all moved: ${error.message}`);
          }
        } finally {
          for (const finished of dones) finished();
          step();
        }
      }
      if (!done.length) return answer([], { files: [], updated: 0, missed: [], propsLeft: [] });
      const inside = done.flatMap((each) => each.inside);
      await side.hooks?.moved?.(inside, { kind: "many", items: done.map(({ key, kind, from, dest, inside: within, dir: pair }) => ({ key, kind, from, dest, inside: within, ...(pair ? { dir: pair } : {}) })) });
      // What did move, planned as it was before the renames (a plan of all of it when all moved). A document of the batch that
      // did not move (stopped before it, its rename failed) was the batch's own in the first plan, so no one was asked about
      // it: its links to what did move are written as the batch's own are, whatever `links` says of the others (never left
      // leading nowhere), and are in `files` for 撤销.
      const then = shifted.size ? before.map((doc) => (shifted.get(doc.id) ? { ...doc, path: shifted.get(doc.id) } : doc)) : before;
      const stayed = ownOf(going);
      for (const docId of ownOf(done)) stayed.delete(docId);
      if (done.length !== going.length) seen = notesOf(side);
      const final = done.length === going.length ? plan : await relinkPlan(side, moves(done), { own: ownOf(done), before: then, notes: { foreign: seen?.foreign, silent: (each) => seen.silent({ ...each, own: each.own || stayed.has(each.docId) }) } });
      const ours = (entry) => entry.own || stayed.has(entry.docId);
      const own = await relinkAll(side, final.filter(ours));
      const updated = links === "update" ? await relinkAll(side, final.filter((entry) => !ours(entry))) : { count: 0, missed: [], written: [], propsLeft: [] };
      return answer(done, { ...notes.said(), ...seen.said(), files: [...own.written, ...updated.written], updated: updated.count, missed: [...own.missed, ...updated.missed, ...seen.missed(links)], propsLeft: [...own.propsLeft, ...updated.propsLeft] });
    });
  }

  /**
   * loose-files (docs/folders.md "Files and folders"): one file of `side` that no document is (a picture, a PDF, a file of a format
   * the column does not list: looseRefusal) moved into folder `to` ("" the root) of the same side, as moveMany moves one of a
   * batch: `seen` what it was as it was chosen (looseItemOf's; none: what is there now), its name kept (409 taken), other
   * documents whose links lead to it asked about first (`links` absent: { ask, count, names }, nothing done). Never registered
   * by it: a file of a format the column lists, moved where the column lists it, is told by the watcher as any file that comes.
   * Resolves to { ok, moved, kind: "file", from, dest, files, updated, missed } or a refusal.
   */
  async function moveFile(side, { file = null, seen = null, to = "", links = null } = {}) {
    const refused = versionStoreRefusal(file) ?? (await looseRefusal(side, file));
    if (refused) return refused;
    const done = await moveMany(side, { items: [{ key: LOOSE, file, seen }], to, links });
    if (done.ask) return done;
    const [item] = done.items;
    if (item.state === "done") return { ok: true, moved: true, kind: LOOSE, from: item.from, dest: item.dest, files: done.files, updated: done.updated, missed: done.missed, propsLeft: done.propsLeft };
    if (item.reason === "noop") return { ok: true, moved: false, kind: LOOSE, from: file, dest: file };
    return refusal(item.reason === "missing" ? 404 : 409, item.reason ?? "move", item.message ?? said("没能移动「{0}」：{1}", nameOf(file), item.state));
  }

  // ---------- moved into another folder ----------
  // A document's static references as linkPlan reads them (written from its folder: "./assets/a.png", "../x.md"), a Gallery
  // document's by relinkHtml (each attribute's value), a Markdown file's by referencesTo (links, pictures, definitions,
  // wikilinks and embeds, as its folder reads them; the attributes of its pieces of HTML as relinkHtml reads a Gallery document's:
  // an <img> of it, as a picture a reader gave a width is written; an embed of a bare name, `![[图.png]]`, by `named`: barePictures).
  // `arrived(relative)` (batch-across): whether a file of the folder went ahead in the same batch (there, though not on the disk).
  function staticRefs(side, doc, text, arrived = () => false, named = null) {
    const fromDir = parentOf(doc.path);
    const toRef = (target) => referenceOf(path.posix.relative(fromDir || ".", target) || nameOf(target));
    const targets = new Set();
    const collect = (source) => relinkHtml(source, { from: doc.path, to: `${doc.path}.x/${nameOf(doc.path)}`, moved: (target) => { targets.add(target); return null; } });
    if (doc.format === "gallery-html") collect(text);
    else {
      for (const reference of markdownReferences(text, { from: doc.path, dialect: side.linking(), docs: side.store.list({ light: true }), exists: (relative) => mayBeThereSync(absolute(side, relative)) || Boolean(arrived(relative)), named, html: true })) {
        if (reference.kind === "html") collect(reference.source);
        else if (reference.target) targets.add(reference.target);
      }
    }
    return { targets, refs: [...targets].map(toRef) };
  }

  // ---------- links across folders (052-across-links; docs/folders.md "Moved into another folder") ----------
  // The roots of the registered folders (the registry's, through each side's library), the two of a move among them.
  async function rootsOf(...sides) {
    const found = await Promise.all(sides.map((side) => Promise.resolve(side.registeredRoots?.() ?? []).catch(() => [])));
    return [...new Set([...sides.map((side) => side.root), ...found.flat()].filter(Boolean))];
  }
  // `moves` ([{ from, to }]: a path of `source`, where it goes in `target`; a folder's moves what it holds) as a function of an
  // absolute path: where it is after them, or null for one that stays.
  function movedAcross(source, target, moves) {
    const api = (source.platform ?? process.platform) === "win32" ? path.win32 : path.posix;
    const list = moves.map(({ from, to }) => ({ from: absolute(source, from), to: absolute(target, to) }));
    return (file) => {
      for (const { from, to } of list) {
        const rest = api.relative(from, file);
        if (rest === "") return to;
        if (rest !== ".." && !rest.startsWith(`..${api.sep}`) && !api.isAbsolute(rest)) return api.join(to, rest);
      }
      return null;
    };
  }
  // What a document's text is written by in a move across folders: "markdown", "gallery-html" (an .html not opened yet that
  // declares itself one too: its opening would say so, 6.3), or null (a plain page: never written).
  const acrossFormat = (format, text) => (format === "markdown" || format === "gallery-html" ? format : format === "web-html" && verdict(text).gallery ? "gallery-html" : null);
  /**
   * What a move across folders does to links (docs/folders.md "Moved into another folder"): `inside` [{ docId, from, to, format }]
   * the documents that go from `source` into `target` (their paths there and here), `moves` [{ from, to }] the items (a folder's path
   * for what it holds). Every Markdown and Gallery document of the two folders whose text may name what moves (mentionsOf) read once
   * (relinkAcross): those that stay, what of them leads to what moves (the old folder's, by their relative links; the new folder's,
   * by the ones that leave it for the old folder); what moves, its links to pages (`only` "pages": what it takes along is copied
   * and written by moveAcross itself). `done`: the moves made already (a batch's, looked at once all are across): what moved read
   * where it is now, `before` the old folder's documents as they were before.
   * Returns { entries: [{ side, docId, from (its path, where it is read), own, change(text) (relinkOne's), last: { wikis } (as last
   * written), record (its record's format), left?, leftOnly?, page? }], left: { pages, props, embeds, pictures, drives } (all of
   * them), othersLeft (the same of the documents that stay), wikis (the others'),
   * sample ({ name, before, after }: the others' first change of an address), outbound (pages of the old folder what moves leads to),
   * breaking ([{ docId, name, count }]: each document that stays and how many of its links lead to what moves, written or not) }.
   * A plain page that leads to what moves is an entry `page: true` (counted, never written: relinkAll's rule).
   */
  async function acrossPlan(source, target, { moves, inside, done = false, before = null, notes = notesOf(source, target) }) {
    const platform = source.platform ?? process.platform;
    const roots = await rootsOf(source, target);
    const moved = movedAcross(source, target, moves);
    const ownOf = new Map(inside.map((each) => [each.docId, each]));
    const sourceBefore = before ?? source.store.list({ light: true });
    const targetBefore = target.store.list({ light: true }).filter((doc) => !ownOf.has(doc.id));
    const targetAfter = [...targetBefore, ...inside.map((each) => ({ id: each.docId, path: each.to, format: each.format }))];
    // A path of the old folder there before the moves: what moved is where it went once it has (a batch's, `done`; and a single
    // move's entries, whose `change` is run again after the move: a vault's link read from its root where the file beside it is
    // gone would otherwise lead elsewhere).
    const existed = (relative) => {
      if (mayBeThereSync(absolute(source, relative))) return true;
      const at = moved(absolute(source, relative));
      return at !== null && mayBeThereSync(at);
    };
    // The names a document that stays may name what moves by: each move's, and each document a folder takes along (a vault's
    // `[[a]]` to 项目/a.md never says 项目, and leads nowhere once 项目 is in another folder).
    const names = [...moves.map(({ from }) => nameOf(from)), ...inside.map((each) => nameOf(each.from))].map((name) => name.replace(MARKDOWN, ""));
    const mentioned = mentionsOf(names);
    const entries = [];
    const left = { pages: 0, props: 0, embeds: 0, pictures: 0, drives: 0 };
    const othersLeft = { pages: 0, props: 0, embeds: 0, pictures: 0, drives: 0 };
    let wikis = 0;
    let sample = null;
    let outbound = 0;
    const breaking = []; // [{ docId, name, count }]: each document that stays, how many of its links lead to what moves
    const linksIn = (out) => out.changes.filter((change) => !change.label && !change.note).length + Object.values(out.left).reduce((sum, count) => sum + count, 0);
    const add = (to, from) => {
      for (const [kind, count] of Object.entries(from ?? {})) to[kind] = (to[kind] ?? 0) + count;
    };
    // (One whose read throws is one that does not read now.)
    const eachOf = (side, docs, visit) => eachText({ textOf: (docId, options) => Promise.resolve(side.textOf(docId, options)).catch(() => ({ text: "", problem: "unread", known: true })) }, docs, (doc, got) => visit(doc, got && !got.problem ? got.text : null), {
      silent: (doc, got) => notes.silent({ name: nameOf(doc.path ?? doc.each.to), known: got.known, own: ownOf.has(doc.id) }),
    });
    const entryOf = (side, doc, context, out, own) => {
      const last = { wikis: out.wikis };
      const props = out.left.props ?? 0;
      return {
        side, docId: doc.id, from: doc.path, own, record: doc.format, last,
        change: (text) => {
          const again = relinkAcross(text, context);
          last.wikis = again.wikis;
          return splicedOf(again);
        },
        ...(props ? { left: props, ...(out.changes.length ? {} : { leftOnly: true }) } : {}),
      };
    };
    await eachOf(done ? target : source, inside.map((each) => ({ id: each.docId, each })), ({ each }, text) => {
      const format = text === null ? null : acrossFormat(each.format, text);
      if (!format) return;
      const context = { format, was: { root: source.root, path: each.from }, now: { root: target.root, path: each.to }, moved, roots, read: { dialect: source.linking(), docs: sourceBefore, exists: existed }, write: { dialect: target.linking(), docs: targetAfter }, only: "pages", html: true, found: mayBeThereSync, platform };
      const out = relinkAcross(text, context);
      add(left, out.left);
      outbound += out.away;
      if (out.changes.length || out.left.props) entries.push(entryOf(target, { id: each.docId, path: each.to, format: each.format }, context, out, true));
    });
    for (const side of [source, target]) {
      const docs = side === source ? sourceBefore : targetBefore;
      await eachOf(side, await mayName(side, names, docs.filter((doc) => !ownOf.has(doc.id) && (doc.format === "markdown" || doc.format === "gallery-html" || doc.format === "web-html"))), (doc, text) => {
        if (text === null || !mentioned(text, { html: doc.format !== "markdown" })) return;
        const format = acrossFormat(doc.format, text);
        const context = { format: format ?? "gallery-html", was: { root: side.root, path: doc.path }, moved, roots, read: { dialect: side.linking(), docs, exists: side === source ? existed : (relative) => mayBeThereSync(absolute(target, relative)) }, platform };
        const out = relinkAcross(text, context);
        if (linksIn(out)) breaking.push({ docId: doc.id, name: nameOf(doc.path), count: linksIn(out) });
        if (!format) {
          // A plain page: what of it leads to what moves counted (its pictures and links alike), never written.
          if (out.changes.length || out.left.pictures || out.left.drives) {
            entries.push({ side, docId: doc.id, from: doc.path, own: false, page: true, record: doc.format });
            left.pages++;
            othersLeft.pages++;
          }
          return;
        }
        add(left, out.left);
        add(othersLeft, out.left);
        wikis += out.wikis;
        if (!out.changes.length && !out.left.props) return;
        entries.push(entryOf(side, doc, context, out, false));
        if (!sample) {
          const first = out.changes.find((change) => !change.label && !change.note && !change.front && !change.wiki) ?? out.changes.find((change) => change.wiki);
          if (first) sample = { name: nameOf(doc.path), before: first.before, after: first.after };
        }
      });
    }
    return { entries, left, othersLeft, wikis, sample, outbound, breaking, notes };
  }
  // The question of a move across folders (6.4 of the plan; the workbench's askLinks): asked where documents that stay have links to
  // write, or where links will lead nowhere and nothing writes them (`left`). count, names, more, pages, props, propsOnly: the
  // documents that stay, as a move in one folder counts them; inbound, outbound as before 052-across-links (the old folder's documents
  // that lead to what moves, the pages of the old folder what moves leads to).
  const acrossAsked = (plan, source) => {
    const others = plan.entries.filter((entry) => !entry.own);
    const names = [...new Set(others.map((entry) => nameOf(entry.from)))];
    const pages = others.filter((entry) => entry.page).length;
    const props = others.filter((entry) => entry.left).length;
    const propsOnly = others.filter((entry) => entry.leftOnly).length;
    const left = Object.fromEntries(Object.entries(plan.left).filter(([, count]) => count > 0));
    return {
      ok: true, ask: true, ...plan.notes.said(), broken: true, inbound: others.filter((entry) => entry.side === source).length, outbound: plan.outbound, count: others.length, names: names.slice(0, 5), more: names.length > 5,
      ...(pages ? { pages } : {}), ...(props ? { props, propsOnly } : {}), ...(plan.wikis ? { wikis: plan.wikis } : {}), ...(Object.keys(left).length ? { left } : {}), ...(plan.sample ? { sample: plan.sample } : {}),
    };
  };
  const acrossAsks = (plan) => plan.entries.some((entry) => !entry.own) || Object.values(plan.left).some((count) => count > 0);
  /**
   * The entries of an across plan written (relinkOne): with `own` what moved (in the new folder), with `others` the others (一并更新).
   * A plain page never (its name in `missed`, as relinkAll says one); an .html of the old folder not opened yet that declares itself a
   * Gallery document said for sure first (side.detect: its record a Gallery document's, so that its engine writes it), one that is
   * not after all a plain page. Resolves to { updated (the others written), missed, propsLeft, wikis, own (what moved written) }.
   */
  async function acrossWritten(plan, { own: mine = true, others = false } = {}) {
    let updated = 0;
    let wikis = 0;
    const own = [];
    const missed = [];
    const propsLeft = [];
    for (const entry of plan.entries) {
      if (entry.own ? !mine : !others) continue;
      if (entry.page) {
        missed.push(nameOf(entry.from));
        continue;
      }
      if (entry.side.store.recordOf(entry.docId)?.format === "web-html") {
        await entry.side.detect?.(entry.docId).catch(() => {});
        // Not said one after all (what moved too: its record's engine, the Markdown one, would write it): a plain page, never written.
        if (entry.side.store.recordOf(entry.docId)?.format !== "gallery-html") {
          missed.push(nameOf(entry.from));
          continue;
        }
      }
      const done = await relinkOne(entry.side, entry);
      if (done.ok && entry.left) propsLeft.push(nameOf(entry.from));
      if (done.ok && done.wrote) {
        wikis += entry.last.wikis;
        if (entry.own) own.push(entry.docId);
        else updated++;
      } else if (!done.ok) missed.push(nameOf(entry.from));
    }
    return { updated, missed, propsLeft, wikis, own };
  }
  /**
   * A batch across (./folder-batch-across.mjs) once its items are across: the links of what moved to pages, and with `links`
   * "update" those of the documents that stay, written for where everything is now (one look at the two folders, held: their
   * documents whose links it may write). `moves` [{ from, to }] the items that did move, `inside` the documents they took, `before`
   * the old folder's documents before the batch, `asked` the documents the question before the run was about. Resolves to
   * acrossWritten's, with `left` (what was left as written: relinkAcross's kinds and the plain pages) and `unasked` ([{ docId, name,
   * count }]: the documents that stay whose links lead to what moved, left as written, that no question named).
   */
  async function relinkMovedAcross(source, target, { moves = [], inside = [], before = null, links = null, asked = [] } = {}) {
    if (!moves.length) return { updated: 0, missed: [], propsLeft: [], wikis: 0, own: [], left: {}, unasked: [] };
    return held([source, target], [...linkers(source), ...linkers(target)], async () => {
      const plan = await acrossPlan(source, target, { moves, inside, done: true, before });
      const written = await acrossWritten(plan, { others: links === "update" });
      // Left as written and never asked about (the batch stopped or failed half way: one that stayed links to one that went):
      // the documents the question before the run did not name.
      const named = new Set(asked);
      const unasked = links === "update" ? [] : plan.breaking.filter((each) => !named.has(each.docId));
      return { ...written, missed: [...written.missed, ...plan.notes.missed(links)], ...plan.notes.said(), left: Object.fromEntries(Object.entries(plan.left).filter(([, count]) => count > 0)), unasked };
    });
  }
  /**
   * The question of a batch across before anything moves (acrossAsked's, or null when there is nothing to ask), read only, no hold;
   * `asked` the documents it is about (their ids: relinkMovedAcross's, never said to the workbench).
   */
  async function acrossQuestion(source, target, { moves = [], inside = [], notes = notesOf(source, target) } = {}) {
    if (!moves.length) return null;
    const plan = await acrossPlan(source, target, { moves, inside, notes });
    return acrossAsks(plan) ? { ...acrossAsked(plan, source), asked: plan.breaking.map((each) => each.docId) } : null;
  }

  /**
   * A document's file (`fileId`) or a folder (`dir`) of side `from` moved into folder `dir` of side `to` (another registered
   * folder: 6.8's 文件夹栏, "拖动就是移动磁盘文件"). Its name kept (409 taken where that folder has it). What it holds of the old
   * folder that is no page (a picture, a file a page draws from) and is outside what moves is copied into assets/ beside it in
   * the new folder and its references written to it (linkPlan, 6.4: "跨文件夹根移动时，要么把资源一起复制过去，要么拒绝"); a
   * file whose real path leaves the folder or names a secret, two files of one name, or a name taken in the new assets/ by
   * another file: refused, each said (409 refs, `refusals`), nothing moved; one there already that holds the same bytes (it moved
   * back where it came from: 4.4 of 052-across-links) used as it is, never copied over, never taken away by a failure.
   * Links (052-across-links, docs/folders.md "Moved into another folder"): its own links to pages are always written for where it
   * goes (a relative path into the old folder, `../旧/笔记.md`; relinkAcross), as a move in one folder writes them; the links
   * of the two folders' other documents that lead to it (the old folder's; the new folder's that leave it for the old one) are
   * asked about first (`links` absent: acrossAsked's question, nothing done; also where links will lead nowhere that nothing
   * writes, `left`), "keep" leaves them, "update" writes them too. `pages: false` (a batch's item, a page's folder moved back by
   * one): its links to pages left as written (the batch writes them once all are across: relinkMovedAcross), no question.
   * On one volume the file (or the folder) is renamed across (its
   * inode the same); across volumes copied whole under a hidden temp name beside its new name, checked, renamed to its name,
   * and only then the original taken away (a copy cut short taken away: the original as it was). Its record moves into the new
   * folder's shard (its file id, and what is kept of it, the same; the registry told first: the new folder's store keeps the
   * path for it, creating), its favorites renamed (moveReferences); `from.hooks.left(inside, info)`, `to.hooks.came(inside,
   * info)`. Resolves to { ok, moved, kind, inside: [{ docId, from, to }], copied: [paths in the new folder], updated (the other
   * documents written), missed (the documents whose links could not be written, a plain page's name too), propsLeft, wikis (the
   * wikilinks written as Markdown links), left (what was left as written, by kind), broken (links that lead nowhere now), across
   * (copied across volumes), kept (true: the original could not be taken away, said) }.
   * batch-across (./folder-batch-across.mjs, an item of a selection moved across): `seen` the item as the batch's plan saw it,
   * looked at again under the hold before anything is done (asSeen: a document at the path it had, a folder holding what it
   * held; else 404 `missing`, 409 `renamed` or `changed`). `batch` what of the batch is across already: `arrived(relative)`
   * the path in the new folder of a path of the old one that went ahead (null: none), `copies` (read and written as a Map:
   * this adds its own once it is done) the pictures and files the batch's documents took along, by where they were put
   * (copyKey) the file each is a copy of. A reference to a file that went ahead is written to where it is now (left as written
   * where that still leads there), never copied; a picture two of the batch's documents use is copied once, the second's
   * reference written to that copy while it still holds the same bytes as the original (another's file at its name refuses the
   * move as ever: `refs`). The links of the two folders' other documents are not looked for, nor its own links to pages written
   * (`pages` false: the batch asked about them as a whole, and writes them once all are across).
   */
  async function moveAcross(source, target, { fileId = null, dir = null, to = "", links = null, seen = null, batch = null, pages: linksToPages = batch === null } = {}) {
    if (source.folderId === target.folderId) return move(source, { fileId, dir, to, links });
    const under = (relative, folder) => source.nameKey(relative) === source.nameKey(folder) || source.nameKey(relative).startsWith(`${source.nameKey(folder)}/`);
    let from;
    let ids;
    if (fileId !== null) {
      const record = source.store.recordOf(fileId);
      if (!record || record.gone) return refusal(404, "missing", "找不到这份文档");
      if (source.isLegacy(fileId)) return refusal(400, "legacy", "旧版 Gallery 文档在这里只能看：可以让 Agent 迁移成单个 .html");
      from = record.path;
      ids = [fileId];
    } else {
      if (!dir) return refusal(400, "dir", "找不到这个文件夹");
      from = dir;
      ids = source.store.list().filter((doc) => under(doc.path, dir)).map((doc) => doc.id);
      if (source.store.list().some((doc) => under(doc.path, dir) && source.isLegacy(doc.id))) return refusal(400, "legacy", "旧版 Gallery 文档在这里只能看：可以让 Agent 迁移成单个 .html");
    }
    const readonly = versionStoreRefusal(from);
    if (readonly) return readonly;
    const kind = fileId !== null ? "doc" : "dir";
    const dest = joinPath(to, nameOf(from));
    return held([source, target], [...ids, ...linkers(source), ...(linksToPages ? linkers(target) : [])], async () => {
      const unseen = seen === null ? null : await asSeen(source, { fileId, from, seen });
      if (unseen) return unseen;
      const arrivedAt = (relative) => {
        const at = batch?.arrived(relative) ?? null;
        return at !== null && mayBeThereSync(absolute(target, at)) ? at : null;
      };
      const where = to ? nameOf(to) : path.basename(target.root);
      if ((await target.namesIn(to)).has(target.nameKey(nameOf(from))) || mayBeThereSync(absolute(target, dest))) return refusal(409, "taken", said("「{0}」里已经有「{1}」了", where, nameOf(from)));
      if (to && goneSync(absolute(target, to))) return refusal(404, "dir", "找不到要移到的文件夹");
      // Three answers: what moves, looked at before anything is copied; and what a folder holds, each document of it.
      const away = whyAway(source, from, kind === "doc" ? "找不到这份文档" : NO_DIR);
      if (away) return away;
      const inside = kind === "doc" ? [{ docId: fileId, from, to: dest, format: source.store.recordOf(fileId).format }] : source.store.list().filter((doc) => under(doc.path, dir)).map((doc) => ({ docId: doc.id, from: doc.path, to: `${dest}${doc.path.slice(dir.length)}`, format: doc.format }));
      if (movedOut(target, dest, kind, inside)) return refusal(409, "passed", said("移到「{0}」以后，侧栏不再列出「{1}」（那里的 .gitignore 写了它，或者文件夹设置排除了它）：换个地方", where, nameOf(from)));
      // The plan: each moving document's references to what is no page (linkPlan across roots: copies, rewrites, refusals); its
      // links to pages, and the two folders' other documents' links to it, by acrossPlan (below).
      const sourceDocs = source.store.list({ light: true });
      const texts = new Map();
      // Each document's text, and what it is read as: an .html not opened yet (its record a plain page's) that declares itself a
      // Gallery document (an Agent's, written and never opened) is one (6.3: its opening would say so); a plain page moves as a
      // file, nothing of it written.
      const kinds = new Map(); // doc id -> "markdown" | "gallery-html"
      const unread = []; // those another program holds now: which pictures go along with them is not known, nothing moved
      const readable = inside.filter((each) => each.format === "markdown" || each.format === "gallery-html" || each.format === "web-html");
      await eachText(source, readable.map((each) => ({ id: each.docId, each })), ({ each }, got) => {
        const format = got && !got.problem ? acrossFormat(each.format, got.text) : null;
        if (!format) return;
        texts.set(each.docId, got.text);
        kinds.set(each.docId, format);
      }, { silent: ({ each }, got) => { if (got.known) unread.push(each.from); } });
      if (unread.length) return unsaidRefusal(nameOf(unread[0]));
      for (const each of inside) if (kinds.has(each.docId)) each.format = kinds.get(each.docId);
      const placeOf = (side, relative, id) => makePlace({ fileId: id, folderId: side.folderId, sourcePath: absolute(side, relative), baseDir: path.dirname(absolute(side, relative)), resourceRoot: side.root, locationRevision: "plan", relativePath: relative });
      const refusals = [];
      const copies = new Map(); // destination (absolute) -> source (absolute)
      const rewrites = new Map(); // doc id -> Map(old target's nameKey -> new target relative, in the new folder)
      const bare = new Map(); // doc id -> barePictures (an embed's picture by its name: where the old folder finds it)
      for (const each of inside) {
        const text = texts.get(each.docId);
        if (text === undefined) continue;
        const doc = { ...sourceDocs.find((one) => one.id === each.docId), format: each.format };
        const named = each.format === "markdown" ? await barePictures(source, each.docId, text) : null;
        if (named) bare.set(each.docId, named);
        const { targets } = staticRefs(source, doc, text, arrivedAt, named ? (name) => named.get(name) ?? null : null);
        // A link to a page (a document: Markdown, HTML) is no file to carry: written for the new place by acrossPlan's rules; what
        // a folder moved whole holds goes with it (a link to it written where it went: relinkAcross); the rest (pictures, files) copied.
        const leaving = [...targets].filter((relative) => !(kind === "dir" && under(relative, dir)) && relative !== each.from && !PAGE.test(relative));
        const ahead = leaving.filter((relative) => arrivedAt(relative) !== null);
        const files2 = leaving.filter((relative) => !ahead.includes(relative) && mayBeThereSync(absolute(source, relative)));
        for (const relative of files2) if (lookAtSync(absolute(source, relative), { follow: true }) === UNSAID) refusals.push(said("「{0}」的附件 {1} 现在读不到（可能正被别的程序占用）", nameOf(each.from), nameOf(relative)).message);
        // 4.4 of 052-across-links: a file at a copy's name in the new folder already that holds the same bytes as the one it would be
        // a copy of (a document moved back where it came from, its picture there still) is used as it is: never copied over, never
        // this move's (not in `copies`, so no failure takes it away: `made` is what this move made).
        const reused = new Map(); // copyKey of the file there -> its path in the new folder
        for (const relative of files2) {
          const there = path.join(placeOf(target, each.to, each.docId).baseDir, UPLOAD_FOLDER, path.basename(absolute(source, relative)));
          if (!(await fs.lstat(there).catch(() => null))?.isFile()) continue;
          const bytes = await treeDigest(there);
          if (bytes !== null && bytes === (await treeDigest(absolute(source, relative)))) reused.set(copyKey(there), path.relative(target.root, there).split(path.sep).join("/"));
        }
        const refs = files2.map((relative) => referenceOf(path.posix.relative(parentOf(each.from) || ".", relative)));
        const plan = linkPlan(placeOf(source, each.from, each.docId), placeOf(target, each.to, each.docId), [{ place: placeOf(source, each.from, each.docId), references: refs }], {
          files: diskFiles,
          taken: (file) => mayBeThereSync(file) && !copies.has(file) && !batch?.copies.has(copyKey(file)) && !reused.has(copyKey(file)),
        });
        if (plan.refused) for (const why of plan.refused.split("; ")) refusals.push(planRefusal(nameOf(each.from), why));
        const map = new Map(ahead.map((relative) => [source.nameKey(relative), arrivedAt(relative)]));
        for (const relative of files2) {
          const file = absolute(source, relative);
          const copyOf = plan.copies.find((copy) => path.resolve(copy.from).toLowerCase() === path.resolve(file).toLowerCase()) ?? plan.copies.find((copy) => path.basename(copy.to).toLowerCase() === path.basename(file).toLowerCase());
          if (!copyOf) continue;
          if (reused.has(copyKey(copyOf.to)) && !copies.has(copyOf.to)) {
            map.set(source.nameKey(relative), reused.get(copyKey(copyOf.to)));
            continue;
          }
          // A copy another document of the batch took along: the same file, its bytes still the original's, used as it is.
          const shared = mayBeThereSync(copyOf.to) ? batch?.copies.get(copyKey(copyOf.to)) : undefined;
          if (shared !== undefined) {
            const same = copyKey(shared) === copyKey(copyOf.from) ? await treeDigest(copyOf.from) : null;
            if (same !== null && same === (await treeDigest(copyOf.to))) map.set(source.nameKey(relative), path.relative(target.root, copyOf.to).split(path.sep).join("/"));
            else refusals.push(said("「{0}」的附件 {1} 在新文件夹里已经有同名的了，不会覆盖", nameOf(each.from), path.relative(target.root, copyOf.to).split(path.sep).join("/")).message);
            continue;
          }
          const already = copies.get(copyOf.to);
          if (already && path.resolve(already).toLowerCase() !== path.resolve(copyOf.from).toLowerCase()) refusals.push(said("两个附件都叫 {0}，放进同一个 assets/ 会互相覆盖", path.basename(copyOf.to)).message);
          copies.set(copyOf.to, copyOf.from);
          map.set(source.nameKey(relative), path.relative(target.root, copyOf.to).split(path.sep).join("/"));
        }
        rewrites.set(each.docId, map);
      }
      if (refusals.length) {
        const list = [...new Set(refusals)];
        return refusal(409, "refs", said("没有移动：{0}", list.join("；")), { refusals: list });
      }
      // The links of the two folders (acrossPlan): asked first where documents that stay lead to what moves, or where links will
      // lead nowhere and nothing writes them (`links` absent); a batch's item none (`pages` false: the batch asked as a whole).
      const moves = [{ from, to: dest }];
      const notes = notesOf(source, target);
      const linking = linksToPages ? await acrossPlan(source, target, { moves, inside, notes }) : null;
      if (linking && acrossAsks(linking) && links !== "keep" && links !== "update") return acrossAsked(linking, source);

      // Carried out (the review's M1, M2): a document's pictures copied first beside where it goes (new files there, never over
      // one), then the document; a folder first, then its documents' pictures into it (their assets/ are inside it). The move
      // never over anything (moveNoReplace: a file by a hard link and its old name taken away; across volumes copied whole under a
      // hidden temp name, checked, then moved to its name the same way). Its records after, its links last. A failure before the
      // original is taken away undoes what this made (the copies, the folders made for them, the copy across volumes) and moves
      // the file back, never over a file that came at its old path meanwhile (then beside it under a free name, said). Across
      // volumes the original is taken away last, and only while it is what was copied (its inode, size and time, each file of a
      // folder's, as they were when the copy was checked): one written meanwhile stays where it is, both said (`kept`).
      // The GPT cross-check of 2026-12-13 (S3-7, S3-8; docs/folders.md "The lifecycle"): what this made is taken away
      // on a failure only while it holds the bytes it was made with (treeDigest), never by its path alone: one another program
      // wrote or put there meanwhile stays, said (`left`). Across volumes the original goes only while its copy is still at its
      // name as this move left it (its inode, size and time: else another program moved it away or wrote in its place, and the
      // move is undone, the original all there is of it) and the original's own bytes are still those copied (a write that keeps
      // a file's size and time is told by them): else it stays, both said (`kept: "changed"`).
      // The review of that fix (2026-12-13): the copy at its name is taken back on a failure only while the original is still
      // there holding what was copied (taken away or written meanwhile by another program, the copy is all there is of it as it
      // was: it stays, said, `stranded`); and the original goes entry by entry as its last look saw it (takeAwayAsWas: never a
      // recursive delete by its path, so a file written into a folder after that look stays, `kept: "partial"`).
      const made = []; // the copies of what it takes along: [{ file, digest }] (digest: their bytes as copied; null: not read)
      const dirsMade = []; // folders made for the copies, taken away again (when empty) on a failure
      let main = null; // across volumes, the copy of what moves: { file, temp } (temp: still under its hidden temp name)
      let copied = null; // across volumes: the bytes copied (the copy's treeDigest, checked against the original's)
      let published = null; // across volumes: the copy at its name as this move left it (treeOf), looked at before the original goes
      let stranded = null; // why a failure left the copy at its name: "gone" (the original taken away meanwhile), "changed" (written)
      const left = []; // what a failure left in the new folder (written or put there since this move made it), its paths there
      // `file` (made by this move) taken away while it holds `digest` (null: as it is, a hidden temp file of this move's own name).
      const takeBack = async (file, digest) => {
        if (digest !== null && (await treeDigest(file)) !== digest) {
          if (mayBeThereSync(file)) left.push(path.relative(target.root, file).split(path.sep).join("/"));
          return;
        }
        await fs.rm(file, { recursive: true, force: true }).catch(() => {});
      };
      // The copies, the last made first; the folders made for them (inside a folder moved too: taken away before it goes back, so
      // that none goes with it); then the copy of what moves: under its temp name as it is; at its name only while the original
      // is still there and holds what was copied (else it stays, its path in `left`, `stranded` said: the original taken away or
      // written by another program meanwhile, the copy is all there is of it as it was moved).
      const undo = async () => {
        for (const { file, digest } of made.reverse()) await takeBack(file, digest);
        for (const dir of dirsMade.reverse()) await fs.rmdir(dir).catch(() => {});
        if (!main) return;
        if (main.temp) return takeBack(main.file, null);
        const original = await treeDigest(fromFile);
        if (original !== null && original === copied) return takeBack(main.file, copied);
        if (goneSync(main.file)) return; // moved away by another program too: nothing of this move's there
        stranded = goneSync(fromFile) ? "gone" : "changed";
        left.push(path.relative(target.root, main.file).split(path.sep).join("/"));
      };
      const ensureDir = async (dir) => {
        const missing = [];
        for (let at = dir; goneSync(at) && path.dirname(at) !== at; at = path.dirname(at)) missing.unshift(at);
        await fs.mkdir(dir, { recursive: true });
        dirsMade.push(...missing);
      };
      const copyAll = async () => {
        for (const [to2, from2] of copies) {
          await ensureDir(path.dirname(to2));
          if (!target.store.allowed(to2)) throw Object.assign(new Error(`Gallery writes no file of a local folder but its documents and their attachments: ${to2}`), { code: "FENCE" });
          await copy(from2, to2);
          made.push({ file: to2, digest: await treeDigest(to2) });
        }
      };
      // The new folder's store keeps each path for the document coming (creating: its reconcile leaves the path alone, its fence
      // lets the copies beside it be written) until the record is there; the old folder's reconcile finds the file gone, and
      // the record moved out of its shard meanwhile is nothing of its own any more (or, a batch in between, "missing" for a moment).
      const creatingDone = inside.map((each) => target.store.creating(each.to));
      let across = false;
      let kept = null; // why the original stayed: "changed" (written meanwhile), "partial" (not all taken away: held, or a folder written into)
      let renamed = null; // { from, to }: moved across on one volume (moved back when what follows fails)
      let verified = null; // across volumes: the original as it was when its copy was checked (treeOf: entry by entry)
      const fromFile = absolute(source, from);
      const toFile = absolute(target, dest);
      try {
        if (kind === "doc" && (await fs.stat(fromFile)).nlink > 1) throw Object.assign(new Error(`${fromFile} has more than one name (a hard link): Gallery does not move it`), { code: "LINKED" });
        if (kind === "doc") await copyAll();
        try {
          if (mayBeThereSync(toFile)) throw Object.assign(new Error("taken"), { code: "EEXIST" });
          const outcome = await renameAcross(fromFile, toFile);
          renamed = { from: fromFile, to: toFile };
          // Its old name held while another program saved a file there (moveNoReplace left that one: S3-6): both there, said.
          if (outcome?.left) {
            kept = "changed";
            logger.warn?.(`[gallery] ${fromFile}: written while it was moved into the other folder: that file left where it is`);
          }
        } catch (error) {
          if (error.code !== "EXDEV") throw error;
          across = true;
          // Across volumes: copied under a hidden temp name beside its new name (the scan lists no dot name; the next write there
          // sweeps one a process gone left: sweepBeside), checked, moved to its name.
          await sweepBeside(toFile);
          const temp = path.join(path.dirname(toFile), `.${path.basename(toFile)}.${process.pid}.${Date.now()}.${randomBytes(3).toString("hex")}.tmp`);
          main = { file: temp, temp: true };
          if (kind === "doc") await copy(fromFile, temp);
          else await fs.cp(fromFile, temp, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true });
          verified = await treeOf(fromFile);
          copied = await treeDigest(temp);
          if (!copied || copied !== (await treeDigest(fromFile)) || !sameTrees(verified, await treeOf(fromFile))) throw Object.assign(new Error(`${toFile}: the copy is not whole`), { code: "TORN" });
          await moveNoReplace(temp, toFile);
          main = { file: toFile, temp: false };
        }
        if (kind === "dir") await copyAll();
        if (across) published = await treeOf(toFile);
        // The records into the new folder's shard (their file ids, and what is kept of them, the same).
        for (const each of inside) {
          const evidence = await evidenceAt(absolute(target, each.to));
          await files.move(each.docId, { folderId: target.folderId, relativePath: each.to });
          if (evidence) await files.update(each.docId, { evidence }).catch(() => {});
        }
        if (across) {
          // Its copy no longer as this move left it (moved away, or written in its place): the original all there is of it, the move undone.
          if (!sameTrees(published, await treeOf(toFile))) throw Object.assign(new Error(`${toFile}: moved away or written over before the original was taken away`), { code: "MOVED" });
          if (!sameTrees(verified, await treeOf(fromFile)) || (await treeDigest(fromFile)) !== copied) {
            kept = "changed"; // written meanwhile (an Agent's save): left where it is, its copy in the new folder as it was checked
            logger.warn?.(`[gallery] ${fromFile}: written while it was copied into the other folder: the original left where it is`);
          } else {
            // Taken away as that last look saw it, entry by entry (never by its path, recursively): what another program holds,
            // wrote or put there since stays, said (a folder: "partial"; a document: "changed" when written, "partial" when held).
            const { changed, left: stayed } = await takeAwayAsWas(fromFile, verified);
            if (stayed.length) {
              kept = kind === "doc" && changed ? "changed" : "partial";
              logger.warn?.(`[gallery] ${fromFile}: copied into the other folder, the original not all taken away (held, or written since): ${stayed.map((relative) => relative || ".").join(", ")}`);
            }
          }
        }
      } catch (error) {
        await undo();
        if (left.length) logger.warn?.(`[gallery] ${target.root}: ${left.join(", ")} written or put there since the move made it: left there`);
        // Moved back, never over a file that came at its old path meanwhile: beside it under a free name then.
        let backAs = null;
        if (renamed) {
          try {
            await moveNoReplace(renamed.to, renamed.from);
          } catch (back) {
            if (back.code === "EEXIST") {
              const dir = path.dirname(renamed.from);
              const extension = kind === "doc" ? path.extname(renamed.from) : "";
              const names = new Set((await fs.readdir(dir).catch(() => [])).map((name) => source.nameKey(name)));
              backAs = freeName(path.basename(renamed.from, extension), extension, (name) => names.has(source.nameKey(name)));
              await moveNoReplace(renamed.to, path.join(dir, backAs)).catch((again) => { backAs = null; logger.warn?.(`[gallery] ${renamed.to}: not moved back (${again.message})`); });
            } else logger.warn?.(`[gallery] ${renamed.to}: not moved back where it was (${back.message})`);
          }
        }
        const fromAs = backAs ? joinPath(parentOf(from), backAs) : from;
        for (const each of inside) {
          if (backAs || files.get(each.docId)?.folderId === target.folderId) {
            await files.move(each.docId, { folderId: source.folderId, relativePath: `${fromAs}${each.from.slice(from.length)}` }).catch((again) => logger.warn?.(`[gallery] ${each.docId}: its record not moved back (${again.message})`));
          }
        }
        if (error.code === "EEXIST" && !renamed) return refusal(409, "taken", said("「{0}」里已经有「{1}」了", where, nameOf(from)));
        const extra = { ...(backAs ? { backAs: fromAs } : {}), ...(left.length ? { left } : {}) };
        if (backAs) return refusal(409, "move", said("没能移动：{0}；原来的位置上出现了新文件，移回的文件放在了「{1}」", error.message, backAs), extra);
        // The copy at its name kept, the original taken away or written meanwhile (the review's first finding): where it is said.
        if (stranded === "gone") return refusal(409, "move", said("没能移动：{0}；原来的「{1}」在移动期间不见了，新位置上复制过去的那份留着", error.message, nameOf(from)), { ...extra, stranded });
        if (stranded) return refusal(409, "move", said("没能移动：{0}；原来的「{1}」在移动期间被改过，新位置上复制过去的那份也留着，两边各有一份", error.message, nameOf(from)), { ...extra, stranded });
        if (error.code === "MOVED") return refusal(409, "move", said("没能移动：新位置上的「{0}」在移动期间被别的程序移走或改动了，原来的留在了原处", nameOf(dest)), extra);
        if (error.code === "UNSAID" && !left.length) return { ...unsaidRefusal(nameOf(from)), ...extra };
        if (left.length) return refusal(409, "move", said("没能移动：{0}；新位置上有 {1} 个文件在移动期间被别的程序改过，没有删，留在了那里：{2}", error.message, left.length, left.join("、")), extra);
        return refusal(409, "move", said("没能移动：{0}", error.message), extra);
      } finally {
        for (const done of creatingDone) done();
      }
      if (kind === "dir") {
        source.store.dropDirs(from);
        await source.store.save().catch(() => {});
      }
      if (batch) for (const [copy2, from2] of copies) batch.copies.set(copyKey(copy2), from2);
      // Favorites follow (their entries are by folder and file id).
      await moveReferences(new Map(inside.map((each) => [folderEntryKey(source.id, each.docId), folderEntryKey(target.id, each.docId)])), { data }).catch((error) => logger.warn?.(`[gallery] favorites not followed: ${error.message}`));
      await source.hooks?.left?.(inside, { kind, from, dest, target: target.id });
      await target.hooks?.came?.(inside, { kind, from, dest, source: source.id });
      // Its own links (052-across-links): to what it took along (the copies, what went ahead of it in a batch), to what a folder
      // moved whole holds (where it went with it), and (`pages`) to pages, written for where each document stands now
      // (relinkAcross); then, with `links` "update", the other documents' (acrossPlan's, asked about above).
      const roots = await rootsOf(source, target);
      const movedAll = movedAcross(source, target, moves);
      const carried = (relative) => (kind === "dir" && under(relative, dir) ? `${dest}${relative.slice(dir.length)}` : null);
      // What it names in a folder moved whole is read where it went (it is no longer where it was).
      const there = (relative) => mayBeThereSync(absolute(source, relative)) || arrivedAt(relative) !== null || (carried(relative) !== null && mayBeThereSync(absolute(target, carried(relative))));
      const inSource = (file) => {
        const rest = path.relative(source.root, file);
        return rest && rest !== ".." && !rest.startsWith(`..${path.sep}`) && !path.isAbsolute(rest) ? rest.split(path.sep).join("/") : null;
      };
      const own = [];
      const missed = [];
      const propsLeft = [];
      const leftAs = {}; // what of the links was left as written, by kind (relinkAcross's)
      let wikis = 0;
      for (const each of inside) {
        const format = kinds.get(each.docId);
        if (!format) continue; // a plain page: nothing of it written
        const map = rewrites.get(each.docId) ?? new Map();
        // An .html that declares itself a Gallery document, not opened yet: said for sure first, so that its engine writes it.
        // One not said so after all: its record's engine (the Markdown one) would write it, so it is not written (`missed`).
        if (format === "gallery-html" && target.store.recordOf(each.docId)?.format === "web-html") {
          await target.detect?.(each.docId).catch(() => {});
          if (target.store.recordOf(each.docId)?.format !== "gallery-html") {
            missed.push(nameOf(each.to));
            continue;
          }
        }
        // An embed of a picture by its name that the new vault finds by it too (the copy's, or the one that went ahead, the one file
        // of that name there): left as written; else written as its path from the root, as an embed with a path is. A folder that
        // reads no wikilink finds none by its name (its own lookup by name would: wikiPicture's): a Markdown picture there (relinkAcross).
        const named = bare.get(each.docId);
        const found = new Set();
        const embedsThere = Boolean(target.linking().wikilinks);
        for (const [name, was] of named ?? []) {
          const now = map.get(source.nameKey(was));
          const real = now && embedsThere ? await target.wikiPicture?.(each.docId, name).catch(() => null) : null;
          if (real && copyKey(real) === copyKey(absolute(target, now))) found.add(name);
        }
        const byName = named ? (name) => (found.has(name) ? null : named.get(name) ?? null) : null;
        const context = {
          format, was: { root: source.root, path: each.from }, now: { root: target.root, path: each.to }, roots,
          moved: (file) => {
            const relative = inSource(file);
            const copy = relative === null ? undefined : map.get(source.nameKey(relative));
            return copy !== undefined ? absolute(target, copy) : movedAll(file);
          },
          read: { dialect: source.linking(), docs: sourceDocs, exists: there, named: byName }, write: { dialect: target.linking(), docs: target.store.list({ light: true }) },
          only: linksToPages ? null : "files", html: true, found: mayBeThereSync, platform: source.platform ?? process.platform,
        };
        let out = null;
        const done = await relinkOne(target, { docId: each.docId, change: (text) => splicedOf((out = relinkAcross(text, context))) });
        if (done.ok && done.wrote) {
          own.push(each.docId);
          wikis += out?.wikis ?? 0;
        } else if (!done.ok) missed.push(nameOf(each.to));
        if (done.ok && out?.left?.props) propsLeft.push(nameOf(each.to));
        for (const [what, count] of Object.entries(out?.left ?? {})) leftAs[what] = (leftAs[what] ?? 0) + count;
      }
      const others = linking && links === "update" ? await acrossWritten(linking, { own: false, others: true }) : null;
      for (const [what, count] of Object.entries(linking?.othersLeft ?? {})) if (count) leftAs[what] = (leftAs[what] ?? 0) + count;
      const otherEntries = linking ? linking.entries.filter((entry) => !entry.own).length : 0;
      return {
        ok: true, moved: true, ...notes.said(), kind, from, dest, inside: inside.map(({ docId, from: was, to: now }) => ({ docId, from: was, to: now })), copied: [...copies.keys()].map((file) => path.relative(target.root, file).split(path.sep).join("/")),
        updated: others?.updated ?? 0, missed: [...new Set([...missed, ...(others?.missed ?? []), ...notes.missed(links)])], propsLeft: [...propsLeft, ...(others?.propsLeft ?? [])], wikis: wikis + (others?.wikis ?? 0), left: leftAs,
        broken: others ? others.missed.length : otherEntries, across, kept,
      };
    });
  }
  // Where a copy stands, or the file it is of, as a key (a disk that tells no case or Unicode form apart takes two for one).
  const copyKey = (file) => path.resolve(file).normalize("NFC").toLowerCase();
  // Why what is at `from` of `side` now is not what a batch chose (`seen`: a document's path, a folder's itemOf), asked under the
  // hold, as `remove`'s `seen` is: gone, at another path, or a folder that holds more or less than it did; null when it is.
  async function asSeen(side, { fileId, from, seen }) {
    if (fileId !== null) {
      const now = side.store.recordOf(fileId);
      if (!now || now.gone) return refusal(404, "missing", "找不到这份文档");
      if (now.path !== seen || from !== seen) return refusal(409, "renamed", said("「{0}」在选中以后被改了名或移走了，没有动它", nameOf(seen)));
      return whyAway(side, from, "找不到这份文档");
    }
    if (lookAtSync(absolute(side, from)) === UNSAID) return unsaidRefusal(nameOf(from));
    const now = await itemOf(absolute(side, from));
    if (!now) return refusal(404, "missing", NO_DIR);
    return sameWhole(seen, now) ? null : refusal(409, "changed", said("「{0}」在选中以后有了变化（里面多了或少了东西，或者被换掉了），没有动它，可以重试", nameOf(from)));
  }

  // ---------- deleted ----------
  /**
   * What names the documents `ids` of `side` besides their folder's links (favorites; stage 3b's collections: ./collections.mjs),
   * and the documents of the folder whose links lead to `relative` (the entry deleted): { links, names, favorites, collections:
   * [{ id, title, count }] (each collection once, `count` how many of its references will show missing) } (受影响的引用).
   */
  async function referencesOf(side, ids, relative) {
    return referencesOfMany(side, ids, [relative]);
  }
  /**
   * referencesOf of several entries deleted at once (batch-core: a selection's 移到回收站, its card's 受影响的引用): `ids` the
   * documents of all of them, `relatives` their paths; one link plan for the whole, a document of the batch never counted as
   * one that links to it.
   */
  async function referencesOfMany(side, ids, relatives) {
    return { ...(await linksToMany(side, ids, relatives)), ...namedIn(ids) };
  }
  // Its two halves, asked apart by a batch's question (./folder-batch.mjs, `later`): the favorites and the collections known at once, the
  // links once the folder's notes were asked. Those stay right while what is asked about goes: the documents are the store's as they
  // were when it was asked, and a path that goes counts as there (`there` of relinkPlan: `to` is no path the disk could say no of).
  function namedIn(ids) {
    const named = referencesTo(ids, { data });
    const favorites = named.filter((each) => each.kind === "favorite").length;
    const collections = new Map();
    for (const each of named) if (each.kind === "collection") collections.set(each.id, { id: each.id, title: each.title, count: (collections.get(each.id)?.count ?? 0) + 1 });
    return { favorites, collections: [...collections.values()] };
  }
  async function linksToMany(side, ids, relatives) {
    const notes = notesOf(side);
    const linking = await relinkPlan(side, relatives.map((relative) => ({ from: relative, to: `${relative}\u0000gone` })), { skip: new Set(ids), before: side.store.list({ light: true }), notes }).catch(notes.broke);
    return { links: linking.length, names: linking.slice(0, 5).map(({ from }) => nameOf(from)), ...notes.said() };
  }

  /**
   * A document's file (`fileId`) or a folder (`dir`) of `side` deleted (6.8; the user's 9.7, 4th and the second design's
   * words): into the system's recycle bin (./system-trash.mjs: no question, its records "missing" and `recycled`, told back by
   * their inode alone; 撤销 for UNDO_FOR by `undo`); where the bin cannot take it (a network drive, a removable one, the bin off
   * or too small: the system would delete it for good), { ask: "confirm", reason } and nothing done, and with `gallery: true`
   * (the reader said so) into Gallery's own trash (<state>/trash/<entry>/: restore() by its entry, 设置 › 回收区). Either way
   * the answer says what names it (`references`: the documents whose links lead to it, its favorites), and `hooks.gone(entry)`.
   * batch-core (./folder-batch.mjs): `seen` the item as a batch's plan saw it, checked under the hold before anything is done
   * (a document: the path its record had, 409 `renamed` at another now; a folder: itemOf's, 409 `changed` where its paths are
   * not those any more, one added too: sameWhole); `references: false` counts none (the batch counted the whole once).
   * loose-files: `file` (a relative path) a file no document is (looseRefusal, looked at again under the hold), told by
   * looseItemOf (`seen`: 409 `changed` where another is at its path or it was written since; the bin's question bound to it the
   * same way), Gallery's trash's entry of kind "folder-file" (no documents); what links to it counted by its path.
   * Subpages (docs/folders.md "Subpages", S2b): a page with its subpages' folder (pageAlong) goes with it, one delete of two items
   * (removePair): a folder holding files of others' asked first ({ ask: "mixed", … }; `folder` "with" | "without" the answer);
   * `pair` (itemOf's of the folder, a batch's plan's) the folder as it was chosen: another, or none now, skipped `changed`.
   */
  async function remove(side, { limitMB = 0, fileId = null, dir = null, file: loose = null, gallery = false, confirm = null, seen = null, references: counted = true, folder: choice = null, pair: pairSeen = null } = {}) {
    const wanted = await removal(side, { fileId, dir, file: loose });
    if (!wanted.ok) return wanted;
    const { relative, kind, ids } = wanted;
    const stemIds = fileId !== null && pairsOn(side) ? docsInStem(side, relative) : [];
    return held([side], [...ids, ...stemIds], async () => {
      const looked = await removalHeld(side, wanted, { fileId, seen });
      if (!looked.ok) return looked;
      const { file, seenNow } = looked;
      if (fileId !== null) {
        const along = await pageAlong(side, fileId, choice);
        if (!along.ok || along.ask) return along;
        if (pairSeen && (!along.pair || !sameWhole(pairSeen, await itemOf(absolute(side, along.pair.dir))))) {
          return refusal(409, "changed", said("「{0}」的子页面文件夹在选中以后有了变化（里面多了或少了东西，或者被换掉了），没有动它，可以重试", nameOf(relative)));
        }
        if (along.pair) {
          const keep = gallery || await fitsGallery(limitMB, file, absolute(side, along.pair.dir));
          return removePair(side, wanted, along.pair, { file, before: seenNow ?? (await itemOf(file)), gallery: keep, chosen: gallery || confirm !== null, confirm, counted });
        }
      }
      const references = counted ? await referencesOf(side, ids, relative) : null;
      const away = whyAway(side, relative, "找不到这份文档");
      if (away) return away;
      if (!gallery && !(await fitsGallery(limitMB, file))) {
        const before = seenNow ?? (await itemOf(file));
        const put = await trash.put(file);
        return recycled(side, wanted, { put, before, file, references });
      }
      // The reader's yes to a question of before (`confirm`): only for the item it was asked of (S3-2): another at its path now
      // (made again by another program), or one of it gone (part of it in the system's bin after all), refused.
      if (confirm !== null) {
        pruneAsks();
        const asked = asks.get(confirm);
        if (!asked || asked.side !== side.id || side.nameKey(asked.relative) !== side.nameKey(relative) || (asked.kind ?? kind) !== kind) return refusal(409, "confirm", "这次确认已经过期了，没有移到回收区，可以再删一次");
        asks.delete(confirm);
        if (asked.pair || !wanted.same(asked.item, await wanted.identity(file))) return refusal(409, "changed", said("「{0}」在你确认之前变了（可能有一部分已经进了系统回收站，或者被别的程序换掉了），没有移到回收区，可以再删一次", nameOf(relative)));
      }
      // Gallery's trash chosen by the per-item limit alone (no question asked, no yes given): one it cannot keep for a reason of its
      // own storage (STORED: a hard link, its disk full, no permission) goes to the system's bin as one over the limit does
      // (r7-trash-fix; before R7 every delete went there), the item looked at as it was before Gallery's trash was tried.
      const before = gallery || confirm !== null ? null : seenNow ?? (await itemOf(file));
      const kept = await archive(side, wanted, references);
      if (kept.ok || !kept[STORED] || before === null) return kept;
      const put = await trash.put(file);
      return recycled(side, wanted, { put, before, file, references, stored: kept });
    });
  }

  async function archive(side, { relative, kind, inside }, references = null) {
    const entry = await toGalleryTrash(side, { relative, kind, inside });
    if (!entry.ok) return entry;
    await side.hooks?.gone?.({ kind, relative, docs: entry.docs, where: "gallery", entry: entry.entry, ...(entry.partial ? { partial: entry.partial } : {}) });
    return { ok: true, where: "gallery", entry: entry.entry, kind, relative, docs: entry.docs.map((doc) => doc.id), references, ...(entry.partial ? { partial: entry.partial } : {}) };
  }

  /**
   * A page (`wanted`, removal's; `file` its path, `before` its itemOf) deleted with its subpages' folder `pair` (pageAlong's), under
   * remove's hold (docs/folders.md "Subpages", 4.6 of the plan): two items, never one of them gone and the other not.
   * Into the system's bin: the folder first, then the page; the page not taken, the folder put back out of the bin (its handle),
   * nothing done (the bin's own question asked for the two, bound to both). Both in: their records missing and recycled, one 撤销
   * (`undo`: restore puts back the two), hooks.gone of each; `lost` where the bin did not tell where one of them is (its 撤销 cannot
   * put that one back: said). Gallery's own trash (`gallery`, the reader's yes to the question, or the per-item limit): one entry of
   * kind "folder-page" (toGalleryPair). Chosen by the limit alone (`chosen` false) and refused for a reason of Gallery's own storage
   * (STORED, r7-trash-fix): into the system's bin as above, the two looked at again first; the bin not taking them either, nothing
   * done and said so (never the question). The answer's `kind` "folder-page", `dir` the folder, `subpages` how many documents it held.
   */
  async function removePair(side, wanted, pair, { file, before, gallery, chosen = gallery, confirm, counted }) {
    const { relative, inside } = wanted;
    const folderFile = absolute(side, pair.dir);
    const held0 = docsIn(side, pair.dir);
    const folderInside = held0.map((doc) => ({ id: doc.id, path: doc.path.slice(pair.dir.length + 1), format: doc.format }));
    const ids = [...inside.map((doc) => doc.id), ...folderInside.map((doc) => doc.id)];
    const references = counted ? await referencesOfMany(side, ids, [relative, pair.dir]) : null;
    const folderBefore = await itemOf(folderFile);
    if (!folderBefore) return refusal(404, "missing", NO_DIR);
    const facts = { kind: "folder-page", relative, dir: pair.dir, subpages: folderInside.length, references };
    const pageSaid = nameOf(relative);
    const viaBin = async ({ before, folderBefore, stored = null }) => {
      // The bin's question (it cannot take one of the two): bound to both as they are, asked again with `gallery: true`. After
      // Gallery's own trash refused them (`stored`): nothing done, said.
      const ask = (reason) => {
        if (stored) return refusal(409, "move", said("「{0}」没有删除：Gallery 的回收区和系统回收站都收不下它", pageSaid));
        pruneAsks();
        const token = randomBytes(9).toString("base64url");
        asks.set(token, { at: Date.now(), side: side.id, relative, kind: "folder-page", item: before, pair: { dir: pair.dir, item: folderBefore } });
        return { ok: true, ask: "confirm", reason, references, confirm: token, ...facts };
      };
      const folderPut = await trash.put(folderFile);
      if (!folderPut.ok) {
        if (folderPut.reason === "missing") return refusal(404, "missing", NO_DIR);
        if (UNSURE.has(folderPut.reason) && !sameItem(folderBefore, await itemOf(folderFile))) {
          return refusal(409, "unsure", said("系统回收站没有说清楚收下了没有：「{0}」的子页面文件夹可能已经有一部分在系统回收站里了，Gallery 没有再动它。请到系统回收站里看一下", pageSaid));
        }
        return ask(folderPut.reason);
      }
      const pagePut = await trash.put(file);
      if (!pagePut.ok) {
        // The page not in the bin: its folder out of it again, back where it was (nothing done), or said where it is.
        const back = folderPut.handle ? await trash.restore(folderPut.handle, folderFile).catch(() => ({ ok: false })) : { ok: false };
        if (!back.ok) {
          for (const doc of folderInside) await files.update(doc.id, { state: "missing", recycled: new Date().toISOString(), placeholder: null, trashed: null }).catch(() => {});
          await side.hooks?.gone?.({ kind: "folder-dir", relative: pair.dir, docs: folderInside, where: "system" });
          return refusal(409, "parted", said("「{0}」没能删除，它的子页面文件夹已经进了系统回收站、没能放回来：可以在系统回收站里还原「{1}」", pageSaid, pair.name));
        }
        if (pagePut.reason === "missing") return refusal(404, "missing", "找不到这份文档");
        if (UNSURE.has(pagePut.reason) && !sameItem(before, await itemOf(file))) {
          return refusal(409, "unsure", said("系统回收站没有说清楚收下了没有：「{0}」可能已经有一部分在系统回收站里了，Gallery 没有再动它。请到系统回收站里看一下", pageSaid));
        }
        return ask(pagePut.reason);
      }
      const at = new Date().toISOString();
      for (const doc of [...inside, ...folderInside]) await files.update(doc.id, { state: "missing", recycled: at, placeholder: null, trashed: null }).catch(() => {});
      prune();
      const undo = randomBytes(9).toString("base64url");
      const handles = Boolean(pagePut.handle || folderPut.handle);
      if (handles) undos.set(undo, { at: Date.now(), side: side.id, handle: pagePut.handle, docs: inside, relative, kind: "folder-page", pair: { relative: pair.dir, handle: folderPut.handle, docs: folderInside } });
      await side.hooks?.gone?.({ kind: "folder-doc", relative, docs: inside, where: "system" });
      await side.hooks?.gone?.({ kind: "folder-dir", relative: pair.dir, docs: folderInside, where: "system" });
      const lost = !pagePut.handle || !folderPut.handle;
      return { ok: true, where: "system", undo: handles ? undo : null, lost, ...(lost && handles ? { lostPart: pagePut.handle ? "folder" : "page" } : {}), ...facts, docs: ids };
    };
    if (!gallery) return viaBin({ before, folderBefore });
    if (confirm !== null) {
      pruneAsks();
      const asked = asks.get(confirm);
      if (!asked || asked.side !== side.id || side.nameKey(asked.relative) !== side.nameKey(relative) || asked.kind !== "folder-page" || side.nameKey(asked.pair?.dir ?? "") !== side.nameKey(pair.dir)) return refusal(409, "confirm", "这次确认已经过期了，没有移到回收区，可以再删一次");
      asks.delete(confirm);
      if (!sameItem(asked.item, before) || !sameItem(asked.pair.item, folderBefore)) return refusal(409, "changed", said("「{0}」在你确认之前变了（可能有一部分已经进了系统回收站，或者被别的程序换掉了），没有移到回收区，可以再删一次", pageSaid));
    }
    const entry = await toGalleryPair(side, { relative, inside, dir: pair.dir, folderInside });
    if (!entry.ok && entry[STORED] && !chosen) return viaBin({ before: (await itemOf(file)) ?? before, folderBefore: (await itemOf(folderFile)) ?? folderBefore, stored: entry });
    if (!entry.ok) return entry;
    if (entry.entry.kind !== "folder-page") { // the folder taken away in part (across volumes): the page left where it is, said
      await side.hooks?.gone?.({ kind: "folder-dir", relative: pair.dir, docs: entry.docs, where: "gallery", entry: entry.entry, partial: entry.partial });
      return { ok: true, where: "gallery", entry: entry.entry, kind: "folder-dir", relative: pair.dir, docs: entry.docs.map((doc) => doc.id), references, partial: entry.partial, kept: relative };
    }
    await side.hooks?.gone?.({ kind: "folder-doc", relative, docs: inside, where: "gallery", entry: entry.entry });
    await side.hooks?.gone?.({ kind: "folder-dir", relative: pair.dir, docs: folderInside, where: "gallery", entry: entry.entry });
    return { ok: true, where: "gallery", entry: entry.entry, ...facts, docs: ids };
  }

  // What a delete of `side` takes, as it is asked (remove's and removeMany's, before any hold): { ok, relative, kind ("folder-doc",
  // "folder-dir", "folder-file"), inside (its documents: { id, path below it, format }), ids, identity, same } or a refusal.
  // `identity` and `same` what tell the item from another put at its path: a folder's or a document's file by itemOf (written in
  // meanwhile is still it), a file no document is by looseItemOf (written since is another: nothing follows it by an id).
  async function removal(side, { fileId = null, dir = null, file: loose = null } = {}) {
    const under = (relative, folder) => side.nameKey(relative) === side.nameKey(folder) || side.nameKey(relative).startsWith(`${side.nameKey(folder)}/`);
    let relative;
    let kind;
    let inside;
    if (fileId === null && loose !== null) {
      const refused = await looseRefusal(side, loose);
      if (refused) return refused;
      relative = loose;
      kind = "folder-file";
      inside = [];
    } else if (fileId !== null) {
      const record = side.store.recordOf(fileId);
      if (!record || record.gone) return refusal(404, "missing", "找不到这份文档");
      if (side.isLegacy(fileId)) return refusal(400, "legacy", "旧版 Gallery 文档在这里只能看：可以让 Agent 迁移成单个 .html");
      relative = record.path;
      kind = "folder-doc";
      inside = [{ id: fileId, path: "", format: record.format }];
    } else {
      relative = dir;
      kind = "folder-dir";
      inside = side.store.list().filter((doc) => under(doc.path, dir)).map((doc) => ({ id: doc.id, path: doc.path.slice(dir.length + 1), format: doc.format }));
    }
    const readonly = versionStoreRefusal(relative);
    if (readonly) return readonly;
    const loosely = kind === "folder-file";
    return { ok: true, relative, kind, inside, ids: inside.map((doc) => doc.id), identity: loosely ? looseItemOf : itemOf, same: loosely ? sameLoose : sameItem };
  }

  // Under its hold: `wanted` (removal's) as the batch chose it (batch-core: `seen`, a document at the path it had, a folder holding
  // what it held, a file no document is as it was), else a refusal and nothing done: { ok, file (absolute), seenNow }.
  async function removalHeld(side, wanted, { fileId = null, seen = null } = {}) {
    const { relative, kind } = wanted;
    const file = absolute(side, relative);
    let seenNow = null;
    if (kind === "folder-file") {
      const refused = await looseRefusal(side, relative);
      if (refused) return refused;
      seenNow = await looseItemOf(file);
      if (!seenNow) return refusal(404, "missing", "找不到这个文件");
      if (seen !== null && !sameLoose(seen, seenNow)) return refusal(409, "changed", said("「{0}」在选中以后被改过或者被换掉了，没有动它，可以重试", nameOf(relative)));
    } else if (seen !== null) {
      if (fileId !== null) {
        const now = side.store.recordOf(fileId);
        if (!now || now.gone) return refusal(404, "missing", "找不到这份文档");
        if (now.path !== seen) return refusal(409, "renamed", said("「{0}」在选中以后被改了名或移走了，没有动它", nameOf(seen)));
      } else {
        if (lookAtSync(file) === UNSAID) return unsaidRefusal(nameOf(relative));
        seenNow = await itemOf(file);
        if (!seenNow) return refusal(404, "missing", NO_DIR);
        if (!sameWhole(seen, seenNow)) return refusal(409, "changed", said("「{0}」在选中以后有了变化（里面多了或少了东西，或者被换掉了），没有动它，可以重试", nameOf(relative)));
      }
    }
    return { ok: true, file, seenNow };
  }

  // The system bin's answer `put` of `wanted` (removal's; `before` the item as it was before the bin was asked, `file` its
  // path): what remove answers, under its hold. In the bin: its records missing and recycled, its 撤销 kept, hooks.gone.
  // `stored`: Gallery's own trash refused it first (STORED, r7-trash-fix): the bin not taking it either, nothing done and said so,
  // never the question that offers Gallery's trash (it was just tried).
  async function recycled(side, wanted, { put, before, file, references = null, stored = null }) {
    const { relative, kind, inside, ids } = wanted;
    if (!put.ok) {
      if (put.reason === "missing") return refusal(404, "missing", "找不到这份文档");
      // An answer that does not say what the bin did (S3-2 of the cross check: the shell's operation failed, the item still
      // there after it, PowerShell not answering): asked only while the item is as it was. Else part of it may be in the bin
      // already and another program may have made one at its name: nothing more done, said.
      if (UNSURE.has(put.reason) && !wanted.same(before, await wanted.identity(file))) {
        return refusal(409, "unsure", said("系统回收站没有说清楚收下了没有：「{0}」可能已经有一部分在系统回收站里了，Gallery 没有再动它。请到系统回收站里看一下", nameOf(relative)));
      }
      if (stored) return refusal(409, "move", said("「{0}」没有删除：Gallery 的回收区和系统回收站都收不下它", nameOf(relative)));
      // The question bound to this item (`confirm`, asked again with it): said yes, it goes to Gallery's trash only while
      // the item at its path is still this one.
      pruneAsks();
      const token = randomBytes(9).toString("base64url");
      asks.set(token, { at: Date.now(), side: side.id, relative, kind, item: before });
      return { ok: true, ask: "confirm", reason: put.reason, references, confirm: token };
    }
    const at = new Date().toISOString();
    for (const doc of inside) await files.update(doc.id, { state: "missing", recycled: at, placeholder: null, trashed: null }).catch(() => {});
    prune();
    const undo = randomBytes(9).toString("base64url");
    undos.set(undo, { at: Date.now(), side: side.id, handle: put.handle, docs: inside, relative, kind });
    const entry = { kind, relative, docs: inside, where: "system" };
    await side.hooks?.gone?.(entry);
    return { ok: true, where: "system", undo: put.handle ? undo : null, lost: Boolean(put.lost), kind, relative, docs: ids, references };
  }

  /**
   * trash-many (docs/folders.md "The lifecycle", Many deleted at once): several items of `side` into the system's recycle bin at
   * once, the batch's 移到回收站 (./folder-batch.mjs; Gallery's own trash is remove's, an item at a time, each by its question).
   * `items` [{ key, fileId | dir | file, seen }] as the batch's plan saw them; done PUT_MANY_MOST at a time (one PowerShell a
   * time on Windows: the bin's putMany), each block under one hold of what it holds, each item looked at again under it as remove
   * looks at one (refused, changed since: its refusal, nothing done), the rest given to the bin together and each answer settled
   * as remove settles its own (in the bin: its records, its 撤销, hooks.gone; not taken: its question, bound to it; an answer that
   * does not say what the bin did: UNSURE's rule for that item alone). `cancelled()` asked before each block and, where the bin
   * puts one at a time, before each item: those after it `{ cancelled: true }`, the one being put never cut short; `step()` told
   * as each is answered. Resolves to { ok, items: [{ key, …remove's answer of it | cancelled: true }] } (no references counted:
   * the batch counted the whole once).
   */
  async function removeMany(side, items = [], { limitMB = 0, cancelled = () => false, step = () => {} } = {}) {
    const answers = new Map();
    // What the disk said of one (thrown), as a batch says it (folder-batch.mjs's words).
    const failedOf = (item, error) => refusal(409, "trash", said("没能删除「{0}」：{1}", nameOf(item.file ?? item.dir ?? side.store.recordOf(item.fileId)?.path ?? ""), error.message));
    const told = (item, answer) => {
      answers.set(item.key, answer);
      step();
    };
    // A bin with no putMany (a test's) puts one at a time, as a folder bin does.
    const putMany = typeof trash.putMany === "function" ? (targets, options) => trash.putMany(targets, options) : (targets, options) => putEach((target) => trash.put(target), targets, options);
    // Whose file it is not said now (waitingAt): left as it is.
    const placeOf = (item) => (item.fileId ? side.store.recordOf(item.fileId)?.path : item.dir) ?? null;
    const quiet = await waitingAt(side, items.flatMap((item) => [placeOf(item), item.fileId && item.folder ? item.folder.dir : null]).filter((each) => typeof each === "string"));
    for (const item of items) {
      const waits = quiet(placeOf(item)) ?? (item.fileId && item.folder ? quiet(item.folder.dir) : null);
      if (waits) told(item, waits);
    }
    // A page with its subpages' folder (`folder` { seen }: the batch's plan's): one at a time as remove deletes one (removePair).
    for (const item of items.filter((each) => each.fileId && each.folder && !answers.has(each.key))) {
      if (cancelled()) {
        answers.set(item.key, { cancelled: true });
        continue;
      }
      told(item, await remove(side, { limitMB, fileId: item.fileId, seen: item.seen ?? null, folder: "with", pair: item.folder.seen ?? null, references: false }).catch((error) => failedOf(item, error)));
    }
    const plain = items.filter((each) => !(each.fileId && each.folder) && !answers.has(each.key));
    for (let at = 0; at < plain.length; at += PUT_MANY_MOST) {
      const block = plain.slice(at, at + PUT_MANY_MOST);
      if (cancelled()) {
        for (const item of block) answers.set(item.key, { cancelled: true });
        continue;
      }
      const wanted = [];
      for (const item of block) {
        const one = await removal(side, { fileId: item.fileId ?? null, dir: item.dir ?? null, file: item.file ?? null }).catch((error) => failedOf(item, error));
        if (one.ok) wanted.push({ item, one });
        else told(item, one);
      }
      if (!wanted.length) continue;
      // Its hold not had (the service closing): what of the block is not answered yet failed, said; the next block tried on.
      await held([side], [...new Set(wanted.flatMap(({ one }) => one.ids))], async () => {
        const going = [];
        for (const { item, one } of wanted) {
          try {
            const looked = await removalHeld(side, one, { fileId: item.fileId ?? null, seen: item.seen ?? null });
            const away = looked.ok ? whyAway(side, one.relative, "找不到这份文档") : null;
            if (!looked.ok) told(item, looked);
            else if (away) told(item, away);
            else if (cancelled()) answers.set(item.key, { cancelled: true });
            else if (await fitsGallery(limitMB, looked.file)) {
              if (cancelled()) answers.set(item.key, { cancelled: true });
              else {
                // Refused by Gallery's own trash for a reason of its storage (STORED, r7-trash-fix): given to the bin with the
                // block's others, as one over the limit, the bin not taking it either said (recycled's `stored`).
                const before = looked.seenNow ?? (await itemOf(looked.file));
                const kept = await archive(side, one);
                if (kept.ok || !kept[STORED]) told(item, kept);
                else going.push({ item, one, target: looked.file, before, stored: kept });
              }
            } else going.push({ item, one, target: looked.file, before: looked.seenNow ?? (await itemOf(looked.file)) });
          } catch (error) {
            told(item, failedOf(item, error));
          }
        }
        if (!going.length) return;
        const settled = new Set();
        const each = async (index, put) => {
          const { item, one, target, before, stored = null } = going[index];
          settled.add(index);
          if (put?.cancelled) {
            answers.set(item.key, { cancelled: true });
            return;
          }
          told(item, await recycled(side, one, { put: put ?? { ok: false, reason: "shell" }, before, file: target, stored }).catch((error) => failedOf(item, error)));
        };
        try {
          await putMany(going.map(({ target }) => target), { cancelled, each });
        } catch (error) {
          // The bin's answer lost as a whole: UNSURE's rule for each not answered (asked only while it is as it was).
          for (let index = 0; index < going.length; index++) if (!settled.has(index)) await each(index, { ok: false, reason: "shell", message: error.message });
        }
        for (let index = 0; index < going.length; index++) if (!settled.has(index)) await each(index, { ok: false, reason: "shell" });
      }).catch((error) => {
        for (const { item } of wanted) if (!answers.has(item.key)) told(item, failedOf(item, error));
      });
    }
    return { ok: true, items: items.map((item) => ({ key: item.key, ...(answers.get(item.key) ?? { cancelled: true }) })) };
  }
  /** loose-files: a file no document is (its relative path `file`) deleted as remove deletes one (above): Gallery's trash's kind "folder-file". */
  const removeFile = (side, { file = null, seen = null, gallery = false, confirm = null, references = true } = {}) => remove(side, { file: typeof file === "string" ? file : "", seen, gallery, confirm, references });

  // Gallery's own trash of a folder (its <state>/trash/<entry>/: entry.json and item/<its name>), as before 3p: the file moved
  // first, its records after (a read in between finds it gone, never a new file at its path), a move that fails leaving every
  // record as it was. Refused for a reason of Gallery's own storage (the entry not made, a hard link or a link, the disk's error
  // but CHANGED and FENCE): STORED (storeRefusal), which remove and removeMany hand to the system's bin when the limit chose it.
  async function toGalleryTrash(side, { relative, kind, inside }) {
    const trashDirectory = path.join(side.store.state, "trash");
    const entryId = `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
    const name = nameOf(relative);
    const under = (each) => side.nameKey(each) === side.nameKey(relative) || side.nameKey(each).startsWith(`${side.nameKey(relative)}/`);
    const made = side.store.madeDirs().filter(under).map((each) => each.slice(relative.length + 1));
    const icons = kind === "folder-dir" ? (await side.hooks?.dirIcons?.(relative)) ?? {} : {};
    // `root`: the folder's root as it was (r7-trash-fix: 回收区 names the folder of an entry by it once the folder is off the sidebar).
    const entry = { version: 1, id: entryId, kind, title: name, path: relative, root: side.root, at: Date.now(), docs: inside, dirs: made, ...(Object.keys(icons).length ? { icons } : {}) };
    const folder = path.join(trashDirectory, entryId);
    let moved;
    try {
      await fs.mkdir(folder, { recursive: true });
      await side.store.write(path.join(folder, "entry.json"), `${JSON.stringify(entry, null, 2)}\n`);
      moved = await side.store.moveOut(relative, path.join(folder, TRASH_ITEM, name));
      // Nothing moved: nothing there, or a link there (moveOut never moves one), which Gallery's trash does not keep.
      if (!moved) throw Object.assign(new Error("gone"), { code: (await lstatOf(absolute(side, relative))) ? "LINKED" : "ENOENT" });
    } catch (error) {
      // moveOut throws only while nothing of the original was taken away (its copy, if any, taken away by it): the entry is
      // Gallery's own alone, taken away with it (S3-1a of the cross check).
      await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
      if (error.code === "ENOENT") return refusal(404, "missing", kind === "folder-file" ? "找不到这个文件" : "找不到这份文档");
      if (error.code === "CHANGED") return refusal(409, "changed", said("「{0}」在移到回收区的时候被别的程序改过，没有删除，可以再删一次", name));
      if (error.code === "FENCE") return refusal(409, "move", said("没能移到回收区：{0}", error.message));
      return storeRefusal(error, name);
    }
    // Across volumes, taken away in part (a file another program holds, or one written after its copy was checked, left where
    // it was: moveOut's { left }): the copy in the trash whole, never taken away (S3-1a). Its documents still in the folder stay
    // the folder's (present, their records as they were); the entry names those it took.
    let docs = inside;
    if (moved !== true) {
      docs = inside.filter((doc) => goneSync(absolute(side, doc.path ? `${relative}/${doc.path}` : relative))); // (one not said: the folder's still)
      entry.docs = docs;
      await side.store.write(path.join(folder, "entry.json"), `${JSON.stringify(entry, null, 2)}\n`).catch((error) => logger.warn?.(`[gallery] ${folder}: entry.json not written again: ${error.message}`));
      logger.warn?.(`[gallery] ${absolute(side, relative)}: copied into Gallery's trash, the original not all taken away (${moved.left.length} left)`);
    }
    await side.store.trashDocs(docs.map((doc) => doc.id), entryId);
    if (moved === true) side.store.dropDirs(relative);
    return { ok: true, entry, docs, partial: moved === true ? 0 : moved.left.length };
  }

  /**
   * A page (`relative`, its records `inside`) and its subpages' folder (`dir`, its records `folderInside`, paths below it) into one
   * entry of Gallery's own trash, kind "folder-page" (docs/folders.md "Subpages"): entry.json's `dir` the folder's path, `docs` the
   * page's (path "") and the folder's (`folder: true`, paths below it), `dirs` and `icons` the folder's; item/<the folder's name>
   * and item/<the page's name>. The folder moved first, then the page; the page not moved, the folder moved back and nothing done
   * (refused). The folder taken away in part (across volumes: moveOut's { left }): the page left where it is, the entry a folder's
   * ("folder-dir", what went of it), `partial` how many were left.
   */
  async function toGalleryPair(side, { relative, inside, dir, folderInside }) {
    const trashDirectory = path.join(side.store.state, "trash");
    const entryId = `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
    const name = nameOf(relative);
    const folderName = nameOf(dir);
    const under = (each) => side.nameKey(each) === side.nameKey(dir) || side.nameKey(each).startsWith(`${side.nameKey(dir)}/`);
    const made = side.store.madeDirs().filter(under).map((each) => each.slice(dir.length + 1));
    const icons = (await side.hooks?.dirIcons?.(dir)) ?? {};
    const entry = {
      version: 1, id: entryId, kind: "folder-page", title: name, path: relative, dir, root: side.root, at: Date.now(),
      docs: [...inside, ...folderInside.map((doc) => ({ ...doc, folder: true }))], dirs: made, ...(Object.keys(icons).length ? { icons } : {}),
    };
    const folder = path.join(trashDirectory, entryId);
    const write = () => side.store.write(path.join(folder, "entry.json"), `${JSON.stringify(entry, null, 2)}\n`);
    // Refused as toGalleryTrash refuses (STORED for a reason of Gallery's own storage); nothing of either moved.
    const failed = async (error, what) => {
      await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
      if (error.code === "ENOENT") return refusal(404, "missing", what === "page" ? "找不到这份文档" : NO_DIR);
      if (error.code === "CHANGED") return refusal(409, "changed", said("「{0}」在移到回收区的时候被别的程序改过，没有删除，可以再删一次", what === "page" ? name : folderName));
      if (error.code === "FENCE") return refusal(409, "move", said("没能移到回收区：{0}", error.message));
      return storeRefusal(error, what === "page" ? name : folderName);
    };
    const gone = async (relativePath) => Object.assign(new Error("gone"), { code: (await lstatOf(absolute(side, relativePath))) ? "LINKED" : "ENOENT" });
    let moved;
    try {
      await fs.mkdir(folder, { recursive: true });
      await write();
      moved = await side.store.moveOut(dir, path.join(folder, TRASH_ITEM, folderName));
      if (!moved) throw await gone(dir);
    } catch (error) {
      return failed(error, "folder");
    }
    if (moved !== true) {
      const docs = folderInside.filter((doc) => goneSync(absolute(side, `${dir}/${doc.path}`)));
      Object.assign(entry, { kind: "folder-dir", title: folderName, path: dir, docs });
      delete entry.dir;
      await write().catch((error) => logger.warn?.(`[gallery] ${folder}: entry.json not written again: ${error.message}`));
      logger.warn?.(`[gallery] ${absolute(side, dir)}: copied into Gallery's trash, the original not all taken away (${moved.left.length} left): its page ${relative} not deleted`);
      await side.store.trashDocs(docs.map((doc) => doc.id), entryId);
      return { ok: true, entry, docs, partial: moved.left.length };
    }
    let page;
    try {
      page = await side.store.moveOut(relative, path.join(folder, TRASH_ITEM, name));
      if (!page) throw await gone(relative);
      if (page !== true) throw Object.assign(new Error("held by another program"), { code: "EBUSY" }); // a file across volumes: never in part
    } catch (error) {
      // The page not in the trash: its folder back where it was (nothing done), or said where it is.
      const back = await side.store.moveIn(path.join(folder, TRASH_ITEM, folderName), dir).catch(() => false);
      if (!back) {
        Object.assign(entry, { kind: "folder-dir", title: folderName, path: dir, docs: folderInside });
        delete entry.dir;
        await write().catch(() => {});
        await side.store.trashDocs(folderInside.map((doc) => doc.id), entryId);
        side.store.dropDirs(dir);
        await side.hooks?.gone?.({ kind: "folder-dir", relative: dir, docs: folderInside, where: "gallery", entry });
        return refusal(409, "parted", said("「{0}」没能删除，它的子页面文件夹已经进了 Gallery 的回收区、没能放回来：可以在回收区里恢复「{1}」", name, folderName));
      }
      for (const each of made) side.store.addDir(each ? `${dir}/${each}` : dir);
      return failed(error, "page");
    }
    await side.store.trashDocs(entry.docs.map((doc) => doc.id), entryId);
    side.store.dropDirs(dir);
    side.store.dropDirs(relative);
    return { ok: true, entry, docs: entry.docs, partial: 0 };
  }

  // ---------- put back ----------
  /**
   * A delete undone: `undo` (a delete into the system's bin, its 撤销: the item renamed back out of the bin to where it was, its
   * records present again, expectArrival first), or `entry` (an entry of Gallery's own trash, read by the caller: to where it
   * was, `name` another name in the same folder; something there now: 409 taken with `free`). `hooks.back(entry)`. Resolves to
   * { ok, kind, relative, docs: [{ id, path }] } or a refusal. A file no document is (kind "folder-file", loose-files) comes back
   * as it went, registered by nothing but what any file that comes is told by (its `docs` none, its extension kept by `name`).
   * A page deleted with its subpages' folder (kind "folder-page": docs/folders.md "Subpages") comes back with it (restorePair).
   */
  async function restore(side, { undo = null, entry = null, name = null } = {}) {
    if (undo !== null) {
      prune();
      const kept = undos.get(undo);
      if (!kept || kept.side !== side.id) return refusal(404, "undo", "这次删除已经没法撤销了（可以在系统回收站里还原）");
      if (kept.kind === "folder-page") return unrecyclePair(side, undo, kept);
      const placed = (doc) => (doc.path ? `${kept.relative}/${doc.path}` : kept.relative);
      return held([side], kept.docs.map((doc) => doc.id), async () => {
        const out = passedBack(side, kept.relative, kept.kind, kept.docs.map(placed));
        if (out) return refusal(409, "passed", said("「{0}」不在侧栏列出的范围里（构建输出、依赖一类的文件夹，以点开头，写在 .gitignore 里，或者文件夹设置排除了它），Gallery 不在这里建文档", out));
        const arrivals = kept.docs.map((doc) => side.store.expectArrival(placed(doc), doc.id));
        try {
          const back = await trash.restore(kept.handle, absolute(side, kept.relative));
          if (back.reason === "unsaid") return unsaidRefusal(nameOf(kept.relative));
          if (!back.ok) return refusal(409, back.reason, back.reason === "taken" ? said("「{0}」那里已经有同名的了，没有撤销（可以在系统回收站里换个地方还原）", kept.relative) : "系统回收站里已经没有它了");
          undos.delete(undo);
          for (const doc of kept.docs) await side.store.untrash(doc.id, placed(doc));
        } finally {
          for (const done of arrivals) done();
        }
        const answer = { kind: kept.kind, relative: kept.relative, docs: kept.docs.map((doc) => ({ id: doc.id, path: placed(doc), format: doc.format })), renamed: false };
        await side.hooks?.back?.(answer);
        return { ok: true, ...answer };
      });
    }
    if (!entry) return refusal(404, "missing", "回收区里没有这一项了");
    if (entry.kind === "folder-page") return restorePair(side, entry, name);
    const parent = parentOf(entry.path);
    let wanted = nameOf(entry.path);
    if (typeof name === "string") {
      const typed = name.trim();
      // A file no document is (loose-files) keeps its extension as a rename keeps a document's: typed without it, it is put after.
      const own = path.extname(wanted);
      wanted = entry.kind === "folder-doc" && !MARKDOWN.test(typed) && !/\.html?$/i.test(typed) ? `${typed}${path.extname(wanted) || ".md"}`
        : entry.kind === "folder-file" && own && !typed.toLowerCase().endsWith(own.toLowerCase()) ? `${typed}${own}`
        : typed;
      const refused = nameRefusal(typed) ?? nameRefusal(wanted);
      if (refused) return refusal(409, "name", refused);
    }
    const relative = joinPath(parent, wanted);
    return held([side], entry.docs.map((doc) => doc.id), async () => {
      const out = passedBack(side, relative, entry.kind, entry.docs.map((doc) => (doc.path ? `${relative}/${doc.path}` : relative)));
      if (out) return refusal(409, "passed", said("「{0}」不在侧栏列出的范围里（构建输出、依赖一类的文件夹，以点开头，写在 .gitignore 里，或者文件夹设置排除了它），Gallery 不在这里建文档", out));
      if (mayBeThereSync(absolute(side, relative))) {
        const names = await side.namesIn(parent);
        const extension = entry.kind !== "folder-dir" ? path.extname(wanted) : "";
        const free = freeName(extension ? wanted.slice(0, -extension.length) : wanted, extension, (each) => names.has(side.nameKey(each)));
        return refusal(409, "taken", said("「{0}」那里已经有同名的了", relative), { path: relative, name: wanted, free });
      }
      const placed = (doc) => (doc.path ? `${relative}/${doc.path}` : relative);
      const arrivals = entry.docs.map((doc) => side.store.expectArrival(placed(doc), doc.id));
      let moved = false;
      try {
        moved = await side.store.moveIn(path.join(side.store.state, "trash", entry.id, TRASH_ITEM, nameOf(entry.path)), relative);
        if (moved) for (const doc of entry.docs) await side.store.untrash(doc.id, placed(doc));
      } catch (error) {
        return refusal(409, "move", said("没能恢复：{0}", error.message));
      } finally {
        for (const done of arrivals) done();
      }
      if (!moved) return refusal(409, "taken", said("「{0}」那里已经有同名的了", relative));
      for (const each of Array.isArray(entry.dirs) ? entry.dirs : []) if (typeof each === "string") side.store.addDir(each ? `${relative}/${each}` : relative);
      const answer = { kind: entry.kind, relative, docs: entry.docs.map((doc) => ({ id: doc.id, path: placed(doc), format: doc.format ?? "markdown" })), renamed: wanted !== nameOf(entry.path), entry };
      await side.hooks?.back?.(answer);
      await fs.rm(path.join(side.store.state, "trash", entry.id), { recursive: true, force: true }).catch(() => {});
      return { ok: true, ...answer };
    });
  }

  /**
   * The 撤销 of a page deleted into the system's bin with its subpages' folder (removePair's `kept`): both back where they were, the
   * folder first, then the page, under one hold; refused, nothing done, where something holds either place now (409 taken). One of
   * them no longer in the bin (emptied from it by the reader, or never told where it went: `lost`): the other back alone, the
   * answer's `parted` ("page" | "folder": which one did not come back) and its words say so.
   */
  async function unrecyclePair(side, undo, kept) {
    const pair = kept.pair;
    const pagePlaced = () => kept.relative;
    const folderPlaced = (doc) => `${pair.relative}/${doc.path}`;
    return held([side], [...kept.docs, ...pair.docs].map((doc) => doc.id), async () => {
      const out = passedBack(side, kept.relative, "folder-doc", [kept.relative]) ?? passedBack(side, pair.relative, "folder-dir", pair.docs.map(folderPlaced));
      if (out) return refusal(409, "passed", said("「{0}」不在侧栏列出的范围里（构建输出、依赖一类的文件夹，以点开头，写在 .gitignore 里，或者文件夹设置排除了它），Gallery 不在这里建文档", out));
      for (const relative of [kept.relative, pair.relative]) {
        if (mayBeThereSync(absolute(side, relative))) return refusal(409, "taken", said("「{0}」那里已经有同名的了，没有撤销（可以在系统回收站里换个地方还原）", relative));
      }
      // (one of the two the bin does not say of now: neither brought back, the 撤销 kept)
      for (const [handle, relative] of [[pair.handle, pair.relative], [kept.handle, kept.relative]]) if (handle?.stored && lookAtSync(handle.stored) === UNSAID) return unsaidRefusal(nameOf(relative));
      const back = [];
      let parted = null;
      const one = async (handle, relative, docs, placed) => {
        if (!handle) return { ok: false, reason: "gone" };
        const arrivals = docs.map((doc) => side.store.expectArrival(placed(doc), doc.id));
        try {
          const done = await trash.restore(handle, absolute(side, relative));
          if (done.ok) {
            for (const doc of docs) await side.store.untrash(doc.id, placed(doc));
            back.push(...docs.map((doc) => ({ id: doc.id, path: placed(doc), format: doc.format })));
          }
          return done;
        } finally {
          for (const done of arrivals) done();
        }
      };
      const folderBack = await one(pair.handle, pair.relative, pair.docs, folderPlaced);
      if (!folderBack.ok && folderBack.reason === "taken") return refusal(409, "taken", said("「{0}」那里已经有同名的了，没有撤销（可以在系统回收站里换个地方还原）", pair.relative));
      if (!folderBack.ok) parted = "folder";
      const pageBack = await one(kept.handle, kept.relative, kept.docs, pagePlaced);
      if (!pageBack.ok) {
        if (parted) return refusal(409, "gone", "系统回收站里已经没有它了");
        parted = "page";
      }
      undos.delete(undo);
      if (!parted || parted === "page") await side.hooks?.back?.({ kind: "folder-dir", relative: pair.relative, docs: back.filter((doc) => doc.path !== kept.relative), renamed: false });
      if (parted !== "page") await side.hooks?.back?.({ kind: "folder-doc", relative: kept.relative, docs: back.filter((doc) => doc.path === kept.relative), renamed: false });
      const answer = { kind: "folder-page", relative: kept.relative, dir: pair.relative, docs: back, renamed: false };
      if (parted === "folder") return { ok: true, ...answer, parted, message: said("「{0}」恢复了，它的子页面文件夹已经不在系统回收站里了（可能被清掉了）", nameOf(kept.relative)) };
      if (parted === "page") return { ok: true, ...answer, parted, message: said("子页面的文件夹「{0}」恢复了，页面「{1}」已经不在系统回收站里了（可能被清掉了）", nameOf(pair.relative), nameOf(kept.relative)) };
      return { ok: true, ...answer };
    });
  }

  /**
   * The documents of an entry of Gallery's trash put back under other names (`moves` [{ from, to }]: where each part of it was and is
   * now; `was(doc)` an entry's doc's path as it was): their own links written from where they stand, as if they had moved there (the
   * documents as they were, `before`: another's file at an old name now none of it), asked of no one. A failure is logged: they
   * are back, their links as they were.
   */
  async function relinkRestored(side, entry, moves, was) {
    const ids = new Set(entry.docs.map((doc) => doc.id));
    const then = new Map(entry.docs.map((doc) => [doc.id, was(doc)]));
    const at = (relative, from) => side.nameKey(relative) === side.nameKey(from) || side.nameKey(relative).startsWith(`${side.nameKey(from)}/`);
    const before = side.store.list({ light: true }).filter((doc) => ids.has(doc.id) || !moves.some(({ from }) => at(doc.path, from))).map((doc) => (then.has(doc.id) ? { ...doc, path: then.get(doc.id) } : doc));
    try {
      const plan = (await relinkPlan(side, moves, { own: ids, before })).filter((each) => each.own);
      if (plan.length) await relinkAll(side, plan);
    } catch (error) {
      logger.warn?.(`[gallery] ${absolute(side, moves[0].to)}: put back, its own links not written: ${error.message}`);
    }
  }

  /**
   * An entry of Gallery's trash of kind "folder-page" (toGalleryPair's) put back: the folder where it was, then the page beside it.
   * `name`: another name for the two in the same folder (the page's with its extension, the folder's the page's stem); something at
   * either place now: 409 taken, `free` a name both are free at. The page not put back: the folder into the entry again, refused.
   * Put back under another name: the two's own links written from where they stand, as a rename of the two writes them (the page's
   * into its folder, a subpage's back to its page: relinkPlan's `own`, asked of no one; the review of S2b found them left leading
   * nowhere, or to another's file at the old name); the others' links left as they are (the old name may be another's now).
   */
  async function restorePair(side, entry, name) {
    const parent = parentOf(entry.path);
    const extension = path.extname(entry.path) || ".md";
    let pageName = nameOf(entry.path);
    let folderName = nameOf(typeof entry.dir === "string" ? entry.dir : pageName.slice(0, -extension.length));
    const wasDir = joinPath(parent, folderName);
    if (typeof name === "string") {
      const typed = name.trim().replace(/\.(md|markdown|html?)$/i, "");
      const refused = nameRefusal(typed) ?? nameRefusal(`${typed}${extension}`);
      if (refused) return refusal(409, "name", refused);
      pageName = `${typed}${extension}`;
      folderName = typed;
    }
    const relative = joinPath(parent, pageName);
    const dir = joinPath(parent, folderName);
    const pagePlaced = () => relative;
    const folderPlaced = (doc) => `${dir}/${doc.path}`;
    const placed = (doc) => (doc.folder ? folderPlaced(doc) : pagePlaced(doc));
    return held([side], entry.docs.map((doc) => doc.id), async () => {
      const out = passedBack(side, relative, "folder-doc", [relative]) ?? passedBack(side, dir, "folder-dir", entry.docs.filter((doc) => doc.folder).map(folderPlaced));
      if (out) return refusal(409, "passed", said("「{0}」不在侧栏列出的范围里（构建输出、依赖一类的文件夹，以点开头，写在 .gitignore 里，或者文件夹设置排除了它），Gallery 不在这里建文档", out));
      if (mayBeThereSync(absolute(side, relative)) || mayBeThereSync(absolute(side, dir))) {
        const names = await side.namesIn(parent);
        const stem = pageName.slice(0, -extension.length);
        const free = freeName(stem, "", (each) => names.has(side.nameKey(each)) || names.has(side.nameKey(`${each}${extension}`)));
        return refusal(409, "taken", said("「{0}」那里已经有同名的了", mayBeThereSync(absolute(side, relative)) ? relative : dir), { path: relative, name: stem, free });
      }
      const item = (each) => path.join(side.store.state, "trash", entry.id, TRASH_ITEM, each);
      const arrivals = entry.docs.map((doc) => side.store.expectArrival(placed(doc), doc.id));
      try {
        let folderIn;
        try {
          folderIn = await side.store.moveIn(item(nameOf(entry.dir)), dir);
        } catch (error) {
          return refusal(409, "move", said("没能恢复：{0}", error.message));
        }
        if (!folderIn) return refusal(409, "taken", said("「{0}」那里已经有同名的了", dir));
        let pageIn = false;
        let failed = null;
        try {
          pageIn = await side.store.moveIn(item(nameOf(entry.path)), relative);
        } catch (error) {
          failed = error;
        }
        if (!pageIn) {
          // The page not back: its folder into the entry again (nothing done), or said where it is.
          const again = await side.store.moveOut(dir, item(nameOf(entry.dir))).catch(() => false);
          if (again !== true) {
            for (const doc of entry.docs.filter((each) => each.folder)) await side.store.untrash(doc.id, folderPlaced(doc));
            await side.hooks?.back?.({ kind: "folder-dir", relative: dir, docs: entry.docs.filter((doc) => doc.folder).map((doc) => ({ id: doc.id, path: folderPlaced(doc), format: doc.format ?? "markdown" })), renamed: false });
            return refusal(409, "parted", said("没能恢复「{0}」，它的子页面文件夹已经回到了「{1}」", pageName, dir));
          }
          return failed ? refusal(409, "move", said("没能恢复：{0}", failed.message)) : refusal(409, "taken", said("「{0}」那里已经有同名的了", relative));
        }
        for (const doc of entry.docs) await side.store.untrash(doc.id, placed(doc));
      } finally {
        for (const done of arrivals) done();
      }
      for (const each of Array.isArray(entry.dirs) ? entry.dirs : []) if (typeof each === "string") side.store.addDir(each ? `${dir}/${each}` : dir);
      const answer = { kind: "folder-page", relative, dir, docs: entry.docs.map((doc) => ({ id: doc.id, path: placed(doc), format: doc.format ?? "markdown" })), renamed: pageName !== nameOf(entry.path), entry };
      await side.hooks?.back?.(answer);
      await fs.rm(path.join(side.store.state, "trash", entry.id), { recursive: true, force: true }).catch(() => {});
      if (relative !== entry.path || dir !== wasDir) await relinkRestored(side, entry, [{ from: entry.path, to: relative }, { from: wasDir, to: dir }], (doc) => (doc.folder ? `${wasDir}/${doc.path}` : entry.path));
      return { ok: true, ...answer };
    });
  }

  return {
    create, duplicate, makeFolder, rename: readBefore(rename), retitle, move: readBefore(move), moveMany, moveFile,
    moveAcross: async (source, target, options = {}) => {
      const missed = await readFirst(source, ownOf(options));
      if (typeof options.to === "string") await readFirst(target, { into: options.to });
      return (await waitingFor(source, ownOf(options))) ?? withMissed(await moveAcross(source, target, options), missed);
    },
    remove: readBefore(remove), removeMany, removeFile, restore, convert: saidBefore(convert), unconvert, relinkPlan, relinkAll, referencesOf, referencesOfMany, linksToMany, namedIn,
    /** A batch across (./folder-batch-across.mjs): its question before anything moves (acrossQuestion), its links written once all are across (relinkMovedAcross). */
    acrossQuestion, relinkMovedAcross,
    /** What a count over all of the sides' notes says of itself: { partial, reading? } where one is not read whole, else {} (a batch's plan). */
    notWhole, notesOf,
    /** What of a batch's items is not read yet read first: { fileIds, dirs, into? } -> { unread, unreadCount } or {} (a batch's plan). */
    readFirst,
    /** Which of these paths may not be changed now: (side, paths) -> a function of a path (a batch's plan). */
    waitingAt,
    /** Files and folders of the system's dropped into a folder (tree-drop): copied in, never over anything (dropIn). */
    dropIn,
    /** A page's subpages' folder (docs/folders.md "Subpages"): pageFolder's answer, the tests' and the runtime's. */
    pageFolder,
    /**
     * Whether page `fileId`'s subpages' folder goes with it (pageAlong's { ok, pair: { dir, name, holds } | null } or its mixed
     * question): a batch's plan's look, read only, no hold.
     */
    pageAlong: (side, fileId, choice = null) => pageAlong(side, fileId, choice),
    /**
     * Page `under`'s subpages' folder of `side` made where it is not there, in the hold of the folder's tree (what the import writes
     * into next: subfolderOf's { ok, dir, made } or its refusal), and taken away again while empty (`unmade`: what went in failed).
     */
    subfolder: (side, under) => held([side], [], () => subfolderOf(side, under)),
    unmade: (side, made) => held([side], [], () => unmakeFolder(side, made)),
    /** The system's bin this lifecycle puts files in (its kind: the tests'). */
    trash,
    /** A delete's 撤销 still kept (the tests'). */
    undoOf: (undo) => undos.get(undo) ?? null,
    /** A conversion's 撤销 still kept (the tests'). */
    unconvertOf: (undo) => unconverts.get(undo) ?? null,
  };
}

// What `target` holds as one digest (the GPT cross-check of 2026-12-13, S3-7 and S3-8): a file's bytes; a folder's names, each
// file's bytes and each link's target below it, in name order. Read a piece at a time (a large file never whole in memory, nor
// two at once). Null where any of it does not read: nothing is taken for the same by it.
async function treeDigest(target) {
  const hash = createHash("sha256");
  const walk = async (file, relative) => {
    const stat = await fs.lstat(file);
    if (stat.isSymbolicLink()) {
      hash.update(`l\0${relative}\0${await fs.readlink(file)}\0`);
      return;
    }
    if (stat.isDirectory()) {
      hash.update(`d\0${relative}\0`);
      for (const name of (await fs.readdir(file)).sort()) await walk(path.join(file, name), relative ? `${relative}/${name}` : name);
      return;
    }
    if (!stat.isFile()) throw new Error(`${file}: neither a file nor a folder`);
    hash.update(`f\0${relative}\0${stat.size}\0`);
    for await (const piece of createReadStream(file)) hash.update(piece);
    hash.update("\0");
  };
  try {
    await walk(target, "");
    return hash.digest("hex");
  } catch {
    return null;
  }
}

// What the entry at `file` is (the review's M2): its kind, its volume and inode (what tells it from another put at its path), a
// file's size and time to the ns (what tells it was written since); a folder's by its inode alone. Null for nothing there; one the disk does not
// say of now throws (UNSAID), so that it is never taken for gone.
async function entryAt(file) {
  const stat = await lookIn(file, { bigint: true });
  if (!stat) return null;
  const kind = stat.isDirectory() ? "d" : stat.isSymbolicLink() ? "l" : "f"; // a folder, a link, a file
  return { kind, dev: stat.dev, ino: stat.ino, size: kind === "d" ? 0n : stat.size, time: kind === "d" ? 0n : stat.mtimeNs };
}
// What `target` is now, entry by entry (entryAt's; a folder's each by its path below it, "" itself), to tell whether it was
// written since and to take it away as it was. Null for nothing there, and for a folder any part of which does not read or is
// gone while it is read (the GPT cross-check's S3-8: never taken for one read empty).
async function treeOf(target) {
  const top = await entryAt(target).catch(() => null);
  if (!top) return null;
  const tree = new Map([["", top]]);
  const walk = async (relative) => {
    for (const name of (await fs.readdir(path.join(target, relative))).sort()) {
      const child = relative ? path.join(relative, name) : name;
      const seen = await entryAt(path.join(target, child));
      if (!seen) throw new Error(`${path.join(target, child)}: gone while it was read`);
      tree.set(child, seen);
      if (seen.kind === "d") await walk(child);
    }
  };
  try {
    if (top.kind === "d") await walk("");
  } catch {
    return null;
  }
  return tree;
}
const sameEntry = (a, b) => Boolean(a && b) && a.kind === b.kind && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.time === b.time;
const sameTrees = (a, b) => Boolean(a && b) && a.size === b.size && [...a].every(([relative, entry]) => sameEntry(entry, b.get(relative)));

// One entry taken away: a file or a link by unlink (libuv's takes a read-only one on Windows too), a folder by rmdir (which
// leaves one holding anything); tried again briefly while another program holds it.
async function takeOne(file, kind) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await (kind === "d" ? fs.rmdir(file) : fs.unlink(file));
    } catch (error) {
      if (attempt >= 5 || !["EBUSY", "EPERM", "EACCES"].includes(error.code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
}
// `target` taken away as `tree` (its treeOf) saw it (the review of the GPT cross-check's fixes, 2026-12-13, on S3-8: across
// volumes the original never goes by a recursive delete of its path): entry by entry, the deepest first, each only while it is
// still that entry (entryAt: its volume and inode, a file's size and time), so that a file another program wrote or put there
// since stays, and so does each folder on its way (rmdir takes none holding anything). Resolves to { changed, left }: whether
// one stayed for being written or replaced since, and what stayed (paths below `target`, posix; "" itself). The moment between
// an entry's look and its unlink is not closed (docs/folders.md "Not yet").
async function takeAwayAsWas(target, tree) {
  let changed = false;
  const left = [];
  for (const relative of [...tree.keys()].sort((a, b) => b.length - a.length)) {
    const file = relative ? path.join(target, relative) : target;
    const was = tree.get(relative);
    const now = await entryAt(file).catch(() => UNSAID);
    if (!now) continue; // gone meanwhile: nothing to take
    if (now === UNSAID) {
      left.push(relative);
      continue;
    }
    if (!sameEntry(was, now)) {
      changed = true;
      left.push(relative);
      continue;
    }
    try {
      await takeOne(file, was.kind);
    } catch {
      left.push(relative); // held by another program, or a folder still holding what stayed
    }
  }
  return { changed, left: left.map((relative) => relative.split(path.sep).join("/")) };
}

// The evidence a file has after a write of Gallery's own (its stat and its content): what the registry takes in. (Kept for the
// callers that write a document's file themselves: the light mount's register.)
export async function writtenEvidence(file, relativePath) {
  const stat = await evidenceAt(file);
  const bytes = await fs.readFile(file).catch(() => null);
  return stat ? { ...stat, ...(bytes ? contentEvidence(bytes, relativePath) : {}) } : null;
}
