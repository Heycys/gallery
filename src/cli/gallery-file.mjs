import { closeSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { headOf, verdict } from "../formats/gallery-html/index.mjs";
import { formatOf } from "../formats/registry.mjs";
import { sharedFileRegistry } from "../server/file-registry.mjs";
import { galleryStarter } from "../server/gallery-starter.mjs";
import { namedPlainly } from "../server/document-writes.mjs";
import { makePlace } from "../core/documents/place.mjs";
import { effectiveLook, knownLook } from "../shared/document-look.mjs";
import { previewOf } from "../shared/format-rows.mjs";
import { fileLanguage, htmlLang } from "../shared/file-language.mjs";
import { addFolder, folderKey, foldersEnabled, readFolders, rootReplaced } from "../shared/folders.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { pageLink } from "../shared/page-links.mjs";
import { findPreviewServer } from "../shared/preview-server.mjs";
import { bareFolderId, folderProjectId } from "../shared/project-id.mjs";
import { projectBase } from "../shared/workspace-address.mjs";
import { workspaceLook } from "../shared/workspace-look.mjs";
import { commandArguments, oldLayoutSource, openAsked, slugRefusal, UsageError } from "./arguments.mjs";
import { AGENT_LINE, NO_PREVIEW, USER_LINE, browserLine, browserOpened, openFacts, openFailed, previewSkipped, serverFor, serverLine } from "./server-process.mjs";

// A Gallery document that is one .html, named by its path (docs/folders.md "The commands"):
// gallery new <file.html> ["<title>"], gallery open <file.html>, gallery export <file.html>
// (gallery read <file.html> is ./read.mjs's, by galleryFileNamed below). Since 3d every command takes a path (docs/folders.md
// "Every command takes a path": ./markdown-docs.mjs fileNamed): gallery new makes a .md here too, gallery open opens any file
// Gallery shows, gallery export refuses a data file (a .md only as Word: --format docx), gallery check's .html words come here with their look.
//
// Where the file is: in a registered local folder (the folder registry's real paths: the deepest one holding it), its document
// is that folder's (its runtime in the server: /~fp-<folder id>/); in none, it is opened by itself (a loose file: the server
// registers it in the FileRegistry's loose shard and serves it at /~fp-<its file id>/, src/server/loose-files.mjs), its folder
// never registered (no git root, nothing else of it read), its references the assets/ beside it alone; the command says how to
// add its folder (gallery folder add <dir>), or --add-folder registers that folder first. What writes goes through the running
// server (found or started: ./server-process.mjs serverFor): it makes the file, its record, its format; with no server to be
// had, gallery new writes the starter itself (the server finds it as it reads the folder later).

/**
 * Whether a command-line word names a Gallery HTML file (its extension): what the commands branch on (gallery.mjs fileWord is
 * looser: any .html but a page's whole address). A page's address (http://…, an old workspace's /generated/<slug>.html) is never
 * a file (the command refuses it as an old address: ./arguments.mjs slugRefusal); an old document's source (doc.html with doc.json
 * beside it, its .html one, or in an old workspace, declaring no gallery:format: ./arguments.mjs oldLayoutSource) is none either,
 * migrated first. Any other doc.html or report.html is the file it is (MF-16c, MF-16d: a plain page's name is no old document's,
 * nor a data file of its name beside it). `creating`
 * (gallery new's first word): a file to be, by its name alone.
 */
export const isHtmlWord = (word, options) => {
  if (typeof word !== "string" || /^--?/.test(word)) return false;
  const bare = word.trim().replace(/["']$/, "");
  if (!/\.html?$/i.test(bare) || PAGE_ADDRESS.test(bare)) return false;
  return options?.creating === true || !oldLayoutSource(bare);
};
const PAGE_ADDRESS = /^(?:[a-z][a-z0-9+.-]*:\/\/|\/generated\/)/i;

const real = (target) => {
  try {
    return realpathSync.native(target);
  } catch {
    return path.resolve(target);
  }
};
// `file` with its name as its folder lists it: as written where the folder lists that, else the one name it lists that differs
// from it in case alone; as written where the disk finds nothing by that name (a file not there yet: gallery new; a disk that
// tells case apart, whose file of another case is another) or the folder does not list.
async function listedName(file) {
  if (!(await fs.lstat(file).catch(() => null))) return file;
  const [dir, name] = [path.dirname(file), path.basename(file)];
  const names = await fs.readdir(dir).catch(() => null);
  if (!names || names.includes(name)) return file;
  const key = (value) => value.normalize("NFC").toLowerCase();
  const others = names.filter((each) => key(each) === key(name));
  return others.length === 1 ? path.join(dir, others[0]) : file;
}
// `file` (there, `stat` its lstat, no link) by the name it has where it was asked for by another spelling the disk takes (Windows: an
// 8.3 short name, MEETIN~1.MD for meeting-notes.md; NTFS's stream note.md::$DATA): its real path, so that its folder's runtime is
// asked for it by its own name (one file one record) and a loose file is registered by it. A stream of its own (note.md:secret)
// keeps its name, which the server refuses.
async function ownName(file, stat) {
  if (!stat || (await namedPlainly(path.dirname(file), file))) return file;
  return real(file);
}
const inside = (target, root) => {
  const [inner, outer] = [folderKey(target), folderKey(root)];
  return inner !== outer && inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);
};

/**
 * What `name` names (a word of a command line ending in .html): { file (absolute: its folder's real path and its name), folder:
 * { id (fp-…), root, relative } | null (none registered holds it), exists }, or { refused } (what to say after 问题：).
 * `exists`: true, it must be a file; false, it must not be there and its folder must (gallery new).
 */
export async function galleryFileNamed(name, { cwd = process.cwd(), exists = true } = {}) {
  const written = String(name ?? "").trim().replace(/^["'](.*)["']$/, "$1");
  const asked = path.resolve(cwd, written);
  const parent = await fs.stat(path.dirname(asked)).catch(() => null);
  if (!parent?.isDirectory()) return { refused: `没有这个文件夹：${path.dirname(asked)}` };
  // By its real path (the folders on its way and the file itself resolved: a symbolic link or a junction is its target), so that
  // a write (a whole text renamed over the file) writes the target and never puts a plain file in a link's place; the target's
  // place decides which folder it is of, or that it is opened by itself.
  // Its name as its folder spells it (5a-D: on a disk that tells no case apart, wiki/fresh.md names Wiki/Fresh.md, whose folder
  // the real path spells already), so that the file is known by its own name, never a record of another case's.
  const placed = await listedName(path.join(real(path.dirname(asked)), path.basename(asked)));
  const linked = await fs.lstat(placed).catch(() => null);
  const file = linked?.isSymbolicLink() ? await fs.realpath(placed).catch(() => null) : await ownName(placed, linked);
  if (!file) return { refused: `${placed} 是一个链接，它指向的文件不在了。` };
  const stat = await fs.stat(file).catch(() => null);
  if (exists && !stat?.isFile()) return { refused: stat ? `${file} 不是文件。` : `没有这个文件：${file}` };
  // An old document's source is there: gallery open refuses it too (migrate it first), so that is what is said, not "open it".
  if (!exists && stat) return { refused: oldLayoutSource(file) ? `gallery new 不会覆盖已有的文件：${slugRefusal(file)}` : `${file} 已经有了：gallery new 不会覆盖它（要打开它：gallery open ${file}）。` };
  if (!foldersEnabled()) return { file, folder: null, exists: Boolean(stat) };
  // The deepest registered folder holding it.
  const holding = readFolders().folders.map((entry) => ({ entry, root: real(entry.root) })).filter(({ root }) => inside(file, root)).sort((a, b) => b.root.length - a.root.length)[0];
  if (!holding) return { file, folder: null, exists: Boolean(stat) };
  if (rootReplaced(holding.entry)) return { refused: `本地文件夹 ${holding.entry.root} 现在是另一个文件夹了：在侧栏里那一栏选「接回」或「重新添加」以后再来。` };
  return { file, folder: { id: folderProjectId(holding.entry.id), root: holding.root, relative: path.relative(holding.root, file).split(path.sep).join("/") }, exists: Boolean(stat) };
}

// A request of the running server (`server`: serverFor's port, findPreviewServer's token): its JSON answer.
async function ask(port, token, route, body) {
  const host = `127.0.0.1:${port}`;
  const response = await fetch(`http://${host}${route}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": token }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
  const answer = await response.json().catch(() => null);
  return answer ?? { ok: false, reason: "answer", message: `the Gallery server on port ${port} gave no answer it reads (an older one: gallery stop, then this command again)` };
}

// What gallery open says after the file's path, by its format (3d): a Gallery document nothing; the others what Gallery shows.
const OPENED_AS = {
  markdown: "（Markdown：用户在页面上按块改，Agent 用文件工具改行）",
  "web-html": "：不是 Gallery 文档，照普通网页原样显示（用户能改它的文字，不改它的结构）",
  csv: "（CSV 表格：用户能逐格改）",
  jsonl: "（JSONL 记录：用户能逐条改）",
  // MF-16c: a plain text file by its path too (MF-3, MF-7, MF-8: each edits as its text; up to 2 MB).
  text: "（文本文件：用户能在页面上改文字）",
  json: "（JSON：用户能改文字，也能在树里改键和值）",
  yaml: "（YAML：用户能改文字，旁边有大纲）",
  latex: "（LaTeX 源文件：用户能在页面上改文字，旁边有章节的大纲；Gallery 不编译它）",
  "gallery-legacy": "：旧版 Gallery 文档，只读显示（让 Agent 迁移成单个 .html 以后才能改）",
  // X5: an Excel workbook (read only; the reader's selection is gallery status's, a cell of it gallery open --cell 销售!B12).
  xlsx: "（Excel 工作簿：Gallery 只读显示它，不改它、不存历史；定位到某格：--cell 销售!B12；用户选中的格子 gallery status 看；读它的格子：gallery read）",
};

// The file a command's word names (3d): its path, or a local folder's address (~fp-<id>/<link>) read as the file it names
// (./markdown-docs.mjs fileNamed): { file } or { refused }. gallery open's and gallery export's (./export.mjs).
export async function pathOfWord(word) {
  if (!/~fp-[a-z2-7]{26}\//.test(String(word ?? ""))) return { file: String(word ?? "").trim().replace(/^["'](.*)["']$/, "$1") };
  const { fileNamed } = await import("./markdown-docs.mjs");
  const doc = await fileNamed(word);
  return !doc ? { refused: `${word} 不是本地文件夹里的文档` } : doc.refused ? { refused: doc.refused } : { file: doc.file };
}

/** What a hint line says of a file opened by itself: how to add its folder. */
export const looseLines = (file) => [
  `提示：${file} 不在已经添加的文件夹里：Gallery 只单独打开这一个文件（侧栏的「临时文件」），它能读写的只有它自己和旁边的 assets/，引用文件夹里别的文件（../figures/x.png、./data.csv）会被挡住。`,
  `  要把整个文件夹放进侧栏：gallery folder add ${path.dirname(file)}（或者这条命令加 --add-folder）。`,
];

// The document of `named` (galleryFileNamed's, its folder registered or not) as the server knows it: { id (its project id),
// doc ({ id, name, path, format }), created } or { refused }. `create`: { title } to make it first (gallery new).
async function opened(named, port, token, { create = null } = {}) {
  if (named.folder) {
    if (create) {
      // A subpage (`create.under`: its page's path in the folder, docs/folders.md "Subpages"): made in the page's subpages' folder by
      // the server (folder/new { under }: the folder made first where it is not there, refused as the column refuses one), its row
      // at that folder's end; the page found first, by its path, as gallery open finds a file.
      let under = null;
      if (create.under) {
        const page = await ask(port, token, `${projectBase(named.folder.id)}/__gallery/folder/locate`, { path: create.under });
        if (!page.ok) return { refused: page.message ?? page.reason };
        under = page.doc.id;
      }
      const dir = named.folder.relative.includes("/") ? named.folder.relative.slice(0, named.folder.relative.lastIndexOf("/")) : "";
      const made = await ask(port, token, `${projectBase(named.folder.id)}/__gallery/folder/new`, { ...(under ? { under } : { dir }), name: path.basename(named.file), title: create.title, format: create.format ?? "gallery-html" });
      if (!made.ok) return { refused: made.message ?? made.reason };
      return { id: named.folder.id, doc: made.doc, created: true, ...(made.madeDir ? { madeDir: made.madeDir } : {}) };
    }
    const found = await ask(port, token, `${projectBase(named.folder.id)}/__gallery/folder/locate`, { path: named.folder.relative });
    if (!found.ok) return { refused: found.message ?? found.reason };
    return { id: named.folder.id, doc: found.doc, created: false };
  }
  // `recent`: gallery open and gallery new are the user opening the file, which the sidebar's 临时文件 lists first (src/shared/recent-files.mjs).
  const loose = await ask(port, token, "/__gallery/workspace/loose", { path: named.file, recent: true, ...(create ? { create: true, title: create.title } : {}) });
  if (!loose.ok) return { refused: loose.message ?? loose.reason };
  // A folder registered since (another command, the workbench): its runtime's.
  if (loose.folder) return opened({ ...named, folder: { id: loose.folder, root: null, relative: loose.relative } }, port, token, { create });
  return { id: loose.id, doc: loose.doc, created: loose.created, loose: true };
}

// A3: what gallery open says of a file its folder's column does not list (the server's facts: `unlisted`, `unlistedAt`), or null:
// opened all the same (by its path), its page saying why on a line on top.
// `at`: the part of its path that decides it (unlistedAt), `itself`: whether that is the file's own path.
const UNLISTED_SAID = {
  vcs: (at) => `${at} 是版本库自己的文件夹，只读打开`,
  dot: (at, itself) => (itself ? "名字以点开头" : `在以点开头的 ${at} 里`),
  dependency: (at) => `在依赖、构建输出一类的 ${at} 里`,
  gitignore: (at, itself) => (itself ? ".gitignore 写了它" : `.gitignore 写了 ${at}`),
  exclude: (at, itself) => (itself ? "文件夹设置排除了它" : `文件夹设置排除了 ${at}`),
  lockfile: () => "锁文件一类的文件",
  open: () => "这类文件只在按路径打开时登记",
  unknown: () => "Gallery 不认识这种文件，按文本只读显示",
  hidden: () => "文件夹设置的「显示的格式」里没有这种文件",
};
export const unlistedLine = (doc) => {
  if (!doc?.unlisted) return null;
  const at = doc.unlistedAt ?? doc.path ?? "";
  const why = (UNLISTED_SAID[doc.unlisted] ?? (() => doc.unlisted))(at, !doc.unlistedAt || doc.unlistedAt === doc.path);
  return `提示：侧栏不列出这个文件（${why}），照样能在给用户的地址打开，页面顶上一行说为什么。`;
};

// What the user's address says after the document's link for the place gallery open --line, --heading or --block found (./locate.mjs
// locatePlace's `place`): a block `/<id>`, else the lines `?line=40-45` (in a view of the file: `?view=raw&line=40`), none for the
// document's own top (the workbench: src/workbench/app/state/revealLine.ts, navigation.ts).
const placeSuffix = (place) => {
  if (!place || place.top) return "";
  if (place.at) return `?at=${encodeURIComponent(place.at)}`; // an Excel workbook's cell (--cell): its sheet and cell, as ?at= takes them
  if (place.block) return `/${place.block}`;
  if (!place.line) return "";
  return `${place.face ? `?view=${place.face}&` : "?"}line=${place.line}${place.endLine > place.line ? `-${place.endLine}` : ""}`;
};

// The lines that give the document's addresses (the Agent's page, the workbench's for the user), as gallery open gives them.
const addressLines = (port, id, doc, place = null) => [
  `${AGENT_LINE}http://127.0.0.1:${port}${projectBase(id)}/generated/${doc.id}.html?agent`,
  `${USER_LINE}http://127.0.0.1:${port}/#~${id}/${pageLink({ slug: doc.id, title: path.basename(doc.name ?? "").replace(/\.html?$/i, "") })}${placeSuffix(place)}`,
];

// --add-folder: the folder the file is in registered first (as gallery folder add does), unless one holds it already.
// `say` and `refuse`: where its lines go (gallery open --json's notes and failure: openGalleryFile).
async function withFolder(named, options, { say = console.log, refuse = fail } = {}) {
  if (!options.has("--add-folder") || named.folder) return named;
  try {
    const added = await addFolder(path.dirname(named.file));
    say(`添加了本地文件夹「${path.basename(added.root)}」：${added.root}（${added.id}），侧栏里多了一栏。`);
  } catch (error) {
    if (!error.refusal) throw error;
    refuse(`没有添加 ${path.dirname(named.file)}：${error.refusal.reason}（gallery folder add ${path.dirname(named.file)} 会说清楚为什么）。`, "folder");
    return null;
  }
  return galleryFileNamed(named.file, { exists: named.exists });
}

/**
 * gallery new <page's folder>/<file> (docs/folders.md "Subpages"; S6 of the plan of 2026-12-17): `written` names a file whose folder
 * is not there, the folder above it is, and in it a page (a Gallery document, a Markdown file) of that folder's name: the file is
 * that page's subpage, its folder the one to make (one level: 方案/调研/访谈.html with neither there is the ordinary 没有这个文件夹).
 * Resolves to null (no such case: the caller's ordinary refusal), { refused } (what to say: no page of that name, two of it, a
 * folder it cannot have: ./subpages-disk.mjs subpageFolder's rule, the server's alike), { stopped } (--add-folder said why not),
 * or { named (galleryFileNamed's of the new file: its folder the page's column's, or none), page (galleryFileNamed's of the page),
 * pageName, folder (absolute: the subpages' folder), there (whether it is there) }. --add-folder registers the page's folder.
 */
async function subpageNamed(written, options, { cwd = process.cwd() } = {}) {
  const asked = path.resolve(cwd, String(written ?? "").trim().replace(/^["'](.*)["']$/, "$1"));
  const folder = path.dirname(asked);
  if ((await fs.stat(folder).catch(() => null))?.isDirectory()) return null;
  const above = path.dirname(folder);
  if (above === folder || !(await fs.stat(above).catch(() => null))?.isDirectory()) return null;
  const { isPageFormat, pageStem, subpageKey } = await import("../shared/subpages.mjs");
  const { formatOfFile } = await import("../server/html-detect.mjs");
  const stem = path.basename(folder);
  const pages = [];
  for (const name of await fs.readdir(above).catch(() => [])) {
    const own = pageStem(name, /\.html?$/i.test(name) ? "gallery-html" : "markdown");
    if (own === null || subpageKey(own) !== subpageKey(stem)) continue;
    const file = path.join(above, name);
    if (!(await fs.stat(file).catch(() => null))?.isFile()) continue;
    if (isPageFormat(await formatOfFile(file))) pages.push(name);
  }
  if (!pages.length) return { refused: `没有这个文件夹：${folder}（子页面要放在页面旁边同名的文件夹里：${above} 里没有叫「${stem}」的 Gallery 文档或 Markdown）` };
  if (pages.length > 1) return { refused: `这里有两个叫「${stem}」的页面（${pages.join("、")}），认不出子页面是谁的：先给其中一个改名` };
  const { nameRefusal, PATH_MOST } = await import("../server/document-lifecycle.mjs");
  const refusedName = nameRefusal(path.basename(asked));
  if (refusedName) return { refused: `${path.basename(asked)}：${refusedName}` };
  let page = await galleryFileNamed(path.join(above, pages[0]), { exists: true });
  if (page.refused) return { refused: page.refused };
  page = await withFolder(page, options);
  if (!page) return { stopped: true };
  const { folderSettings } = await import("../shared/folders.mjs");
  const { subpageFolder, subpageRefusal } = await import("./subpages-disk.mjs");
  const root = page.folder ? page.folder.root : path.dirname(page.file);
  const relative = page.folder ? page.folder.relative : path.basename(page.file);
  const found = await subpageFolder({ root, page: relative, format: await formatOfFile(page.file), settings: page.folder ? folderSettings(page.folder.id) : null });
  const pageName = path.basename(page.file);
  if (!found.ok) return { refused: subpageRefusal(found, pageName) };
  const at = path.join(root, ...found.dir.split("/"));
  const file = path.join(at, path.basename(asked));
  if (process.platform === "win32" && file.length > PATH_MOST) return { refused: subpageRefusal({ reason: "long" }, pageName) };
  if (found.there && (await fs.lstat(file).catch(() => null))) return { refused: `${file} 已经有了：gallery new 不会覆盖它（要打开它：gallery open ${file}）。` };
  const named = { file, folder: page.folder ? { ...page.folder, relative: path.relative(page.folder.root, file).split(path.sep).join("/") } : null, exists: false };
  return { named, page, pageName, folder: at, there: found.there };
}

// The subpages' folder of `sub` (subpageNamed's) made where it is not there yet (an empty folder, never over anything): whether this made it.
async function makeSubfolder(sub) {
  if (sub.there) return false;
  try {
    await fs.mkdir(sub.folder);
    return true;
  } catch (error) {
    if (error?.code === "EEXIST" && (await fs.stat(sub.folder).catch(() => null))?.isDirectory()) return false;
    throw error;
  }
}

/**
 * gallery new <file.html> ["<title>"] [--add-folder] [--open] [--no-browser] [--no-preview] (./usage.mjs): a new Gallery document there, the
 * starter of one (its head, a Native ID, the hint line: src/server/gallery-starter.mjs), made by the server (its record, known
 * as a Gallery document at once), never over a file; then its addresses and what to do next. With no server to be had, the
 * starter written here.
 */
export async function newGalleryFile(argv) {
  const { positional, options } = commandArguments({ options: ["--add-folder", "--open", "--no-browser", "--no-preview"], values: [], argv });
  const [written, title = ""] = positional;
  if (positional.length < 1 || positional.length > 2) throw new UsageError("Name the file (a path ending in .html or .md), then its title if you choose one.");
  // --open with --no-browser: a mistake of the command line, said before anything is made (exit 2), as gallery new <slug>, gallery
  // import and gallery duplicate say it (5a-Z: a file's took both and made the document).
  const open = openAsked(options);
  // 3d: a Gallery document (.html) or a Markdown file (.md: `# title`, or empty); a file of another format Gallery shows is the
  // Agent's to write with its own tools (Gallery makes none of it), said.
  const format = /\.html?["']?$/i.test(written) ? "gallery-html" : /\.(?:md|markdown)["']?$/i.test(written) ? "markdown" : null;
  if (!format) return fail(`Gallery 只新建 Gallery 文档（.html）和 Markdown（.md）：${written} 用文件工具写好，再 gallery open ${written} 交给用户。`);
  const kind = format === "markdown" ? "Markdown 文件" : "Gallery 文档";
  let named = await galleryFileNamed(written, { exists: false });
  // A subpage (docs/folders.md "Subpages"): its folder not there yet, a page of its name beside where it would be (方案/调研.html
  // beside 方案.html or 方案.md): that one folder made (by the server's folder/new { under } where one runs and the page is a
  // column's, else here), never two levels at once.
  let sub = null;
  if (named.refused) {
    sub = await subpageNamed(written, options);
    if (sub === null) return fail(named.refused);
    if (sub.refused) return fail(sub.refused);
    if (sub.stopped) return;
    named = sub.named;
  } else {
    named = await withFolder(named, options);
    if (!named) return;
  }
  // 5a-S: never where its folder's column does not list it (a build's output, node_modules and the rest folder-scan.mjs SKIPPED
  // names, a dot name, what .gitignore or the folder's settings exclude: ./markdown-docs.mjs passedPart): a document made there would
  // be listed by nobody, its writes heard only while a page of it is open. gallery open opens a file there all the same (A3: by its
  // path, docs/folders.md "Opened by path"); Gallery makes none.
  if (named.folder) {
    const { leftOutLine } = await import("./markdown-docs.mjs");
    const refused = await leftOutLine(named.folder, named.folder.relative, (instead) => `文档建在这里，侧栏不列出它，Agent 改了 Gallery 也听不到。${instead ? `换个地方，例如 gallery new "${instead.file}"${title ? ` "${title}"` : ""}。` : "换个名字或文件夹再建。"}`);
    if (refused) return fail(refused);
  }
  // --no-preview or GALLERY_NO_PREVIEW (./server-process.mjs previewSkipped, as gallery new <slug> and gallery import take them): no
  // server started; one running already is told all the same (it makes the file, as with no option), as gallery import does.
  const skipped = previewSkipped(options);
  const running = skipped ? await findPreviewServer({ answering: true }) : null;
  const result = skipped ? (running ? { ok: true, port: running.port, pid: running.pid, started: false } : { ok: false, skipped: true }) : await serverFor({ command: `gallery new ${named.file}` });
  // What a subpage's line says after its path (also of one made in a page's folder there already: the server told it is one, its
  // row at that folder's end as 新建子页面 puts one), and the line of its folder when this command made it.
  let pageName = sub?.pageName ?? null;
  let under = sub && named.folder ? sub.page.folder.relative : null;
  if (!sub && named.folder) {
    const { pageOfFolder } = await import("./subpages-disk.mjs");
    const { folderSettings } = await import("../shared/folders.mjs");
    const dir = named.folder.relative.includes("/") ? named.folder.relative.slice(0, named.folder.relative.lastIndexOf("/")) : "";
    const page = await pageOfFolder({ root: named.folder.root, dir, settings: folderSettings(named.folder.id) }).catch(() => null);
    if (page) {
      pageName = page.slice(page.lastIndexOf("/") + 1);
      under = page;
    }
  }
  const subSaid = pageName ? `（「${pageName}」的子页面）` : "";
  const folderMade = (made) => made && console.log(`新建了文件夹：${sub.folder}（「${sub.pageName}」的子页面都放在这里）`);
  if (!result.ok) {
    // No server: the starter written here, the server knowing it as it reads the folder (and as a Gallery document once opened).
    // A subpage's folder made first (one level, never over anything), taken away again (empty) when the file could not be written.
    const words = title.replace(/\s+/g, " ").trim();
    const madeHere = sub ? await makeSubfolder(sub) : false;
    try {
      await fs.writeFile(named.file, format === "markdown" ? (words ? `# ${words}\n` : "") : await galleryStarter({ title: words, lang: htmlLang(fileLanguage()) }), { flag: "wx" });
    } catch (error) {
      if (madeHere) await fs.rmdir(sub.folder).catch(() => {});
      throw error;
    }
    console.log(`新建了 ${kind}：${named.file}${subSaid}`);
    folderMade(madeHere);
    if (result.skipped) console.log(`提示：没有起 Gallery 的服务（--no-preview 或 ${NO_PREVIEW}）：要交给用户时运行 gallery open ${named.file}，它起服务、给出地址。`);
    else console.error(`问题：${result.message}（文档已经写好；Gallery 的服务起来以后用 gallery open ${named.file} 打开它）`);
    if (!named.folder) for (const line of looseLines(named.file)) console.log(line);
    return;
  }
  const server = running ?? (await findPreviewServer());
  // A subpage of a column's page: the server makes its folder (folder/new { under }); of a page opened by itself (no column), here.
  const madeHere = sub && !named.folder ? await makeSubfolder(sub) : false;
  const made = await opened(named, result.port, server?.token ?? "", { create: { title: title.trim(), format, ...(under !== null ? { under } : {}) } });
  if (made.refused) {
    if (madeHere) await fs.rmdir(sub.folder).catch(() => {});
    return fail(made.refused);
  }
  if (under !== null && typeof made.doc?.path === "string") named = { ...named, file: path.join(named.folder.root, ...made.doc.path.split("/")) }; // as the server made it
  // Its starter kept as its first version and its versions kept from now on (G10's mid 1: an Agent's writes before anyone opens
  // its page are taken back by gallery revert): ./markdown-edits.mjs keepFile, as the starter it is (the Agent's first fill of it no
  // change to review: a Markdown file's `# title` is known a starter by this alone, a Gallery document's by its text too).
  await (await import("./markdown-edits.mjs")).keepFile({ docId: made.doc.id, project: made.id, file: named.file }, { starter: true });
  console.log(`新建了 ${kind}：${named.file}${subSaid}${named.folder ? `（本地文件夹 ${named.folder.root}）` : ""}`);
  folderMade(madeHere || Boolean(made.madeDir));
  if (made.loose) for (const line of looseLines(named.file)) console.log(line);
  const news = serverLine(result);
  const lines = addressLines(result.port, made.id, made.doc);
  if (news) console.log(news);
  console.log(format === "markdown"
    ? `下一步：先把这个地址发给用户：${lines.at(-1).slice(USER_LINE.length)}；然后用文件工具写 ${named.file}（普通 Markdown），写完运行 gallery check ${named.file}。`
    : `下一步：先把这个地址发给用户：${lines.at(-1).slice(USER_LINE.length)}；然后照 Gallery skill 写 ${named.file}（<head> 的几个 meta 和 <body> 开头那行提示照原样留着），写完运行 gallery check ${named.file}。`);
  for (const line of lines) console.log(line);
  if (open) console.log(await browserLine(lines, options));
}

/**
 * gallery open <file.html> [--add-folder] [--no-browser] (./usage.mjs): the server found or started, the document known to it
 * (its folder's, or opened by itself), the browser opened at it in the workbench (unless --no-browser).
 */
export async function openGalleryFile(argv) {
  const locating = await import("./locate.mjs");
  const { positional, options, values } = commandArguments({ options: ["--add-folder", "--no-browser", "--present", "--json"], values: [...locating.PLACE_VALUES, "--cell"], argv });
  if (positional.length !== 1) throw new UsageError("Name one file (the path of a file Gallery shows: a .html, .md, .csv, .jsonl, .txt, .json, .yaml, .xlsx…).");
  // A9: the place the Agent asks the file to be opened at (--line, --heading, --block: ./locate.mjs), one at most.
  const wanted = locating.placeAsked(values);
  // X5: an Excel workbook's cell (--cell 销售!B12): the sheet and the cell, not a place of lines (not with --line, --heading or --block).
  const cellAsked = values.get("--cell");
  if (cellAsked !== undefined && wanted) throw new UsageError("--cell names a cell of an Excel workbook, --line, --heading and --block a place of a text file or a document: give one.");
  // --json (./open.mjs): one line of JSON and nothing else, its 提示 lines in its `notes`; a failure { ok: false, reason, message }.
  const json = options.has("--json");
  const notes = [];
  const refuse = json ? (message, reason = "path") => openFailed(reason, message) : fail;
  const asked = await pathOfWord(positional[0]);
  if (asked.refused) return refuse(asked.refused);
  let named = await galleryFileNamed(asked.file, { exists: true });
  if (named.refused) return refuse(named.refused);
  named = await withFolder(named, options, json ? { say: (line) => notes.push(line), refuse } : {});
  if (!named) return;
  if ((wanted || cellAsked !== undefined) && previewOf(path.basename(named.file))) return refuse("图片、PDF 和音视频文件没有行、标题和块，也没有格子：打开它不带 --line、--heading、--block、--cell。", "place");
  const sheetFile = formatOf(named.file)?.binary === true; // an Excel workbook (X5): bytes, read as no text
  if (wanted && sheetFile) return refuse("Excel 工作簿没有行、标题和块：定位到格子用 --cell 销售!B12（工作表名和格子，只写格子是现在显示的那张表）。", "place");
  if (cellAsked !== undefined && !sheetFile) return refuse(`--cell 是 Excel 工作簿（.xlsx、.xlsm）的格子：${path.basename(named.file)} 不是；文本和文档用 --line、--heading、--block。`, "place");
  // The cell asked for, checked before any server is started: a cell, its sheet there and shown (the page says the rest: a hidden row).
  let cellFound = null;
  if (cellAsked !== undefined) {
    cellFound = await (await import("./sheet-docs.mjs")).cellPlace(named.file, cellAsked, fileLabel(named.file));
    if (cellFound.refused) return refuse(cellFound.refused, "place");
  }
  const result = await serverFor({ command: `gallery open ${named.file}` });
  if (!result.ok) return json ? openFailed(result.reason, result.message) : fail(result.message);
  const server = await findPreviewServer();
  // A picture, a PDF, a sound, a video (the media plan's P7): looked at in its file view, never a document (openPreview below).
  const preview = previewOf(path.basename(named.file));
  if (preview) return openPreview(named, preview, { result, token: server?.token ?? "", json, notes, refuse, options });
  const found = await opened(named, result.port, server?.token ?? "");
  if (found.refused) return refuse(found.refused, "refused");
  // Its versions kept from now on, also with --no-browser, no page served (G10's mid 1: ./markdown-edits.mjs keepFile; a workbook has none).
  await (await import("./markdown-edits.mjs")).keepFile({ docId: found.doc.id, project: found.id, file: named.file });
  // A9: the file's version (what gallery status says a selection of the reader's is of), and the place asked for found in it (the file's
  // blocks by their lines the server's: its source-lines, the table the source view keeps its place by). A workbook's bytes are read
  // as no text (X5): it has no version of that kind, its cell was found above.
  const read = sheetFile ? null : await locating.readForPlace(named.file).catch(() => null);
  const version = locating.versionOfRead(read);
  let where = null;
  if (cellFound) where = { place: { at: cellFound.at }, said: cellFound.said, found: { by: "cell", sheet: cellFound.sheet, cell: cellFound.cell, at: cellFound.at } };
  else if (wanted) {
    const blocks = async () => {
      const table = await ask(result.port, server?.token ?? "", `${projectBase(found.id)}/__gallery/folder/source-lines`, { slug: found.doc.id }).catch(() => null);
      return table?.ok && Array.isArray(table.lines) ? table.lines : null;
    };
    where = await locating.locatePlace({ asked: wanted, doc: found.doc, read, blocks, called: fileLabel(named.file) });
    if (where.refused) return refuse(where.refused, "place");
  }
  if (json) {
    const lines = addressLines(result.port, found.id, found.doc, where?.place);
    if (options.has("--present")) (await import("./open.mjs")).presented(lines, found.doc, named.file, (line) => notes.push(line));
    if (found.loose) notes.push(...looseLines(named.file));
    if (unlistedLine(found.doc)) notes.push(unlistedLine(found.doc));
    const facts = await openFacts(result);
    const address = lines.at(-1).slice(USER_LINE.length);
    console.log(JSON.stringify({
      ...facts, address, workbench: facts.address, agentAddress: lines[0].slice(AGENT_LINE.length),
      file: named.file, folder: named.folder?.root ?? null, loose: Boolean(found.loose), format: found.doc.format ?? null, fileVersion: version, ...(where ? { locate: { ...where.found, said: where.said[0] } } : {}), notes,
      // Its file id (one file one tab: the desktop app finds the window that holds it already, desktop/main/session.cjs windowsHolding).
      fileId: typeof found.doc.id === "string" ? found.doc.id : null,
      browser: await browserOpened(address, options),
    }));
    return;
  }
  console.log(`文件：${named.file}${named.folder ? `（本地文件夹 ${named.folder.root}）` : ""}${OPENED_AS[found.doc.format] ?? ""}`);
  if (version) console.log(`版本：${locating.versionSaid(version)}（文件现在的版本：gallery history 用这个名字；gallery status 说的选区带着它的版本，不一样就是文件在那之后改过）`);
  for (const line of where?.said ?? []) console.log(line);
  if (found.loose) for (const line of looseLines(named.file)) console.log(line);
  const unlisted = unlistedLine(found.doc);
  if (unlisted) console.log(unlisted);
  const news = serverLine(result);
  if (news) console.log(news);
  const lines = addressLines(result.port, found.id, found.doc, where?.place);
  if (options.has("--present")) (await import("./open.mjs")).presented(lines, found.doc, named.file); // 5a-C2: ./open.mjs presented
  for (const line of lines) console.log(line);
  console.log(await browserLine(lines, options));
}

// What gallery open says after a picture's, a PDF's, a sound's, a video's path (src/shared/format-rows.mjs PREVIEWS, by its row's id).
const PREVIEW_AS = {
  image: "（图片：Gallery 只查看它，不改它）",
  pdf: "（PDF：Gallery 只查看它，不改它）",
  audio: "（音频：Gallery 只播放它，不改它）",
  video: "（视频：Gallery 只播放它，不改它）",
};
/** What a hint line says of a picture, a PDF, a sound or a video looked at by itself (a preview grant): that one file alone. */
export const grantLines = (file) => [
  `提示：${file} 不在已经添加的文件夹里：Gallery 只单独查看这一个文件（侧栏的「临时文件」），不读它旁边的别的文件。`,
  `  要把整个文件夹放进侧栏：gallery folder add ${path.dirname(file)}（或者这条命令加 --add-folder）。`,
];

// gallery open of a picture, a PDF, a sound or a video (the media plan's P7; docs/folders.md "A file looked at by itself"): shown in
// the workbench's file view, never registered as a document. In a registered folder its folder's (its facts asked of the folder's
// runtime first: a path it does not reach plainly is refused), the address #~fp-<id>?file=<path>; in none it is granted by itself
// (POST /__gallery/workspace/preview-open: src/server/preview-grants.mjs, that one file alone), #~pv-<id>, a 提示 line on how to add its
// folder. A place (--line, --heading, --block) is refused: it has none. --json: { …, address, file, folder, loose, format: null,
// preview: <its kind>, grant? } (the desktop app opens `address`).
async function openPreview(named, row, { result, token, json, notes, refuse, options }) {
  let place = named.folder ? { folder: named.folder.id, relative: named.folder.relative } : null;
  let grant = null;
  if (!place) {
    const answer = await ask(result.port, token, "/__gallery/workspace/preview-open", { path: named.file });
    if (!answer.ok) return refuse(answer.message ?? answer.reason, "refused");
    if (answer.folder) place = { folder: answer.folder, relative: answer.relative };
    else grant = answer;
  }
  if (place) {
    const facts = await fetch(`http://127.0.0.1:${result.port}${projectBase(place.folder)}/__gallery/folder/entry?path=${encodeURIComponent(place.relative)}`, { signal: AbortSignal.timeout(60_000) }).then((response) => response.json(), () => null).catch(() => null);
    if (!facts?.ok) return refuse(facts?.message ?? `Gallery 读不到这个文件：${named.file}`, "refused");
    if (!facts.preview) return refuse(`${named.file} 不是一个普通文件（链接、文件夹），Gallery 只查看普通的图片、PDF 和音视频文件。`, "refused");
  }
  const address = `http://127.0.0.1:${result.port}/#${grant ? `~${grant.id}` : `~${place.folder}?file=${encodeURIComponent(place.relative)}`}`;
  // --present: a 提示 line that it has no 演示视图 (./open.mjs presented), the address as it is.
  const present = options.has("--present") ? (await import("./open.mjs")).presented : null;
  if (json) {
    if (grant) notes.push(...grantLines(named.file));
    if (present) present([address], null, named.file, (line) => notes.push(line));
    const facts = await openFacts(result);
    console.log(JSON.stringify({
      ...facts, address, workbench: facts.address, agentAddress: null,
      file: named.file, folder: named.folder?.root ?? null, loose: Boolean(grant), format: null, preview: row.id, ...(grant ? { grant: grant.id } : {}), notes,
      browser: await browserOpened(address, options),
    }));
    return;
  }
  console.log(`文件：${named.file}${named.folder ? `（本地文件夹 ${named.folder.root}）` : ""}${PREVIEW_AS[row.id] ?? ""}`);
  if (grant) for (const line of grantLines(named.file)) console.log(line);
  const news = serverLine(result);
  if (news) console.log(news);
  const lines = [`${USER_LINE}${address}`];
  if (present) present(lines, null, named.file);
  for (const line of lines) console.log(line);
  console.log(await browserLine(lines, options));
}

/**
 * What the offline file of the Gallery document at `file` embeds of what its blocks read of the documents (the cards' facts:
 * src/server/folder-snapshot.mjs, of its own registered folder's documents alone, a file opened by itself itself alone; named by
 * numbers of the export's, never a file id). Where a server runs, its runtime of the file's folder answers (the registry and the folder's
 * documents are the server's then: POST …/__gallery/folder/export-snapshot, the file taken in by it first, src/server/file-mount.mjs
 * mountFile); with none, a runtime of the folder made here on the command's offline DocumentService (the folder read as the
 * server reads it as it starts, its files' records written as the server writes them), closed after.
 */
export function cardsSnapshot(file, { data = dataDirectory() } = {}) {
  return askOfFolder(file, { data, route: "export-snapshot", answered: "snapshot", ask: (runtime, fileId) => runtime.exportSnapshot(fileId) });
}

/**
 * What the page blocks of the Gallery document at `file` name now, as its offline file writes them (5a-O: each its target's title
 * now, as 0.4.3's export of a page alone wrote it: src/server/gallery-export.mjs exportGalleryFile's `chips`), asked as
 * cardsSnapshot asks (the server's runtime of its folder where one runs: POST …/__gallery/folder/export-chips, their targets read
 * across the registered folders by its library; else a runtime of its folder made here, the folder alone); a file in no registered
 * folder names none Gallery opens (null: the words it gives), and is neither taken in nor asked of: mounted, it would be registered
 * among the files opened by themselves (<data>/loose/files.json with no server, a row of the server's sidebar with one) by an
 * export that opens nothing (5a-O's review).
 */
export async function exportChipsOf(file, { data = dataDirectory() } = {}) {
  const target = real(path.resolve(file));
  if (!readFolders().folders.some((entry) => inside(target, real(entry.root)))) return null;
  return askOfFolder(file, { data, route: "export-chips", answered: "chips", ask: (runtime, fileId) => runtime.exportChips(fileId), loose: false });
}

/**
 * The export with subpages (gallery export --subpages, the workbench's 包含子页面: src/server/subpages-export.mjs) of the page at `file`
 * with `options` ({ format, content, paper, scale }): { name, type, data } (a zip, as the folder's runtime makes it: the running
 * server's, POST its 导出 route, else one made here); null for a page with no subpages there (a file of no folder of the sidebar has
 * none), whose export is the page alone. Throws what the export refused (its `reason`, its words).
 */
export async function exportTreeOf(file, options, { data = dataDirectory() } = {}) {
  const target = real(path.resolve(file));
  if (!readFolders().folders.some((entry) => inside(target, real(entry.root)))) return null;
  return askOfFolder(file, {
    data, loose: false, ask: (runtime, fileId) => runtime.exportTree(fileId, options),
    // The server's 导出 route answers the file itself (a page with none there: the page alone, as its 导出 makes it).
    served: async (served) => {
      const host = `127.0.0.1:${served.port}`;
      const response = await fetch(`http://${host}${projectBase(served.projectId)}/__gallery/transfer/export`, {
        method: "POST", headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": served.token }, body: JSON.stringify({ slug: served.docId, options: { ...options, subpages: true, folders: false } }),
        signal: AbortSignal.timeout(600_000),
      });
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!response.ok || (response.headers.get("content-type") ?? "").startsWith("application/json")) {
        const answer = (() => { try { return JSON.parse(bytes.toString("utf8")); } catch { return null; } })();
        throw Object.assign(new Error(answer?.message ?? `the server answered ${response.status}`), { reason: answer?.reason ?? "server" });
      }
      return { name: decodeURIComponent(response.headers.get("x-file-name") ?? "export.zip"), type: response.headers.get("content-type") ?? "application/zip", data: bytes };
    },
  });
}

// What the runtime of the folder of the file at `file` answers (cardsSnapshot, exportChipsOf, exportTreeOf): the server's (POST its
// `route`, the answer's `answered`; `served(mount.served)`'s where given) where one runs, else `ask` of a runtime made here (a file
// opened by itself: its own, unless `loose` is false: null then), closed after.
async function askOfFolder(file, { data, route, answered, ask, loose = true, served: askServed = null }) {
  const { mountFile } = await import("../server/file-mount.mjs");
  const mount = await mountFile(file, { data });
  if (mount.refused) throw new Error(mount.message ?? `${file} was not taken in (${mount.refused})`);
  try {
    if (mount.served && askServed) return await askServed(mount.served);
    if (mount.served) {
      const host = `127.0.0.1:${mount.served.port}`;
      const response = await fetch(`http://${host}${projectBase(mount.served.projectId)}/__gallery/folder/${route}`, {
        method: "POST", headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": mount.served.token }, body: JSON.stringify({ slug: mount.served.docId }),
        signal: AbortSignal.timeout(60_000),
      });
      const answer = await response.json().catch(() => null);
      if (!answer?.ok || !answer[answered]) throw Object.assign(new Error(answer?.message ?? `the server answered ${response.status}`), { reason: answer?.reason ?? "server" });
      return answer[answered];
    }
    if (mount.scope === "loose") return loose ? ask(await mount.runtime(), mount.fileId) : null;
    const [{ createFolderRuntime }, { offlineDocumentService }, { folderStateDirectory }] = await Promise.all([import("../server/folder-runtime.mjs"), import("../server/document-service.mjs"), import("../shared/folders.mjs")]);
    const runtime = createFolderRuntime({ id: mount.projectId, root: mount.root, data, watch: false, documents: offlineDocumentService({ data }), state: folderStateDirectory(mount.projectId), logger: { warn() {}, info() {}, error() {} } });
    try {
      await runtime.ready;
      return await ask(runtime, mount.fileId);
    } finally {
      await runtime.close();
    }
  } finally {
    await mount.close();
  }
}

function fail(message) {
  console.error(`问题：${message}`);
  process.exitCode = 1;
}

/** How a command names the file at `file` in its lines: its path from where the command runs, or its absolute path when that leads up out of it. */
export const fileLabel = (file) => {
  const shown = path.relative(process.cwd(), file) || file;
  return shown.startsWith("..") ? file : shown;
};

/**
 * What the checks and their notes read of the Gallery document that is one .html at `file` (its text `text`, at `place`; `slug` the
 * name its findings are said under): the report src/render/pipeline.mjs checks and notesByKind reads (src/server/gallery-checks.mjs
 * galleryCheckReport, as its page's note reads it), with its resolver of its own place alone (`places`) and the look it shows
 * (`looks`: `look`, its author's own choices `author` or null). gallery check's report of it is made of it, and the notes gallery
 * export says of one it wrote (5a-Z).
 */
export async function fileReport(text, { slug, place, file, author = null, look }) {
  const { galleryCheckReport } = await import("../server/gallery-checks.mjs");
  const none = Object.freeze({ address: null, workbench: false, fileId: null, name: null, block: null, place: null, stray: false });
  return {
    ...galleryCheckReport(text, { slug, place, file }),
    places: Object.freeze({ placeOf: (id) => (id === place.fileId ? place : null), resolveLink: () => none }),
    looks: Object.freeze({ own: () => ({ own: author, instructions: false, reads: true }), shown: () => look }),
  };
}

// The FileRegistry's record of the file galleryFileNamed named (`named`): its folder's record at its path, or, a file opened by
// itself, the loose shard's by its absolute path.
const recordNamed = (registry, named) => (named.folder ? registry.at(bareFolderId(named.folder.id), named.folder.relative) : registry.at(null, named.file));

/**
 * The Native ID Gallery last read of each of `files` (the paths gallery check names), by its file's folderKey: its FileRegistry
 * record's, read before gallery check keeps the files (./check.mjs; G10's mid 1, ./markdown-edits.mjs keepFile: the keep reads
 * each file, and its record takes the Native ID the file says now where no other record of its folder has that one,
 * docs/folders.md "At a present record's path"), so that checkGalleryFiles' note of a gallery:id other than the one last read
 * is said by what Gallery knew before this command, once (the next check finds the record's the file's). A file of no record
 * then: none. Null (no note) where the file says another id than the record's but the one the document had first (the first
 * of the versions Gallery kept of it that says one: its own, docs/folders.md "The commands"): the note's own advice followed
 * (its id put back after a check whose keep took the one written by hand) was said again the other way, "put <that one> back",
 * the id going to and fro (the review of this fix, 2026-12-12); an id it had for a while after it is no reason to say nothing.
 */
export async function nativeIdsLastRead(files) {
  const registry = sharedFileRegistry();
  await registry.load();
  const { nativeIdIn } = await import("../core/documents/identity.mjs");
  const known = new Map();
  for (const file of files) {
    const named = await galleryFileNamed(file, { exists: true });
    const record = named.refused ? null : recordNamed(registry, named);
    if (!record) continue;
    const id = record.nativeId ?? record.evidence?.nativeId ?? null;
    const text = id ? await fs.readFile(named.file, "utf8").catch(() => null) : null;
    const now = text === null ? null : nativeIdIn(text);
    known.set(folderKey(named.file), now && now !== id && now === (await firstNativeId(record.fileId)) ? null : id);
  }
  return known;
}

// The Native ID the first of the versions Gallery kept of file `fileId` that says one says (its history/: src/editor/history.mjs,
// oldest first; a hand-written document's first ones may say none, Gallery giving it one at its first real edit), or null: none
// kept. Read only where a file says another id than its record's (rare), the first that says one ending the look.
async function firstNativeId(fileId) {
  if (!fileId) return null;
  const { listVersionsIn, readVersionIn } = await import("../editor/history.mjs");
  const { statePaths } = await import("../core/documents/state.mjs");
  const { nativeIdIn } = await import("../core/documents/identity.mjs");
  const directory = statePaths(dataDirectory(), fileId).history;
  for (const { id } of await listVersionsIn(directory)) {
    const text = await readVersionIn(directory, id);
    const said = text === null ? null : nativeIdIn(text);
    if (said) return said;
  }
  return null;
}

/**
 * gallery check <file.html>... (./usage.mjs; 2b): each Gallery document that is one .html checked on its own as a workspace's
 * document is (src/render/pipeline.mjs checkReports: the structure, its components, what any export needs, its chart scripts,
 * TypeScript; its notes: notesByKind), read as its page shows it (its natural HTML the kit's in memory, its hint line blanked so
 * that each finding names the file's own line), writing nothing: neither the file nor its record. Its place its folder's (its
 * references from its folder, held to the folder's root; a file opened by itself: the assets/ beside it, a reference beyond
 * that saying to add its folder first). Its identity: the head's gallery:id the one, main's data-doc-id the same
 * (identityProblem); a hand-written one with none is well (Gallery gives it one at its first real edit). A note when its
 * gallery:id is another than the one Gallery last read of this file (the FileRegistry's record; `lastRead`, gallery check's
 * nativeIdsLastRead above, what the record said before the command kept the file; none where the first of its versions says
 * the id it says now: its own put back). A plain page (no gallery:format)
 * and an export's offline file have no check: a skip line each (./check.mjs skipLine, in the file language), never a failure
 * (MF-16c); one that declares gallery:format and is no Gallery document, and a file not there, fail. Exits 1 when one fails,
 * unless --allow-failures. Then its look (3d: lookAtFiles below), unless --no-look.
 */
export async function checkGalleryFiles(argv, { docs = [], lastRead = null } = {}) {
  const { positional, options } = commandArguments({ options: ["--allow-failures", "--no-look"], argv });
  if (!positional.length) throw new UsageError("Name the file (a path ending in .html).");
  const { checkReports, reportFailures, reportNotes } = await import("../render/pipeline.mjs");
  const { blankDraftNote } = await import("../formats/gallery-html/index.mjs");
  const { nativeIdIn } = await import("../core/documents/identity.mjs");
  const { pictureCopies } = await import("../transfer/browser.mjs");
  const { documentLinksOf } = await import("../server/gallery-export.mjs");
  const { galleryFailures } = await import("../server/gallery-checks.mjs");
  const { doneLine } = await import("./check.mjs");
  const { readReference, referenceHref } = await import("../core/documents/references.mjs");
  const registry = sharedFileRegistry();
  await registry.load();
  const failures = new Map();
  const reports = [];
  const notes = [];
  const fixes = [];
  const skipped = []; // the plain pages and export files named: { label, kind } (MF-16c: a skip line each, no failure)
  const scanned = new Map(); // documentsOfNativeId's: each registered folder's Gallery documents by their Native IDs, read once
  for (const word of positional) {
    const named = await galleryFileNamed(word, { exists: true });
    if (named.refused) { failures.set(word, [named.refused]); continue; }
    const label = fileLabel(named.file);
    const bytes = await fs.readFile(named.file).catch(() => null);
    if (!bytes) { failures.set(label, ["the file does not read"]); continue; }
    let text;
    let utf8 = true;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      utf8 = false;
      text = bytes.toString("latin1");
    }
    // A plain page (no gallery:format: MF-16c) and an export's offline file are no Gallery document to hold to its checks: a skip
    // line, never a failure (an Agent ending its writing with gallery check took a FAIL there for its own, G10's runs). One that
    // declares itself a Gallery document and is not one (no main.doc-page, a version this Gallery does not read) fails, saying what.
    const told = verdict(text);
    if (told.reason === "undeclared" || told.reason === "export") {
      skipped.push({ label, kind: told.reason === "export" ? "export" : "web" });
      continue;
    }
    if (!utf8) {
      failures.set(label, ["the file is not UTF-8: write it as UTF-8"]);
      continue;
    }
    if (!told.gallery) {
      failures.set(label, [told.reason === "version"
        ? `its <meta name="gallery:format"> says version ${told.version ?? "?"}, which this Gallery does not read: write content="1"`
        : `its <head> declares a Gallery document (<meta name="gallery:format">) but its <body> has no <main class="doc-page">: put the page in one (or, for a plain page, take that meta off: Gallery shows a plain page as it is)`]);
      continue;
    }
    const record = recordNamed(registry, named);
    // Its file id: the record's, or the one this command's light mount gave it (./markdown-docs.mjs fileNamed: a file of a folder
    // just written, taken in now), else none (a file in no folder nothing opened by itself).
    const fileId = record?.fileId ?? docs.find((doc) => folderKey(doc.file) === folderKey(named.file))?.docId ?? null;
    const place = makePlace({
      fileId: fileId ?? label, folderId: named.folder ? bareFolderId(named.folder.id) : null,
      sourcePath: named.file, baseDir: path.dirname(named.file), resourceRoot: named.folder ? named.folder.root : path.join(path.dirname(named.file), "assets"), locationRevision: String(record?.revision ?? "0"),
      // Its path from its folder's root: a root's doc.html or report.html goes by the folder's rule (src/core/resources.mjs resourceRule, MF-16d).
      ...(named.folder ? { relativePath: named.folder.relative } : {}),
    });
    const head = headOf(text);
    const author = knownLook(head.look); // the choices LOOK knows, each as it keeps it (字体大小's size=15 as small)
    const own = Object.keys(author).length ? author : null;
    const look = effectiveLook(own, workspaceLook(named.folder?.root ?? path.dirname(named.file)));
    const blank = blankDraftNote(text);
    // Read as its page's note reads it (src/server/gallery-checks.mjs galleryCheckReport, by fileReport above): its links to other
    // documents of the folder the folder's to follow, no file an export holds (its export keeps their words: src/server/gallery-export.mjs),
    // looked at below, by where they lead, not by the export's rules of a file; its metadata its <head>'s.
    const checked = await fileReport(text, { slug: label, place, file: named.file, author: own, look });
    const { places, looks } = checked;
    const report = {
      ...checked,
      // Its look (3d, ./check-look.mjs): its file's own name, its page made with its own place, what it looked at kept in its
      // state folder (documents/<file id>/qa/), or for a file with no file id in the system's temporary folder by its path (lookAtFiles).
      fileName: path.basename(named.file), documents: { directory: path.dirname(named.file), places: Object.freeze({ placeOf: (id) => (id === place.fileId || id === label ? place : null), resolveLink: places.resolveLink }), looks }, fileId,
    };
    reports.push(report);
    // Each link to another document of the folder: where it leads (from the file's folder), there or not, in the folder or out of
    // it (a file opened by itself: none of its folder's files but itself is in its reach). One to another registered folder's
    // document (3e: a page block across folders, docs/folders.md "References between documents") is followed by Gallery too:
    // checked as one of the folder (there or not).
    const root = named.folder?.root ?? null;
    const within = (folder, target) => !path.relative(folder, target).startsWith("..") && !path.isAbsolute(path.relative(folder, target));
    const registered = root ? readFolders().folders.map((entry) => entry.root).filter(Boolean) : [];
    for (const link of documentLinksOf(blank)) {
      // A backslash between a path's parts (written or %-escaped) reads as one only on Windows: "/" asked for, as Gallery writes
      // it; a page block written so is none Gallery edits (its block locked: shared/resource-rules.mjs mentionTakes, 3e's review).
      if (/\\|%5c/i.test(link.href)) fixes.push(`fix ${label}: line ${link.line}: <a href="${link.href}"> writes a backslash between its path's parts: write "/" (${link.href.replace(/\\|%5c/gi, "/")})${/doc-link-mention/.test(blank.slice(link.start.startOffset, link.start.endOffset)) ? ", as a page block takes it (written so, its block is read-only on its page)" : ", which reads the same on every system"}`);
      const target = link.absolute ? path.resolve(link.path) : path.resolve(path.dirname(named.file), link.path);
      const inside = root ? within(root, target) || registered.some((folder) => within(folder, target)) : path.resolve(target) === path.resolve(named.file);
      if (!inside) notes.push(root ? `note ${label}: line ${link.line}: <a href="${link.href}"> leads out of the folder: Gallery does not open it, and its export keeps its words alone` : `note ${label}: line ${link.line}: <a href="${link.href}">: this file is opened by itself, so Gallery opens no other file of its folder: add its folder first (gallery folder add ${path.dirname(named.file)}); its export keeps the link's words alone`);
      else if (!(await fs.stat(target).catch(() => null))) {
        const leads = path.relative(path.dirname(named.file), target).split(path.sep).join("/");
        // A page block whose document Gallery finds all the same by its data-doc-target (renamed or moved since, by another
        // program: docs/folders.md "References between documents"): where it is now said, never "take it off" (3e's review).
        const roots = [...new Set([root, ...registered])];
        const found = link.target ? (await documentsOfNativeId(roots, link.target, { first: roots.find((folder) => within(folder, target)) ?? null, scanned })).filter((each) => path.resolve(each) !== path.resolve(named.file)) : [];
        if (found.length === 1) {
          const href = referenceHref(path.dirname(named.file), found[0], { block: readReference(link.href).fragment || null });
          fixes.push(`fix ${label}: line ${link.line}: <a href="${link.href}"> leads to ${leads}, which is not there; Gallery still finds the document its data-doc-target names, at ${path.relative(path.dirname(named.file), found[0]).split(path.sep).join("/")} now: write href="${href}" (its data-doc-target as it is)`);
        } else if (found.length > 1) notes.push(`note ${label}: line ${link.line}: <a href="${link.href}"> leads to ${leads}, which is not there; ${found.length} documents have its data-doc-target (copies of one): ${found.map((each) => path.relative(path.dirname(named.file), each).split(path.sep).join("/")).join(", ")}: Gallery shows it as not told for sure, so write the path of the one it means`);
        else fixes.push(`fix ${label}: line ${link.line}: <a href="${link.href}"> leads to ${leads}, which is not there: correct the path, or take the link off`);
      }
    }
    // Its properties' title apart from its big title (src/formats/gallery-html/property-table.mjs propertyFindings: a note, the big
    // title counts; what keeps its properties from being read a failure, galleryFailures').
    const { propertyFindings } = await import("../formats/gallery-html/property-table.mjs");
    for (const line of propertyFindings(text).notes) notes.push(`note ${label}: ${line}`);
    // The Native ID Gallery last read of this file (its record's: as it was before the command kept the file, `lastRead`, the
    // keep's read having taken the one the file says now into the record; none where the first of its versions says that one)
    // and the one it says now.
    const now = nativeIdIn(text);
    const key = folderKey(named.file);
    const known = lastRead?.has(key) ? lastRead.get(key) : (record?.nativeId ?? record?.evidence?.nativeId ?? null);
    if (known && now && known !== now) notes.push(`note ${label}: its <meta name="gallery:id"> says ${now}, but Gallery last read ${known} in this file: another document's copy put in its place keeps its history apart from this one's; if you changed the id by hand, put ${known} back (the id is the document's own, never edited)`);
  }
  // First, once: what the preview wrote of each one's natural HTML as the kit's markup when the reader edited it, and the 批注 it
  // deleted (./natural.mjs previewFileNotes: what its folder's runtime kept by its file id; 5a-N, as a workspace's document's).
  const { previewFileNotes } = await import("./natural.mjs");
  await previewFileNotes(reports.map((report) => ({ file: report.htmlPath, fileId: report.fileId, project: report.fileId ? folderProjectId(report.place.folderId ?? report.fileId) : null })));
  for (const [slug, messages] of checkReports(reports)) failures.set(slug, messages);
  for (const report of reports) {
    // A file of its own Native ID or none (a hand-written one gets its own at its first real edit): never held to a slug.
    const all = galleryFailures(report, failures.get(report.slug) ?? []);
    if (all.length) failures.set(report.slug, all);
    else failures.delete(report.slug);
  }
  // The look (3d; ./check-look.mjs, as a workspace's document's: its cards and whole blocks added or changed since the last look,
  // pictured at a desktop's and a phone's width), of each file that passes; --no-look leaves it out.
  const look = options.has("--no-look") ? { failures: new Map(), lines: [], pictures: 0, unverified: false } : await lookAtFiles(reports.filter((report) => !failures.has(report.slug)));
  for (const [slug, messages] of look.failures) failures.set(slug, [...(failures.get(slug) ?? []), ...messages]);
  for (const report of reports) if (!failures.has(report.slug)) console.log(`OK   ${report.slug}`);
  const { skipLine } = await import("./check.mjs");
  for (const { label, kind } of skipped) console.log(skipLine(label, kind));
  const said = reportNotes(reports, { copies: pictureCopies() });
  for (const line of fixes) console.log(line);
  for (const line of notes) console.log(line);
  for (const line of look.lines) console.log(line);
  const checked = positional.length;
  const unchecked = skipped.length ? `, ${skipped.length} with no check (the skip line${skipped.length === 1 ? " says" : "s say"} why)` : "";
  console.log(`Checked ${checked} document${checked === 1 ? "" : "s"}: ${checked - failures.size - skipped.length} passed, ${failures.size} failed${unchecked}.`);
  await reportFailures(failures, { allow: options.has("--allow-failures") });
  if (failures.size === 0) console.log(doneLine({ pictures: look.pictures, unverified: look.unverified, fix: said.fix + fixes.length, notes: said.notes + notes.length }));
}

// The files of the registered folders `roots` (absolute) that are Gallery documents of Native ID `nativeId`, those of folder `first`
// (the one a link leads into) first: each .html's first 8 KB read as Gallery reads one for a hint (never a cloud drive's
// placeholder), each folder once for a check (`scanned`: root -> Map of Native ID to its files).
async function documentsOfNativeId(roots, nativeId, { first = null, scanned = new Map() } = {}) {
  const { scanFolder } = await import("../server/folder-scan.mjs");
  const { nativeIdIn } = await import("../core/documents/identity.mjs");
  const found = [];
  for (const root of [...roots].sort((a, b) => Number(b === first) - Number(a === first))) {
    let ids = scanned.get(root);
    if (!ids) {
      ids = new Map();
      const read = await scanFolder(root).catch(() => null);
      for (const relative of read?.docs.keys() ?? []) {
        if (!/\.html?$/i.test(relative)) continue;
        const each = path.join(root, ...relative.split("/"));
        const head = headText(each);
        const id = head && /<meta\s[^>]*name\s*=\s*["']?gallery:format\b/i.test(head) ? nativeIdIn(head) : null;
        if (id) ids.set(id.toLowerCase(), [...(ids.get(id.toLowerCase()) ?? []), each]);
      }
      scanned.set(root, ids);
    }
    found.push(...(ids.get(String(nativeId).toLowerCase()) ?? []));
  }
  return found;
}
// A file's first 8 KB as text, or null (not there, a cloud drive's placeholder, not read).
function headText(file) {
  try {
    const stat = statSync(file);
    if (!stat.isFile() || (stat.size > 1024 && stat.blocks === 0)) return null;
    const descriptor = openSync(file, "r");
    try {
      const buffer = Buffer.alloc(8192);
      return buffer.toString("utf8", 0, readSync(descriptor, buffer, 0, buffer.length, 0));
    } finally {
      closeSync(descriptor);
    }
  } catch {
    return null;
  }
}

// The look at Gallery documents that are one .html (checkGalleryFiles' reports that pass): where each keeps what it looked at and
// its pictures, its state folder's qa/ (documents/<file id>/qa/); a file with no file id (in no folder, nothing opened it by
// itself), or a data folder Gallery cannot write (an Agent's sandbox, 1c's way back: done all the same, said in one line), the
// system's temporary folder, by its path (gallery-look/<16 hex of the sha256 of its folderKey>/): what it looked at kept there
// too (looked.json), so that the next check of the same path takes it up and pictures none of what it looked at again, as a file
// of a folder's (5a-Z: said before to look at every block each time, which it never did). Gone when the system clears its
// temporary folder, or once the data folder can be written (its state folder then, empty): every block looked at again then.
async function lookAtFiles(reports) {
  if (!reports.length) return { failures: new Map(), lines: [], pictures: 0, unverified: false };
  const os = await import("node:os");
  const { createHash } = await import("node:crypto");
  const { createDocumentStates } = await import("../server/document-states.mjs");
  const { lookAtChanged } = await import("./check-look.mjs");
  const states = createDocumentStates();
  const said = [];
  for (const report of reports) {
    const elsewhere = path.join(os.tmpdir(), "gallery-look", createHash("sha256").update(folderKey(report.htmlPath)).digest("hex").slice(0, 16));
    let qa = report.fileId ? states.for(report.fileId).qa : elsewhere;
    try {
      await fs.mkdir(qa, { recursive: true });
    } catch (error) {
      if (qa === elsewhere) throw error;
      said.push(`提示：Gallery 的数据文件夹写不进（${error.code ?? error.message}，Agent 的沙盒常这样）：${report.slug} 这次的图和看过的记录放在 ${elsewhere}，数据文件夹还写不进时，下次检查接着用这份记录，没改过的卡片和整体块不再拍。`);
      qa = elsewhere;
      await fs.mkdir(qa, { recursive: true });
    }
    report.qa = qa;
  }
  const look = await lookAtChanged(reports);
  return { ...look, lines: [...said, ...look.lines] };
}
