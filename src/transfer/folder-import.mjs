import { constants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse as parseHtml } from "parse5";
import { newNativeId } from "../core/ids.mjs";
import { headSplices, lookValue, withSplices } from "../formats/gallery-html/index.mjs";
import { withNeededKitTags } from "../render/assets.mjs";
import { starterPage } from "../render/reports.mjs";
import { stemOfTitle } from "../server/folder-attachments.mjs";
import { rulesOf, skippedName } from "../server/folder-scan.mjs";
import { ownLookFor } from "../shared/document-look.mjs";
import { IMPORTED_FROM, UNTITLED_FILE, fileLanguage, fileWords, htmlLang, pageLangOf } from "../shared/file-language.mjs";
import { folderSettings } from "../shared/folders.mjs";
import { said } from "../shared/i18n/index.mjs";
import { folderNameRefusal } from "../shared/subpages.mjs";
import { escapeText } from "../shared/escape.mjs";
import { IMPORT_LIMIT, kindOf, setPathOf } from "../shared/import-types.mjs";
import { workspaceLook } from "../shared/workspace-look.mjs";
import { convertLimitOf } from "./convert/index.mjs";
import { runJob } from "./jobs.mjs";
import { awayReason } from "./disk-pictures.mjs";
import { takeUploads } from "./uploads.mjs";

// 导入 into a local folder (5a-E; docs/workbench.md "Import and export", docs/folders.md "Importing"): the files the import takes
// (Markdown, HTML, Word, PDF, EPUB, CSV, a zip, a Notion export: ./import.mjs, converted in the worker, ./jobs.mjs) made Gallery
// documents of the folder, each one .html (2a: the starter filled with the page as the old layout's import fills one, its head
// the format's: gallery:format, a new Native ID on it and on main, the description "导入自 <file>" or what an export of
// Gallery's carried, its author's look), its pictures and files beside it in assets/ (named by their content, as the import
// names them: one of that name there already the same bytes is used as it is, another's gets a name of its own and the
// document's references follow), named by its title (what a file name cannot hold taken out; " 2", " 3"… where the name is
// taken, as 新建 names one: freePage), never written over a file. A page's pages (a Notion export's tree, a zip's folders) go
// into a folder named as the page's file is, beside it, and so on down: its subpages (docs/folders.md "Subpages"), the page and
// that folder named together so that they always match (S6 of the plan of 2026-12-17; before, the file took the first free name of
// its own and the folder another: X.html beside "X 2/", and the new X.html paired with an X/ of the user's): a folder of its stem
// there takes the name too (同名文件夹也算被占, for a page with no pages as well: none pairs with a folder it has nothing to do
// with), and so does a name no listed folder may have, for a page with pages (folderNameRefusal: assets, a dot or a blank last, a
// name the system keeps; a folder by its name the column passes over, a page called Build, Target, Vendor…, ../server/folder-scan.mjs
// SKIPPED): Build.html and Build/ both taken, "Build 2.html" and "Build 2/". The folder made first, the page after it (the folder
// taken away again, empty, where the page could not be); a name of its folder no number cures (a pattern naming every one,
// `Build*/`), the page with no folder, its pages at its own level (as the migration's takePage leaves one). A title a device's name
// begins before a dot (Aux.总结) is named Aux_.总结 (stemOfTitle), a name both may have. Never a name a folder's column passes over
// (5a-S): a file or folder a .gitignore or the folder's settings name (`*.tmp.html`, `草稿/`: the next name; a file's, none of
// PASSED_TRIES refused, 409 passed), where it would be listed by no column and heard by no watcher.
//
// Where it is written: a registered folder's runtime (../server/folder-runtime.mjs /__gallery/folder/import: the folder's side,
// the lifecycle's way of making a file, in the DocumentService's hold of the folder's tree, each file through the store's fence,
// its record made at once, the runtime told what came: side.hooks.came) — the workbench's 导入 and gallery import while a server
// runs; or a folder on the disk with no runtime (gallery import with no server, or into a folder not added: written as a
// person would, each new file never over one there, the server finding them as it reads the folder).

/** The description of a page that is no export of Gallery's: "导入自 <file>" in `language` (the UI's) or the file language's. */
export const importedFrom = (from, language) => {
  const template = typeof from === "string" && from.includes("{0}") && from.length <= 60 ? from : fileWords(IMPORTED_FROM, language === "zh" || language === "en" ? language : undefined);
  return (name) => template.replace("{0}", () => name);
};

