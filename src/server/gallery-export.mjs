import fs from "node:fs/promises";
import path from "node:path";
import { parse, parseFragment } from "parse5";
import { resolveResource } from "../core/resources.mjs";
import { readReference } from "../core/documents/references.mjs";
import { exportedSource } from "../editor/source.mjs";
import { withoutDraftMarks } from "../formats/gallery-html/index.mjs";
import { galleryPropertiesBar, withPropertiesBar } from "../formats/gallery-html/property-table.mjs";
import { withNeededKitTags } from "../render/assets.mjs";
import { readsWorkspace } from "../render/net-snapshot.mjs";
import { packagesOf } from "../render/package-files.mjs";
import { parseReport, settleDocument } from "../render/report-tree.mjs";
import { chipKey, drawPageChips } from "../render/page-chips.mjs";
import { offlineReports } from "../render/pipeline.mjs";
import { currentCatalog } from "../shared/component-catalog.mjs";
import { localLink, urlText, withScheme } from "../shared/local-link.mjs";
import { MENTION, MENTION_ICON } from "../shared/components/mention.mjs";
import { pageLinks } from "../shared/page-links.mjs";
import { documentTarget } from "../shared/resource-rules.mjs";
import { carriedExport } from "../transfer/carry.mjs";
import { ownName, withOwnName } from "./folder-snapshot.mjs";
import { exportPage, validOptions } from "../transfer/export.mjs";
import { relativeLink } from "../transfer/names.mjs";
import { randomBytes } from "node:crypto";
import { withFootnoteNumbers } from "../render/footnotes.mjs";

// The export of a Gallery document that is one .html (2b; docs/folders.md
// "Exporting a Gallery document"): an offline HTML file, a PDF, Markdown or a Word file (.docx), as 0.4.3's 导出 made a workspace's
// document's (src/transfer/export.mjs exportPage, with a site of this one document: no subpages, no links to other pages)
// and from the same parts: render/pipeline.mjs offlineReports (the checks any export needs, the kit's scripts and styles
// inlined, its pictures and files embedded through the ResourceResolver by the document's place, src/core/resources.mjs:
// assets/ beside it and ../figures/ of its folder alike, nothing out of the folder's root), src/transfer/carry.mjs (the
// words for the copies and its source for an import, what it says of itself given: its header's title and icon, its head's
// description, no doc.json). Nothing written of the file: what it is made of is made in memory (editor/source/natural.mjs
// exportedSource: its natural HTML the kit's, a block id for each block that has none, the same at every export of the same
// file), its hint line and its head's comment for Agents taken off (src/formats/gallery-html/index.mjs withoutDraftMarks: the offline
// file is what is shared; their lines left empty, so that a line its checks name is the file's, 5a-C2), its links to other documents of the folder their words alone (withoutDocumentLinks: no file it holds);
// what its blocks read of the documents (the cards: to-dos, recent documents, a table) embedded as of the export, of its own folder
// alone, each named by a number of the export's, never a file id (`workspace`: the caller's, ./folder-snapshot.mjs, 2026-12-08).
// The folder runtime's 导出 route (src/server/folder-runtime.mjs) and gallery export <file.html> (src/cli/export.mjs exportFiles) both
// export by it; a PDF's browser is the export's own, cut off from the network (src/transfer/browser.mjs, 1e).

// The formats an export makes of the file as it is read (exportPage reads it: a Markdown page, a Word file), not of its offline page.
const READ_AS_FILE = new Set(["markdown", "docx"]);
const NO_LINK = Object.freeze({ address: null, workbench: false, fileId: null, name: null, block: null, place: null, stray: false });
const stemOf = (file) => path.basename(file).replace(/\.html?$/i, "");

