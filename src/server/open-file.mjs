import { realpathSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { oldLayoutSource, slugRefusal } from "../cli/arguments.mjs";
import { readForPlace, versionOfRead } from "../cli/locate.mjs";
import { formatOf } from "../formats/registry.mjs";
import { previewOf } from "../shared/format-rows.mjs";
import { folderKey, foldersEnabled, readFolders, rootReplaced } from "../shared/folders.mjs";
import { pageLink } from "../shared/page-links.mjs";
import { folderProjectId } from "../shared/project-id.mjs";
import { projectBase } from "../shared/workspace-address.mjs";
import { namedPlainly } from "./document-writes.mjs";
import { shapeRefusal } from "./preview-grants.mjs";

// A file named by its path, opened: found on the disk, known to the server (its registered folder's document, or a file opened by
// itself; a picture, a PDF, a sound, a video looked at in its file view), its versions kept from now on, its addresses made and
// the line of JSON said of it. One logic with two askers (docs/internals.md "gallery open --json"): the command (gallery open
// <file>: src/cli/gallery-file.mjs openGalleryFile, which asks the running server over HTTP), and the server itself (POST
// /__gallery/workspace/open-file: ./projects.mjs, for the desktop app, which starts no process to open a file: docs/desktop.md
// "Opening a file"). What differs between them is the `door` each gives openNamed:
//   ask(route, body)    a POST of the server's, its JSON answer: folder/locate of a registered folder (its address before it),
//                       workspace/loose, workspace/preview-open;
//   entry(id, path)     the facts of the file at `path` of registered folder `id` (GET …/__gallery/folder/entry), or null;
//   keep(doc)           its versions kept from now on (POST …/__gallery/folder/keep; src/cli/markdown-edits.mjs keepFile).

/** `target` by its real path (what of it is not there: as written, absolute). */
export const real = (target) => {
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
/** Whether `target` is below `root` (a disk's own rule of case). */
export const inside = (target, root) => {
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

/** What a hint line says of a file opened by itself: how to add its folder. */
export const looseLines = (file) => [
  `提示：${file} 不在已经添加的文件夹里：Gallery 只单独打开这一个文件（侧栏的「临时文件」），它能读写的只有它自己和旁边的 assets/，引用文件夹里别的文件（../figures/x.png、./data.csv）会被挡住。`,
  `  要把整个文件夹放进侧栏：gallery folder add ${path.dirname(file)}（或者这条命令加 --add-folder）。`,
];

/** What a hint line says of a picture, a PDF, a sound or a video looked at by itself (a preview grant): that one file alone. */
export const grantLines = (file) => [
  `提示：${file} 不在已经添加的文件夹里：Gallery 只单独查看这一个文件（侧栏的「临时文件」），不读它旁边的别的文件。`,
  `  要把整个文件夹放进侧栏：gallery folder add ${path.dirname(file)}（或者这条命令加 --add-folder）。`,
];

/**
 * The document of `named` (galleryFileNamed's, its folder registered or not) as the server knows it, asked by `ask(route, body)`
 * (a POST of the server's: its JSON answer): { id (its project id), doc ({ id, name, path, format }), created, loose? } or
 * { refused }. `create`: { title } to make it first (gallery new).
 */
export async function fileOpened(named, ask, { create = null } = {}) {
  if (named.folder) {
    if (create) {
      // A subpage (`create.under`: its page's path in the folder, docs/folders.md "Subpages"): made in the page's subpages' folder by
      // the server (folder/new { under }: the folder made first where it is not there, refused as the column refuses one), its row
      // at that folder's end; the page found first, by its path, as gallery open finds a file.
      let under = null;
      if (create.under) {
        const page = await ask(`${projectBase(named.folder.id)}/__gallery/folder/locate`, { path: create.under });
        if (!page.ok) return { refused: page.message ?? page.reason };
        under = page.doc.id;
      }
      const dir = named.folder.relative.includes("/") ? named.folder.relative.slice(0, named.folder.relative.lastIndexOf("/")) : "";
      const made = await ask(`${projectBase(named.folder.id)}/__gallery/folder/new`, { ...(under ? { under } : { dir }), name: path.basename(named.file), title: create.title, format: create.format ?? "gallery-html" });
      if (!made.ok) return { refused: made.message ?? made.reason };
      return { id: named.folder.id, doc: made.doc, created: true, ...(made.madeDir ? { madeDir: made.madeDir } : {}) };
    }
    const found = await ask(`${projectBase(named.folder.id)}/__gallery/folder/locate`, { path: named.folder.relative });
    if (!found.ok) return { refused: found.message ?? found.reason };
    return { id: named.folder.id, doc: found.doc, created: false };
  }
  // `recent`: gallery open and gallery new are the user opening the file, which the sidebar's 临时文件 lists first (src/shared/recent-files.mjs).
  const loose = await ask("/__gallery/workspace/loose", { path: named.file, recent: true, ...(create ? { create: true, title: create.title } : {}) });
  if (!loose.ok) return { refused: loose.message ?? loose.reason };
  // A folder registered since (another command, the workbench): its runtime's.
  if (loose.folder) return fileOpened({ ...named, folder: { id: loose.folder, root: null, relative: loose.relative } }, ask, { create });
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

/**
 * The addresses of document `doc` of project `id` on the server of `port`: { agent (its page alone), user (the workbench's, for the
 * user) }. `suffix`: what the user's says after the document's link (a place in it: src/cli/gallery-file.mjs placeSuffix).
 */
export const documentAddresses = (port, id, doc, suffix = "") => ({
  agent: `http://127.0.0.1:${port}${projectBase(id)}/generated/${doc.id}.html?agent`,
  user: `http://127.0.0.1:${port}/#~${id}/${pageLink({ slug: doc.id, title: path.basename(doc.name ?? "").replace(/\.html?$/i, "") })}${suffix}`,
});

/**
 * File `named` (galleryFileNamed's, there) opened by `door` (above): { refused, reason } (what to say, and gallery open --json's
 * word for it); a document's { id, doc, created, loose?, read (its bytes as read: src/cli/locate.mjs readForPlace; null for an
 * Excel workbook), version }; a picture's, a PDF's, a sound's, a video's { preview (its row of the previews), grant (the grant's
 * answer: a file of no registered folder), place ({ folder, relative }) , hash (the workbench's address of it after the /) }.
 */
export async function openNamed(named, door) {
  // A picture, a PDF, a sound, a video (the media plan's P7): looked at in its file view, never a document.
  const preview = previewOf(path.basename(named.file));
  if (preview) return previewOpened(named, preview, door);
  const found = await fileOpened(named, door.ask);
  if (found.refused) return { refused: found.refused, reason: "refused" };
  // Its versions kept from now on, also with --no-browser, no page served (G10's mid 1; a workbook has none).
  await door.keep({ docId: found.doc.id, project: found.id, file: named.file });
  // A9: the file's version (what gallery status says a selection of the reader's is of). A workbook's bytes are read as no text
  // (X5): it has no version of that kind.
  const read = formatOf(named.file)?.binary === true ? null : await readForPlace(named.file).catch(() => null);
  return { ...found, read, version: versionOfRead(read) };
}

// A picture, a PDF, a sound or a video (the media plan's P7; docs/folders.md "A file looked at by itself"): shown in
// the workbench's file view, never registered as a document. In a registered folder its folder's (its facts asked of the folder's
// runtime first: a path it does not reach plainly is refused), the address #~fp-<id>?file=<path>; in none it is granted by itself
// (POST /__gallery/workspace/preview-open: ./preview-grants.mjs, that one file alone), #~pv-<id>.
async function previewOpened(named, preview, door) {
  let place = named.folder ? { folder: named.folder.id, relative: named.folder.relative } : null;
  let grant = null;
  if (!place) {
    const answer = await door.ask("/__gallery/workspace/preview-open", { path: named.file });
    if (!answer.ok) return { refused: answer.message ?? answer.reason, reason: "refused" };
    if (answer.folder) place = { folder: answer.folder, relative: answer.relative };
    else grant = answer;
  }
  if (place) {
    const facts = await door.entry(place.folder, place.relative);
    if (!facts?.ok) return { refused: facts?.message ?? `Gallery 读不到这个文件：${named.file}`, reason: "refused" };
    if (!facts.preview) return { refused: `${named.file} 不是一个普通文件（链接、文件夹），Gallery 只查看普通的图片、PDF 和音视频文件。`, reason: "refused" };
  }
  return { preview, grant, place, hash: `#${grant ? `~${grant.id}` : `~${place.folder}?file=${encodeURIComponent(place.relative)}`}` };
}

/**
 * gallery open <file> --json's line for `opened` (openNamed's, not refused) of file `named`. `facts`: the server's (openFactsOf);
 * `browser`: what became of the browser; `notes`: the 提示 lines said before (its own added to them); `suffix` and `locate`: the
 * place asked for (gallery open --line…), `present(lines, doc, say)`: --present (both the command's alone).
 */
export function openedAnswer(named, opened, { facts, browser, notes = [], suffix = "", locate = null, present = null }) {
  const folder = named.folder?.root ?? null;
  const say = (line) => notes.push(line);
  if (opened.preview) {
    const address = `${facts.address}${opened.hash}`;
    if (opened.grant) notes.push(...grantLines(named.file));
    present?.([address], null, say);
    return {
      ...facts, address, workbench: facts.address, agentAddress: null,
      file: named.file, folder, loose: Boolean(opened.grant), format: null, preview: opened.preview.id, ...(opened.grant ? { grant: opened.grant.id } : {}), notes, browser,
    };
  }
  const { agent, user } = documentAddresses(facts.port, opened.id, opened.doc, suffix);
  const lines = [agent, user];
  present?.(lines, opened.doc, say);
  if (opened.loose) notes.push(...looseLines(named.file));
  if (unlistedLine(opened.doc)) notes.push(unlistedLine(opened.doc));
  return {
    ...facts, address: lines[1], workbench: facts.address, agentAddress: lines[0],
    file: named.file, folder, loose: Boolean(opened.loose), format: opened.doc.format ?? null, fileVersion: opened.version, ...(locate ? { locate } : {}), notes,
    // Its file id (one file one tab: the desktop app finds the window that holds it already, desktop/main/session.cjs windowsHolding).
    fileId: typeof opened.doc.id === "string" ? opened.doc.id : null,
    browser,
  };
}

/**
 * POST /__gallery/workspace/open-file { path }: the file at `path` (absolute) opened in the server as `gallery open <path>
 * --no-browser --json` opens it, by `door` (above) and `facts()` (the server's: openFactsOf): [status, answer], the command's very
 * line of JSON; what it refuses 409 with the command's { ok: false, reason, message }. The path's text first: a network path, a
 * device's, a stream's are refused before the disk is asked of them (./preview-grants.mjs shapeRefusal: the server reaches no
 * other computer for a request), which the command, the person's own, takes.
 */
export async function openByPath({ path: written } = {}, { door, facts, platform = process.platform }) {
  const refused = (reason, message) => [409, { ok: false, reason, message }];
  const shape = shapeRefusal(written, platform);
  if (shape === "network") return refused("path", "网络路径上的文件不能这样打开：把它复制到这台电脑上，或者映射成一个盘符");
  if (shape) return refused("path", "要一个文件的完整路径");
  if (oldLayoutSource(written)) return refused("old", slugRefusal(written));
  const named = await galleryFileNamed(written, { exists: true });
  if (named.refused) return refused("path", named.refused);
  const opened = await openNamed(named, door);
  if (opened.refused) return refused(opened.reason, opened.refused);
  return [200, openedAnswer(named, opened, { facts: await facts(), browser: { opened: false, why: "--no-browser" } })];
}
