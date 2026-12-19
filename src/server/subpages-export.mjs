import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { refusal, said } from "../shared/i18n/index.mjs";
import { FORMATS } from "../transfer/export.mjs";
import { safeName, uniqueName } from "../transfer/names.mjs";
import { createZip, entryNameSafe } from "../transfer/zip.mjs";
import { previewOf } from "../shared/format-rows.mjs";
import { secretName } from "./folder-names.mjs";
import { wikiPictureNames } from "../transfer/convert/wiki-pictures.mjs";
import { relinkMarkdown } from "./folder-relink.mjs";
import { exportGalleryFile, exportGalleryTree } from "./gallery-export.mjs";

// 导出 with 包含子页面 (docs/folders.md "Subpages", "Exporting with subpages"; 4.14 of the subpages' plan of 2026-12-17): a page
// with what its subpages' folder holds, as one zip laid out as the disk has them, from the page's own folder: 方案.html,
// 方案/调研.html, 方案/调研/访谈.md… Each document of the folder the column lists there (its formats shown, an old Gallery document
// not: it is a folder of its own that only a migration reads) goes in:
//   a Gallery document   exported as the page is, in the format asked (its offline file, its PDF, its Markdown, its Word file),
//                        named as its file with that format's extension (`方案/调研.html` → `方案/调研.md` as Markdown);
//   a Markdown file      as Word, a Word file of it as 导出为 Word makes one (./folder-rich.mjs; one shown as its raw text, too
//                        costly to read, as it is); in any other format the file as it is (it is itself the file a reader opens),
//                        with the pictures it shows: one in the zip's folder at the place it has there, any other in the `assets/`
//                        beside it, its address in the copy written for it, as is each link to a page of the zip whose file the
//                        zip names otherwise (a Gallery document's .md, .pdf, .docx); every other word of it as written;
//   any other document   as it is (a CSV, a plain page, a JSONL…);
//   a picture, a PDF,    as it is (src/shared/format-rows.mjs PREVIEWS: no record of the store's, found by a walk of the folder
//   a sound, a video     that follows no link: previewsIn), by the column's rules (passedOver: a dotted folder, node_modules, what the
//                        folder's settings or .gitignore leave out, an old Gallery document's or a workspace's folder; an attachments'
//                        assets/ none: a page's attachments come with the page, a Markdown file's pictures as it shows them, above),
//                        none of a secret's name; with 文件和图片除外 (`content` "no_files") none of them, nor a Markdown file's pictures
//                        (its addresses as written).
// A file Gallery neither lists nor looks at (a .zip, a .docx, a code file) is not put in.
// The links of a page to a page of the zip its relative path there, in an offline file and in Markdown (a PDF and a Word file have no
// place to be relative to: their words); a link to anything else as an export of one page writes it (./gallery-export.mjs). What is
// read is read by the column's rules alone: a document of the store (none the column passes over: a dotted folder, node_modules,
// what the folder's settings or .gitignore leave out), a picture by its path in the folder; each file by its real path inside the
// folder's root (a link out of it, or to a folder, is none), a regular file, and no larger than FILE_MOST, a Markdown file's
// picture only one its page shows (its picture rule: none in a secret's folder, .ssh, .env…, nor of Gallery's data), at the place its
// real path has in the folder (never the path as written: a Windows path's backslashes, its ".."s); the files put in as they are,
// MOST_BYTES at most in all, MOST_DOCUMENTS documents and MOST_FILES pictures, PDFs, sounds and videos at most: past one, the export is
// refused (said), nothing made. The page itself is exported as it is shown (a Gallery document, a Markdown file's Word file) whether the
// column lists it or not (one opened by its path), and a document of the zip its export cannot read (past what one is read to, no
// UTF-8) refuses it (422 "unreadable", the page named), never put in as its raw source; every name of the zip is a plain path of it
// (entryNameSafe), checked last. Nothing runs: a file put in as it is is its bytes, and a Gallery document's offline file is held to
// what every export is.