/**
 * The export of the Gallery document at `place` (a DocumentPlace: its file, its folder the base, its registered folder's root
 * the resource root; a file opened on its own: its own folder) with `options` (the export dialog's: { format, content, paper,
 * scale }; subpages none): { name, type, data } (exportPage's: one file, or a zip with a Markdown page's pictures).
 * `info`: what it says of itself ({ title, icon, description }: its header and head, the runtime's reading); `look`: the look
 * its page shows (the default, its author's, the reader's over both: shared/document-look.mjs); `directory`: a folder of
 * Gallery's own the render may read for what a block fetched of the net (the folder's data folder; nothing of the user's);
 * `pictures`: what makes an offline file's pictures as light as the page needs (src/transfer/browser.mjs encodePictures), or
 * null to embed them as they are; `readings`: what works out the words its copies carry (carriedExport's: the server's
 * conversion worker; none, in this process). `workspace()`: what an offline file embeds of what its blocks read of the documents
 * (the cards' facts: ./folder-snapshot.mjs, of the document's own folder alone, no file id), asked only where one of its blocks
 * reads them (render/pipeline.mjs offlineReports), or none to embed nothing. A document that fails what any export needs throws
 * `reason` "check" (exportPage's). `images`, `embedsAsLinks`: an offline HTML file another platform publishes (gallery export
 * --allow-images, --embeds-as-links, src/cli/export.mjs exportFiles: the command's alone, never the 导出 route's), handed to
 * offlineReports as the old export hands them (its policy's img-src widened by those https sources alone: shared/export-wrap.mjs
 * exportPolicy; each embed block a link). What it did with the pictures is the result's `pictures` (smallerPictures', or null).
 * `chips`: what each of its page blocks names now, by its link (src/render/page-chips.mjs chipKey: { title }, { gone: true },
 * { unsure: true }, or null; the folder runtime's exportChips, resolved across folders where a server runs), so that a page
 * block's words are its target's title now, as 0.4.3's export of a page alone wrote them (render/page-chips.mjs drawPageChips,
 * then its link and icon off: 5a-O); none, the words the file gives.
 */
export async function exportGalleryFile({ place, rendered, options, info = {}, look = {}, directory, pictures = null, readings = null, workspace = null, images = [], embedsAsLinks = false, chips = null }) {
  return galleryExport({ pages: [{ place, rendered, info, look, chips, workspace }], options, directory, pictures, readings, images, embedsAsLinks });
}

/**
 * The export of a Gallery document with its subpages, laid out as the disk has them (docs/folders.md "Subpages", 导出's 包含子页面:
 * src/server/subpages-export.mjs makes `pages` and the rest): one zip, each Gallery document of it exported as exportGalleryFile
 * exports one (`pages`: [{ place, info, look, chips, workspace, file (its file in the zip, the first the page exported, at the zip's
 * top), linkTo(link) }], the first the page exported), the files put in as they are after them (`extras`: [{ name, data }], their
 * names `taken` too, so that no picture or file of a page's takes one). A link of a page to a document the zip holds (`linkTo`:
 * documentLinksOf's link -> { file (its file in the zip), fragment (or null) } or null) is written as its relative path in the zip, in
 * an offline file and in Markdown alone (a PDF and a Word file have no place to be relative to: their words, as for any other
 * document); held through the checks and the render as an address of no host there is (MARK: a relative path to an .html fails the
 * check an export opens no page by, and an offline file would embed one to a .md), its path put in last (`relink`).
 * `zipName`: the zip's name. Resolves as exportPage does, { name, type, data, pictures } (the first page's pictures).
 */
export async function exportGalleryTree({ pages, extras = [], taken = [], zipName = null, options, directory, pictures = null, readings = null }) {
  return galleryExport({ pages, layout: { extras, taken, zipName }, options, directory, pictures, readings });
}

// The address a link to a page of the zip is held as until its path is written (exportGalleryTree): a host no name has (.invalid,
// RFC 2606) and this export's own random part, so that no document's own words are one.
const MARK = "https://gallery-export.invalid/";

