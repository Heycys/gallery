import { embedReferences } from "./asset-references.mjs";
import { pruneUnusedKitTags, withKitTags } from "./assets.mjs";
import { currentCatalog, describeLine, descriptionsOf } from "../shared/component-catalog.mjs";
import { COMPONENTS } from "../shared/components/index.mjs";
import { withLook } from "./page-root.mjs";
import { needPlace, needResolver } from "../core/documents/place.mjs";
import { embedDatabaseIcons } from "./database-icons.mjs";
import { embedIcon } from "./emoji.mjs";
import { embedFrames } from "./embeds.mjs";
import { embedFiles } from "./files.mjs";
import { embedImages } from "./images.mjs";
import { drawPageChips, linkTargets } from "./page-chips.mjs";
import { hasClass } from "../shared/html-tree.mjs";
import { packagesOf, withPackageTags } from "./package-files.mjs";

// The tag of the kit's runtime, as withKitTags leaves it.
const RUNTIME_TAG = /<script\b[^>]*\bdata-doc-kit="runtime"[^>]*><\/script>/;

// What the kit is told of the workspace's other packages, those `used` by the page being told with
// their files (withPackageTags), right after its runtime and before anything can ask
// (src/shared/component-catalog.mjs: where the scan read the same). All of them, for a page can come
// to hold an instance of any (a paste, the "/" menu), and those that do not load too, for its note to
// say why. The preview's alone (data-doc-dev): a copy or an export holds what it uses.
function withDescriptions(html, catalog, used, nonce = null) {
  const lines = descriptionsOf(catalog).filter(({ id }) => !used.some((found) => found.id === id)).map(describeLine).join(" ");
  return lines ? html.replace(RUNTIME_TAG, (tag) => `${tag}\n  <script data-doc-dev${nonce ? ` nonce="${nonce}"` : ""}>${lines}</script>`) : html;
}

