import path from "node:path";
import { parentPort } from "node:worker_threads";
import { openReport } from "./dom.mjs";
import { fillReport, importFiles, importMarkdown } from "./import.mjs";
import { reportMarkdown } from "./markdown.mjs";
import { forgetCatalog } from "../shared/component-catalog.mjs";
import { saying } from "../shared/i18n/index.mjs";
import { fileReference } from "../core/resources.mjs";

// The worker the import and the export convert in (jobs.mjs runs it): the page editor's modules want
// a document (jsdom, dom.mjs) and globals of their own, kept out of the server's process. A job is
// { id, type, payload }, answered { id, result } or { id, error } (its message, said()'s text and values
// when it carried them, its stack). A job reads the workspace's component packages as a command does,
// once and as they are then: the worker outlives a job and no watcher tells it of a change.

const FILE = (index) => `\u0000F${index}\u0000`;
const CHART = (index) => `\u0000C${index}\u0000`;

const JOBS = {
  /**
   * A report's Markdown ({ source, title, pictures }): its text with a mark where each file of the
   * report's folder is linked (FILE(i), `files[i]` { src, kind, name }) and, with `pictures`, where
   * each chart card's picture is (CHART(i), the i-th main figure.doc-figure). export.mjs puts in
   * the links.
   */
  async markdown({ source, title, pictures, place }) {
    const { document } = await openReport(source);
    const files = [];
    const cards = [...document.querySelectorAll("main figure.doc-figure")];
    const text = await reportMarkdown(document, {
      title,
      // A file of the report's folder by the file it is (./assets/x.png?v=2 is assets/x.png), by the rule of its place
      // (src/core/resources.mjs fileReference: the place is data, sent to this thread as it is); any other address as it is.
      media: (src, kind, name) => {
        const file = fileReference(place, src);
        return file ? FILE(files.push({ src: file, kind, name }) - 1) : src;
      },
      chart: (card) => (pictures && cards.includes(card) ? CHART(cards.indexOf(card)) : null),
      fileOf: (href) => fileReference(place, href),
      // Its file's name (a title taken from it is no heading: markdown.mjs titleWritten).
      stem: place?.sourcePath ? path.basename(place.sourcePath).replace(/\.[^.]*$/, "") : null,
    });
    // Which cards hold a chart (a picture named 图表), the others a drawing (图).
    return { text, files, charts: cards.length, charted: cards.map((card) => Boolean(card.querySelector("[data-doc-chart]"))) };
  },
  /** Files uploaded made pages ({ uploads: [{ file, name }], scratch }): import.mjs importFiles. */
  import: ({ uploads, scratch }) => importFiles(uploads, scratch),
  /** A Markdown file of the disk made a page ({ file, scratch }, gallery import: import.mjs importMarkdown, the pictures it links to beside it): the import's old reading, the new one's way out when it takes too long. */
  markdownFile: ({ file, scratch, given = null }) => importMarkdown(file, scratch, { given }),
  /** An HTML file of the disk made a page ({ file, scratch, given }, gallery import and the desktop app's 导入 by its path: import.mjs importMarkdown, the pictures it shows found in its folder and the folders in it, disk-pictures.mjs, else among `given`, the pictures dropped with it, by their names). */
  htmlFile: ({ file, scratch, given = null }) => importMarkdown(file, scratch, { given }),
  /** A Markdown file made a page on the Markdown page's view ({ file, name, pictures, lang }: convert/markdown-import.mjs, what gallery import and the workbench's 导入 make of one file). */
  markdownImport: async (payload) => (await import("./convert/markdown-import.mjs")).markdownImport(payload),
  /** A whole document's words as gallery read writes them ({ source, place, targets (what its page blocks name, resolved on the server's thread: read-view.mjs readingTargets), root, title, name, text }: read-view.mjs wholeReadings), for what an export carries (carry.mjs). */
  readings: async ({ source, place, targets, root, title, name, text }) => (await import("./read-view.mjs")).wholeReadings(source, { place, targets, root, title, name, text }),
  /** A new report with a page in it ({ source, nodes, icon, own }: an own report's page, { text }): import.mjs fillReport. */
  fill: (payload) => fillReport(payload),
  /** 转换为 › of a document that is read as a page (MF-18a: a Gallery document into Markdown or text, Markdown into one): convert/documents.mjs. */
  convert: async (payload) => (await import("./convert/documents.mjs")).convertInWorker(payload),
  /** 复制为富文本 and Word ({ source | markdown | described, place, title, dialect, lang }): portable HTML, readable text and the pictures to come (rich/job.mjs). */
  rich: async (payload) => (await import("./rich/job.mjs")).richJob(payload),
  /** 导出为 Word ({ html, media, title, icon, description, lang }: the Word dialect's HTML, its pictures put in): the .docx (rich/docx.mjs, docx loaded by it alone). */
  docx: async (payload) => (await import("./rich/docx.mjs")).docxFile(payload),
};

parentPort.on("message", async ({ id, type, payload }) => {
  try {
    forgetCatalog();
    parentPort.postMessage({ id, result: await JOBS[type](payload) });
  } catch (error) {
    parentPort.postMessage({ id, error: { ...saying(error), stack: error.stack } });
  }
});