// The export of Gallery documents `pages` (above: one alone, exportGalleryFile; a page with its subpages, `layout`, exportGalleryTree).
async function galleryExport({ pages, layout = null, options, directory, pictures = null, readings = null, images = [], embedsAsLinks = false }) {
  const exporting = { ...options, subpages: false, folders: false };
  if (!validOptions(exporting)) throw Object.assign(new Error("not an export's options"), { reason: "options" });
  const slug = pages[0].place.fileId;
  const byId = new Map(pages.map((page) => [page.place.fileId, page]));
  const pageOf = (id) => byId.get(id) ?? null;
  const placesOf = (placeOf) => Object.freeze({ placeOf, resolveLink: () => NO_LINK });
  const places = placesOf((id) => pageOf(id)?.place ?? null);
  const looks = Object.freeze({ own: () => ({ own: null, instructions: false, reads: true }), shown: (place) => pageOf(place?.fileId)?.look ?? pages[0].look ?? {} });
  // Its page blocks as its page draws them, by their titles alone ("words": its link and icon go below), a link `chips` does not
  // name left as the file writes it.
  const namedOf = (id) => {
    const chips = pageOf(id)?.chips;
    return chips && typeof chips === "object" ? (href, target) => (Object.hasOwn(chips, chipKey(href, target)) ? chips[chipKey(href, target)] : null) : null;
  };
  const chipped = (id, html) => {
    const named = namedOf(id);
    return named ? drawPageChips(html, { targetOf: named, mode: "words" }) : html;
  };
  // A page's links to the pages of the zip (layout, in an offline file and in Markdown): each held as MARK and a number, `marks`
  // keeping what it is written as at last (relink); every other link as the offline file holds them (exportedLinks).
  const nonce = randomBytes(8).toString("hex");
  const marks = [];
  const marking = layout && (exporting.format === "html" || exporting.format === "markdown");
  const marked = (id, html) => {
    const linkTo = marking ? pageOf(id)?.linkTo : null;
    if (typeof linkTo !== "function") return html;
    const written = [];
    for (const link of documentLinksOf(html)) {
      const to = linkTo(link);
      if (!to?.file) continue;
      written.push({ link, to: `${MARK}${nonce}/${marks.length}` });
      marks.push(to);
    }
    return written.length ? withLinksWritten(html, written) : html;
  };
  // Its links as the offline file holds them (exportedLinks: none to another document, none to this computer).
  const linksOff = (id, html) => exportedLinks(marked(id, chipped(id, html)));
  // A document one of whose blocks reads the documents, with no data-doc-id on its main (an Agent's draft), is given its name in
  // the offline file (./folder-snapshot.mjs withOwnName: the copy alone), so that the kit there knows it by the name its
  // snapshot gives it (a `document` query of its own).
  const prepare = ({ slug: id, html }) => {
    // Its end settled first (render/report-tree.mjs settleDocument, select-end 2026-12-13): the kit's scripts and what the file carries
    // go after the page's markup, where an element it left open (a <textarea>, a <template>, an <svg>) would take them as its text or
    // its inert content; the copy alone, the file as it is.
    // Its footnotes numbered as its page numbers them (render/footnotes.mjs: the offline file and the PDF run no script of the
    // editor's), each reference a link to its footnote and back; its properties' bar under its big title, opened with no script
    // (all of them, read only: the kit's markdown.css), as its page shows them. An offline file and a PDF alone: a Markdown export
    // reads its footnotes off the file as they are and writes its properties otherwise.
    const linked = linksOff(id, exportedSource(settleDocument(withoutDraftMarks(html)), { finish: withNeededKitTags }).text);
    const made = READ_AS_FILE.has(exporting.format) ? linked : withPropertiesBar(withFootnoteNumbers(linked), galleryPropertiesBar(linked));
    return pageOf(id)?.workspace && readsWorkspace(packagesOf(made, currentCatalog())) ? withOwnName(made, ownName(html)) : made;
  };
  // What a Word file reads (exportPage's docx: 复制为富文本's reading, src/transfer/rich/): the file as it is made in memory, its page
  // blocks by their titles, but its links as they are, as the clipboard's reading has them (the folder runtime's pageSource), for
  // the reading to say: a bookmark or a file block whose link the offline file takes off (another document's, this computer's, a
  // file: address) is there by its title or its file's name, its link off (rich/normalize.mjs keptLink: a web page of another
  // machine and mailto: alone). Its check is the export's own all the same (`prepare`'s text: site.check).
  const wordRead = ({ slug: id, html }) => chipped(id, exportedSource(settleDocument(withoutDraftMarks(html)), { finish: withNeededKitTags }).text);
  // What the offline file carries of its source (carriedExport's: the words a reader copies from it, and the text an import gives
  // back as it is) read as its page shows it: its page blocks by their titles now, no link to a document it does not hold nor to
  // this computer (5a-O; the carried text too since its review: an import of the file gives back the page its reader saw, never
  // a path or an address of this computer). Its HTML comments as the author wrote them (as 0.4.3's), its hint line and its
  // head's comment for Agents too (the file's own text, as an import gave it back before). What its page blocks name is read
  // of that text (carriedExport's readingTargets), so that a link written anew (//host/… an http address) is the one looked up.
  // (Its links to the other pages of a zip their words too: an import of one file gives back no link to a file it does not have.)
  const read = readings ?? (async (...args) => (await import("../transfer/read-view.mjs")).wholeReadings(...args));
  const saidOf = (id) => {
    const info = pageOf(id)?.info ?? {};
    return { ...(info.title ? { title: info.title } : {}), ...(info.icon ? { icon: info.icon } : {}), ...(info.description ? { description: info.description } : {}), type: "report" };
  };
  const reading = pages.some((page) => page.workspace);
  const render = await offlineReports({
    directory, places, looks, pictures, prepare, images, embedsAsLinks,
    sourceOf: (id) => pageOf(id)?.rendered,
    ...(reading ? { workspace: (id) => (pageOf(id)?.workspace ? pageOf(id).workspace() : Promise.resolve(null)) } : {}),
    carry: (args) => carriedExport({ ...args, source: exportedLinks(chipped(args.slug, args.source)), info: saidOf(args.slug), readings: read }),
  });
  const titleOf = (id) => pageOf(id)?.info?.title || stemOf(pageOf(id)?.place.sourcePath ?? "");
  // A page's links to the others of the zip, their paths now (MARK and its number: the relative path from its file, its fragment).
  const relink = (page, html) => html.replace(new RegExp(`${MARK.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}${nonce}/(\\d+)`, "g"), (_, at) => {
    const to = marks[Number(at)];
    return `${relativeLink(page.file, to.file)}${to.fragment ? `#${encodeURIComponent(to.fragment)}` : ""}`;
  });
  const site = {
    places,
    titleOf: async (id) => titleOf(id),
    childrenOf: async () => [],
    links: async () => ({ links: pageLinks([]) }),
    descriptionOf: async (id) => pageOf(id)?.info?.description ?? "",
    offline: (page, settings) => render(page, settings),
    check: (page) => render.check(page),
    ...(layout ? { layout: { ...layout, pages: pages.map((page) => ({ slug: page.place.fileId, title: titleOf(page.place.fileId), file: page.file })), relink } } : {}),
  };
  try {
    // A Markdown export and a Word file read the file itself (exportPage): its hint line is no part of the page, so the page they read
    // is the one made in memory, beside the file, for that read alone.
    if (!READ_AS_FILE.has(exporting.format)) return { ...(await exportPage(slug, exporting, site)), pictures: render.pictures.get(slug) ?? null };
    const made = new Map();
    try {
      for (const page of pages) made.set(page.place.fileId, await prepared(page.place, exporting.format === "docx" ? wordRead : prepare));
      return await exportPage(slug, exporting, { ...site, places: placesOf((id) => made.get(id)?.place ?? null) });
    } finally {
      for (const each of made.values()) await each.done();
    }
  } catch (error) {
    throw looseSaid(error, pages[0].place);
  }
}

