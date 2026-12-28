import fs from "node:fs/promises";
import path from "node:path";
import { reportNotes } from "../render/pipeline.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { imageSources } from "../shared/export-wrap.mjs";
import { LOOK } from "../shared/document-look.mjs";
import { PAPERS, closeSharedBrowser, encodePictures, pictureCopies } from "../transfer/browser.mjs";
import { RetiredError, UsageError, commandArguments, slugRefusal } from "./arguments.mjs";
import { previewFileNotes } from "./natural.mjs";
import { lookSaid } from "./set.mjs";

// gallery export <file.html>... (./usage.mjs; exportFiles below): each Gallery document that is one .html exported as the
// workbench's 导出 makes it, to the data folder's exports/ or --out. A word that names no file (a slug, an old workspace's address)
// and an export of nothing named (0.5.0: no --all) are refused in one line (./arguments.mjs slugRefusal), exit 1. A Markdown file
// is exported as a Word file alone (--format docx: ./markdown-word.mjs).
//
// For a file another platform publishes (a program such as an extension's backend runs the command, puts the
// file's pictures on the platform and their web addresses in it, and publishes it), two options of the offline
// HTML file, the command's alone (the workbench's 导出 and the reader's 导出当前视图副本 have neither):
// --allow-images <sources> lets its pictures load from those https sources as well (src/shared/export-wrap.mjs
// imageSources reads them strictly: https:, or an origin with a "*." host at most; commas between them, the
// option given again adds more), which its policy blocks otherwise, so that no program rewrites the policy's
// meta, whose words are no interface; --embeds-as-links writes each embed block as a link to its page
// (render/embeds.mjs embedsAsLinks), for a platform that strips frames. Either goes with --format html alone.

// What an export did with its pictures, under its "Exported" line (src/render/export-pictures.mjs smallerPictures):
// those made lighter, their bytes before and after, and those the browser could not read (each as it is, the
// others made lighter all the same); or that no browser was there to, and they are as they are. Nothing for a file
// with no picture to try, or none a copy made lighter and none unread.
const MB = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
function picturesLine(pictures) {
  if (!pictures?.tried) return;
  const width = Number.isFinite(pictures.ceiling) ? `at most ${pictures.ceiling}px wide, ` : "";
  if (pictures.failed) {
    console.log(`  pictures: ${pictures.tried} embedded as they are (${MB(pictures.before || 0)}): ${pictures.reason === "browser" ? "no Chrome or Edge on this machine to make them lighter" : `they could not be made lighter (${pictures.failed})`}`);
    return;
  }
  const one = pictures.unread === 1;
  const unread = pictures.unread ? `${pictures.unread} embedded as ${one ? "it is" : "they are"}: the browser could not read ${one ? "it" : "them"} (${String(pictures.why).split("\n")[0]})` : "";
  if (pictures.made > 0) console.log(`  pictures: ${pictures.made} of ${pictures.tried} made lighter for the page (${width}as WebP), ${MB(pictures.before)} → ${MB(pictures.after)}${unread ? `; ${unread}` : ""}; --original-images keeps them as they are`);
  else if (unread) console.log(`  pictures: ${unread}`);
}

// What a Word file did with its pictures, under its "Exported" line (src/transfer/rich/word.mjs notes): those embedded, and what
// stands instead of the others (a chart its data's table, a formula Word does not read its TeX, a picture its name); nothing for a
// file with no picture to put in.
function wordLine(notes) {
  if (!notes) return;
  const instead = [
    notes.chartsAsTables && `${notes.chartsAsTables} chart${notes.chartsAsTables === 1 ? "" : "s"} as ${notes.chartsAsTables === 1 ? "its" : "their"} data's table`,
    notes.formulasAsText && `${notes.formulasAsText} formula${notes.formulasAsText === 1 ? "" : "s"} Word does not read as TeX`,
    notes.picturesAsNames && `${notes.picturesAsNames} picture${notes.picturesAsNames === 1 ? "" : "s"} by ${notes.picturesAsNames === 1 ? "its name" : "their names"}`,
    notes.overBudget && `${notes.overBudget} not embedded (over 50 MB, or past the time pictures may take)`,
    notes.remote && `${notes.remote} of the web as a link`,
  ].filter(Boolean);
  if (!notes.pictures && !instead.length) return;
  console.log(`  pictures: ${notes.pictures} embedded${instead.length ? `; ${instead.join("; ")}` : ""}`);
}

