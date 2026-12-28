import { realpathSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { DATA_FORMATS, TEXT_FORMATS, coverageOf, previewFolder, scanFolder } from "../server/folder-scan.mjs";
import { migrateAlone } from "../server/state-migration.mjs";
import { DEFAULT_SETTINGS, addFolder, folderFacts, folderId, folderKey, folderRefusal, folderRoot, folderSettings, folderStateDirectory, foldersEnabled, forgetFolder, readFolders, realFolderKey } from "../shared/folders.mjs";
import { overlapSaid } from "../shared/overlap-said.mjs";
import { readLeftovers } from "../server/folder-leftovers.mjs";
import { bareFolderId, folderProjectId, isFolderId } from "../shared/project-id.mjs";
import { shortPath } from "../shared/short-path.mjs";
import { gapKind } from "../shared/tree-rows.mjs";
import { createHtmlDetection, hintedFormats } from "../server/html-detect.mjs";
import { findPreviewServer } from "../shared/preview-server.mjs";
import { commandArguments, UsageError } from "./arguments.mjs";
import { isFileId } from "../core/ids.mjs";
import { createDocumentStates } from "../server/document-states.mjs";
import { sharedFileRegistry } from "../server/file-registry.mjs";
import { FOLDERS_OFF, knownDocs, scannedDocs } from "./markdown-docs.mjs";
import { takeLooseIn } from "../server/file-mount.mjs";
import { defaultFolderPath } from "../shared/places.mjs";

// gallery folder add <path> | list [--json] | remove <path or id> | settings <path or id> [<key>=<value>…] (./folder-settings.mjs) (./usage.mjs; stage P4a, docs/folders.md "The
// commands"): the sidebar's 添加本地文件夹… for an Agent, through the same registry (shared/folders.mjs: folders.json under
// its lock, Gallery's state of each in its data folder, nothing in the folder itself). add refuses what the card
// refuses (folderRefusal: a disk's root, the user's home, Gallery's data folder and asset folder, an old Gallery workspace (to migrate first), a folder in an
// added one or holding one, nothing there), says first what the card's preview says (how many Markdown files in how many
// folders, how many a .gitignore passed over, whether it is an Obsidian vault; a count of a second at most, one slower
// said nothing of: previewFolder), then registers it: a running server
// watches folders.json, and its sidebar shows the new column at once (last: shared/outline.mjs withFolders). remove only
// takes it off the registry: no file is touched, and what Gallery keeps of it (history, icons) stays for when it is added
// again. list: each one's path, id, how many documents its column lists and whether it is there now. Also what gallery
// list prints of the folders (folderSections).

const REFUSED = {
  relative: "请填文件夹的完整路径",
  missing: "找不到这个文件夹，或者读不了它",
  file: "这是一个文件，请填它所在的文件夹",
  drive: "不能添加整个磁盘，请选其中的一个文件夹",
  home: "不能添加整个用户文件夹，请选其中的一个文件夹",
  data: "这是 Gallery 自己存数据的文件夹，不能添加",
  // Gallery's asset folder (stage 3c), and an old workspace (gallery migrate: stage 4a).
  assets: "这是 Gallery 存放全局资产的文件夹，不能添加",
  legacy: "这是旧版 Gallery 的文件夹，要先迁移成新格式（gallery migrate）再添加",
};

/**
 * How many documents of each format, by the words and in the order of the unified 添加文件夹… card (FolderForm.tsx previewCount):
 * 12 篇 Markdown, 3 个网页, 12 篇 Markdown 和 3 个网页 (plain .html: stage P5), 2 个表格 (CSV and JSONL: stage P7), 12 篇 Markdown、
 * 2 个表格和 3 个网页; an old Gallery document (2b: doc.html and doc.json in a folder) is a kind of its own: 1 篇旧版 Gallery 文档;
 * a Gallery document (one .html declaring itself one, its first 8 KB read as the column reads them: 5a-D) too, first: 2 篇 Gallery
 * 文档 (`html` the plain pages alone, the Gallery documents `gallery`); a plain text file (MF-1: .txt and .log, JSON, YAML) after
 * the tables: 5 个文本文件 (`text`).
 */
export const countSaid = (documents, html = 0, data = 0, legacy = 0, gallery = 0, text = 0) => {
  const markdown = documents - html - data - legacy - gallery - text;
  const kinds = [gallery && `${gallery} 篇 Gallery 文档`, markdown && `${markdown} 篇 Markdown`, data && `${data} 个表格`, text && `${text} 个文本文件`, html && `${html} 个网页`, legacy && `${legacy} 篇旧版 Gallery 文档`].filter(Boolean);
  if (!kinds.length) return `${documents} 篇 Markdown`;
  return listSaid(kinds);
};
// 和 after a Latin word (Markdown) with a space before it, after a Chinese one without; a number after it, a space.
const listSaid = (kinds) => (kinds.length === 1 ? kinds[0] : `${kinds.slice(0, -1).join("、")}${/[A-Za-z]$/.test(kinds.at(-2)) ? " " : ""}和 ${kinds.at(-1)}`);
/** The pictures, PDFs, sounds and videos of a folder (previewFolder's `media`) in words, "" for none: 340 张图片、2 个 PDF 和 3 个音视频. */
const mediaSaid = ({ image = 0, pdf = 0, audio = 0, video = 0 } = {}) => {
  const kinds = [image && `${image} 张图片`, pdf && `${pdf} 个 PDF`, audio + video && `${audio + video} 个音视频`].filter(Boolean);
  return kinds.length ? listSaid(kinds) : "";
};
/** How many of the formats' documents (a folder's scan, its .html as hintedFormats says them) are plain .html, Gallery documents, tables (CSV, JSONL, Excel workbooks) and plain text files (MF-1). */
const kindsOf = (docs) => {
  const formats = [...docs.values()];
  return { html: formats.filter((format) => format === "web-html").length, gallery: formats.filter((format) => format === "gallery-html").length, data: formats.filter((format) => DATA_FORMATS.has(format)).length, legacy: formats.filter((format) => format === "gallery-legacy").length, text: formats.filter((format) => TEXT_FORMATS.has(format)).length };
};
/**
 * `shown` (a folder's documents by their formats) but those of a format folder `id`'s settings hide (MF-1: 显示哪些格式), and the
 * files a migration left there that the reader folded away (收起来: ../server/folder-leftovers.mjs), as its column lists them.
 */
const listedOf = (id, shown) => {
  const hidden = new Set(folderSettings(id).hidden ?? []);
  const said = readLeftovers(folderStateDirectory(id));
  const key = (relative) => (process.platform === "win32" || process.platform === "darwin" ? relative.toLowerCase() : relative).normalize("NFC");
  const folded = new Set(said.state === "hidden" ? said.files.map(key) : []);
  return hidden.size || folded.size ? new Map([...shown].filter(([relative, format]) => !hidden.has(format) && !folded.has(key(relative)))) : shown;
};

/** How many paths of each kind of gap gapsSaid names (the rest said by 等), and the most characters of each (shortPath: --json names them whole). */
const GAPS_NAMED = 3;
const GAP_PATH_SAID = 40;
/**
 * ① of the file tree's plan (docs/folders.md "What a read did not reach"): the folders a read of a folder did not reach, in the user's
 * words (`coverage`: folder-scan.mjs coverageOf's), "" for none: 1 个文件夹没有读（文件夹套得太深，或者太多）：a/…/a；1 个文件夹没有
 * 权限读取：private. (The first only where folders have no end: MOST_FOLDERS, DEEPEST.) Its root not read: 没有权限读取这个文件夹 or 这个文件夹读不出来.
 */
export function gapsSaid(coverage) {
  if (coverage?.state !== "partial") return "";
  const gaps = coverage.gaps ?? [];
  const root = gaps.find((gap) => gap.path === "");
  if (root) return root.reason === "denied" ? "没有权限读取这个文件夹" : "这个文件夹读不出来";
  const kinds = [
    ["budget", (n) => `${n} 个文件夹没有读（文件夹套得太深，或者太多）`],
    ["denied", (n) => `${n} 个文件夹没有权限读取`],
    ["other", (n) => `${n} 个文件夹读不出来`],
  ];
  const parts = [];
  for (const [kind, said] of kinds) {
    const count = Object.entries(coverage.reasons ?? {}).filter(([reason]) => gapKind(reason) === kind).reduce((sum, [, n]) => sum + n, 0);
    if (!count) continue;
    const named = gaps.filter((gap) => gapKind(gap.reason) === kind).slice(0, GAPS_NAMED).map((gap) => shortPath(gap.path, GAP_PATH_SAID));
    parts.push(`${said(count)}：${named.join("、")}${count > named.length ? " 等" : ""}`);
  }
  return parts.join("；");
}

/** What the card's preview says of a folder (FolderForm.tsx's words; the kinds as 添加文件夹…'s card names them: 表格, 网页): 找到 312 篇 Markdown，分在 41 个文件夹里，另有 340 张图片；… */
export function previewSaid({ documents, html = 0, gallery = 0, data = 0, legacy = 0, text = 0, media, folders, gitignored, obsidian, coverage = null, workspaces = 0 }) {
  // previewFolder's `html` every .html (the card's count, by their names), `gallery` the Gallery documents of them.
  // The pictures and the like after the documents, however many: a folder's notes are what it is added for. Alone where it has no document.
  const seen = mediaSaid(media);
  const found = documents ? countSaid(documents, html - gallery, data, legacy, gallery, text) : seen;
  const parts = [found ? `找到 ${found}，分在 ${folders ?? 0} 个文件夹里${documents && seen ? `，另有 ${seen}` : ""}` : "这个文件夹里还没有能打开的文件"];
  if (legacy) parts.push("旧版 Gallery 文档只能看，可以让 Agent 用 gallery migrate 迁移成单个 .html");
  // The old workspaces below it, passed over whole (stage 3c).
  if (workspaces) parts.push(`有 ${workspaces} 个旧版 Gallery 工作区没有计入，可以让 Agent 用 gallery migrate 迁移`);
  if (gitignored) parts.push(`按 .gitignore 跳过了 ${gitignored} 个`);
  if (obsidian) parts.push("看起来是 Obsidian 库");
  // ①: what it did not read, by the folders' paths (coverage), and that the count is of what it read alone.
  const gaps = gapsSaid(coverage);
  if (gaps) parts.push(`${gaps}，这些没有数进去`);
  return parts.join("；");
}

const real = (target) => {
  try {
    return realpathSync.native(target);
  } catch {
    return path.resolve(target);
  }
};
const there = (root) => {
  try {
    return statSync(root).isDirectory();
  } catch {
    return false;
  }
};
// Whether a server runs that watches the registry (its sidebar then shows a change at once).
const serverRunning = async () => Boolean(await findPreviewServer({ answering: true, timeout: 2000 }).catch(() => null));

async function add(written) {
  const typed = path.resolve(String(written).trim().replace(/^"(.*)"$/, "$1"));
  const refusal = await folderRefusal(typed);
  // One a migration's collection shows with no column of its own (4a, 9.7's 8): given its column (addFolder's show).
  if (refusal?.reason === "added" && folderFacts(readFolders())[refusal.id]?.collection) {
    const shown = await addFolder(typed, { show: true });
    const name = path.basename(shown.root) || shown.root;
    console.log(`${shown.root}（${shown.id}）迁移时已经登记，之前只在合集里显示；现在侧栏里也有「${name}」这一栏。`);
    return;
  }
  if (refusal?.reason === "added") {
    console.log(`已经添加过：${refusal.root}（${refusal.id}），侧栏里有它这一栏。`);
    return;
  }
  const refusedSaid = (why) => (why.reason === "overlap" ? `${overlapSaid(why).message}（那一栏是 ${why.root}）` : REFUSED[why.reason] ?? "不能添加这个文件夹");
  if (refusal) {
    console.error(`问题：${typed}：${refusedSaid(refusal)}。`);
    process.exitCode = 1;
    return;
  }
  const root = real(typed);
  // A folder not counted within a second is added without its count, as the card adds it.
  const seen = await previewFolder(root, { ...DEFAULT_SETTINGS }, { heads: true });
  if (seen.counted !== false) console.log(`${previewSaid(seen)}。`);
  let added;
  try {
    added = await addFolder(typed);
  } catch (error) {
    if (!error.refusal) throw error;
    console.error(`问题：${typed}：${refusedSaid(error.refusal)}。`);
    process.exitCode = 1;
    return;
  }
  const name = path.basename(added.root) || added.root;
  console.log(`添加了本地文件夹「${name}」：${added.root}（${added.id}）。Gallery 会直接修改这些文件，每次修改都留历史版本，可以恢复。`);
  const served = await serverRunning();
  // The files of it a command opened by themselves before: their records taken into its shard (their ids and history kept), as
  // the server does when it takes the folder in (src/server/file-mount.mjs takeLooseIn; the 3d review's mid 2).
  if (!served) await takeLooseIn({ id: bareFolderId(added.id), root: added.root }, { files: sharedFileRegistry(), states: createDocumentStates() }).then(() => sharedFileRegistry().flush?.()).catch(() => {});
  console.log(served ? `侧栏里多了一栏「${name}」（在最后）。` : `Gallery 没在运行：下次打开时侧栏里有「${name}」这一栏。`);
}

async function remove(target) {
  const written = String(target).trim().replace(/^"(.*)"$/, "$1");
  const named = isFolderId(written) ? written : path.resolve(written);
  if (isFolderId(named) && !folderRoot(named)) {
    console.error(`问题：没有添加编号是 ${named} 的本地文件夹（gallery folder list 列出添加了哪些）。`);
    process.exitCode = 1;
    return;
  }
  // Each one's id as registered, said after it is forgotten.
  const ids = new Map(readFolders().folders.map((entry) => [folderKey(entry.root), folderProjectId(entry.id)]));
  let forgotten = await forgetFolder(named);
  if (!forgotten.length && !isFolderId(named)) forgotten = await forgetFolder(real(named)); // named by another spelling of its path (a link to it)
  if (!forgotten.length) {
    console.error(`问题：${named} 不是添加过的本地文件夹（gallery folder list 列出添加了哪些）。`);
    process.exitCode = 1;
    return;
  }
  for (const root of forgotten) console.log(`取消了本地文件夹 ${root}（${ids.get(folderKey(root)) ?? folderId(root)}）：侧栏里不再有这一栏。文件一个没动；Gallery 存的历史版本和图标留着，再添加回来还在。`);
}

/** How many documents folder `root` (id `id`) holds as its column lists them, read now (null when it is not there). */
// ①: `coverage`, what of it the read reached (coverageOf's; the folders not read named, 200 at most).
async function countOf(id, root) {
  if (!there(root)) return null;
  const { docs, cut, gaps } = await scanFolder(root, { settings: folderSettings(id) });
  const listed = listedOf(id, await hintedFormats(root, docs));
  return { documents: listed.size, ...kindsOf(listed), cut, coverage: coverageOf(gaps, { most: GAPS_JSON }) };
}
/** How many of the folders a read did not reach a command's --json names at most (`coverage.count` says how many there are). */
const GAPS_JSON = 200;

async function list({ json }) {
  const facts = namedAsShown(folderFacts(readFolders()));
  const rows = await Promise.all(Object.entries(facts).map(async ([id, { name, root, there: here }]) => ({ id, name, root, there: here, ...(here ? await countOf(id, root) : { documents: null, cut: false, coverage: { state: "unknown" } }) })));
  // ①: `coverage` of each (`complete`, or `partial` with the folders not read and why; `unknown` for one not there), `cut` as before.
  if (json) return void console.log(JSON.stringify({ enabled: foldersEnabled(), folders: rows.map(({ id, name, root, there: here, documents, cut, coverage }) => ({ id, name, path: root, there: here, documents, ...(cut ? { cut } : {}), coverage })) }, null, 2));
  if (!rows.length) return void console.log("还没有添加本地文件夹（用户要时：gallery folder add <文件夹>）。");
  console.log(`本地文件夹 ${rows.length} 个（侧栏里各占一栏）：`);
  for (const row of rows) {
    console.log(`${row.name}  ${row.id}`);
    console.log(`  路径：${row.root}`);
    console.log(row.there ? `  文档：${countSaid(row.documents, row.html, row.data, row.legacy, row.gallery, row.text)}${row.coverage?.state === "partial" ? "（只数了读到的）" : ""}` : "  不在了（移走了，或者所在的盘没接上）：登记还留着，回来了就照常显示");
    // ①: the folders it did not read, by their paths.
    if (row.there && row.coverage?.state === "partial") console.log(`  没读到：${gapsSaid(row.coverage)}`);
  }
  console.log("提示：gallery list --folder <路径或编号> 列出一个文件夹里的每篇文档（相对路径）。");
}

// ---------- 3p: the records 待确认 (docs/folders.md "Pending files") ----------
// gallery folder pending [--json]: each record the FileRegistry could not tell (a file come that might be it, evidence not
// enough: the user's 9.7, 5th, candidates, never a guess), with its candidates and why each is one (the same inode, Native ID,
// content; its name alike). gallery folder accept <file id> <candidate's file id>: that candidate is its file (merged into
// it: the record keeps its id, its history, notes and icon, and takes the candidate's place; what was kept of the candidate
// kept with it, both where they clash). gallery folder fresh <file id>: none is (the record stays missing, those candidates
// never offered again). Through the running server (its registry: /__gallery/workspace/pending), else here.
const WHY = { inode: "同一个文件（inode）", native: "同一个 Gallery 文档 id", content: "内容一样", name: "名字一样" };
// A running server's answer; null where none runs. One found that does not answer (or answers with no JSON) is an error (the
// review's M3): the decision is the server's then, never made here behind its back.
async function asked(route, body = null) {
  const server = await findPreviewServer();
  if (!server) return null;
  const host = `127.0.0.1:${server.port}`;
  const response = await fetch(`http://${host}/__gallery/workspace/${route}`, body ? { method: "POST", headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": server.token }, body: JSON.stringify(body) } : {}).catch(() => null);
  const answer = response ? await response.json().catch(() => null) : null;
  return answer && typeof answer.ok === "boolean" ? answer : { ok: false, reason: "server", message: `Gallery 在端口 ${server.port} 上运行，但没有回答这个请求（是旧版本，或者正忙）：先 gallery stop 再运行这条命令，或者稍后再试` };
}
const registryHere = () => sharedFileRegistry({ states: createDocumentStates() });
const shownPath = (folder, relative) => {
  const root = folder ? folderRoot(folder) : null;
  return root ? path.join(root, ...relative.split("/")) : relative;
};
async function pendingRecords() {
  const served = await asked("pending");
  if (served?.ok) return served.pending;
  if (served) throw Object.assign(new Error(served.message ?? served.reason), { said: true });
  const files = registryHere();
  const project = (folderId) => (folderId ? folderProjectId(folderId) : null);
  return files.pending().map((record) => ({ fileId: record.fileId, folder: project(record.folderId), path: record.relativePath, candidates: files.candidates(record.fileId).map((each) => ({ fileId: each.fileId, folder: project(each.folderId), path: each.relativePath, why: each.why })) }));
}
async function pending({ json }) {
  let records;
  try {
    records = await pendingRecords();
  } catch (error) {
    if (!error.said) throw error;
    console.error(`问题：${error.message}`);
    process.exitCode = 1;
    return;
  }
  if (json) return void console.log(JSON.stringify({ pending: records }, null, 2));
  if (!records.length) return void console.log("没有待确认的文件。");
  console.log(`待确认的文件 ${records.length} 个（原来的文件不见了，有几个文件可能是它；确认前它的历史版本和批注留着）：`);
  for (const record of records) {
    console.log(`${shownPath(record.folder, record.path)}  ${record.fileId}`);
    if (!record.candidates.length) console.log("  没有候选：gallery folder fresh <编号> 当成不在了");
    for (const each of record.candidates) console.log(`  候选：${shownPath(each.folder, each.path)}  ${each.fileId}（${each.why.map((why) => WHY[why] ?? why).join("、")}）`);
  }
  console.log("是同一个文件：gallery folder accept <编号> <候选的编号>；都不是：gallery folder fresh <编号>。");
}
async function decide(fileId, accept) {
  if (!isFileId(fileId) || (accept !== null && !isFileId(accept))) throw new UsageError("A file id is 26 lower-case letters and digits (gallery folder pending lists them).");
  const body = { fileId, ...(accept ? { accept } : { fresh: true }) };
  let answer = await asked("pending", body);
  if (!answer) {
    const files = registryHere();
    try {
      // Held as the server holds it (the files' cross-process locks: a command with no server, offlineDocumentService).
      const { offlineDocumentService } = await import("../server/document-service.mjs");
      const record = await offlineDocumentService().coordinate([fileId, ...(accept ? [accept] : [])], () => files.decide(fileId, accept ? { accept } : { fresh: true }));
      answer = { ok: true, record: { fileId: record.fileId, folder: record.folderId ? folderProjectId(record.folderId) : null, path: record.relativePath, state: record.state } };
    } catch (error) {
      const said = { PRESENT: "这个文件在，不用确认", CANDIDATE: "这个候选文件不在了", MISSING: "没有这条记录" };
      answer = { ok: false, reason: String(error.code ?? "decide").toLowerCase(), message: said[error.code] ?? error.message };
    } finally {
      await files.close();
    }
  }
  if (!answer.ok) {
    console.error(`问题：${answer.message ?? answer.reason}`);
    process.exitCode = 1;
    return;
  }
  console.log(accept ? `确认了：${shownPath(answer.record.folder, answer.record.path)} 就是原来的文件（编号 ${answer.record.fileId}），历史版本、批注和图标都接回来了。` : `记下了：${fileId} 没有找到它的文件，这些候选以后不再提。`);
}

// ---------- what gallery list says of the folders ----------

const two = (number) => String(number).padStart(2, "0");
const when = (ms) => {
  const at = new Date(ms);
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
};

/**
 * The documents of each local folder (`only`: the one an id or a path names; `words`: those whose path holds any of
 * them, case alike), as gallery list says them: [{ id, name, root, there, documents: [{ path, file, doc (its file id, the
 * FileRegistry's: the folder read and taken in as its runtime takes it), edited }] (the
 * one edited last first), total, coverage (①: what of it the read reached, coverageOf's; "unknown" for one not there or replaced),
 * totalExact (whether `total` is all it holds: the read reached every folder) }], or { refused } when `only` names no added folder. Read now: the folder's files (no
 * file read whole: a synced drive would download each), the FileRegistry for each one's id.
 */
// The default folder called as its column is (我的文档: docs/folders.md "One entry"), not by its folder's name.
function namedAsShown(facts) {
  const mine = folderKey(defaultFolderPath());
  return Object.fromEntries(Object.entries(facts).map(([id, fact]) => [id, folderKey(fact.root) === mine ? { ...fact, name: "我的文档" } : fact]));
}

export async function folderDocuments({ only = null, words = "" } = {}) {
  await migrateAlone({ logger: { info() {}, warn: (line) => console.error(line), notice: (line) => console.error(`提示：${line}`) } });
  const facts = namedAsShown(folderFacts(readFolders()));
  let ids = Object.keys(facts);
  if (only !== null) {
    const written = String(only).trim().replace(/^"(.*)"$/, "$1");
    const id = isFolderId(written) ? written : Object.keys(facts).find((each) => [facts[each].root, real(facts[each].root)].some((root) => path.relative(root, real(path.resolve(written))) === ""));
    if (!id || !facts[id]) return { refused: `${written} 不是添加过的本地文件夹（gallery folder list 列出添加了哪些）。` };
    ids = [id];
  }
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
  return Promise.all(ids.map(async (id) => {
    const { name, root, there: here } = facts[id];
    const unknown = { coverage: { state: "unknown" }, totalExact: false };
    if (!here) return { id, name, root, there: false, documents: [], total: 0, ...unknown };
    if (facts[id].replaced) return { id, name, root, there: true, replaced: true, documents: [], total: 0, ...unknown };
    const [{ docs, partial, gaps }, known] = await Promise.all([scanFolder(root, { settings: folderSettings(id) }), knownDocs(id)]);
    // Each one's id: the FileRegistry's, the folder read taken in as its runtime takes it (scannedDocs: reconcile; the
    // subfolders a scan did not read whole give none of their documents up).
    const taken = await scannedDocs(id, root, known, docs, partial);
    const byPath = new Map([...taken].map(([docId, record]) => [record.path, docId]));
    // Its format (3d): the registry's (a Gallery document known once Gallery made or opened it), else the listing's (an .html no
    // one opened is a plain page: no file read to tell).
    // The runtime's detections (cache/formats/<folder id>/html-formats.json: what it found opening each .html) say which are.
    const detection = createHtmlDetection({ cache: path.join(createDocumentStates().cache("formats"), bareFolderId(id)), logger: { warn() {} } });
    await detection.ready();
    const formatAt = new Map([...taken].map(([docId, record]) => [record.path, detection.formatOf(docId) ?? record.format]));
    // An .html no one opened yet as its first 8 KB say it (5a-D: as the column lists it, a placeholder never read): a Gallery
    // document Gallery made or an Agent wrote (我的文档's starter among them) is no plain page.
    // None of a format its settings hide (MF-1), as its column lists none.
    const shown = listedOf(id, await hintedFormats(root, docs, { known: (relative) => (formatAt.get(relative) === "gallery-html" || detection.formatOf(byPath.get(relative) ?? "") ? formatAt.get(relative) : null) }));
    const all = [...shown.keys()];
    const picked = wanted.length ? all.filter((relative) => wanted.some((word) => relative.toLowerCase().includes(word))) : all;
    // Each subpage's page (docs/folders.md "Subpages": the page beside the folder it is in, of that folder's name), as its column pairs them.
    const { parentsOf } = await import("./subpages-disk.mjs");
    const parents = await parentsOf(root, folderSettings(id), shown).catch(() => new Map());
    const documents = await Promise.all(picked.map(async (relative) => {
      const file = path.join(root, ...relative.split("/"));
      const stat = await fs.stat(file).catch(() => null);
      return { path: relative, file, doc: byPath.get(relative) ?? null, format: shown.get(relative) ?? null, edited: stat?.mtimeMs ?? 0, ...(parents.has(relative) ? { parent: parents.get(relative) } : {}) };
    }));
    documents.sort((a, b) => b.edited - a.edited || a.path.localeCompare(b.path));
    return { id, name, root, there: true, documents, total: all.length, ...kindsOf(shown), coverage: coverageOf(gaps, { most: GAPS_JSON }), totalExact: !gaps.length };
  }));
}

// What a line says of a file of a format other than Markdown (3d): a Gallery document, a plain page, data, an old document.
const KIND_SAID = { "gallery-html": "Gallery 文档", "web-html": "网页", csv: "表格", jsonl: "记录", xlsx: "Excel", text: "文本", json: "JSON", yaml: "YAML", latex: "LaTeX", "gallery-legacy": "旧版 Gallery 文档" };

/** gallery list's lines of the folders (folderDocuments' answer): each folder's head, its documents (at most `most` each). */
export function folderSections(folders, { most = Infinity, words = "" } = {}) {
  const lines = [];
  for (const folder of folders) {
    if (!folder.there) {
      lines.push(`本地文件夹「${folder.name}」：${folder.root}（${folder.id}）不在了（移走了，或者所在的盘没接上）`);
      continue;
    }
    if (folder.replaced) {
      lines.push(`本地文件夹「${folder.name}」：${folder.root}（${folder.id}）现在是另一个文件夹了，不是当初添加的那个（在侧边栏那一栏里选「接回」或「重新添加」）`);
      continue;
    }
    // ①: the folders its read did not reach (their files listed nowhere here), said under its head, or alone where words found nothing.
    const gaps = gapsSaid(folder.coverage);
    const unread = gaps && `  没读到：${gaps}（这些文件夹里的文件没有列出；知道路径的照样能用：gallery read <路径>）`;
    if (words && !folder.documents.length) {
      if (unread) lines.push(`本地文件夹「${folder.name}」：${folder.root}（${folder.id}）里读到的文件没有路径含有这些字的`, unread);
      continue;
    }
    const count = words ? `${folder.documents.length} / ${folder.total} 篇的路径里有这些字` : `${countSaid(folder.total, folder.html, folder.data, folder.legacy, folder.gallery, folder.text)}，最近改的在前`;
    lines.push(`本地文件夹「${folder.name}」：${folder.root}（${folder.id}）· ${count}：`);
    if (unread) lines.push(unread);
    // A plain text file (MF-1) by its path, as every file: every command takes it since MF-16c (its folder's address it had here before,
    // for the commands that took none by its path, is gone: markdown-docs.mjs namesFile).
    for (const document of folder.documents.slice(0, most)) lines.push(`  ${document.path}${KIND_SAID[document.format] ? `（${KIND_SAID[document.format]}）` : ""}  上次编辑：${when(document.edited)}`);
    if (folder.documents.length > most) lines.push(`  还有 ${folder.documents.length - most} 篇：gallery list --folder ${folder.id} 列出全部`);
  }
  // The skill's "Local files" said only when a Markdown file is listed (5a-H, 2nd): a Gallery document is written
  // as the skill's Gallery HTML says, a page, a table and a record file by their own sections.
  const markdown = folders.some((folder) => folder.there && !folder.replaced && folder.documents.slice(0, most).some((document) => document.format === "markdown"));
  if (lines.length) lines.push(markdown ? "提示：本地文件夹的文档按路径交给命令（gallery read <路径>）；Markdown 用文件工具改（技能里「Local files」一节）。" : "提示：本地文件夹的文档按路径交给命令（gallery read <路径>）。");
  return lines;
}

// The sidebar's folder `written` names (gallery folder settings): its id, its path, or the name its column shows where one has it alone.
function folderNamed(written) {
  const word = String(written).trim().replace(/^"(.*)"$/, "$1");
  const facts = namedAsShown(folderFacts(readFolders()));
  const at = realFolderKey(path.resolve(word));
  const called = Object.keys(facts).filter((id) => facts[id].name.toLowerCase() === word.toLowerCase());
  const id = facts[word] ? word : Object.keys(facts).find((each) => realFolderKey(facts[each].root) === at) ?? (called.length === 1 ? called[0] : null);
  return id ? { id, ...facts[id] } : { refused: called.length > 1 ? `侧栏里有 ${called.length} 个文件夹都叫「${word}」，用路径指明：${called.map((each) => facts[each].root).join("、")}` : `${word} 不是侧栏里的文件夹（gallery folder list 列出添加了哪些）。` };
}

export async function run(argv) {
  const { positional, options } = commandArguments({ options: ["--json"], argv });
  const [action, ...rest] = positional;
  if (!["add", "list", "remove", "settings", "pending", "accept", "fresh"].includes(action)) throw new UsageError(action ? `No such folder command: ${action} (add, list, remove, settings, pending, accept, fresh).` : "Say what to do: gallery folder add <path> | list | remove <path or id> | settings <path or id> [<key>=<value>...] | pending | accept <file id> <candidate> | fresh <file id>.");
  if (!foldersEnabled()) {
    console.error(`问题：${FOLDERS_OFF}。`);
    process.exitCode = 1;
    return;
  }
  // What was kept of the local folders before stage 1b moved first (src/server/state-migration.mjs migrateAlone: while no
  // server runs, which moves it itself).
  await migrateAlone({ logger: { info() {}, warn: (line) => console.error(`问题：本地文件夹的数据没能搬到新的位置：${line}`), notice: (line) => console.error(`提示：${line}`) } });
  if (action === "list") {
    if (rest.length) throw new UsageError("gallery folder list takes no folder: it lists them all.");
    return list({ json: options.has("--json") });
  }
  if (action === "pending") {
    if (rest.length) throw new UsageError("gallery folder pending takes nothing: it lists them all.");
    return pending({ json: options.has("--json") });
  }
  if (action === "settings") {
    if (!rest.length) throw new UsageError("Name one folder: gallery folder settings <path or id> [<key>=<value>...].");
    const folder = folderNamed(rest[0]);
    if (folder.refused) {
      console.error(`问题：${folder.refused}`);
      process.exitCode = 1;
      return;
    }
    const { folderSettingsCommand } = await import("./folder-settings.mjs");
    try {
      return await folderSettingsCommand(folder, rest.slice(1), { json: options.has("--json") });
    } catch (error) {
      if (error instanceof UsageError) error.synopsis = "Usage: gallery folder settings <path or id> [<key>=<value>...] [--json]";
      throw error;
    }
  }
  if (options.has("--json")) throw new UsageError(`--json is gallery folder list's, settings' and pending's, not ${action}'s.`);
  if (action === "accept") {
    if (rest.length !== 2) throw new UsageError("Name the record and the candidate: gallery folder accept <file id> <candidate's file id>.");
    return decide(rest[0], rest[1]);
  }
  if (action === "fresh") {
    if (rest.length !== 1) throw new UsageError("Name the record: gallery folder fresh <file id>.");
    return decide(rest[0], null);
  }
  if (rest.length !== 1) throw new UsageError(`Name one folder: gallery folder ${action} <${action === "add" ? "path" : "path or id"}>.`);
  return action === "add" ? add(rest[0]) : remove(rest[0]);
}
