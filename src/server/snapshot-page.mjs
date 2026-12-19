import { parse } from "parse5";
import { detectDialect, eolOf, recordsOf } from "../formats/csv/index.mjs";
import { unitLines } from "../formats/markdown/lines.mjs";
import { formatById, loadFormat } from "../formats/registry.mjs";
import { publicPathOf } from "../render/assets.mjs";
import { withFootnoteNumbers } from "../render/footnotes.mjs";
import { effectiveLook } from "../shared/document-look.mjs";
import { escapeAttribute, escapeText } from "../shared/escape.mjs";
import { htmlLang } from "../shared/file-language.mjs";
import { formatById as formatRow, previewById } from "../shared/format-rows.mjs";
import { JPEG_MOST, imageSize } from "../shared/image-size.mjs";
import { countedText, lineOf, lineStarts } from "../shared/text-lines.mjs";
import { attr, hasClass } from "../shared/html-tree.mjs";
import { inLanguage, t } from "../shared/i18n/index.mjs";
import { REMOTE_OFF } from "../shared/remote-picture.mjs";
import { pageScrollbar } from "../shared/scrollbar/style.mjs";
import { snapshotRead } from "./embed-content.mjs";
import { sourcePage } from "./folder-web.mjs";
import { composeFrozenPage } from "./page-compose.mjs";

// A snapshot's page, read only (docs/embed.md; the snapshot: src/core/snapshots.mjs, kept by
// ./snapshot-store.mjs). It is made of what a content source read (./embed-content.mjs: its words, its place, and where a
// reference of them leads), never of a manifest it reads itself: a snapshot's source answers by its manifest, another source by
// its own files. The views of a document are its format's (snapshotViews): a Markdown document's two below; any other text its
// source alone (a plain text, JSON, YAML, LaTeX, a code file, a Gallery document's or a plain page's HTML: the source view below,
// whatever view is asked; a page's HTML never drawn, no script of it run), a CSV's or a JSONL's its raw lines (the same page, view
// "raw", with where each record starts: snapshotRecords), a picture the picture alone (view "image": its own file at its own path,
// at the address its caller serves it at, its size read from its head). Two views of a Markdown document's version, neither of which
// writes, reads a disk or names a folder:
//   rendered  its Markdown drawn as a local folder's frozen page draws it (the same view, src/formats/markdown/, in its bounded
//             worker; the same composition, ./page-compose.mjs), with no editor, no live script and no token. Its pictures
//             are the source's own, each at the address its caller serves it at (`address`), found by the source alone (its
//             `resolve`; a snapshot's src/core/snapshots.mjs snapshotResource: an embed of Obsidian's by its name too, where the dialect reads them):
//             a file the manifest does not list, or one the host withdrew, a grey picture (the one a folder shows for a picture
//             of the web it does not load) saying 资源不可用 under the pointer and marked data-snapshot-missing ("missing",
//             "revoked"), never another file of that name; a picture of the web is never loaded (that grey picture, its
//             address under the pointer). An HTML block of the file is not drawn (the host draws none of a document's own HTML):
//             a grey line in its place (the kit's div.doc-md-limit, marked data-md-hidden: its words say it is not shown here),
//             as a block nested past the sanitizer's bounds shows one; its source is in the source view. A link to a file (another
//             document, a file beside it) leads nowhere: its address taken off (kept in data-ge-href, marked data-snapshot-link),
//             so that the render makes it no address of a folder's route; a link of the web and one to a heading stay. A file
//             too costly to read as Markdown (bounded.mjs) is shown as its source instead (`fallback: "costly"`).
//   source    its text as it is, line by line with their numbers (./folder-web.mjs sourcePage, as 历史版本 shows a plain page's
//             version): what a quote of lines reads.
// What a page that quotes or reveals by lines needs comes with it: `lines` (each unit's lines, src/formats/markdown/lines.mjs
// unitLines) and `headings`.

