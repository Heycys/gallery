import fs from "node:fs/promises";
import { chartPictures, findBrowser, pdfOf } from "./browser.mjs";
import { runJob } from "./jobs.mjs";
import { drawPageChips, linkTargets } from "../render/page-chips.mjs";
import { exportLinks } from "../render/page-link-rewrite.mjs";
import { pageLanguage } from "../shared/components/page.mjs";
import { relativeLink, safeName, uniqueName } from "./names.mjs";
import { createZip } from "./zip.mjs";
import { pageCharts, wordFile } from "./rich/word.mjs";
import { locateResource } from "../core/resources.mjs";
import { diskFiles } from "../shared/disk-files.mjs";

// Exporting a page (导出), as the workbench asks for it (docs/workbench.md, "Import and export"):
//   format    "markdown" (markdown.mjs), "html" (the report's own offline file:
//             one file, its charts live, its pictures and files inside it), "pdf" (the report as
//             the system's browser prints it: browser.mjs) or "docx" (a Word file, read as 复制为富文本 reads
//             the page: rich/word.mjs; its pictures and its charts' inside it, one file whatever it holds)
//   content   "everything", or "no_files": the files of the report's folder left out (links to where
//             they would be stay)
//   subpages  the pages under it too (the site's childrenOf: none for a folder's document), each its own file
//   folders   each page's subpages in a folder named as it (else all at the top: flat); a page's
//             pictures and files go in the folder "assets" beside its file either way, never loose
//   paper, scale   a PDF's paper (A4, A3, Letter, Legal, Tabloid) and scale (0.1 < scale < 2)
// A site's `layout` (a page with its subpages as the disk has them, src/server/subpages-export.mjs) names each page's file
// itself and what else the zip holds, instead of the titles and childrenOf (below).
// Names are the titles as they are (names.mjs: only what a file system cannot hold is left out; a
// name taken in its folder gets a number): a page "<title>.<ext>", its pictures and files in "assets"
// beside it, and with folders its subpages in the folder "<title>". One file (a page without subpages, and as Markdown without pictures or files) is
// downloaded as it is; more go in a zip "<title>.zip". Each page is what was saved last (the
// workbench saves the open one first). A link to another page goes to that page's file, relative, when
// the export holds it, and keeps only its words when it does not, and always in a PDF, which has no
// place to be relative to (render/page-link-rewrite.mjs); what site.offline made is left as it is. A
// page block in Markdown says the title it shows, as the other formats do, with no picture.