// One Markdown file (and nothing of the other kinds a page is made of: an upload set holding a second page, a zip, a Word file, takes
// the old import's way, whose pages find each other) is made a page on the Markdown page's own view (./convert/markdown-import.mjs,
// in the conversion worker, the time a conversion of it is given: convertLimitOf), the other files chosen with it its pictures;
// past that time (or the worker's heap) the import's old reading of it (import.mjs importMarkdown, markdownPage: the page it
// makes names what it could not bring), held to the same time. `old`: the old reading's, a function; `run`: the worker's job (runJob;
// a test's own); `scratch`: where a picture of the disk beside a file of the disk is copied as it is read (../disk-pictures.mjs).
async function markdownPages({ file, name, pictures, given = null, lang, old, run, scratch = null }) {
  const { size } = await fs.stat(file);
  const limit = convertLimitOf(size);
  let page;
  try {
    page = await run("markdownImport", { file, name, pictures, lang, ...(pictures ? {} : { scratch, given }) }, { limit });
  } catch (error) {
    if (!error?.limit) throw error;
    return old(limit);
  }
  const { used = [], ...rest } = page;
  // The files chosen with it that no picture of it names are not imported (as the old import left them out): each by its path in
  // the folder it came in (setPathOf: two of one name in two folders are two files), a file chosen alone by its name.
  const skipped = (pictures ?? []).filter((each) => !used.includes(setPathOf(each.name))).map((each) => each.name);
  return { pages: [{ ...rest, from: name, children: [] }], skipped };
}

// The kinds of file a page is made of (import.mjs TEXT_KINDS, and a zip's): a set of uploads with one Markdown file among them and
// none of the others is one Markdown file's import.
const PAGE_KINDS = new Set(["markdown", "html", "csv", "docx", "pdf", "epub", "zip"]);

/**
 * What the import made of the files: { pages, skipped }. `uploads`: the ids of files uploaded (../transfer/uploads.mjs takeUploads:
 * null when one is gone); `file`: a file of the disk (gallery import, the desktop app's 导入 by its path), `given` with it: the ids of
 * pictures uploaded with it (the desktop app's: dropped or chosen with it), found by their names where the disk gives none (out of its
 * folder, not there: convert/markdown-import.mjs withGiven, import.mjs diskContext), never said as not supported when unused (the
 * disk gave the picture, or none names it); `scratch`: where the conversion puts what the pages hold
 * until they are written; `lang`: the importing UI's page language (pageLangOf), for a Markdown file with Chinese in it. One
 * Markdown file (a file of the disk, or an upload with the pictures it links to chosen with it, none else a page) is made a
 * Gallery document as 转换为 › makes one (markdownPages); any other set, the old import's way (import.mjs importFiles).
 */
export async function convertForImport({ uploads = null, file = null, given = null, scratch, lang = null, run = runJob }) {
  // The files uploaded taken into `scratch` (gone with it, once the pages are written: the pictures are copied from them then).
  const heldOf = async (ids) => {
    const chosen = takeUploads(ids);
    if (!chosen) return null;
    const held = await fs.mkdtemp(path.join(scratch, "uploads-"));
    return Promise.all(chosen.map(async ({ file: kept, name }, index) => {
      const to = path.join(held, String(index));
      await fs.rename(kept, to).catch(async () => {
        await fs.copyFile(kept, to);
        await fs.rm(kept, { force: true }).catch(() => {});
      });
      return { file: to, name };
    }));
  };
  if (uploads) {
    const moved = await heldOf(uploads);
    if (!moved) return null;
    const pageNames = moved.filter((each) => PAGE_KINDS.has(kindOf(each.name)));
    if (pageNames.length === 1 && kindOf(pageNames[0].name) === "markdown") {
      const [one] = pageNames;
      return markdownPages({ file: one.file, name: one.name, pictures: moved.filter((each) => each !== one), lang, run, old: (limit) => run("import", { uploads: moved, scratch }, { limit }) });
    }
    return run("import", { uploads: moved, scratch });
  }
  const name = path.basename(file);
  const pictures = given?.length ? await heldOf(given) : null;
  if (given?.length && !pictures) return null;
  if (kindOf(name) === "markdown") {
    return markdownPages({
      file, name, pictures: null, given: pictures, lang, run, scratch,
      old: async (limit) => ({ pages: [{ ...(await run("markdownFile", { file, scratch, given: pictures }, { limit })), from: name, children: [] }], skipped: [] }),
    });
  }
  // An HTML file of the disk: its pictures found beside it, in its folder and the folders in it (import.mjs importMarkdown, held to
  // them by ./disk-pictures.mjs), else among those given with it; as an upload of its own it would find none.
  if (kindOf(name) === "html") return { pages: [{ ...(await run("htmlFile", { file, scratch, given: pictures })), from: name, children: [] }], skipped: [] };
  return run("import", { uploads: [{ file, name }], scratch });
}

/** A file of the disk gallery import may hand a server (an absolute path of a kind the import takes, a plain file, not too large), or why not. */
export async function importableFile(file) {
  if (typeof file !== "string" || !path.isAbsolute(file)) return "要导入的文件要给完整路径";
  if (!kindOf(path.basename(file))) return "这种文件不能导入";
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) return `没有这个文件：${file}`;
  if (stat.size > IMPORT_LIMIT) return "文件太大（最多 5GB）";
  return null;
}