// The options of a file for another platform (above).
const PLATFORM = ["--allow-images", "--embeds-as-links"];

// A file of `name` in folder `out` that is not there yet ("名字 2.html" after "名字.html").
async function freeTarget(out, name) {
  const dot = name.lastIndexOf(".");
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let count = 1; ; count++) {
    const target = path.join(out, count === 1 ? name : `${stem} ${count}${extension}`);
    if (!(await fs.stat(target).catch(() => null))) return target;
  }
}

// Where an exported `file` ({ name, data }) is written, and writes it: { target } (the file written, atomically) or { refused } (what to say
// after 问题：). Into --out's folder, a name not taken yet (`web`: a file for another platform, <name>-web.html), or --out a file (`outFile`:
// that name, its extension the export's own where it is another: a Markdown export with pictures is a .zip), never over `source`, the
// document itself, nor over a Gallery document, another file there only with --force.
async function deliver(file, { source, out, outFile, web = false, force = false }) {
  await fs.mkdir(outFile ? path.dirname(out) : out, { recursive: true });
  // In a folder, a file for another platform is <name>-web.html, never the offline file's name (above).
  const dot = file.name.lastIndexOf(".");
  const name = web && dot > 0 ? `${file.name.slice(0, dot)}-web${file.name.slice(dot)}` : file.name;
  // --out a file: that name (its extension the export's own when another: a Markdown export with pictures is a .zip).
  const target = outFile ? (path.extname(out).toLowerCase() === path.extname(file.name).toLowerCase() ? out : `${out.slice(0, -path.extname(out).length)}${path.extname(file.name)}`) : await freeTarget(out, name);
  // --out a file never overwrites a Gallery document, the source itself above all (the 3d review's H1: its editable
  // source replaced by the export, the registry then reading it as a plain page, no version kept); another file
  // already there (an earlier export) only with --force.
  if (outFile && (await fs.stat(target).catch(() => null))) {
    const fold = (file) => (process.platform === "linux" ? file : file.toLowerCase());
    const same = fold(await fs.realpath(target).catch(() => target)) === fold(await fs.realpath(source).catch(() => source));
    const handle = await fs.open(target, "r").catch(() => null);
    const start = handle ? Buffer.alloc(64 * 1024) : null;
    const read = handle ? (await handle.read(start, 0, start.length, 0).finally(() => handle.close())).bytesRead : 0;
    const head = start ? start.toString("utf8", 0, read) : "";
    // An editable source declares gallery:format; an export declares it too but carries doc-export-source.
    const gallery = /<meta\s[^>]*name\s*=\s*["']?gallery:format\b/i.test(head) && !/<meta\s[^>]*name\s*=\s*["']?doc-export-source\b/i.test(head);
    if (same || gallery) return { refused: `--out 指向${same ? "这篇文档自己" : "一篇 Gallery 文档"}（${target}）：导出会覆盖可编辑的底稿，换一个名字。` };
    if (!force) return { refused: `${target} 已经存在：要覆盖就加 --force，或者换一个名字。` };
  }
  await writeAtomic(target, file.data);
  return { target };
}

/**
 * gallery export <file.html>... [--format html|pdf|markdown|docx] [--out <folder or file>] [--paper <size>] [--scale <percent>] [--no-files]
 * [--original-images] [--allow-images <https sources>] [--embeds-as-links] [--subpages] [--force] [--allow-failures] (./usage.mjs; 2b, 3d, 5a-C2):
 * each Gallery document that is one .html exported as the workbench's 导出 makes it (src/server/gallery-export.mjs exportGalleryFile:
 * nothing written of the file, its hint line and its comment for Agents off), written to <data folder>/exports/ (its name the file's,
 * a number after it when taken) or --out's folder (--out ending in .html, .htm, .pdf, .md, .docx or .zip: that file, for one document, never
 * over a Gallery document, another file there only with --force). Needs no server. Where one of its blocks reads the documents (the
 * cards' to-dos, recent documents, a table: context.workspace), the file embeds them as of now, of its own folder's documents alone, no
 * file id (./gallery-file.mjs cardsSnapshot); one that cannot be read is said in a line, the file made without it. The offline file's
 * pictures made as light as the page needs (--original-images: as they are), said under its "Exported" line (picturesLine above).
 * A file another platform publishes (5a-C2: the old export's two options, above, by the same code: offlineReports' `images` and
 * `embedsAsLinks`, shared/export-wrap.mjs exportPolicy reading the sources strictly): its pictures may load from those https sources
 * too, and each embed block is a link; for the offline HTML file alone (exit 2 with another format, or a source that is none).
 * Held to the checks as every export of a file is (a document that fails them is not written: exit 1, unless --allow-failures). In a
 * folder its name has -web before its extension (周报-web.html), never the name of the offline file that reaches nothing; its
 * "Exported" line is followed by where its pictures may load from. A Markdown file or a data file is itself the file a reader opens:
 * refused, as a plain page is (a Markdown file's Word file aside: --format docx).
 * --subpages (the dialog's 包含子页面, docs/folders.md "Subpages"): a page with subpages, a Gallery document or a Markdown file's Word
 * file, exported with them as one zip as the folder's runtime makes it (src/server/subpages-export.mjs: the running server's, else one
 * made here); a page with none there alone, as without.
 */
export async function exportFiles(argv) {
  const { positional, options, values } = commandArguments({ options: ["--no-files", "--original-images", "--allow-failures", "--force", "--embeds-as-links", "--subpages"], values: ["--format", "--out", "--paper", "--scale"], repeated: ["--allow-images"], argv });
  if (!positional.length) throw new UsageError("Name the file (a path ending in .html, or in .md with --format docx).");
  const format = values.get("--format") ?? "html";
  if (!["html", "pdf", "markdown", "docx"].includes(format)) throw new UsageError(`--format takes html, pdf, markdown or docx, not ${format}.`);
  if ((values.has("--paper") || values.has("--scale")) && format !== "pdf") throw new UsageError("--paper and --scale are for --format pdf.");
  const platform = PLATFORM.filter((name) => options.has(name) || values.has(name));
  if (platform.length > 0 && format !== "html") throw new UsageError(`${platform.join(" and ")} ${platform.length > 1 ? "are" : "is"} for the offline HTML file (--format html), not --format ${format}.`);
  let images = [];
  try {
    images = imageSources(values.get("--allow-images") ?? []);
  } catch (error) {
    throw new UsageError(`--allow-images: ${error.message}.`);
  }
  const embedsAsLinks = options.has("--embeds-as-links");
  // --subpages (包含子页面): the page with its subpages, one zip as the workbench's 导出 makes it, its offline files' pictures as
  // light as their pages need; not for a file for another platform, nor with its pictures as they are.
  const subpages = options.has("--subpages");
  const alone = [...platform, ...(options.has("--original-images") ? ["--original-images"] : [])];
  if (subpages && alone.length) throw new UsageError(`--subpages exports the page with its subpages as the workbench's 导出 makes them: not with ${alone.join(" or ")}.`);
  const web = images.length > 0 || embedsAsLinks;
  // A paper by its name in any case (letter, LETTER: Letter).
  const paper = PAPERS.find((each) => each.toLowerCase() === String(values.get("--paper") ?? "A4").toLowerCase());
  if (!paper) throw new UsageError(`--paper takes ${PAPERS.join(", ")}, not ${values.get("--paper")}.`);
  const scale = values.has("--scale") ? Number(values.get("--scale")) / 100 : 1;
  if (!(scale > 0.1 && scale < 2)) throw new UsageError("--scale takes a percentage above 10 and below 200.");
  const [{ galleryFileNamed, cardsSnapshot, exportChipsOf, exportTreeOf, fileLabel, fileReport, pathOfWord }, { headOf, verdict }, { sharedFileRegistry }, { exportGalleryFile }, { makePlace }, { effectiveLook, knownLook }, { FOLDER_READ_LIMIT }, { dataDirectory }, { bareFolderId, folderProjectId }, { workspaceLook }] = await Promise.all([
    import("./gallery-file.mjs"), import("../formats/gallery-html/index.mjs"), import("../server/file-registry.mjs"), import("../server/gallery-export.mjs"), import("../core/documents/place.mjs"),
    import("../shared/document-look.mjs"), import("../shared/folders.mjs"), import("../shared/gallery-paths.mjs"), import("../shared/project-id.mjs"), import("../shared/workspace-look.mjs"),
  ]);
  const [{ textKind }, { formatOf }] = await Promise.all([import("./markdown-docs.mjs"), import("../formats/registry.mjs")]);
  const out = values.has("--out") ? path.resolve(values.get("--out")) : path.join(dataDirectory(), "exports");
  // --out naming a file (3d: one ending in .html, .htm, .pdf, .md, .docx or .zip): that file, for one document; else a folder.
  const outFile = values.has("--out") && /\.(?:html?|pdf|md|docx|zip)$/i.test(out);
  if (outFile && positional.length > 1) throw new UsageError("--out names one file: export one document with it, or give --out a folder.");
  const registry = sharedFileRegistry();
  let failed = false;
  // --subpages: the page at `file` with its subpages written (true), or none there (null: the page alone, below), or said why not
  // (false). The zip as the folder's runtime makes it (./gallery-file.mjs exportTreeOf: the running server's, else one made here).
  const treeExported = async (file) => {
    try {
      const made = await exportTreeOf(file, { format, content: options.has("--no-files") ? "no_files" : "everything", paper, scale });
      if (!made) return null;
      const placed = await deliver(made, { source: file, out, outFile, force: options.has("--force") });
      if (placed.refused) { console.error(`问题：${placed.refused}`); return false; }
      console.log(`Exported ${placed.target} (${made.data.length.toLocaleString("en-US")} bytes)`);
      const kind = format === "pdf" ? "PDF" : format === "docx" ? "Word 文档" : format === "markdown" ? "Markdown" : "离线文件";
      console.log(made.type === "application/zip" ? `交给用户（含子页面的压缩包，${kind}）：${placed.target}` : `交给用户（${kind}）：${placed.target}`);
      return true;
    } catch (error) {
      if (error.reason === "check" && error.failures?.length) {
        console.error(`FAIL ${file}: ${error.failures.length} problem${error.failures.length === 1 ? "" : "s"}`);
        for (const message of error.failures) console.error(`  - ${message}`);
      } else console.error(`问题：${file} 没有导出：${error.message}`);
      return false;
    }
  };
  for (const word of positional) {
    const asked = await pathOfWord(word);
    if (asked.refused) { console.error(`问题：${asked.refused}`); failed = true; continue; }
    // A Markdown file: a Word file alone (--format docx), the file itself otherwise the reader's (no other export of it).
    if (/\.(?:md|markdown)$/i.test(asked.file) && format === "docx") {
      if (subpages) {
        const tree = await treeExported(asked.file);
        if (tree === false) { failed = true; continue; }
        if (tree) continue;
      }
      try {
        const { markdownWord } = await import("./markdown-word.mjs");
        const made = await markdownWord(asked.file, { files: !options.has("--no-files") });
        if (made.refused) { console.error(`问题：${made.refused}`); failed = true; continue; }
        const placed = await deliver(made.file, { source: asked.file, out, outFile, force: options.has("--force") });
        if (placed.refused) { console.error(`问题：${placed.refused}`); failed = true; continue; }
        console.log(`Exported ${placed.target} (${made.file.data.length.toLocaleString("en-US")} bytes)`);
        wordLine(made.file.notes);
        console.log(`交给用户（Word 文档）：${placed.target}`);
      } catch (error) {
        failed = true;
        console.error(`问题：${asked.file} 没有导出：${error.message}`);
      }
      continue;
    }
    // A Markdown file, a data file, a plain text file (by its path too since MF-16c): no export of its kind, said by its kind's name.
    // An Excel workbook (X5): it is itself the file for a reader, nothing to export.
    if (formatOf(asked.file)?.binary === true) { console.error(`问题：${asked.file} 是 Excel 工作簿，不支持导出（它本身就是能交给读者的文件）。`); failed = true; continue; }
    if (!/\.html?$/i.test(asked.file)) { console.error(`问题：${asked.file} 是${/\.(?:md|markdown)$/i.test(asked.file) ? " Markdown 文件" : textKind(formatOf(asked.file)?.id) ?? "数据文件"}：这种文件没有导出，它本身就是交给读者的文件（导出只给 Gallery 文档${/\.(?:md|markdown)$/i.test(asked.file) ? "；Markdown 文件只能导出成 Word：加 --format docx" : ""}）。`); failed = true; continue; }
    const named = await galleryFileNamed(asked.file, { exists: true });
    if (named.refused) { console.error(`问题：${named.refused}`); failed = true; continue; }
    const text = await fs.readFile(named.file, "utf8").catch(() => null);
    if (text === null || Buffer.byteLength(text) > FOLDER_READ_LIMIT) { console.error(`问题：${named.file} 读不出来，或者超过 2 MB。`); failed = true; continue; }
    if (!verdict(text).gallery) { console.error(`问题：${named.file} 不是 Gallery 文档（<head> 里没有 <meta name="gallery:format">，或者没有 <main class="doc-page">）：普通网页本身就是读者打开的文件，不用导出。`); failed = true; continue; }
    if (subpages) {
      const tree = await treeExported(named.file);
      if (tree === false) { failed = true; continue; }
      if (tree) continue;
    }
    // Its place: its folder's root the resource root (a file opened by itself: the assets/ beside it); its file id the
    // registry's where it has one (read only: a command never writes the registry while a server runs), else a stand-in.
    const record = named.folder ? registry.at(bareFolderId(named.folder.id), named.folder.relative) : registry.at(null, named.file);
    // First, once: what the preview wrote of its natural HTML when the reader edited it, the 批注 it deleted (5a-N: by its file id),
    // its 批注 settled first by the server where one runs (5a-Z: its folder's runtime, or its own for a file opened by itself).
    await previewFileNotes([{ file: named.file, fileId: record?.fileId ?? null, project: record ? folderProjectId(record.folderId ?? record.fileId) : null }]);
    const place = makePlace({
      fileId: record?.fileId ?? `file-${path.basename(named.file).replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`, folderId: named.folder ? bareFolderId(named.folder.id) : null,
      sourcePath: named.file, baseDir: path.dirname(named.file), resourceRoot: named.folder ? named.folder.root : path.join(path.dirname(named.file), "assets"), locationRevision: String(record?.revision ?? "0"),
      // Its path from its folder's root: a root's doc.html or report.html goes by the folder's rule (src/core/resources.mjs resourceRule, MF-16d).
      ...(named.folder ? { relativePath: named.folder.relative } : {}),
    });
    const head = headOf(text);
    const author = knownLook(head.look); // the choices LOOK knows, each as it keeps it (字体大小's size=15 as small)
    const own = Object.keys(author).length ? author : null;
    const look = effectiveLook(own, workspaceLook(named.folder?.root ?? path.dirname(named.file)));
    const title = /<h1\b[^>]*class="[^"]*\bdoc-title\b[^"]*"[^>]*>([\s\S]*?)<\/h1>/i.exec(text)?.[1]?.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim() || head.title || "";
    // What its blocks read of the documents (asked by the render only where one of them does), and why it was not read where it was not.
    let unread = null;
    const workspace = () => cardsSnapshot(named.file).catch((error) => {
      unread = error;
      throw error;
    });
    // Its page blocks' words their targets' titles now (5a-O: as 0.4.3's export of a page alone wrote them), where it has any; one
    // not read, the words the file gives.
    const chips = text.includes("doc-link-mention") ? await exportChipsOf(named.file).catch(() => null) : null;
    try {
      const file = await exportGalleryFile({
        chips, place, options: { format, content: options.has("--no-files") ? "no_files" : "everything", paper, scale }, info: { title, description: head.description ?? "" }, workspace,
        look, directory: dataDirectory(),
        pictures: format === "html" && !options.has("--original-images") ? encodePictures : null, images, embedsAsLinks,
      });
      const placed = await deliver(file, { source: named.file, out, outFile, web, force: options.has("--force") });
      if (placed.refused) { console.error(`问题：${placed.refused}`); failed = true; continue; }
      const { target } = placed;
      console.log(`Exported ${target} (${file.data.length.toLocaleString("en-US")} bytes)`);
      picturesLine(file.pictures);
      wordLine(file.notes);
      // A Word file is laid out by Word's own styles: what the user sees in Gallery is not what it looks like there.
      const worn = format === "docx" ? ["font", "size", "spacing", "width"].filter((field) => look[field] && look[field] !== LOOK[field][0]).map((field) => `${field} ${lookSaid(field, look[field])}`) : [];
      if (worn.length) console.log(`  look: ${worn.join(", ")} not in the Word file (its text has Word's own styles); a PDF or an offline HTML file keeps them`);
      // Said whenever a file may reach the network for its pictures (--allow-images), and from where.
      if (images.length > 0) console.log(`  network: its pictures may load from ${images.join(" ")} (its policy's img-src); nothing else in it reaches the network but an embed's page, as in any export`);
      if (unread?.reason === "leak") console.log("提示：这篇的卡片要读的文档数据里有只属于这台电脑的编号，导出的文件里没有放卡片数据。");
      else if (unread) console.log(`提示：这篇的卡片读的文档数据没能读出来，导出的文件里卡片没有数据（${unread.message}）。`);
      // Its notes, as gallery check says them of the file, by its name there ("fix 周报.html: …"; 5a-Z: none said before), and as the
      // old layout's export said them: a heavy picture weighed as this export embeds it, as it is where no Chrome or Edge makes its
      // copy (the same words as the check's: transfer/browser.mjs pictureCopies) or with --original-images.
      reportNotes([await fileReport(text, { slug: fileLabel(named.file), place, file: named.file, author: own, look })], { copies: options.has("--original-images") ? "--original-images embeds it as it is" : pictureCopies() });
      const kind = format === "pdf" ? "PDF" : format === "docx" ? "Word 文档" : format === "markdown" ? (file.type === "application/zip" ? "Markdown 压缩包" : "Markdown") : "离线文件";
      const kinds = format === "html" ? [options.has("--no-files") && "不含文件和图片", images.length > 0 && "可显示网络图片", embedsAsLinks && "嵌入块换成链接"].filter(Boolean) : [];
      console.log(`交给用户（${[kind, ...kinds].join("，")}）：${target}`);
    } catch (error) {
      failed = true;
      if (error.reason === "check" && error.failures?.length) {
        console.error(`FAIL ${named.file}: ${error.failures.length} problem${error.failures.length === 1 ? "" : "s"}`);
        for (const message of error.failures) console.error(`  - ${message}`);
      } else console.error(`问题：${named.file} 没有导出：${error.message}`);
    }
  }
  await closeSharedBrowser();
  if (failed && !options.has("--allow-failures")) process.exitCode = 1;
}

export async function run(argv) {
  // Gallery documents that are one .html each, named by their paths (2b; exportFiles above), written to the data folder's exports/.
  // 3d: any file Gallery shows by its path; those it does not export (a Markdown file, a data file, a plain page, a plain text file
  // since MF-16c: each is itself the
  // file a reader opens) said so.
  const { namesFile } = await import("./markdown-docs.mjs");
  const words = argv.filter((word, at) => !word.startsWith("-") && !["--format", "--out", "--paper", "--scale", "--allow-images"].includes(argv[at - 1]));
  if (words.length === 0) throw new RetiredError(slugRefusal("", { none: true }));
  const other = words.find((word) => !namesFile(word));
  if (other !== undefined) throw new RetiredError(slugRefusal(other));
  return exportFiles(argv);
}