/**
 * The offline page of Gallery document `place` (its file as it is saved) its chart cards are pictured on (复制为富文本 of a whole page:
 * ./folder-rich.mjs, src/transfer/browser.mjs chartPictures), made as a Markdown export's is (exportGalleryFile above: the files of
 * its cards and its styles inside it and no others, render/report-html.mjs showCardFiles, so that an attachment or the pictures of
 * its image blocks never weigh on the server's heap; no copies of its pictures, nothing carried; its links as the offline file holds
 * them, what its cards read of the documents `workspace()`'s), but held to none of an export's checks: a picture of it that is gone,
 * of the web or out of the folder stays as written, shown by nothing, and its charts are pictured all the same. Never written anywhere: the offline browser that takes the
 * pictures is given its text (src/transfer/browser.mjs keepToItself: nothing but data: loaded).
 */
export async function galleryChartsPage({ place, look = {}, directory, workspace = null }) {
  const slug = place.fileId;
  const places = Object.freeze({ placeOf: (id) => (id === slug ? place : null), resolveLink: () => NO_LINK });
  const looks = Object.freeze({ own: () => ({ own: null, instructions: false, reads: true }), shown: () => look ?? {} });
  const prepare = ({ html }) => {
    const made = exportedLinks(exportedSource(settleDocument(withoutDraftMarks(html)), { finish: withNeededKitTags }).text);
    return workspace && readsWorkspace(packagesOf(made, currentCatalog())) ? withOwnName(made, ownName(html)) : made;
  };
  const render = await offlineReports({ directory, places, looks, prepare, ...(workspace ? { workspace: (id) => (id === slug ? workspace() : Promise.resolve(null)) } : {}) });
  return render(slug, { files: "cards", pictures: false, carry: false, checked: false });
}