/**
 * Page `page` (the import's: { title, icon, nodes, own, raws, lang, doc, from }) as a Gallery document's text: the starter filled
 * (`fill`: the worker's fillReport), the kit's tags it needs, its head the format's with a new Native ID. `describedAs(name)`: its
 * description when it is no export of Gallery's; `lang`: its page's language unless the file says one; `base`: the look every
 * document shows where it lands (appearance.json's: workspaceLook, lookOf's form).
 */
export async function galleryTextOf(page, { describedAs, lang = null, fill = (payload) => runJob("fill", payload), base = {} }) {
  // A Markdown file made a document already (./convert/markdown-import.mjs): its head and blocks as 转换为 › writes them, the
  // description the import's, its title the one given where it was given another.
  if (typeof page.text === "string") {
    const text = page.title === page.ownTitle ? page.text : retitled(page.text, page.title);
    return withSplices(text, headSplices(text, { description: describedAs(page.from ?? "") }));
  }
  const { html } = await starterPage("draft", page.title, "", { blank: true, lang: lang ?? htmlLang(fileLanguage()) });
  const filled = withNeededKitTags(await fill({ source: html, nodes: page.nodes, icon: page.icon, own: page.own, raws: page.raws, lang: page.lang }));
  const description = typeof page.doc?.description === "string" && page.doc.description.trim() ? page.doc.description.trim() : describedAs(page.from ?? "");
  // Its author's look: what an export of Gallery's showed (the look it carried, else its <html>'s: import.mjs docFields), each
  // choice of it that is not the one every document shows here written, a default too (ownLookFor, as the old layout's import kept
  // them in doc.json; lookValue's defaults, as 保存为文档版式 writes them: 5a-Z2), so that it shows as it did: one shown at the
  // default size where every document here is large is written size=default (left out, the large showed through).
  const look = page.doc?.look && typeof page.doc.look === "object" ? lookValue(ownLookFor(page.doc.look, base), { defaults: true }) : "";
  return withSplices(filled, headSplices(filled, { format: true, nativeId: newNativeId(), description, look, syncMain: true }));
}

// A converted Markdown document (./convert/markdown-import.mjs) under another title than its own (gallery import's, the workbench's
// 导入 given one): its <title> and its big title say it; where its own came from (data-md-title: the front matter's, the heading's,
// the file's name) it no longer says, so the mark goes with it.
function retitled(text, title) {
  const tree = parseHtml(text, { sourceCodeLocationInfo: true });
  const edits = [];
  const visit = (node) => {
    for (const child of node.childNodes ?? []) {
      if (!child.tagName) continue;
      const at = child.sourceCodeLocation;
      const classes = child.attrs?.find((each) => each.name === "class")?.value.split(/\s+/) ?? [];
      if (at?.endTag && ((child.tagName === "title" && !edits.some((each) => each.title)) || (child.tagName === "h1" && classes.includes("doc-title") && !edits.some((each) => each.big)))) {
        edits.push({ start: at.startTag.endOffset, end: at.endTag.startOffset, text: escapeText(title), ...(child.tagName === "title" ? { title: true } : { big: true }) });
        const mark = at.attrs?.["data-md-title"];
        if (mark) edits.push({ start: text[mark.startOffset - 1] === " " ? mark.startOffset - 1 : mark.startOffset, end: mark.endOffset, text: "" });
      } else visit(child);
    }
  };
  visit(tree);
  let out = text;
  for (const { start, end, text: put } of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, start) + put + out.slice(end);
  return out;
}

// A file's name as a title (its extension and a Notion export's id taken off), as the import names a page of no title.
const titleFromName = (name) => path.basename(String(name)).replace(/\.[^.]+$/, "").replace(/ [0-9a-f]{32}(_all)?$/i, "").trim();
const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);