export const FORMATS = { markdown: "md", html: "html", pdf: "pdf", docx: "docx" };
const TYPES = { markdown: "text/markdown; charset=utf-8", html: "text/html; charset=utf-8", pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
const scaleOK = (value) => typeof value === "number" && value > 0.1 && value < 2; // both bounds left out

/** Whether `options` are an export's: { format, content, subpages, folders, paper, scale }. */
export function validOptions(options) {
  const { format, content = "everything", subpages = false, folders = true, paper = "A4", scale = 1 } = options ?? {};
  return Object.hasOwn(FORMATS, format) && ["everything", "no_files"].includes(content) && typeof subpages === "boolean" && typeof folders === "boolean"
    && ["A4", "A3", "Letter", "Legal", "Tabloid"].includes(paper) && scaleOK(scale);
}

/**
 * The export of page `slug` with `options` ({ format, content, subpages, folders, paper, scale }):
 * { name, type, data } (a Word file's `notes` too: what became of its pictures, rich/word.mjs). `site`: { places (the resolver its documents are read by: src/core/documents/place.mjs), titleOf(slug),
 * childrenOf(slug), links() -> { links: the pages' links, as render/page-link-rewrite.mjs exportLinks reads them }, descriptionOf(slug)
 * (where it has one: the description a Word file says of itself),
 * offline(slug, { files }) -> the offline HTML of the saved document (its files inside it, or not), check(slug), layout? }: a folder's
 * runtime's (src/server/folder-runtime.mjs transferExport) or gallery export's (src/server/gallery-export.mjs), each of one
 * document (5a-G: the workspace's site of its outline, exportSite, went with the workspaces).
 * Every page is held to what any export needs, whatever the format (an HTML or PDF page as offline
 * makes its file, a Markdown or Word page by check): one that fails throws an error with `reason` "check",
 * which this export then fails with, no file made.
 * `layout` (an export of a page with its subpages, laid out as the disk has them: src/server/subpages-export.mjs): { pages: [{ slug,
 * title, file }] (each page's file in the zip, the first the page exported; childrenOf and the titles' names not asked), taken (the
 * other names of the zip, its files' put in as they are: no picture or file of a page takes one), extras ([{ name, data, first }]: those
 * files, after the pages, but one `first`: the page exported, a Markdown file's Word file, ahead of them), relink(page, html) (a page's links to the others written for the zip, instead of links()'s), zipName }.
 */
export async function exportPage(slug, options, site) {
  const { format, content = "everything", subpages = false, folders = true, paper = "A4", scale = 1 } = options;
  const ext = FORMATS[format];
  const files = content === "everything";
  // The pages, depth first: each with its file's path and the folder its subpages and files go in.
  const pages = [];
  const taken = new Map(); // folder -> lower-cased names in it
  const takenIn = (folder) => (taken.get(folder) ?? taken.set(folder, new Set()).get(folder));
  const plan = async (page, folder) => {
    const title = await site.titleOf(page);
    const name = uniqueName(`${safeName(title)}.${ext}`, takenIn(folder));
    const file = folder ? `${folder}/${name}` : name;
    const own = folders ? file.slice(0, -(ext.length + 1)) : ""; // its folder: its file's name, unique as that is
    pages.push({ slug: page, title, file, folder: own, files: folder ? `${folder}/assets` : "assets" }); // its pictures and files: "assets" beside its file
    if (subpages) for (const child of await site.childrenOf(page)) await plan(child, own);
  };
  const { layout = null } = site;
  if (layout) {
    // Laid out by the site: each name the zip holds taken first, in its folder, then each page at the file it names.
    const take = (name) => takenIn(name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : "").add(name.slice(name.lastIndexOf("/") + 1).toLowerCase());
    for (const name of layout.taken ?? []) take(name);
    for (const page of layout.pages) {
      take(page.file);
      const dir = page.file.includes("/") ? page.file.slice(0, page.file.lastIndexOf("/")) : "";
      pages.push({ slug: page.slug, title: page.title, file: page.file, folder: "", files: dir ? `${dir}/assets` : "assets" });
    }
  } else await plan(slug, "");
  // Page `page`'s HTML with its links to the others as this export writes them.
  const { links } = layout ? { links: null } : await site.links();
  const withLinks = layout ? (page, html) => layout.relink(page, html) : (page, html) => exportLinks(html, page.slug, (target) => {
    const file = format === "pdf" ? null : pages.find((each) => each.slug === target)?.file ?? null;
    return file && relativeLink(page.file, file);
  }, { blocks: format !== "markdown", links });

  const out = []; // the zip's files: pages first, then what they hold
  const notes = new Map(); // a Word file's: what became of its pictures (rich/word.mjs)
  const assets = [];
  for (const page of pages) {
    if (format === "markdown") {
      await site.check(page.slug);
      const { places } = site; // where its documents are (src/core/documents/place.mjs): the runtime's resolver
      const place = places.placeOf(page.slug);
      const shown = drawPageChips(await fs.readFile(place.sourcePath, "utf8"), { targetOf: linkTargets(place, places), mode: "words" });
      // (Laid out: its links to the other pages written once it is Markdown, below: a path to a file of the folder, as a page of the
      // zip mostly is, would be taken for a file to put beside it.)
      const source = layout ? shown : withLinks(page, shown);
      const pictures = files && Boolean(findBrowser());
      const { text, files: linked, charts, charted } = await runJob("markdown", { source, title: page.title, pictures, place });
      let markdown = text;
      // Each file of the report's folder: in the page's folder (with "所有内容"), linked relative.
      const placed = new Map(); // src -> path in the zip
      linked.forEach(({ src, name }, index) => {
        if (!placed.has(src)) {
          placed.set(src, `${page.files}/${uniqueName(safeName(name), takenIn(page.files))}`);
          // Once, however often the page links it; where the file is by the document's rule (src/core/resources.mjs
          // locateResource: in its root, its real path too), none for one out of it.
          const from = files ? locateResource(place, src, diskFiles) : null;
          if (from) assets.push({ from, name: placed.get(src) });
        }
        const where = placed.get(src);
        markdown = markdown.replace(`\u0000F${index}\u0000`, () => relativeLink(page.file, where));
      });
      // Each card's picture, taken by the browser, named as the card is: a chart's 图表, a drawing's 图.
      if (pictures && charts > 0 && markdown.includes("\u0000C")) {
        // Its cards' files alone in the page they are taken on (render/report-html.mjs showCardFiles): its other pictures and its
        // attachments are no text of it, made in the server's thread (a chart and 80 MB of attachments took the heap past 2 GB).
        const shots = await chartPictures(await site.offline(page.slug, { files: "cards", pictures: false, carry: false })).catch(() => []);
        markdown = markdown.replace(/^.*\u0000C(\d+)\u0000.*$/gm, (line, at) => {
          const shot = shots[Number(at)];
          if (!shot) return "\u0000gone\u0000";
          const where = `${page.files}/${uniqueName(pageLanguage(source) === "en" ? (charted[Number(at)] ? "Chart.png" : "Figure.png") : charted[Number(at)] ? "图表.png" : "图.png", takenIn(page.files))}`; // in the page's language
          out.push({ name: where, data: shot, later: true });
          return line.replace(`\u0000C${at}\u0000`, () => relativeLink(page.file, where));
        }).replace(/\n*\u0000gone\u0000\n*/g, "\n\n").replace(/^\n+|\n+$/g, "");
      }
      out.push({ name: page.file, data: layout ? withLinks(page, markdown) : markdown });
    } else if (format === "docx") {
      // Read as the Markdown export reads the page (what any export needs checked first; its page blocks their titles, its links as
      // this export writes them), then as 复制为富文本 reads it, in Word's dialect (rich/word.mjs); its charts' pictures taken on the
      // page a Markdown export takes them on (its cards' files alone in it), held to no check of its blocks (as 复制为富文本's: one the
      // page's check refuses takes none of the charts' pictures; what the export needs of the page was checked above).
      await site.check(page.slug);
      const { places } = site;
      const place = places.placeOf(page.slug);
      const shown = drawPageChips(await fs.readFile(place.sourcePath, "utf8"), { targetOf: linkTargets(place, places), mode: "words" });
      const made = await wordFile({
        read: { source: withLinks(page, shown) }, place, title: page.title, description: (await site.descriptionOf?.(page.slug)) ?? "", files,
        charts: pageCharts(() => site.offline(page.slug, { files: "cards", pictures: false, carry: false, checked: false })),
      });
      notes.set(page.slug, made.notes);
      out.push({ name: page.file, data: made.data });
    } else if (format === "html") {
      // Its links written before what it carries is (render/pipeline.mjs offlineReports' rewrite), which says the file as written.
      out.push({ name: page.file, data: await site.offline(page.slug, { files, rewrite: (html) => withLinks(page, html) }) });
    } else {
      // Its pictures as they are: the PDF writer encodes each again itself (a JPEG kept as it is, any other losslessly),
      // and a WebP copy made for the page made a PDF of eight screenshots 3.5 times heavier than their PNGs did (2026-11-17).
      out.push({ name: page.file, data: await pdfOf(withLinks(page, await site.offline(page.slug, { files, pictures: false, carry: false })), { paper, scale }) });
    }
  }
  for (const asset of assets) {
    const data = await fs.readFile(asset.from).catch(() => null); // a file gone from the folder: its link stays
    if (data) out.push({ name: asset.name, data });
  }
  for (const extra of layout?.extras ?? []) out.push(extra);
  const ordered = [...out.filter((file) => file.first), ...out.filter((file) => !file.first && !file.later && pages.some((page) => page.file === file.name)), ...out.filter((file) => !file.first && (file.later || !pages.some((page) => page.file === file.name)))];
  const said = notes.size ? { notes: notes.get(slug) ?? null } : {};
  if (ordered.length === 1) return { name: ordered[0].name, type: TYPES[format], data: Buffer.isBuffer(ordered[0].data) ? ordered[0].data : Buffer.from(ordered[0].data, "utf8"), ...said };
  return { name: layout?.zipName ?? `${safeName(pages[0].title)}.zip`, type: "application/zip", data: createZip(ordered) };
}
