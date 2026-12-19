import fs from "node:fs/promises";
import path from "node:path";
import { attachmentPlace, readObsidianApp } from "../server/folder-attachments.mjs";
import { foldersHolding, listedPath, rulesOf, scanFolder } from "../server/folder-scan.mjs";
import { formatOfFile, hintedFormats } from "../server/html-detect.mjs";
import { legacySourceIn } from "../server/legacy-source.mjs";
import { folderNameRefusal, folderFactsRefusal, isPageFormat, pageStem, pairLevel, subpageKey } from "../shared/subpages.mjs";

// Subpages as the commands see them on the disk (docs/folders.md "Subpages"; S6 of the plan of 2026-12-17): the one rule of
// ../shared/subpages.mjs (a page, a Gallery document or Markdown, and the folder beside it of its name without its extension), read
// here of the files themselves where no server is asked: gallery new <page's folder>/<file> made with no server (or a page opened
// by itself), gallery read's list of a page's subpages, gallery list --json's `parent`. The folder's runtime reads the same rule of
// its records (folder-runtime withSubpages, document-lifecycle pageFolder); what a command makes through a running server is
// the server's to refuse (folder/new { under }).

const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
const absolute = (root, relative) => path.join(root, ...relative.split("/").filter(Boolean));

/** What a command says (after 问题：) of why page `page` (its file's name) can have no subpages' folder `stem` (subpageFolder's `reason`, `why`). */
export function subpageRefusal({ reason, why = null, stem = "", name = null }, page) {
  switch (reason) {
    case "off": return `这个文件夹的设置里关掉了「同名文件夹作为子页面」，${page} 不能放子页面`;
    case "format": return `只有 Gallery 文档和 Markdown 能放子页面，${page} 不是`;
    case "ambiguous": return `这里有两个叫「${stem}」的页面（${name}），认不出子页面是谁的：先给其中一个改名`;
    case "attachments": return `「${stem}」是放图片的文件夹，不能当 ${page} 的子页面的文件夹`;
    case "occupied": return `这里已经有叫「${name ?? stem}」的文件了，放不了 ${page} 的子页面的文件夹`;
    case "link": return `「${name ?? stem}」是一个链接（快捷方式），不能当子页面的文件夹`;
    case "project": return `「${name ?? stem}」文件夹是一个项目（里面有 .git 这类版本库），不能当子页面的文件夹`;
    case "long": return "路径太长（Windows 最多 260 个字符），别的程序可能打不开：换个短点的名字，或少放几层";
    case "name": {
      if (why === "passed") return `侧栏不列出叫「${stem}」的文件夹（构建输出、依赖一类的文件夹，写在 .gitignore 里，或者文件夹设置排除了它），${page} 的子页面不能放在那里`;
      if (why === "dot") return `「${stem}」以点开头，Gallery 不列出这样的文件夹，${page} 的子页面不能放在那里`;
      if (why === "end") return `文件夹的名字不能以点或空格结尾（「${stem}」），${page} 的子页面不能放在那里`;
      if (why === "reserved") return `「${stem}」是系统保留的名字，不能当文件夹的名字，${page} 的子页面不能放在那里`;
      if (why === "long") return `「${stem}」太长了，不能当文件夹的名字，${page} 的子页面不能放在那里`;
      if (why === "assets") return `「${stem}」是放图片的文件夹，不能当子页面的文件夹`;
      return `「${stem}」不能当文件夹的名字，${page} 的子页面不能放在那里`;
    }
    default: return `「${name ?? stem}」文件夹不能当子页面的文件夹（它是旧版 Gallery 的文档或工作区，或者读不出来）`;
  }
}

/**
 * Whether the column of folder `root` (its settings `settings`; null: a file opened by itself, no column) passes over a path of it,
 * the .gitignore files of the folders on the way to `dir` (posix) read: (relative, directory) => boolean. None for no column.
 */