// How many names in a row the column passes over (a .gitignore's pattern or the settings': `*.tmp.html`, `Build*/`) before an
// import gives up on one (409 passed: a pattern that names every one, `*.html`), as 新建 refuses one (document-lifecycle.mjs create).
const PASSED_TRIES = 20;
const passedError = (relative) => {
  const words = said("「{0}」不在侧栏列出的范围里（构建输出、依赖一类的文件夹，以点开头，写在 .gitignore 里，或者文件夹设置排除了它），Gallery 不在这里建文档", relative);
  return Object.assign(new Error(words.message), { status: 409, reason: "passed", said: words });
};
// The refusals of a folder's name (folderRefusalOf's) a number may cure: build → "build 2", assets → "assets 2", the attachments'
// place, a .gitignore's `草稿/`. None cures the others (a device's name, one too long, a dot or a blank last…: stemOfTitle gives none
// of them, but a number never would), nor a pattern naming every one (`草稿*/`).
const CURED_BY_NUMBER = new Set(["passed", "assets", "attachments"]);
// The name of a page of folder `dir` (posix) and of its pages' folder, together (docs/folders.md "Subpages"): the first of `stem`,
// `stem 2`, … whose .html is neither taken (`place.names`' keys: `taken(name)`) nor passed over, whose stem names nothing there
// where a folder of it could be a page's (同名文件夹也算被占), and, for a page with pages (`kids`), whose stem a folder may have
// (place.folderRefusal: a name the column lists no folder by, the attachments' place): { name, folder (its stem: the folder to make,
// null for none) }. A folder's name no number cures (CURED_BY_NUMBER; or PASSED_TRIES of them refused in a row): the page with no
// folder, its pages at its own level, as the migration's takePage leaves one (the review of S6: such a name ran out of tries, and the
// whole import failed 409 passed, the pages before it written). PASSED_TRIES names whose .html is passed over: passedError of the first.
function freePage(stem, { kids, taken, place, dir }) {
  let first = null;
  for (let count = 1, passes = 0, refusals = 0; ; count++) {
    const own = `${stem}${count > 1 ? ` ${count}` : ""}`;
    const name = `${own}.html`;
    if (taken(name)) continue;
    const refused = place.folderRefusal(dir, own);
    if (!refused && taken(own)) continue;
    if (place.passed(joinPath(dir, name), false)) {
      first ??= name;
      if (++passes >= PASSED_TRIES) throw passedError(joinPath(dir, first));
      continue;
    }
    if (kids && refused) {
      if (CURED_BY_NUMBER.has(refused) && ++refusals < PASSED_TRIES) continue;
      return freePage(stem, { kids: false, taken, place, dir });
    }
    return { name, folder: kids ? own : null };
  }
}
// Why a name given is no folder's, in words (givenFolder: folderRefusalOf's reasons, as ../cli/subpages-disk.mjs subpageRefusal words them).
const GIVEN_FOLDER = {
  passed: "侧栏不列出叫「{0}」的文件夹（构建输出、依赖一类的文件夹，写在 .gitignore 里，或者文件夹设置排除了它）",
  assets: "「{0}」是放图片的文件夹",
  attachments: "「{0}」是放图片的文件夹",
  dot: "「{0}」以点开头，Gallery 不列出这样的文件夹",
  end: "文件夹的名字不能以点或空格结尾（「{0}」）",
  reserved: "「{0}」是系统保留的名字，不能当文件夹的名字",
  long: "「{0}」太长了，不能当文件夹的名字",
  other: "「{0}」不能当文件夹的名字",
};
// The folder of page `given` (a file name the caller gave: gallery import --to <file.html>) for its pages: its stem, or why not
// (a 409 to throw: a folder or a file of that name there, or a name no listed folder may have).
function givenFolder(given, { taken, place, dir }) {
  const own = given.replace(/\.html?$/i, "");
  const refused = place.folderRefusal(dir, own);
  if (refused) return Object.assign(new Error(`${GIVEN_FOLDER[refused] ?? GIVEN_FOLDER.other}`.replaceAll("{0}", own) + `，${given} 的子页面放不进去：换个文件名`), { status: 409, reason: "name" });
  if (taken(own)) return Object.assign(new Error(`这里已经有「${own}」了：${given} 带着子页面，要放进旁边同名的文件夹，换个文件名`), { status: 409, reason: "taken" });
  return own;
}
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const sameBytes = async (a, b) => {
  const [one, two] = await Promise.all([fs.readFile(a).catch(() => null), fs.readFile(b).catch(() => null)]);
  return Boolean(one && two && one.equals(two));
};
const inside = (outer, inner) => {
  const fold = (value) => (process.platform === "win32" || process.platform === "darwin" ? value.toLowerCase() : value);
  const [a, b] = [fold(path.resolve(outer)), fold(path.resolve(inner))];
  return b === a || b.startsWith(a.endsWith(path.sep) ? a : a + path.sep);
};

/**
 * The pages written as Gallery documents by `place` (a folder's side, or a folder of the disk: below), the top ones in folder
 * `dir` ("" its root); `name`: the first top page's file name (gallery import --to <file.html>: refused, 409, when taken), the
 * others named by their titles. `describedAs`, `lang`, `fill`: galleryTextOf's. Resolves to { made: [{ id (a file id, or null with no
 * runtime), relative, name, title, depth, page }] in the order the pages come, top: the indexes of the top ones in `made` }.
 */