// A file opened by itself (no folder registered: its folder id null, its resource root the assets/ beside it) refused a reference
// beyond that scope: each such failure says how to reach it, its folder added first (6.9: "越出的引用照旧挡住并提示先添加所属文件夹").
// `messages` (a check's or an export's lines) with that said where it applies; the same messages for a document of a folder.
export function looseHinted(place, messages) {
  if (place.folderId !== null) return messages;
  const hint = ` (this file is opened by itself: it reaches only the assets/ beside it; add its folder first to reach the rest of it: gallery folder add ${path.dirname(place.sourcePath)})`;
  return messages.map((message) => (beyond(place, message) ? `${message}${hint}` : message));
}
// Whether a check's line is of a reference beyond the place's scope: refused for leaving it (shared/resource-rules.mjs, outside
// and escape), or said not to be in the folder (src/render/asset-references.mjs, images.mjs: either) of a reference the place's
// resolver refuses; a file of its assets/ that is not there is said as it is.
const REFERENCE_SAID = [/\b(?:src|href|poster|data)="([^"]*)"/i, /\b(?:image|picture|file) (\S+) is not in the document's folder/i];
function beyond(place, message) {
  if (/leaves the folder the document is in/i.test(message)) return true;
  if (!/not in the document's folder/i.test(message)) return false;
  for (const pattern of REFERENCE_SAID) {
    const value = pattern.exec(message)?.[1];
    if (value) return !resolveResource(place, value, "any").allowed;
  }
  return false;
}
function looseSaid(error, place) {
  if (error?.reason === "check" && Array.isArray(error.failures)) error.failures = looseHinted(place, error.failures);
  return error;
}

// A link to another document of the folder (a relative path to a .md, an .html, a .csv, a .jsonl…: shared/resource-rules.mjs
// documentTarget) leads to no file an export holds and none the reader has: its words kept, the link taken off (its start and end
// tags), as a workspace's export keeps only the words of a link to a page it does not hold (render/page-link-rewrite.mjs). A web
// address, an anchor, a file of the folder handed out (assets/report.pdf) and a link to save (download) stay as they are. A page
// block's link to a document of another registered folder is a path like these (3e: src/core/documents/references.mjs), or on
// another drive a file: URL, whose words are kept the same (`absolute`: its path the system's, not one from the folder).
const LEAVES = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;
const decodedPath = (href) => {
  const bare = href.split(/[?#]/)[0];
  try {
    return decodeURIComponent(bare);
  } catch {
    return bare;
  }
};
// The page's links read by a parse tree (a link in a code block, a comment or a script is none): each `found(anchor, href, at)`
// that is one, and the ids of its blocks (data-block-id) handed back; a link to save (download) none unless `saved`. Its href as
// a browser reads it (../shared/local-link.mjs urlText: a tab or a line break in it out, a control character at its ends off).
// A link whose end tag the file does not write (<p><a href=…>词</p>, <a href=…/>, an <a> the parser closes as another starts
// in it) is one all the same: its start tag where it is, `at.endTag` none (5a-O's review).
// A link is each element the browser follows (5a-Q2's review): an <a> (an SVG one by its xlink:href too) and an image map's <area>;
// its href the one the browser opens (hrefAttr: an SVG link's href before its xlink:href; of an attribute written twice, the first,
// the one the parser keeps).
const classesOf = (node) => (node.attrs?.find((attr) => attr.name === "class")?.value ?? "").split(/\s+/);
const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";
const isLink = (node) => node.tagName === "a" || (node.tagName === "area" && node.namespaceURI === "http://www.w3.org/1999/xhtml");
const hrefAttr = (node) => node.attrs.find((attr) => attr.name === "href" && !attr.namespace)
  ?? (node.namespaceURI === SVG_NS ? node.attrs.find((attr) => attr.name === "href" && attr.namespace === XLINK_NS) : undefined);
function eachLink(html, found, { saved = false } = {}) {
  const blocks = new Set();
  const anchors = [];
  const walk = (node) => {
    for (const child of node.childNodes ?? []) {
      const block = child.attrs?.find((attr) => attr.name === "data-block-id")?.value;
      if (block !== undefined) blocks.add(block);
      if (isLink(child) && (saved || !child.attrs.some((attr) => attr.name === "download"))) anchors.push(child);
      walk(child.tagName === "template" ? child.content : child);
    }
  };
  // (One without a byte order mark first read as the render reads it, parseReport: the same tree, and the one the page's checks
  // read of the same text while its page is made, render/report-tree.mjs sharingTrees.)
  walk(html.startsWith("\uFEFF") ? parse(html, { sourceCodeLocationInfo: true }) : parseReport(html));
  // A link the parser reads more than once (an <a> never closed, opened again in each block after it, all with its start tag's
  // place) is one tag of the file: found once, at its first reading, its end tag the one a later reading has (the </a> that
  // closes it at last), so that gallery check says it once, not once a block (5a-O's re-review).
  const readings = new Map();
  for (const anchor of anchors) {
    const at = anchor.sourceCodeLocation;
    const start = at?.startTag?.startOffset;
    if (start === undefined) readings.set(Symbol(), { anchor, at });
    else if (!readings.has(start)) readings.set(start, { anchor, at });
    else if (at.endTag) readings.get(start).at = { ...readings.get(start).at, endTag: at.endTag };
  }
  for (const { anchor, at } of readings.values()) found(anchor, urlText(hrefAttr(anchor)?.value ?? ""), at, blocks);
}
// Where a link is in the file: its tags (its end tag null where the file writes none), the href attribute the browser opens (an SVG
// link's xlink:href where it has no href), whether it is an <area> (no words: its href taken off, not its tags) and a page block's
// icon elements (its .doc-link-mention-icon children).
const placesOf = (anchor, at) => ({
  start: at.startTag, end: at.endTag ?? null, hrefAt: at.attrs?.href ?? (hrefAttr(anchor)?.namespace ? at.attrs?.["xlink:href"] ?? null : null), area: anchor.tagName === "area",
  icons: classesOf(anchor).includes(MENTION) ? (anchor.childNodes ?? []).filter((each) => each.tagName && classesOf(each).includes(MENTION_ICON) && each.sourceCodeLocation).map((each) => each.sourceCodeLocation) : [],
});
// The path to another document a link's href names (a relative path, or a file: URL's: `absolute`), or null.
const documentPathOf = (href) => {
  const file = /^file:/i.test(href) ? readReference(href) : null;
  if (file?.kind === "file") return documentTarget(file.path) ? { path: file.path, absolute: true } : null;
  return href && !LEAVES.test(href) && documentTarget(decodedPath(href)) ? { path: decodedPath(href) } : null;
};
/**
 * The links of `html` to other documents (above): [{ href, path (decoded, its query and fragment off), absolute (a file: URL's),
 * target (a page block's data-doc-target, or null), line, start, end (its tags' places; end null where the file writes no end tag),
 * hrefAt (its href attribute's), icons (a page block's icon elements in it) }].
 */
export function documentLinksOf(html) {
  const found = [];
  eachLink(html, (anchor, href, at) => {
    const named = documentPathOf(href);
    if (!named || !at?.startTag) return;
    const target = anchor.attrs.find((attr) => attr.name === "data-doc-target")?.value?.trim() || null;
    found.push({ href, ...named, target, line: at.startLine, ...placesOf(anchor, at) });
  });
  return found;
}
/**
 * `html` with its links to other documents of the folder their words alone (above); a page block's icon goes with its link, as 0.4.3's
 * export of a page alone took it (render/page-link-rewrite.mjs rewritePageLinks: the kit drew an icon left behind as a globe, 5a-O).
 */
export const withoutDocumentLinks = (html) => withLinksWritten(html, documentLinksOf(html).map((link) => ({ link, to: null })));

/**
 * `html` with its links as an offline file of it holds them (5a-O): those to other documents of the folder their words alone
 * (documentLinksOf's, as withoutDocumentLinks takes them), and so each to the reader's own computer, a link to save too
 * (../shared/local-link.mjs localLink: a file: address, a disk's or a network share's path, a path from the server's root,
 * Gallery's address on this computer; the view copy's rule, 5a-Q), which leads nowhere on another's, or to their own, and
 * would carry a path or an address of this computer to them; a link with no scheme of its own (//host/…) the http address the
 * page read it as (withScheme), never a share of the network as the file opened from a disk would read it. A path from the
 * document's folder to a file, a web address, mailto:, a block of the page and a server of this computer that is no Gallery's
 * (the author's localhost:3000) as they are. A link the file writes no end tag of (eachLink) is taken out the same: its start
 * tag off (a page block's icon with it), its words where they are.
 */
export function exportedLinks(html) {
  const written = [];
  eachLink(html, (anchor, href, at) => {
    if (!at?.startTag) return;
    const saved = anchor.attrs.some((attr) => attr.name === "download");
    const link = placesOf(anchor, at);
    // An address of this computer's in an attribute the browser does not open (5a-Q2's review: an href written twice, after the
    // first; an SVG link's xlink:href beside its href; xlink:href on an HTML link): taken off as well, the file carries it otherwise.
    link.hrefs = hrefSpans(html, at.startTag);
    const strays = link.hrefs.filter((span) => span.start !== link.hrefAt?.startOffset && localLink(span.value));
    // Judged as the address it opens (localLink reads //host/… as withScheme writes it, 5a-O's review: //127.0.0.1:8080/#~fp-…
    // was let by, then written whole); one left is written so.
    const shown = withScheme(href);
    if ((!saved && documentPathOf(href)) || localLink(href)) written.push({ link, to: null });
    else if (shown !== href && link.hrefAt) written.push({ link, to: shown, drop: strays });
    else if (strays.length) written.push({ link, to: undefined, drop: strays });
  }, { saved: true });
  return withLinksWritten(html, written);
}

// Each attribute of the start tag at `tag` (a parse5 location) that names an address as a link's href does (href, xlink:href, in
// any case; one written twice too, which the parser's tree leaves out): { start, end (the file's offsets), value (as a browser
// reads it: its character references decoded, urlText's) }. The tag's text read as the HTML tokenizer reads a start tag's
// attributes; each value decoded by parse5 itself.
function hrefSpans(html, tag) {
  const text = html.slice(tag.startOffset, tag.endOffset);
  const spans = [];
  const space = (char) => char === " " || char === "\t" || char === "\n" || char === "\f" || char === "\r";
  let at = 1;
  while (at < text.length && !space(text[at]) && text[at] !== "/" && text[at] !== ">") at++;
  for (;;) {
    while (at < text.length && (space(text[at]) || text[at] === "/")) at++;
    if (at >= text.length || text[at] === ">") break;
    const start = at++;
    while (at < text.length && !space(text[at]) && !"/>=".includes(text[at])) at++;
    const name = text.slice(start, at).toLowerCase();
    let next = at;
    while (next < text.length && space(text[next])) next++;
    if (text[next] === "=") {
      next++;
      while (next < text.length && space(text[next])) next++;
      if (text[next] === '"' || text[next] === "'") {
        const close = text.indexOf(text[next], next + 1);
        next = close === -1 ? text.length : close + 1;
      } else while (next < text.length && !space(text[next]) && text[next] !== ">") next++;
      at = next;
    }
    if (name === "href" || name === "xlink:href") {
      const value = parseFragment(`<i ${text.slice(start, at)}>`).childNodes[0]?.attrs?.[0]?.value ?? "";
      spans.push({ start: tag.startOffset + start, end: tag.startOffset + at, value: urlText(value) });
    }
  }
  return spans;
}

/**
 * The links of `html` 复制页面内容 writes by the address that opens them from another program (the folder runtime's transferMarkdown,
 * as 0.4.3's workspace wrote them: its transfer service's pageMarkdown, gone with it in 5a-G; 5a-O): each to another document (documentLinksOf's, `path`
 * and `absolute` as it gives them) and each to a block `html` holds (#<its data-block-id>: `block`), as { href, target, block (or
 * null), start, end, hrefAt, icons }.
 */
export function addressedLinksOf(html) {
  const found = [];
  eachLink(html, (anchor, href, at, blocks) => {
    if (!at?.startTag || !at.attrs?.href) return;
    if (href.startsWith("#")) {
      const block = decodedPath(href.slice(1));
      if (blocks.has(block)) found.push({ href, target: null, block, ...placesOf(anchor, at) });
      return;
    }
    const named = documentPathOf(href);
    const target = anchor.attrs.find((attr) => attr.name === "data-doc-target")?.value?.trim() || null;
    if (named) found.push({ href, ...named, target, block: null, ...placesOf(anchor, at) });
  });
  return found;
}
/**
 * `html` with each of `written` ([{ link (documentLinksOf's or addressedLinksOf's), to }]) as `to` says: its href written anew (a
 * string), or its words alone (null: its tags off, its start tag alone where the file writes no end tag, and a page block's icon
 * with them); nothing else of it changed. An edit inside a range another takes out whole (a link drawn in a page block's icon,
 * <svg><a href=…>, the icon's element cut with its link) is none: what holds it goes, and cutting it too would have moved the
 * outer cut onto the text after it (5a-O's re-review: <p><a class="doc-link-mention" href=…><span class="doc-link-mention-icon">
 * <svg><a href=…>…</a></svg></span>块</a> 后面的字</p> lost all after it, or kept "span>块").
 */
export function withLinksWritten(html, written) {
  const edits = new Map(); // where an edit starts -> [where it ends, what it puts]: a link the parser reads twice is one tag of the file
  const cut = ({ startOffset, endOffset }) => edits.set(startOffset, [endOffset, ""]);
  for (const { link, to, drop = [] } of written) {
    // An <area> has no words: its href attributes taken off (exportedLinks' `hrefs`, else the one it opens), the area kept.
    if (to === null && link.area) (link.hrefs ?? [link.hrefAt].filter(Boolean).map(({ startOffset, endOffset }) => ({ start: startOffset, end: endOffset }))).forEach(({ start, end }) => edits.set(start, [end, ""]));
    else if (to === null) [link.start, link.end, ...link.icons].filter(Boolean).forEach(cut);
    else if (typeof to === "string" && link.hrefAt) edits.set(link.hrefAt.startOffset, [link.hrefAt.endOffset, `href="${String(to).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`]);
    if (to !== null) for (const { start, end } of drop) edits.set(start, [end, ""]);
  }
  // From the first on, each starting inside the range of one kept before it dropped; then cut from the last back.
  const kept = [];
  for (const edit of [...edits].sort(([a], [b]) => a - b)) if (!kept.length || edit[0] >= kept.at(-1)[1][0]) kept.push(edit);
  return kept.reverse().reduce((text, [at, [end, put]]) => `${text.slice(0, at)}${put}${text.slice(end)}`, html);
}

// The document at `place` as an export reads it (`prepare`'s text), put in a file of a temporary folder of the system's beside
// nothing of the user's: a place whose base and resource root are the document's own (its references read from where it is).
async function prepared(place, prepare) {
  const folder = await fs.mkdtemp(path.join((await import("node:os")).tmpdir(), "gallery-export-"));
  const file = path.join(folder, path.basename(place.sourcePath));
  await fs.writeFile(file, prepare({ slug: place.fileId, html: await fs.readFile(place.sourcePath, "utf8"), place }));
  return { place: Object.freeze({ ...place, sourcePath: file }), done: () => fs.rm(folder, { recursive: true, force: true }) };
}