/** The most documents an export with subpages holds (the page too). */
export const MOST_DOCUMENTS = 300;
/** The most bytes a file put in as it is may have. */
export const FILE_MOST = 64 * 1024 * 1024;
/** The most bytes of all the files put in as they are (the zip is made in memory). */
export const MOST_BYTES = 256 * 1024 * 1024;
/** The most pictures, PDFs, sounds and videos an export with subpages puts in as they are. */
export const MOST_FILES = 3000;
/** The most names the walk for them reads (folders and files together). */
export const WALK_MOST = 50_000;

const PICTURE = /\.(?:png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);
const stemOf = (name) => (name.lastIndexOf(".") > 0 ? name.slice(0, name.lastIndexOf(".")) : name);
const MB = (bytes) => `${Math.ceil(bytes / 1024 / 1024)} MB`;
// A link's #fragment as written, decoded (a block's id, a heading's anchor), or null.
const fragmentOf = (href) => {
  const at = String(href).indexOf("#");
  if (at < 0 || at === href.length - 1) return null;
  try {
    return decodeURIComponent(href.slice(at + 1));
  } catch {
    return href.slice(at + 1);
  }
};

/**
 * The export with subpages of the folder runtime whose parts `host` gives: { root (the folder's root), store, nameKey(name),
 * pageFolder(docId) (the lifecycle's: { ok, there, dir }), listed(docId) (the format the column shows it as, or null where it
 * lists none of it), isLegacy(docId), shownAs(docId) (the format it is shown as, listed or not: an .html looked at first), passedOver(relative, folder)
 * (whether the column passes over path `relative`, posix, a folder's or a file's: its rules, an old Gallery document's or a workspace's
 * folder), galleryPage(docId) -> { place, info, look, chips, workspace, targets: Map(linkKey -> file id
 * the link leads to in the folder, or null) } or null, markdownWord(docId, { files }) -> { data } (a refusal's reason "costly" or
 * "encoding" for one read as its raw text), dialect() (the folder's linking: wikilinks, obsidian…), wikiPicture(docId, name) and
 * pictureAt(docId, relative) -> the real path of the picture a Markdown file's page shows by that name or at that path (its own
 * rules: a secret's folder, Gallery's own data, a link out of the root none) or null, titleOf(docId) }. Returns { exportTree(docId, options, { directory, pictures, readings }) }: { name, type,
 * data } (a zip), or null for a page with no subpages there (its export is the page alone: the caller's); a refusal (`reason`
 * "many", "large", "unreadable", "missing"; "check" as an export's; a Markdown page's Word file's "costly", "encoding") otherwise.
 */