async function writePages(place, pages, { dir = "", name = null, describedAs, lang = null, fill }) {
  const made = [];
  const top = [];
  const untitled = fileWords(UNTITLED_FILE);
  const base = workspaceLook(place.root);
  async function one(page, dir, depth, given) {
    const text = await galleryTextOf(page, { describedAs, lang, fill, base });
    const stem = stemOfTitle(page.title) || stemOfTitle(titleFromName(page.from ?? "")) || untitled;
    const kids = Boolean(page.children?.length);
    let written = null;
    let folder = null;
    for (let attempt = 0; attempt < 5 && !written; attempt++) {
      const names = await place.names(dir);
      const taken = (each) => names.has(place.key(each));
      if (given && taken(given)) throw Object.assign(new Error(`${given} 已经有了，不会覆盖它`), { status: 409, reason: "taken" });
      if (given && place.passed(joinPath(dir, given), false)) throw passedError(joinPath(dir, given));
      let fileName = given;
      let own = null;
      if (given && kids) {
        own = givenFolder(given, { taken, place, dir });
        if (own instanceof Error) throw own;
      } else if (!given) ({ name: fileName, folder: own } = freePage(stem, { kids, taken, place, dir }));
      const relative = joinPath(dir, fileName);
      // Its pages' folder first, by the page's stem exactly (taken meanwhile: the next name, or a given name refused).
      const sub = own === null ? null : joinPath(dir, own);
      if (sub !== null && !(await place.makeDir(sub))) {
        if (given) throw Object.assign(new Error(`这里已经有「${own}」了：${given} 带着子页面，要放进旁边同名的文件夹，换个文件名`), { status: 409, reason: "taken" });
        continue;
      }
      const release = place.creating(relative);
      try {
        const { text: placed, copies } = await picturesFor(place, dir, text, page.files ?? []);
        if (!(await place.create(relative, placed))) {
          if (sub !== null) await place.unmakeDir(sub);
          if (given) throw Object.assign(new Error(`${given} 已经有了，不会覆盖它`), { status: 409, reason: "taken" });
          continue;
        }
        for (const copy of copies) await place.copy(copy.from, copy.to);
        written = { id: await place.add(relative), relative, name: fileName, title: page.title, depth, page };
        folder = sub;
        if (sub !== null) place.keepDir(sub);
      } catch (error) {
        if (sub !== null && !written) await place.unmakeDir(sub);
        throw error;
      } finally {
        release();
      }
    }
    if (!written) throw Object.assign(new Error("没能导入：这个文件夹里的名字一直被占用"), { status: 409, reason: "taken" });
    made.push(written);
    // Its pages in its folder; a page left with none (freePage: no name its folder may have), at its own level.
    if (kids) for (const child of page.children) await one(child, folder ?? dir, depth + 1, null);
    return made.indexOf(written);
  }
  for (const [index, page] of pages.entries()) top.push(await one(page, dir, 0, index === 0 ? name : null));
  return { made, top };
}

// Where the files of page `files` ([{ from, name }]) go beside a document in folder `dir`: assets/<name>, the same file there
// already used as it is, another's under a name of its own (<stem> 2.<ext>…) the text's references following. A name the page
// lists more than once with the same bytes (an export of Gallery's carries a picture once for each name it was referred to by,
// the import names each by its content: image-<hash>.png five times) is one file, written once, every reference to it (5a-Z:
// it was written once for each, " 2", " 3"… of the same bytes, the copies not made yet when the next was named). Resolves to
// { text, copies: [{ from, to (absolute) }] } (copied once the document is written).
async function picturesFor(place, dir, text, files) {
  if (!files.length) return { text, copies: [] };
  const assets = await place.assets(dir);
  const copies = [];
  const chosen = new Map(); // a name chosen here (lower case) -> the file it is copied from, or that is there already
  let out = text;
  for (const { from, name } of files) {
    if (typeof name !== "string" || name !== path.basename(name) || name.startsWith(".")) throw new Error(`no file of a document is called ${name}`);
    const extension = path.extname(name);
    const stem = name.slice(0, name.length - extension.length);
    let kept = name;
    for (let count = 2; ; count++) {
      const target = path.join(assets, kept);
      // Chosen here already: the same file when its bytes are (the one copy, or the one there, its references with it).
      const earlier = chosen.get(kept.toLowerCase());
      if (earlier !== undefined) {
        if (earlier === from || (await sameBytes(from, earlier))) break;
      } else {
        const there = await fs.lstat(target).catch(() => null);
        if (!there) break;
        if (there.isFile() && !there.isSymbolicLink() && (await sameBytes(from, target))) break;
      }
      kept = `${stem} ${count}${extension}`;
    }
    const known = chosen.has(kept.toLowerCase());
    if (!known) chosen.set(kept.toLowerCase(), from);
    if (kept !== name) out = out.replace(new RegExp(`(["'(=\\s]|&quot;)assets/${escapeRegExp(name)}(?=["')\\s?#]|&quot;)`, "g"), (_, lead) => `${lead}assets/${encodeURI(kept).replace(/'/g, "%27")}`);
    const to = path.join(assets, kept);
    if (!known && !(await fs.lstat(to).catch(() => null))) copies.push({ from, to });
  }
  return { text: out, copies };
}

/**
 * The import's place in a registered folder's runtime: `side` (its FolderSide: the store's fence, its names) and the DocumentService
 * hold of its tree, in which the caller writes; its new documents' records made at once (store.add, not placeholders).
 */