async function passedAlong(root, settings, dir) {
  if (!settings) return () => false;
  const rules = rulesOf(root, settings);
  const parts = dir ? dir.split("/") : [];
  for (let at = 0; at <= parts.length; at++) {
    const names = await fs.readdir(absolute(root, parts.slice(0, at).join("/"))).catch(() => []);
    await rules.load(parts.slice(0, at).join("/"), names);
  }
  return (relative, directory) => Boolean(rules.check(relative, directory));
}

/** What of the folder at `target` (absolute) tells whether it may be a page's subpages' folder (folderFactsRefusal's facts), or null for none there. */
export async function folderFactsAt(target) {
  const stat = await fs.lstat(target).catch(() => null);
  if (!stat) return null;
  if (stat.isSymbolicLink()) return { link: true, names: [] };
  if (!stat.isDirectory()) return null;
  const entries = await fs.readdir(target, { withFileTypes: true }).catch(() => null);
  if (!entries) return { link: false, names: [], unread: true };
  const legacy = Boolean(await legacySourceIn(target, entries.filter((entry) => entry.isFile()).map((entry) => entry.name)).catch(() => null));
  return { link: false, names: entries.map((entry) => entry.name), legacy };
}

// The attachments' folder (posix, of the root) of a page of level `dir` (the folder's settings, an Obsidian vault's), as the
// runtime's withSubpages reads it; none for no column.
async function attachmentsOf(root, settings, dir) {
  if (!settings) return [];
  const { app } = await readObsidianApp(root).catch(() => ({ app: null }));
  const place = attachmentPlace({ docPath: dir ? `${dir}/-.md` : "-.md", settings, app });
  return place ? [place.dir] : [];
}

/**
 * The subpages' folder of page `page` (posix, of `root`) of format `format` ("gallery-html", "markdown"), as the disk holds it now
 * (document-lifecycle pageFolder's rule, read of the files): { ok: true, dir (posix: as the disk spells it where it is there, else
 * the page's stem beside it), name, stem, there } or { ok: false, reason, why?, stem?, name? } (pageFolder's reasons: off, format,
 * name, ambiguous, attachments, occupied, link, unread, legacy, project, workspace). `settings`: the folder's (folderSettings: its
 * `subpages`, `hidden`, rules); null for a file opened by itself (no column: no rule of one, its twins by the disk alone).
 */
export async function subpageFolder({ root, page, format, settings = null, platform = process.platform }) {
  if (settings?.subpages === false) return { ok: false, reason: "off" };
  const stem = isPageFormat(format) ? pageStem(nameOf(page), format) : null;
  if (stem === null) return { ok: false, reason: "format" };
  const dir = parentOf(page);
  const passed = await passedAlong(root, settings, dir);
  const why = folderNameRefusal(stem, { dir, passed: (relative) => passed(relative, true) });
  if (why) return { ok: false, reason: "name", why, stem };
  const key = (name) => subpageKey(name, platform);
  const names = await fs.readdir(absolute(root, dir)).catch(() => []);
  // Another page of its stem beside it (a .md and an .html that is a Gallery document, a .md and a .markdown), of a format the column shows.
  const hidden = new Set(settings?.hidden ?? []);
  for (const name of names) {
    if (key(name) === key(nameOf(page))) continue;
    const guess = /\.html?$/i.test(name) ? "gallery-html" : "markdown";
    const own = pageStem(name, guess);
    if (own === null || key(own) !== key(stem)) continue;
    const twin = await formatOfFile(absolute(root, joinPath(dir, name)));
    if (isPageFormat(twin) && !hidden.has(twin)) return { ok: false, reason: "ambiguous", stem, name: `${nameOf(page)}、${name}` };
  }
  if ((await attachmentsOf(root, settings, dir)).some((each) => key(each) === key(joinPath(dir, stem)))) return { ok: false, reason: "attachments", stem };
  const real = names.find((name) => key(name) === key(stem));
  if (real === undefined) return { ok: true, dir: joinPath(dir, stem), name: stem, stem, there: false };
  const folder = joinPath(dir, real);
  const stat = await fs.lstat(absolute(root, folder)).catch(() => null);
  if (stat && !stat.isDirectory() && !stat.isSymbolicLink()) return { ok: false, reason: "occupied", stem, name: real };
  const refused = folderFactsRefusal(await folderFactsAt(absolute(root, folder)));
  if (refused && refused !== "missing") return { ok: false, reason: refused, stem, name: real };
  return { ok: true, dir: folder, name: real, stem, there: refused !== "missing" };
}