// An untitled document's <title>, empty as its title is (the page's title saying 未命名文档 in gray,
// docs/editor.md "Title"), names it so wherever it is shown: the page opened on its own, an export, in
// the page's language (English for lang="en" or "en-…", as the kit's words go: kit/words.js).
const EMPTY_TITLE = /(<title\b[^>]*>)\s*(<\/title>)/i;
export function untitledTitle(html) {
  if (!EMPTY_TITLE.test(html)) return html;
  const english = /^en\b/i.test(/<html\b[^>]*\slang=["']?([^"'\s>]*)/i.exec(html)?.[1] ?? "");
  return html.replace(EMPTY_TITLE, (_, open, close) => `${open}${english ? "Untitled" : "未命名文档"}${close}`);
}

/**
 * A report's source as it is shown: the preview server's page and a build's file alike, the same
 * steps in the same order. The shared tags an older source writes that it never uses are dropped
 * (`removed` names them), every shared tag it needs and does not write is put in (withKitTags: a
 * source writes none; the reader's display settings, ui.js, among them), those of the component
 * packages it has instances of after them (withPackageTags: a kit's file their manifests name is one
 * it needs), the look the document shows on its <html> (`looks.shown(place)`, the runtime's look service: its doc.json's
 * `look` over its folder's default, gallery.json's; the attributes the kit's tokens read,
 * shared/document-look.mjs; what the file writes of them taken off, those files being their one home), and the page's icon, its databases' option icons (database-icons.mjs, whatever `files` says, as the page's icon), its image blocks' pictures, its file blocks' files, its embeds' frames and then every other reference
 * to a file of its folder (a picture in a table cell, a link, a CSS background…) are put in (`mode`
 * "preview" serves them from the report's folder, "export" embeds them as data: URLs;
 * render/emoji.mjs, images.mjs, files.mjs, embeds.mjs, asset-references.mjs), and last its page blocks
 * are drawn with the title and icon their documents have now (page-chips.mjs); an untitled document's
 * empty <title> says 未命名文档 (untitledTitle). A new kind of media
 * block joins here, once. `files` false (an export without its files and images: the workbench's
 * 导出) leaves every reference but the icon's as its link to the report's folder; "cards" shows those of its cards and its
 * styles alone (showCardFiles: a page only its charts are pictured on). In "preview" the kit
 * is told of the other component packages too. `place`: where the document is (its fileId, where its
 * references are read from: src/core/documents/place.mjs), which every step takes; `places`, the resolver of its folder
 * (the documents its page blocks name: page-chips.mjs linkTargets); `looks`, its runtime's look service
 * (a folder runtime's, src/server/folder-runtime.mjs; a scratch folder's, src/cli/scratch-documents.mjs); none of them
 * is an error. `kit(asset)`: where the kit's tags
 * load their file from (the preview server names each file by its stamp, which a browser
 * keeps it under: src/server/stamps.mjs); by default its public path.
 */
export function renderReportHtml(html, { place, places, looks, mode = "export", files = true, kit, catalog, nonce = null }) {
  needPlace(place, "renderReportHtml");
  needResolver(places, "renderReportHtml");
  if (typeof looks?.shown !== "function") throw new Error("renderReportHtml needs the look service of the document's runtime: none was given");
  const { html: tagged, removed } = withShownTags(html, { kit, catalog, describe: mode === "preview", nonce });
  const options = { place, mode };
  const shown = embedDatabaseIcons(embedIcon(withLook(tagged, looks.shown(place)), { ...options, nonce }), options);
  const embedded = files === "cards" ? showCardFiles(shown, options) : files ? showDocumentFiles(shown, options) : shown;
  return { html: untitledTitle(drawPageChips(embedded, { targetOf: linkTargets(place, places), mode })), removed };
}

/**
 * The files of the document at `place` that `html` names (its pictures, its file blocks' links, its embeds' frames, its other
 * references: srcset, CSS) where the preview serves them (`mode` "preview"), or embedded (an export): what renderReportHtml
 * does of them, and a local folder's Gallery document's page alone (src/server/folder-runtime.mjs: its own place, whose look
 * is not read as a workspace's document's, 2a).
 */
export function showDocumentFiles(html, { place, mode = "export" }) {
  const options = { place, mode };
  return embedReferences(embedFrames(embedFiles(embedImages(html, options), options), options), options);
}

/** The most the files a page of its charts holds may weigh (as data: addresses): showCardFiles. */
export const CARD_FILES_MOST = 8 * 1024 * 1024;
// A card's (figure.doc-figure: a chart or a drawing, src/editor/components/figure/) element, or a <style> of the document's.
const ofCard = (node) => {
  if (node.tagName === "style") return true;
  for (let at = node; at; at = at.parentNode) if (at.tagName === "figure" && hasClass(at, "doc-figure")) return true;
  return false;
};

/**
 * The files of the document at `place` its cards show (a picture, a font of its styles: embedReferences `within`), embedded,
 * `most` bytes of them in their order, and none else: a whole page's charts are pictured on such a page (../transfer/export.mjs
 * a Markdown export's, ../server/gallery-export.mjs galleryChartsPage 复制为富文本's), made in the server's thread and handed
 * to a browser whole, where an image block's picture, a file block's attachment or a table's picture would be text it never
 * shows (a chart and 80 MB of attachments took the heap past 2 GB). What stays as written loads nothing there (src/transfer/
 * browser.mjs keepToItself).
 */
export function showCardFiles(html, { place, most = CARD_FILES_MOST }) {
  return embedReferences(html, { place, mode: "export", within: ofCard, most });
}

/**
 * A local folder's Gallery document's own files on its page (src/server/folder-runtime.mjs galleryFiles, before the pipeline
 * renders it with a stand-in place whose folder holds nothing): its databases' option icons (database-icons.mjs: a picture of
 * the folder's, served where the folder serves it, which the stand-in place cannot find) and every file showDocumentFiles
 * shows, by the document's own place. renderReportHtml's embedDatabaseIcons then leaves those databases as they are (5a-N:
 * with none carried, a board the page drew as it opened, before its editor listened, showed the default mark).
 */
export function showOwnFiles(html, { place, mode = "export" }) {
  return showDocumentFiles(embedDatabaseIcons(html, { place, mode }), { place, mode });
}

/**
 * The steps of a page's showing that no document's slug takes part in, shared by a document's page
 * (renderReportHtml) and a custom page's (./page-html.mjs): the shared tags the source writes and
 * never uses dropped (`removed` names them), every shared tag it needs put in (withKitTags; with
 * `page`, those every custom page loads, the board's, and the reader's display settings, ui.js, which
 * there handle the theme alone), those of the component packages it has instances of after them
 * (withPackageTags), and with `describe` (the preview's document page) what the kit is told of the
 * workspace's other packages. Resolves to { html, removed, packages }.
 */
export function withShownTags(html, { kit, page = false, describe = false, catalog = null, nonce = null, frames = Boolean(nonce) }) {
  const packages = packagesOf(html, catalog);
  const { html: kept, removed, used } = pruneUnusedKitTags(html, [...COMPONENTS, ...packages], { code: !frames });
  const tagged = withPackageTags(withKitTags(kept, { used, page, nonce, frames, ...(kit ? { href: kit } : {}) }), packages, { nonce });
  return { html: describe ? withDescriptions(tagged, catalog ?? currentCatalog(), packages, nonce) : tagged, removed, packages };
}