function sidePlace(side) {
  const absolute = (relative) => path.join(side.root, ...relative.split("/").filter(Boolean));
  return {
    root: side.root,
    names: (dir) => side.namesIn(dir),
    key: (name) => side.nameKey(name),
    // 5a-S: what its column passes over (the side's passedOver: the folder's rules), the lifecycle's rule.
    passed: (relative, directory) => Boolean(side.passedOver?.(relative, directory)),
    creating: (relative) => side.store.creating(relative),
    create: (relative, text) => side.store.create(relative, text),
    add: (relative) => side.store.add(relative, "gallery-html", { placeholder: false }),
    // assets/ beside them: a plain folder in the folder (no link out of it: its real path the folder's real path's).
    async assets(dir) {
      const folder = absolute(joinPath(dir, "assets"));
      const there = await fs.lstat(folder).catch(() => null);
      if (there && (there.isSymbolicLink() || !there.isDirectory())) throw Object.assign(new Error("assets 不是普通文件夹，导入的图片放不进去"), { status: 409, reason: "outside" });
      if (!there) await fs.mkdir(folder, { recursive: true });
      const [real, realRoot] = await Promise.all([fs.realpath(folder), fs.realpath(side.root)]);
      if (!inside(realRoot, real)) throw Object.assign(new Error("assets 在文件夹外面，导入的图片放不进去"), { status: 409, reason: "outside" });
      return folder;
    },
    async copy(from, to) {
      if (!side.store.allowed(to)) throw Object.assign(new Error(`Gallery writes no file of a local folder but its documents and their attachments: ${to}`), { code: "FENCE" });
      await fs.copyFile(from, to, constants.COPYFILE_EXCL).catch((error) => { if (error.code !== "EEXIST") throw error; });
    },
    // A page's pages' folder (docs/folders.md "Subpages"): why `name` may not be one in folder `dir` (folderNameRefusal's reasons, a name
    // the column passes over, the attachments' place there), or null; made exactly (false: something there), kept as Gallery's
    // (made.json) once its page is written, taken away again (empty) where it could not be.
    folderRefusal: (dir, name) => folderRefusalOf(dir, name, (relative) => Boolean(side.passedOver?.(relative, true)), (each) => side.nameKey(each), side.attachmentsAt?.(dir) ?? []),
    makeDir: (relative) => side.store.makeDir(relative),
    keepDir: (relative) => side.store.addDir(relative),
    unmakeDir: (relative) => fs.rmdir(absolute(relative)).catch(() => {}),
  };
}

// Why `name` may name no page's pages' folder in folder `dir` (posix) of a place: folderNameRefusal's reason (`passed`: the column's
// rule of a folder's path), "passed" for a name the scan passes over by itself (a dot name, SKIPPED), "attachments" for where
// pictures go (`attachments`: those paths, compared by `key`); null where it may.
function folderRefusalOf(dir, name, passed, key, attachments = []) {
  const why = folderNameRefusal(name, { dir, passed });
  if (why) return why;
  if (skippedName(name)) return "passed";
  return attachments.some((each) => key(each) === key(joinPath(dir, name))) ? "attachments" : null;
}

/**
 * The import's place in a folder of the disk with no runtime (gallery import with no server, or a folder not added). `passed`:
 * whether its column passes over a path of it (posix, relative to `root`; `directory`: whether a folder), none for a folder not added.
 */
function diskPlace(root, passed = () => false) {
  const fold = (name) => (process.platform === "win32" || process.platform === "darwin" ? name.toLowerCase() : name).normalize("NFC");
  const absolute = (relative) => path.join(root, ...relative.split("/").filter(Boolean));
  return {
    root,
    names: async (dir) => new Set((await fs.readdir(absolute(dir)).catch(() => [])).map(fold)),
    key: fold,
    passed,
    creating: () => () => {},
    async create(relative, text) {
      try {
        await fs.writeFile(absolute(relative), text, { flag: "wx" });
        return true;
      } catch (error) {
        if (error.code === "EEXIST") return false;
        throw error;
      }
    },
    add: async () => null,
    async assets(dir) {
      const folder = absolute(joinPath(dir, "assets"));
      const there = await fs.lstat(folder).catch(() => null);
      if (there && (there.isSymbolicLink() || !there.isDirectory())) throw Object.assign(new Error(`${folder} 不是普通文件夹，导入的图片放不进去`), { reason: "outside" });
      if (!there) await fs.mkdir(folder, { recursive: true });
      return folder;
    },
    copy: (from, to) => fs.copyFile(from, to, constants.COPYFILE_EXCL).catch((error) => { if (error.code !== "EEXIST") throw error; }),
    folderRefusal: (dir, name) => folderRefusalOf(dir, name, (relative) => passed(relative, true), fold),
    async makeDir(relative) {
      try {
        await fs.mkdir(absolute(relative));
        return true;
      } catch (error) {
        if (error.code === "EEXIST") return false;
        throw error;
      }
    },
    keepDir: () => {},
    unmakeDir: (relative) => fs.rmdir(absolute(relative)).catch(() => {}),
  };
}