export function subpagesExport(host) {
  async function exportTree(docId, options, { directory, pictures = null, readings = null } = {}) {
    const { format } = options;
    const ext = FORMATS[format];
    const files = (options.content ?? "everything") === "everything";
    const top = host.store.recordOf(docId);
    if (!top || top.gone) throw refusal("找不到这份文档", { reason: "missing" });
    // A single Markdown page uses the same resolver for its images, even without subpages.
    const note = top.format === "markdown" && format !== "docx";
    const found = note && options.subpages !== true ? null : await host.pageFolder(docId);
    const tree = found?.ok && found.there;
    if (!tree && !note) return null;
    const base = parentOf(top.path); // the zip's top: the page's own folder
    const inZip = (relative) => (base ? relative.slice(base.length + 1) : relative);
    const folderKey = tree ? `${host.nameKey(found.dir)}/` : null;
    const inside = !tree ? [] : host.store.list().filter((doc) => !doc.gone && host.nameKey(doc.path).startsWith(folderKey)).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const docs = [];
    for (const doc of inside) {
      if (host.isLegacy(doc.id)) continue;
      const shown = await host.listed(doc.id);
      if (shown) docs.push({ ...doc, shown });
    }
    if (!docs.length && !note) return null;
    const many = (count, most) => refusal(said("「{0}」的子页面太多（{1} 个文件，最多 {2} 个）：不包含子页面，或者分几次导出", host.titleOf(docId), count, most), { reason: "many" });
    if (docs.length + 1 > MOST_DOCUMENTS) throw many(docs.length, MOST_DOCUMENTS - 1);
    // A Markdown root keeps its own source for .md, the Word reader for .docx, and
    // the rendered page for PDF and HTML. The existing rules for child files stay intact.
    const topShown = await host.shownAs(docId);
    const topKind = topShown === "gallery-html" ? "page"
      : topShown !== "markdown" ? null : format === "docx" ? "word" : format === "markdown" ? "markdown" : "page";
    if (!topKind) throw refusal("找不到这份文档", { reason: "missing" });
    // The pictures, PDFs, sounds and videos of the folder (no record of the store's), but with 文件和图片除外.
    const previews = files && docs.length ? await previewsIn(found.dir, (count, most) => many(count, most)) : [];

    const realRoot = await fs.realpath(host.root);
    // A real path's place in the folder (posix, from its real root), or null for one out of it.
    const placeOf = (real) => {
      const relative = real ? path.relative(realRoot, real) : "";
      if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
      return relative.split(path.sep).join("/");
    };
    // The file at `relative` of the folder, read by its real path inside the root, a regular file of FILE_MOST bytes at most: its
    // bytes counted into the zip's (MOST_BYTES), or null where it is none (gone, a folder, out of the root by a link).
    let bytes = 0;
    const readFile = async (relative) => readReal(await fs.realpath(path.join(host.root, ...relative.split("/"))).catch(() => null), relative);
    const readReal = async (real, relative) => {
      if (!real || (real !== realRoot && !real.startsWith(`${realRoot}${path.sep}`))) return null;
      const stat = await fs.stat(real).catch(() => null);
      if (!stat?.isFile()) return null;
      if (stat.size > FILE_MOST) throw refusal(said("「{0}」太大（{1}），压缩包里一个文件最多 {2}：把它移出子页面的文件夹，或者不包含子页面", nameOf(relative), MB(stat.size), MB(FILE_MOST)), { reason: "large" });
      bytes += stat.size;
      if (bytes > MOST_BYTES) throw refusal(said("子页面里的文件一共超过 {0}：不包含子页面，或者分几次导出", MB(MOST_BYTES)), { reason: "large" });
      return fs.readFile(real);
    };

    // What each document is in the zip: a page exported, a Word file of a Markdown file, or a file as it is; the names, each
    // folder's taken as the zip compares them (any case).
    const taken = new Map();
    const takenIn = (dir) => taken.get(dir) ?? taken.set(dir, new Set()).get(dir);
    const claim = (name) => joinPath(parentOf(name), uniqueName(nameOf(name), takenIn(parentOf(name))));
    const entries = [{ ...top, top: true, shown: topShown, kind: topKind }, ...docs.map((doc) => ({
      ...doc,
      kind: doc.shown === "gallery-html" ? "page" : doc.shown === "markdown" ? (format === "docx" ? "word" : "markdown") : "copy",
    }))];
    // Each Gallery document as its export reads it; one that cannot be read so (past what a document is read to, no UTF-8, gone)
    // refuses the export, named: never its raw source in the zip (its comments for the Agent, its links of this computer's).
    const galleries = new Map();
    for (const entry of entries.filter((each) => each.kind === "page")) {
      const page = await host.galleryPage(entry.id);
      if (page) galleries.set(entry.id, page);
      else if (entry.top) throw refusal("找不到这份文档", { reason: "missing" });
      else throw refusal(said("「{0}」读不出来（太大、不是 UTF-8，或者现在读不了），没有生成文件：把它移出子页面的文件夹，或者不包含子页面", host.titleOf(entry.id) || nameOf(entry.path)), { reason: "unreadable" });
    }
    // A Markdown subpage Word cannot read (shown as its raw text, no UTF-8): as it is (the reader's own file); the page's own refuses
    // the export, as its 导出为 Word does.
    const words = new Map();
    for (const entry of entries.filter((each) => each.kind === "word")) {
      try {
        words.set(entry.id, (await host.markdownWord(entry.id, { files })).data);
      } catch (error) {
        if (entry.top || (error?.reason !== "costly" && error?.reason !== "encoding")) throw error;
        entry.kind = "copy";
      }
    }
    // The files as they are first, at their places (the disk's names), then the pages and Word files by their files' stems.
    for (const entry of entries) if (entry.kind === "copy" || entry.kind === "markdown") entry.file = claim(inZip(entry.path));
    const placed = new Map(); // a picture's (a preview's) path in the folder -> its path in the zip
    for (const relative of previews) placed.set(host.nameKey(relative), claim(inZip(relative)));
    for (const entry of entries) if (entry.kind === "page") entry.file = entry.top ? claim(`${stemOf(nameOf(top.path))}.${ext}`) : claim(`${stemOf(inZip(entry.path))}.${ext}`);
    for (const entry of entries) if (entry.kind === "word") entry.file = claim(`${stemOf(inZip(entry.path))}.docx`);
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const byPath = new Map(entries.map((entry) => [host.nameKey(entry.path), entry]));

    const extras = [];
    // The files as they are.
    for (const entry of entries.filter((each) => each.kind === "copy")) {
      const data = await readFile(entry.path);
      if (data) extras.push({ name: entry.file, data });
    }
    for (const entry of entries.filter((each) => each.kind === "word")) extras.push({ name: entry.file, data: words.get(entry.id) });
    // The pictures, PDFs, sounds and videos as they are.
    for (const relative of previews) {
      const data = await readFile(relative);
      if (data) extras.push({ name: placed.get(host.nameKey(relative)), data });
    }
    // A Markdown file as it is, with the pictures it shows (above).
    const dialect = host.dialect() ?? {};
    const docsBefore = host.store.list();
    const inBase = (relative) => !base || host.nameKey(relative).startsWith(`${host.nameKey(base)}/`);
    for (const entry of entries.filter((each) => each.kind === "markdown")) {
      const data = await readFile(entry.path);
      if (!data && entry.top) throw refusal("找不到这份文档", { reason: "missing" });
      if (!data) continue;
      let text;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(data);
      } catch {
        extras.push({ name: entry.file, data }); // not UTF-8: as it is, nothing of it read
        continue;
      }
      // An embed of a picture by its name (![[图.png]]) as the vault finds it: its path in the folder.
      const bare = new Map();
      for (const name of dialect.wikilinks ? wikiPictureNames(text) : []) {
        const real = await host.wikiPicture(entry.id, name).catch(() => null);
        const relative = real ? [host.root, realRoot].map((each) => path.relative(each, real)).find((each) => each && !each.startsWith("..") && !path.isAbsolute(each)) : null;
        if (relative) bare.set(name, relative.split(path.sep).join("/"));
      }
      const named = bare.size ? (name) => bare.get(name) ?? null : null;
      const exists = (relative) => existsSync(path.join(host.root, ...relative.split("/")));
      const options = { from: entry.path, dialect, docsBefore, exists, named, html: true };
      // What it names (each target once), then where each goes in the zip: a page of the zip at its file there, a picture of the
      // folder at its place there or in the assets/ beside it.
      const targets = new Set();
      relinkMarkdown(text, { ...options, moved: (target) => { targets.add(target); return null; } });
      const moves = new Map();
      for (const target of targets) {
        const doc = byPath.get(host.nameKey(target));
        if (doc) {
          if (host.nameKey(doc.file) !== host.nameKey(inZip(doc.path))) moves.set(target, joinPath(base, doc.file));
          continue;
        }
        // 文件和图片除外: no picture, its address as written.
        if (!files || !PICTURE.test(target)) continue;
        // Only what its page shows (the page's picture rule), read by its real path as every file here, and placed by that path
        // (a path written with backslashes, "..\..\x.png", is read so on Windows: its place is the file's, never the words).
        const real = await host.pictureAt(entry.id, target);
        const relative = placeOf(real);
        if (!relative) continue;
        if (!placed.has(host.nameKey(relative))) {
          const picture = await readReal(real, relative);
          if (!picture) continue;
          const at = inBase(relative) ? claim(inZip(relative)) : claim(joinPath(parentOf(entry.file), `assets/${nameOf(relative)}`));
          placed.set(host.nameKey(relative), at);
          extras.push({ name: at, data: picture });
        }
        const at = placed.get(host.nameKey(relative));
        if (host.nameKey(joinPath(base, at)) !== host.nameKey(target)) moves.set(target, joinPath(base, at));
      }
      const written = moves.size ? relinkMarkdown(text, { ...options, moved: (target) => moves.get(target) ?? null }).text : text;
      extras.push({ name: entry.file, data: written === text ? data : Buffer.from(written, "utf8") });
    }

    // The Gallery documents, exported as one is, their links to the pages of the zip their paths there.
    const pages = [];
    for (const entry of entries.filter((each) => each.kind === "page")) {
      const page = galleries.get(entry.id);
      const linkTo = (link) => {
        const id = page.targets.get(linkKey(link));
        const to = id ? byId.get(id) : null;
        if (!to?.file) return null;
        // A fragment kept where the file it leads to has the place: an offline file's block, a Markdown file's heading.
        const fragment = format === "html" || to.kind === "markdown" ? fragmentOf(link.href) : null;
        return { file: to.file, fragment };
      };
      pages.push({ ...page, file: entry.file, linkTo });
    }
    const zipName = `${safeName(host.titleOf(docId))}.zip`;
    // The page first (a Markdown page's own Word file is among the extras), then the zip in the order the folder has.
    const own = byId.get(docId).file;
    for (const extra of extras) if (extra.name === own) extra.first = true;
    extras.sort((a, b) => Number(Boolean(b.first)) - Number(Boolean(a.first)));
    // Last, every name of the zip a plain path of it (no backslash, no "." or ".." part, none from a root): an extractor writes each where it says.
    for (const name of [...extras.map((each) => each.name), ...pages.map((each) => each.file)]) if (!entryNameSafe(name)) throw new Error(`not a zip entry's name: ${JSON.stringify(name)}`);
    if (note && !docs.length) {
      if (pages.length) return exportGalleryFile({ ...pages[0], options, directory, pictures, readings });
      if (extras.length === 1) return { name: own, type: "text/markdown; charset=utf-8", data: extras[0].data };
    }
    if (!pages.length) return { name: zipName, type: "application/zip", data: createZip(extras) };
    return exportGalleryTree({ pages, extras, taken: extras.map((each) => each.name), zipName, options, directory, pictures, readings });
  }
  // The pictures, PDFs, sounds and videos (previewOf) of folder `dir` (posix, of the root) and of its folders, by the column's rules:
  // a link followed nowhere, a folder the column passes over (host.passedOver) or an attachments' assets/ not entered, a file the
  // column passes over or of a secret's name not taken; their paths sorted. Past MOST_FILES of them or WALK_MOST names read, `many`'s
  // refusal.
  async function previewsIn(dir, many) {
    const found = [];
    const queue = [dir];
    let read = 0;
    for (let next = 0; next < queue.length; next++) {
      const level = queue[next];
      let handle;
      try {
        handle = await fs.opendir(path.join(host.root, ...level.split("/")), { bufferSize: 256 });
      } catch {
        continue; // gone, or one the system keeps from its user: nothing of it
      }
      // Its iterator closes the handle when the loop ends or throws.
      for await (const entry of handle) {
        if (++read > WALK_MOST) throw many(read, WALK_MOST);
        const at = `${level}/${entry.name}`;
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (entry.name.toLowerCase() !== "assets" && !(await host.passedOver(at, true))) queue.push(at);
        } else if (entry.isFile() && previewOf(entry.name) && !secretName(entry.name) && !(await host.passedOver(at, false))) {
          found.push(at);
          if (found.length > MOST_FILES) throw many(found.length, MOST_FILES);
        }
      }
    }
    return found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }
  return { exportTree };
}

/** What a page's link is known by in its `targets` (the runtime's): its href as the browser reads it and its page block's target. */
export const linkKey = (link) => `${link.href}\u0000${link.target ?? ""}`;