// What a link of a snapshot's page names: nothing (a snapshot names no other document).
const NO_LINK = Object.freeze({ address: null, workbench: false, fileId: null, name: null, block: null, place: null, stray: false });
// The look service of a snapshot's page: the default look (none of a user's settings: no file is read).
const LOOKS = Object.freeze({ own: () => ({ own: null, instructions: false, reads: false }), shown: () => effectiveLook(null, {}) });
// A picture's address that is a scheme's (a web page's, data:) or another site's (//host): none of the snapshot's.
const SCHEMED = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
// What the grey line of an HTML block holds: the kit's (its words the stylesheet's, data-md-hidden's).
const HIDDEN = '<div class="doc-md-limit" contenteditable="false"></div>';

/**
 * The view `html` (a Markdown view's text, render.mjs renderView's) of a source's document as its page shows it (above): its
 * pictures the source's, where `resolve(ref, { wiki })` (a content source's read's, ./embed-content.mjs; a snapshot `manifest`'s
 * when none is given) leads them (`address(path, found)`: where the caller serves the source's file at `path`, an address from
 * the site's root, "/…", or a full one), its HTML blocks grey lines. `lang`: "zh" or "en" (the words under a missing picture's
 * pointer). Pure.
 */
export function snapshotView(html, { manifest, resolve = manifest ? snapshotRead(manifest, "").resolve : null, address, lang = "zh" }) {
  if (!/data-md-kind="html"|<im(?:g|age)|<a\s/i.test(html)) return html;
  if (typeof resolve !== "function") throw new Error("a snapshot's view needs where its references lead (resolve, or a manifest)");
  const words = inLanguage(lang === "en" ? "en" : "zh", () => t("资源不可用"));
  const served = (path, found) => {
    const value = String(address(path, found) ?? "");
    if (!value.startsWith("/") && !SCHEMED.test(value)) throw new Error(`a snapshot's picture is served at an address from the site's root ("/…") or a full one, not ${JSON.stringify(value.slice(0, 80))}`);
    return value;
  };
  const edits = [];
  const walk = (node) => {
    for (const child of node.childNodes ?? []) {
      if (child.tagName === "template") continue;
      const location = child.sourceCodeLocation;
      if (child.tagName === "div" && hasClass(child, "doc-md-raw") && attr(child, "data-md-kind") === "html" && location?.startTag && location?.endTag) {
        edits.push({ start: location.startTag.endOffset - 1, end: location.startTag.endOffset - 1, text: ' data-md-hidden=""' });
        edits.push({ start: location.startTag.endOffset, end: location.endTag.startOffset, text: HIDDEN });
        continue;
      }
      if (child.tagName === "a") {
        const at = location?.attrs?.href;
        const href = attr(child, "href");
        if (at && href !== undefined && !SCHEMED.test(href.trim()) && !href.trim().startsWith("#")) edits.push({ start: at.startOffset, end: at.endOffset, text: `data-ge-href="${escapeAttribute(href)}" data-snapshot-link=""` });
      }
      if (child.tagName === "img") {
        const at = location?.attrs?.src;
        const src = attr(child, "src");
        if (at && src !== undefined && src.trim() && attr(child, "data-ge-src") === undefined && !/^data:/i.test(src.trim())) {
          const kept = ` data-ge-src="${escapeAttribute(src)}"`;
          if (SCHEMED.test(src.trim())) edits.push({ start: at.startOffset, end: at.endOffset, text: `src="${REMOTE_OFF}"${kept} data-md-remote="" title="${escapeAttribute(src)}"` });
          else {
            const found = resolve(src, { wiki: attr(child, "data-md-wiki") !== undefined });
            edits.push({
              start: at.startOffset, end: at.endOffset,
              text: found.ok ? `src="${escapeAttribute(served(found.path, found))}"${kept}` : `src="${REMOTE_OFF}"${kept} data-snapshot-missing="${found.reason === "revoked" ? "revoked" : "missing"}" title="${escapeAttribute(words)}"`,
            });
          }
        }
      }
      walk(child);
    }
  };
  walk(parse(html, { sourceCodeLocationInfo: true }));
  let out = html;
  for (const { start, end, text } of edits.sort((a, b) => b.start - a.start || b.end - a.end)) out = out.slice(0, start) + text + out.slice(end);
  return out;
}