// Whether the column of registered folder `folder` ({ id, root, relative }) passes over a path of its folder `relative` (posix):
// its rules with the .gitignore files of the folders on the way read (../cli/markdown-docs.mjs passedPart's way); the folders an
// import makes below are new, with none of their own.
async function passedIn(folder) {
  const rules = rulesOf(folder.root, folderSettings(folder.id));
  const parts = folder.relative ? folder.relative.split("/") : [];
  for (let at = 0; at <= parts.length; at++) {
    const names = await fs.readdir(path.join(folder.root, ...parts.slice(0, at))).catch(() => []);
    await rules.load(parts.slice(0, at).join("/"), names);
  }
  return (relative, directory) => Boolean(rules.check(joinPath(folder.relative, relative), directory));
}

// The notes of the Markdown reading (src/editor/page/clipboard/import/markdown.mjs: a module of the page's, which the paste
// shares and whose words tests/unit/i18n.mjs holds to t(), so it writes them in English), each said in Chinese for gallery
// import, whose lines are Chinese (5a-H, 13th). ./import.mjs writes its own in Chinese (5a-G: the old workspaces' import that
// printed them in English went with them). [pattern of the English, its Chinese]; a note none matches stays as it is
// (tests/unit/cli-unified.mjs holds each to a note shaped as the reading writes it, and a real import's lines to Chinese: a note
// changed at its source needs its pattern changed here).
const CHINESE_NOTES = [
  [/^the picture (.+) stands in a line of text, kept as a link to it$/s, "图片 $1 夹在一行文字里：留成指向它的链接"],
  [/^the picture (.+) stands in a line of text, kept as its words$/s, "图片 $1 夹在一行文字里：只留下它的文字"],
  [/^KaTeX draws no (.+) environment: written as (.+)$/s, "KaTeX 画不了 $1 环境：改写成 $2"],
  [/^(.+) opens no formula \(an empty line follows it\): kept as text$/s, "$1 后面是空行，没有开始公式：照文字留着"],
  [/^the display formula opened by (.+) is not closed before an empty line: it ends at line (\d+)$/s, "$1 开始的公式在空行前没有结束：到第 $2 行为止"],
  [/^\\begin\{(.+)\} is not ended before an empty line: (.+) added at line (\d+)$/s, "\\begin{$1} 在空行前没有结束：在第 $3 行补上了 $2"],
  [/^a <(.+)> block is left out$/s, "一个 <$1> 块没有带过来"],
  [/^a mermaid diagram that is not one chain of steps is kept as its code$/s, "不是一条步骤链的 mermaid 图照代码留着"],
  [/^a quote holds paragraphs alone: its (.+) kept in place, out of it$/s, "引用里只放段落：它的 $1 留在原处，在引用外面"],
  [/^the footnote \[\^(.+)\] has no definition, kept as text$/s, "脚注 [^$1] 没有定义：照文字留着"],
];

/** Note `note` ({ kind, text, name? }: an import's) in Chinese: the Markdown reading's by CHINESE_NOTES' words, any other as it is (./import.mjs writes its own in Chinese). */
export function noteInChinese(note) {
  const text = String(note?.text ?? "");
  for (const [pattern, chinese] of CHINESE_NOTES) if (pattern.test(text)) return text.replace(pattern, chinese);
  return text;
}

/**
 * What gallery import says of a document made of `page`: what the file did not bring as it has it (notes, by their lines), how
 * many files went into assets/, the HTML blocks kept as written, and how one of Gallery's own exports came back (import.mjs: own,
 * exact, carried, trusted, inert).
 */
export const pageFacts = (page) => ({
  // Each note in Chinese, as gallery import's lines around it are (noteInChinese; 5a-H, 13th).
  notes: (page.notes ?? []).map((note) => ({ ...(note.line ? { line: note.line } : {}), text: noteInChinese(note) })),
  files: page.files?.length ?? 0, raws: page.raws?.length ?? 0,
  own: Boolean(page.own), exact: Boolean(page.exact), carried: Boolean(page.carried), trusted: Boolean(page.trusted), inert: Math.max(page.inert ?? 0, 0),
});

/** The addresses of the pictures the pages link to that the import did not find (a Markdown file chosen without its pictures). */
export const missingPictures = (pages) => [...new Set(pages.flatMap(function missed(page) {
  return [...(page.notes ?? []).filter((note) => note.kind === "picture-missing").map((note) => note.name), ...(page.children ?? []).flatMap(missed)];
}))];
/** Of those, the ones out of the folder (up out of the file's folder or the folder dropped, a full path: disk-pictures.mjs awayReason): there, but never read. */
export const awayPictures = (pages) => [...new Set(pages.flatMap(function away(page) {
  return [...(page.notes ?? []).filter((note) => note.kind === "picture-missing" && awayReason(note.reason)).map((note) => note.name), ...(page.children ?? []).flatMap(away)];
}))];
/** How much of what would run the import took out of pages no one this computer trusts wrote, all told. */
export const inertPlaces = (pages) => pages.reduce(function sum(total, page) {
  return (page.children ?? []).reduce(sum, total + (page.trusted ? 0 : Math.max(page.inert ?? 0, 0)));
}, 0);

