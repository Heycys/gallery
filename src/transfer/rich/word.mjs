import { chartPictures } from "../browser.mjs";
import { docxMade, richConverted } from "../jobs.mjs";
import { CHARTS_MOST, materialized, placedPicture } from "./materialize.mjs";

// 导出为 Word on the server's thread (src/transfer/export.mjs: the workbench's 导出 and gallery export --format docx): a document read
// as 复制为富文本 reads it, in the Word dialect (the conversion worker's job `rich`: rich/job.mjs, its formulas Word does not read
// pictures to come), its pictures made bytes by the same last step and the same rules (materialize.mjs: a picture the document's
// own file by its resource rules alone, placedPicture, 50 MB at most each and no bound in all; an SVG, a WebP, an AVIF, an icon drawn
// again as a PNG where the machine has a Chrome or Edge, else its name; a picture of the web never fetched, a link to it; a chart its
// picture, else its data's table), then made a .docx by the worker's job `docx` (rich/docx.mjs, the only place docx is loaded).
// Each job in a worker of its own, held to RICH_LIMIT (jobs.mjs): past it, the export fails with reason "time". A picture goes to
// the worker as its bytes (`media`), never written into the HTML as base64.

/**
 * What takes a whole page's charts (materialize.mjs `charts`): the offline page `page()` makes of it (an export's: its cards' files
 * alone in it), its cards pictured at once by this computer's browser (src/transfer/browser.mjs chartPictures), each { bytes, density }
 * by its place among the page's cards (a ref's `index`), null for one not taken.
 */
export const pageCharts = (page) => async (refs, { deadline = Infinity } = {}) => {
  const shots = await Promise.resolve().then(page).then((html) => chartPictures(html, { most: CHARTS_MOST, deadline })).catch(() => []);
  return refs.map((ref) => (shots[ref.index] ? { bytes: shots[ref.index], density: 1 } : null));
};

/**
 * A document as a Word file: { data (a Buffer), html (what the job `docx` read: the Word dialect, its pictures `gallery-media:N`), notes
 * (materialize.mjs's, and `warnings`: docx/html's by their kind) }. `read`: what
 * the job `rich` reads ({ source }: a Gallery document's HTML as an export reads it; { markdown }: a Markdown file's text and its view's
 * options). `place`: the document's (its pictures' files by its rules), `title` what its big title is called where its page shows none,
 * `description` its head's. `files` false: no picture in it (the export's 文件和图片除外, as its Markdown export without its files: each
 * picture of the document its name, a chart its data's table, a formula Word does not read its TeX; a picture of the web still a link). `charts`: pageCharts' (none, each chart its data's table). `pictureOf(src, { wiki })`:
 * the picture file a reference names, where the document is not a Gallery document read by placedPicture (a Markdown file's).
 */
export async function wordFile({ read, place = null, title = "", description = "", files = true, charts = async () => [], pictureOf = null } = {}) {
  let converted;
  try {
    converted = await richConverted({ ...read, place, title, dialect: "word", dialected: true });
  } catch (error) {
    throw timed(error);
  }
  // 文件和图片除外: no picture of the document's (a file of its folder, or one its text holds) read, one of the web a link; none drawn
  // either (a chart its data's table, a formula its TeX).
  if (!files) for (const ref of converted.refs ?? []) if (ref.kind === "image" && !/^\s*https?:/i.test(String(ref.src ?? ""))) ref.src = "";
  const media = [];
  const { html, notes } = await materialized(converted, {
    dialect: "word",
    pictureOf: (src, { wiki } = {}) => (pictureOf ? pictureOf(src, { wiki }) : placedPicture(place, src)),
    charts: files ? charts : async () => [],
    ...(files ? {} : { browser: false }),
    media: (picture) => `gallery-media:${media.push({ bytes: picture.bytes, type: picture.type }) - 1}`,
  });
  let made;
  try {
    made = await docxMade({ html, media, title: converted.title || title, icon: converted.icon ?? "", description, lang: converted.lang ?? "" });
  } catch (error) {
    throw timed(error);
  }
  return { data: Buffer.from(made.data.buffer, made.data.byteOffset, made.data.byteLength), html, notes: { ...notes, warnings: made.warnings ?? {} } };
}

// A job past its time (jobs.mjs: `limit` "time") said as the export's failure of that reason.
function timed(error) {
  if (error?.limit === "time" && !error.reason) error.reason = "time";
  return error;
}