/**
 * The views of a snapshot's document of format `format` (a row's id), the first the one its page opens in, as the embed's table has
 * them (src/shared/host-capabilities.mjs effective's views, which tests/unit/snapshot-kinds.mjs holds this to): Markdown "rendered"
 * and "source"; a CSV's, a JSONL's "raw"; a picture's "image"; any other text "source"; none for a format of no row or of bytes (a workbook).
 */
export function snapshotViews(format) {
  const row = formatRow(format);
  if (row?.engine === "markdown") return ["rendered", "source"];
  if (previewById(format)?.viewer === "image") return ["image"];
  if (!row || row.binary) return [];
  return row.family === "table" ? ["raw"] : ["source"];
}

// How much of a data file's text its dialect is read from (a CSV's quote and header: src/formats/csv/index.mjs detectDialect).
const RECORD_SAMPLE = 64 * 1024;

/**
 * Where the records of data file `md` (a CSV's or a JSONL's text, its byte order mark off; `format` "csv" or "jsonl", `name` its
 * file's name) start, as the raw view's quotes name one (docs/folders.md "Raw records", the folders' own rule: a CSV's data rows from
 * 1, its header's row none, a line break inside its quotes staying in its record; a JSONL's lines; a blank one a record too, nothing
 * after a final line ending one): { first (the line, from 1, its first record starts at; null for none), starts (the line each
 * record starts at, in order; null where each is one line, the n-th then at first + n - 1), count, header (whether a CSV's first row
 * is its header: its columns' vote) }. Lines as ../shared/text-lines.mjs counts them (LF, CRLF and a CR alone each one).
 */
export function snapshotRecords(md, { format, name = "" } = {}) {
  const text = String(md ?? "");
  const sample = text.slice(0, RECORD_SAMPLE);
  const dialect = format === "csv" ? detectDialect(sample, { name, cut: text.length > sample.length }) : { quote: "", header: false };
  const records = recordsOf(text, { quote: dialect.quote, eol: eolOf(sample, dialect.quote) }).slice(dialect.header ? 1 : 0);
  const starts = lineStarts(text);
  const lines = records.map((record) => lineOf(starts, record.start));
  const first = lines[0] ?? null;
  const alone = lines.every((line, at) => line === first + at);
  return { first, starts: alone ? null : lines, count: lines.length, header: Boolean(dialect.header) };
}

// A picture's page: the picture alone, at the panel's width at most, in the middle of the page (its ground the theme's: the embed
// page's data-embed-theme, else the system's).
function picturePage({ name, src, lang }) {
  return `<!doctype html>
<html lang="${escapeAttribute(htmlLang(lang))}"><head><meta charset="utf-8"><title>${escapeText(name)}</title>
<meta name="color-scheme" content="light dark">
<style>
  html, body { margin: 0; }
  html { background: #ffffff; color-scheme: light; }
  :root[data-embed-theme="dark"] { background: #191919; color-scheme: dark; }
  @media (prefers-color-scheme: dark) { :root:not([data-embed-theme]) { background: #191919; color-scheme: dark; } }
  ${pageScrollbar("html")}
  .embed-picture { box-sizing: border-box; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
  .embed-picture img { display: block; max-width: 100%; height: auto; }
</style>
</head>
<body><main class="embed-picture"><img src="${escapeAttribute(src)}" alt="${escapeAttribute(name)}" data-embed-picture=""></main></body>
</html>
`;
}

/** Snapshot text `text`'s source view (above): its lines with their numbers, read only, a page of its own. */
export const snapshotSourcePage = ({ text, lang = "zh" }) => sourcePage({ text: String(text ?? ""), before: null, marks: false, lang: htmlLang(lang === "en" ? "en" : "zh") });