// Each import's scratch folder (the files converted, before they are written): gallery-import-… in the system's temporary
// folder, taken away as the import ends. One a process ended mid-way left (killed, the computer turned off) is taken away by the
// first import of a later process once it is a day old (the security review of 5a-E: none was ever taken away).
const SCRATCH = "gallery-import-";
const SCRATCH_KEPT = 24 * 60 * 60 * 1000;
let swept = null;
export function sweepImportScratch({ base = os.tmpdir(), now = Date.now() } = {}) {
  return (async () => {
    for (const name of await fs.readdir(base).catch(() => [])) {
      if (!name.startsWith(SCRATCH)) continue;
      const at = path.join(base, name);
      const stat = await fs.lstat(at).catch(() => null);
      if (stat?.isDirectory() && !stat.isSymbolicLink() && now - stat.mtimeMs > SCRATCH_KEPT) await fs.rm(at, { recursive: true, force: true }).catch(() => {});
    }
  })().catch(() => {});
}
async function scratchFolder() {
  await (swept ??= sweepImportScratch());
  return fs.mkdtemp(path.join(os.tmpdir(), SCRATCH));
}

/**
 * 导入 into registered folder `side` (a runtime's FolderSide, 3p): the files (`uploads`, the workbench's; `file`, a path of gallery
 * import's) converted, then written in folder `dir` in the DocumentService's hold of the folder's tree, the runtime told what
 * came (side.hooks.came). `name`: the first document's file name; `title`: the first one's title; `from`, `language`: what its
 * description says and its page's language (the workbench's UI's). Resolves to { ok, made: [{ id, relative, name, title, depth }],
 * top: [ids], pages, skipped, missing, inert } or { ok: false, status, reason, message }.
 */
export async function importIntoFolder(side, { dir = "", uploads = null, file = null, given = null, name = null, title = null, from = null, language = null }) {
  const scratch = await scratchFolder();
  try {
    let converted;
    try {
      converted = await convertForImport({ uploads, file, given, scratch, lang: pageLangOf(language) });
    } catch (error) {
      if (error.reason === "body") return { ok: false, status: 400, reason: "body" };
      return { ok: false, status: 500, reason: "convert", message: error.message };
    }
    if (!converted) return { ok: false, status: 410, reason: "gone", message: "上传的文件已过期，请重新导入" };
    const { pages, skipped = [] } = converted;
    if (!pages.length) return { ok: true, made: [], top: [], pages: 0, skipped, missing: [], away: [], inert: 0 };
    if (typeof title === "string" && title.trim()) pages[0] = { ...pages[0], title: title.replace(/\s+/g, " ").trim() };
    const describedAs = importedFrom(from, language);
    const lang = pageLangOf(language);
    const service = side.mount.documents;
    const written = await service.coordinate([`${side.mount.id}-tree`], async () => {
      try {
        return await writePages(sidePlace(side), pages, { dir, name, describedAs, lang, fill: (payload) => runJob("fill", payload) });
      } catch (error) {
        if (error.status) return { refused: { ok: false, status: error.status, reason: error.reason, message: error.said ?? error.message } };
        throw error;
      }
    }, { mounts: [side.mount.id] });
    if (written.refused) return written.refused;
    await side.hooks.came(written.made.map(({ id, relative }) => ({ docId: id, to: relative, format: "gallery-html" })));
    return {
      ok: true, made: written.made.map(({ page, ...rest }) => ({ ...rest, ...pageFacts(page) })), top: written.top.map((index) => written.made[index].id),
      pages: written.made.length, skipped, missing: missingPictures(pages), away: awayPictures(pages), inert: inertPlaces(pages),
    };
  } finally {
    await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * gallery import with no runtime to write through: file `file` converted in this process's worker and written into folder
 * `directory` of the disk (`name`: the first document's file name, refused when taken; `title`: its title). `folder`: the
 * registered folder holding it ({ id, root, relative: `directory` in it, posix }: ../cli/import.mjs folderHolding), whose column's
 * rules (its .gitignore files on the way and its settings: ../server/folder-scan.mjs rulesOf) no name it gives may break (5a-S);
 * none: a folder not added. Resolves to { made: [{ file (absolute), relative, name, title, depth, page }], top, pages, skipped }
 * (`pages`: the import's, for what the command says of each).
 */
export async function importIntoDirectory(directory, { file, name = null, title = null, language = null, folder = null, fill = (payload) => runJob("fill", payload), run = runJob }) {
  const scratch = await scratchFolder();
  try {
    const { pages, skipped = [] } = await convertForImport({ file, scratch, lang: pageLangOf(language), run });
    if (!pages.length) return { made: [], top: [], pages, skipped };
    if (typeof title === "string" && title.trim()) pages[0] = { ...pages[0], title: title.replace(/\s+/g, " ").trim() };
    const written = await writePages(diskPlace(directory, folder ? await passedIn(folder) : undefined), pages, { name, describedAs: importedFrom(null, language), lang: pageLangOf(language), fill });
    return { made: written.made.map((each) => ({ ...each, file: path.join(directory, ...each.relative.split("/")) })), top: written.top, pages, skipped };
  } finally {
    await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}