/**
 * The page whose subpages' folder folder `dir` (posix, of `root`; "" the root, never one) is, as the disk holds it now (subpageFolder's
 * rule: the one page beside it of its name), or null: its path. What gallery new says of a file it makes in a page's folder there already.
 */
export async function pageOfFolder({ root, dir, settings = null, platform = process.platform }) {
  if (!dir) return null;
  const key = (name) => subpageKey(name, platform);
  const above = parentOf(dir);
  for (const name of await fs.readdir(absolute(root, above)).catch(() => [])) {
    const own = pageStem(name, /\.html?$/i.test(name) ? "gallery-html" : "markdown");
    if (own === null || key(own) !== key(nameOf(dir))) continue;
    const page = joinPath(above, name);
    const format = await formatOfFile(absolute(root, page));
    if (!isPageFormat(format)) continue;
    const found = await subpageFolder({ root, page, format, settings, platform });
    return found.ok && found.there && key(found.dir) === key(dir) ? page : null;
  }
  return null;
}

/**
 * The documents a column lists of folder `root` below `dir` (posix), by their formats as its listing tells them (an .html by its
 * first 8 KB: hintedFormats; the formats its settings hide left out): a Map relative -> format. At most `most` folders read.
 */
async function listedBelow(root, settings, dir, most = 200) {
  const { docs } = await scanFolder(root, { settings: settings ?? {}, dir, limit: most });
  const hidden = new Set(settings?.hidden ?? []);
  const shown = await hintedFormats(root, docs);
  return new Map([...shown].filter(([, format]) => !hidden.has(format)).map(([relative, format]) => [listedPath(relative, format), format]));
}

/**
 * The pairs of a column's documents `shown` (a Map: relative (listed: an old document by its folder) -> format, the column's whole
 * listing or a part of it) as its runtime pairs them in each level (pairLevel: the names, then the facts of each folder that may be
 * one): a Map of a folder's path -> its page's path. `settings`: the folder's; null for none (no column: none paired).
 */
export async function pairsOf(root, settings, shown, { platform = process.platform } = {}) {
  const pairs = new Map();
  if (!settings || settings.subpages === false) return pairs;
  const folders = foldersHolding([...shown.keys()]);
  const levels = new Map(); // a level's path -> { folders, documents }
  const levelOf = (dir) => levels.get(dir) ?? levels.set(dir, { folders: [], documents: [] }).get(dir);
  for (const folder of folders) levelOf(parentOf(folder)).folders.push({ name: nameOf(folder), path: folder });
  for (const [relative, format] of shown) levelOf(parentOf(relative)).documents.push({ id: relative, name: nameOf(relative), path: relative, format });
  for (const [dir, level] of levels) {
    if (!level.folders.length || !level.documents.some((doc) => isPageFormat(doc.format))) continue;
    const asked = { dir, folders: level.folders, documents: level.documents, platform, attachments: await attachmentsOf(root, settings, dir) };
    const facts = new Map();
    for (const { folder } of pairLevel(asked)) facts.set(folder.path, await folderFactsAt(absolute(root, folder.path)));
    for (const { doc, folder } of pairLevel({ ...asked, facts: (relative) => facts.get(relative) ?? null })) pairs.set(folder.path, doc.path);
  }
  return pairs;
}