/**
 * The page of a content source's document (`read`: what a source's read() gave, ./embed-content.mjs: { meta, text (its BOM
 * kept), bytes, place, resolve }; or snapshot `manifest` whose source is `text`, a picture's `bytes`, read as a snapshot's source reads it): { view
 * ("rendered" | "source" | "raw" | "image"), html, fallback? ("costly"), lines (unitLines', [] for the other views), headings,
 * header? (the rendered view's: what of the source its header shows, { start, end } or null), records? (the raw view's:
 * snapshotRecords), image? (the image view's: { path, width, height }, its size from its head, null where it says none) }. `view`:
 * "rendered" (default) or "source", a Markdown document's (any other's its one view: snapshotViews);
 * `lang`: "zh" or "en"; `kit(asset)`: where the kit's files are served (the main server's paths by default); `address(path,
 * found)`: where the source's pictures are (snapshotView). The rendered page's scripts are Gallery's own, marked for the trusted
 * page's nonce (./trusted-page.mjs): what serves it fills that in.
 */
export async function snapshotPage({ manifest, text, bytes, read = manifest ? snapshotRead(manifest, text, bytes) : null, view = "rendered", lang = "zh", kit = publicPathOf, address }) {
  if (typeof address !== "function") throw new Error("a snapshot's page needs where its pictures are served (address)");
  if (!read || typeof read.resolve !== "function" || !read.place || !read.meta) throw new Error("a snapshot's page is made of what a content source read (read), or of a manifest");
  const language = lang === "en" ? "en" : "zh";
  const words = String(read.text ?? "");
  const source = () => snapshotSourcePage({ text: words, lang: language });
  const [only] = snapshotViews(read.meta.format);
  if (only === "image") {
    const name = read.meta.path.split("/").at(-1);
    const bytes = read.bytes instanceof Uint8Array ? read.bytes : new Uint8Array(0);
    const size = imageSize(bytes.subarray(0, JPEG_MOST));
    const sized = (value) => (Number.isSafeInteger(value) && value > 0 ? value : null);
    return { view: "image", html: picturePage({ name, src: address(read.meta.path), lang: language }), lines: [], headings: [], image: { path: read.meta.path, width: sized(size?.width), height: sized(size?.height) } };
  }
  if (only === "raw") return { view: "raw", html: source(), lines: [], headings: [], records: snapshotRecords(countedText(words).md, { format: read.meta.format, name: read.meta.path.split("/").at(-1) }) };
  if (only !== "rendered" || view === "source") return { view: "source", html: source(), lines: [], headings: [] };
  const { place, meta, resolve } = read;
  const adapter = await loadFormat(formatById("markdown"));
  const made = adapter.view(words, { doc: place.fileId, name: meta.path.split("/").at(-1), lang: htmlLang(language), dialect: { ...(meta.dialect ?? {}) }, keep: false });
  if (made.costly) return { view: "source", fallback: "costly", html: source(), lines: [], headings: [] };
  const places = Object.freeze({ placeOf: (id) => (id === place.fileId ? place : null), resolveLink: () => NO_LINK });
  const html = composeFrozenPage(made.text, {
    place, places, looks: LOOKS, kit,
    // Its footnotes numbered by the server (render/footnotes.mjs), as a folder's frozen page numbers them: no editor runs here.
    view: (shown) => withFootnoteNumbers(snapshotView(shown, { resolve, address, lang: language })),
  });
  return { view: "rendered", html, lines: unitLines(made), headings: made.headings, header: headerSpan(made) };
}

// What of the source the page's header shows (its title from the first heading or the front matter, and the front matter's
// bar), as offsets of the text without its byte order mark: { start, end }, or null for none (a title of the file's name).
// What a selection of the header quotes (src/editor/page/embed-page/view.mjs).
function headerSpan(view) {
  const spans = [view.title, view.frontMatter].filter((span) => span && Number.isInteger(span.start) && Number.isInteger(span.end) && span.start >= 0 && span.end >= span.start);
  return spans.length ? { start: Math.min(...spans.map((span) => span.start)), end: Math.max(...spans.map((span) => span.end)) } : null;
}