/** gallery list --json's `parent` of each of `shown`'s documents (a Map relative -> format): a Map relative -> its page's path, for those in a page's subpages' folder. */
export async function parentsOf(root, settings, shown, options) {
  const pairs = await pairsOf(root, settings, shown, options);
  const parents = new Map();
  for (const relative of shown.keys()) {
    const page = pairs.get(parentOf(relative));
    if (page) parents.set(relative, page);
  }
  return parents;
}

/**
 * The subpages of page `page` (posix, of `root`; `format` its format) of a column (`settings` its folder's; none for a file opened
 * by itself: no subpages): null where it has no subpages' folder there, else { dir (posix), file (absolute: the folder), pages:
 * [{ path, file, format, kids? (how many documents its own subpages' folder holds) }], folders: [{ path, file, count }] (the folders
 * there the column lists that are no page's), more (the folders below it not read: their documents not counted) }: what that
 * folder's level lists, its folders first, by name (no file read whole: an .html's kind by its first 8 KB, as the column).
 */
export async function subpagesOf({ root, page, format, settings = null, platform = process.platform }) {
  if (!settings) return null;
  const found = await subpageFolder({ root, page, format, settings, platform });
  if (!found.ok || !found.there) return null;
  const shown = await listedBelow(root, settings, found.dir);
  const inside = new Map([...shown].filter(([relative]) => relative.startsWith(`${found.dir}/`)));
  const pairs = await pairsOf(root, settings, inside, { platform });
  const pageOf = new Map([...pairs].map(([folder, doc]) => [doc, folder]));
  const counts = new Map();
  for (const relative of inside.keys()) {
    for (let at = parentOf(relative); at.length > found.dir.length; at = parentOf(at)) counts.set(at, (counts.get(at) ?? 0) + 1);
  }
  const byName = (a, b) => nameOf(a.path).localeCompare(nameOf(b.path), "zh-CN", { numeric: true });
  const folders = [...foldersHolding([...inside.keys()])].filter((folder) => parentOf(folder) === found.dir && !pairs.has(folder) && nameOf(folder).toLowerCase() !== "assets")
    .map((folder) => ({ path: folder, file: absolute(root, folder), count: counts.get(folder) ?? 0 })).sort(byName);
  const pages = [...inside].filter(([relative]) => parentOf(relative) === found.dir)
    .map(([relative, kind]) => ({ path: relative, file: absolute(root, relative), format: kind, ...(pageOf.has(relative) ? { kids: counts.get(pageOf.get(relative)) ?? 0 } : {}) })).sort(byName);
  return { dir: found.dir, file: absolute(root, found.dir), pages, folders };
}

/** The line gallery read ends with for a page's subpages (subpagesOf's): 子页面（方案/）：调研.md、预算.csv、会议/（2 篇）…; null for none. At most `most` names. */
export function subpagesLine(found, most = 20) {
  if (!found) return null;
  const names = [...found.folders.map((each) => `${nameOf(each.path)}/`), ...found.pages.map((each) => `${nameOf(each.path)}${each.kids ? `（有 ${each.kids} 篇子页面）` : ""}`)];
  if (!names.length) return `子页面（${nameOf(found.dir)}/）：这个文件夹里还没有侧栏列出的文件`;
  const shown = names.slice(0, most).join("、");
  return `子页面（${nameOf(found.dir)}/，在 ${found.file}）：${shown}${names.length > most ? ` 等 ${names.length} 个` : ""}`;
}

/** gallery read --json's `subpages` (subpagesOf's): [{ path, file, format, subpages? }] the documents, then [{ path, file, folder: true, count }] the folders; [] for none. */
export const subpagesJson = (found) => (found ? [
  ...found.folders.map(({ path: relative, file, count }) => ({ path: relative, file, folder: true, count })),
  ...found.pages.map(({ path: relative, file, format, kids }) => ({ path: relative, file, format, ...(kids !== undefined ? { subpages: kids } : {}) })),
] : []);
