import { renderReportHtml } from "../render/report-html.mjs";
import { placeAll, settleDocument, sharingTrees } from "../render/report-tree.mjs";
import { needPlace, needResolver } from "../core/documents/place.mjs";
import { guardDrops } from "../shared/drop-guard.mjs";
import { keepFocus } from "../shared/keep-focus.mjs";
import { guardTargets } from "../shared/link-guard.mjs";
import { languageScript } from "../shared/i18n/index.mjs";
import { QUERY_ROUTE, WORKSPACE_GLOBAL } from "../shared/workspace-query.mjs";
import { FOLDER_FILE_ROUTE } from "../shared/media.mjs";
import { PICTURES_GLOBAL } from "../shared/workspace-address.mjs";
import { randomBytes } from "node:crypto";
import { NONCE_MARK, nonceKeeper, nonced, trustView } from "./trusted-page.mjs";
import { projectedScript } from "./project-html.mjs";

// The document page's pipeline, one for both kinds of project (docs/render.md "Live preview", docs/folders.md
// "The page"): a file's text made the page a browser is served, the same steps in the same order for a Gallery
// workspace's document (./routes.mjs) and a local folder's (./folder-runtime.mjs):
//   read the file -> view (a format's: a local folder's Markdown made a document page; a workspace's is the
//   edit service's text already) -> instrument (the editor put on it: none for a page that does not edit) ->
//   renderReportHtml (the kit's tags, the look, the pictures and files of its folder) -> the server's scripts:
//   the live script (`live`, made of the rendered page: it names the stamps of the files it shows), the UI's
//   language, where a block's context.workspace reads the workspace (`workspace`), where a visual block's pictures
//   are, the guard against a file dropped where the page takes none, and what the instrument puts in the head.
// Every page it makes is the trusted page's (./trusted-page.mjs, stage 1e): Gallery's scripts carry the nonce mark (the
// render's kit and package tags, each snippet here), the document's view is made the trusted page's (trustView: its
// scripts marked and run nowhere, its meta refresh inert, the chart frames' config in), and the page goes out by the one
// door that puts a fresh nonce in and the policy that names it (sendTrusted, freshPage).
// What a page adds after (the editor's snippet, the checks' note, the presented style) stays its runtime's.

// Where a block's context.workspace reads the workspace, said to the kit by a page this server serves (a
// document's and a custom page's alike, presented too), in a script of the server's (data-doc-dev): no
// export or copy of the view holds it, so that the kit there says the workspace is offline, and the kit's
// own files name no address of the server's (render/kit/runtime/workspace.js).
export const workspaceScript = nonced(`<script data-doc-dev>document.currentScript.remove(); globalThis.${WORKSPACE_GLOBAL} = ${JSON.stringify(QUERY_ROUTE)};</script>`, 1);
// Where a local folder's pictures of a document are (its picture route, shared/media.mjs FOLDER_FILE_ROUTE, scoped under the
// folder's base as the page's addresses are: ./project-html.mjs), said to the kit by every page made here in a script of the
// server's (data-doc-dev): a visual block's picture of a path is drawn through it (render/kit/visual.js), and no export or copy
// of the view holds it, so that the kit's own files name no address of the server's and an export shows its alt.
export const picturesScript = nonced(`<script data-doc-dev>document.currentScript.remove(); globalThis.${PICTURES_GLOBAL} = ${JSON.stringify(FOLDER_FILE_ROUTE)};</script>`, 1);
// A file or a link dragged in and let go where the page does not take it: never opened in a tab of its own
// (shared/drop-guard.mjs), on a document's page however it is shown (edited, presented, a version) and on a
// custom page; the editor's own drops come first (editor/page/drop-in/).
export const dropGuardScript = nonced(`<script data-doc-dev>document.currentScript.remove(); (${guardDrops})(window);</script>`, 1);
// A link whose target (its own, or the document's <base target>) names another window than the page's own (_top, _parent, a
// name): never followed there, so that it never takes the workbench away (shared/link-guard.mjs, 5a-Q2), on the same pages.
export const linkGuardScript = nonced(`<script data-doc-dev>document.currentScript.remove(); (${guardTargets})(window);</script>`, 1);
// The focus Chrome takes from the page as a frame in a process of its own joins the window, given back (shared/keep-focus.mjs): from
// the page's start, a press before its editor is there included, on the same pages.
export const keepFocusScript = nonced(`<script data-doc-dev>document.currentScript.remove(); (${keepFocus})(window);</script>`, 1);
/** The UI's language on the page's root (data-ge-language), before the kit draws its chrome: its own words follow it (src/render/kit/words.js). */
export const languageTag = () => nonced(`<script data-doc-dev>${languageScript()}</script>`, 1);

// Before the end of the head (`tag` "head") or of the body ("body"), and first in the head, before the page's own tags
// (the kit's among them): where the tree says, a place the parser reads a tag at (render/report-tree.mjs placeAll), never
// where a pattern of the text finds "</head>" (a <style> or a comment of the document's may hold one).
export const insertBefore = (html, tag, snippet) => (snippet ? placeAll(html, [{ where: `${tag}-end`, text: snippet }]) : html);
export const insertFirst = (html, snippet) => (snippet ? placeAll(html, [{ where: "head-start", text: snippet }]) : html);
// A presented page's display button hidden (the kit's ui.js: a reader's view has the workbench's controls).
export const presentStyle = "<style data-doc-present>.doc-display { display: none !important; }</style>";

/**
 * Text `text` of the document at `place` (src/core/documents/place.mjs; `places` the resolver of its folder and `looks`
 * the look service, its runtime's, which say where its files are and what look it shows; none is an error) made its page (above): { html, snippet (the instrument's, for the end of the
 * body), whole (false when the instrument failed: `failed(error)` is told, and the page is shown without it) }.
 * `view(text)`: the format's page of the text (none: the text is one); `instrument(html)` -> { html, snippet,
 * head }; `place`, `places`, `looks`, `kit`: renderReportHtml's; `live(html)`: the live script of the rendered page, or
 * none; `workspace`: with the workspace's query route (a local folder's page has none). `apart`: the editor's map held apart
 * while the page is made (holdMapApart below): { …, apart } then, which the caller puts back in the page it made (putMapBack).
 */
export function pageHtml(text, options) {
  return sharingTrees(() => madePage(text, options));
}
// (Its steps read the page's texts as trees, each text once: render/report-tree.mjs sharingTrees.)
function madePage(text, { place, places, looks, kit, view = null, instrument = null, live = null, workspace = true, failed = () => {}, apart = false }) {
  needPlace(place, "pageHtml");
  needResolver(places, "pageHtml");
  let html = view ? view(text) : text;
  let snippet = "";
  let head = "";
  let scripts = { head: 0, snippet: 0 }; // how many scripts the instrument says each of its snippets holds (nonced)
  let whole = true;
  if (instrument) {
    try {
      ({ html, snippet = "", head = "", scripts = { head: 0, snippet: 0 } } = instrument(html));
    } catch (error) {
      whole = false;
      failed(error);
    }
  }
  // The page as a build writes it (render/report-html.mjs), its pictures served from the report's folder:
  // the reader's display settings (kit ui.js), which no source writes, are in, so the theme the workbench
  // asks for and its view copy go through them (the editor hides their button), and the page's icon is an
  // image from the start, never the system's emoji first.
  // Its end settled first (render/report-tree.mjs settleDocument: a start tag, comment or script it left open at its end
  // would take in what Gallery puts after it, the kit's tags and their nonce among them; a <select>, <template> or <svg> left
  // open would drop it, hold it inert or make it the SVG's: select-end), before anything is put in.
  html = settleDocument(html);
  ({ html } = renderReportHtml(html, { place, places, looks, mode: "preview", kit, nonce: NONCE_MARK }));
  ({ html } = trustView(html));
  // Gallery's own, each a snippet of a known number of scripts (nonced refuses one that holds another), placed where the tree says.
  html = placeAll(html, [
    { where: "head-start", text: nonceKeeper },
    ...(live ? [{ where: "head-end", text: nonced(live(html), 1) }] : []),
    { where: "head-end", text: languageTag() },
    ...(workspace ? [{ where: "head-end", text: workspaceScript }] : []),
    { where: "head-end", text: picturesScript },
    { where: "head-end", text: dropGuardScript },
    { where: "head-end", text: linkGuardScript },
    { where: "head-end", text: keepFocusScript },
    ...(head ? [{ where: "head-end", text: nonced(head, scripts.head) }] : []),
  ]);
  const held = apart ? holdMapApart(snippet) : null;
  return { html, snippet: nonced(held ? held.snippet : snippet, scripts.snippet), whole, apart: held && { mark: held.mark, text: held.text } };
}

// The editor's map held apart while its page is made (md-s11, 2026-12-12). The instrument's snippet (src/editor/service.mjs
// preview) starts with the map, JSON in a script of Gallery's (shared/escape.mjs scriptJson: no "<" in it), megabytes on a big
// document's page (4.5 MB of a Markdown file of 1 MB's 6.6 MB), which every step after read again as a tree: nonced, the
// checks of where Gallery's tags go (render/report-tree.mjs placeAll), projectHtml. Held apart, a mark of a few letters stands
// in its place until the page is made, and the map is put back where the mark is, its addresses scoped as projectHtml scopes
// a script of Gallery's (putMapBack: projectedScript). Every reading of the page is the same with either: the map's text
// holds no "<", no NUL and no CR, and is not all blanks, as the mark is not, so that wherever the parser reads the
// script's start tag (a script's text, or text of foreign content, where a script's start tag does not change the
// tokenizer's state) it reads that text to the same "</script>" and nothing else of the page differently, its offsets after
// it moved by the difference alone; where a <meta> is read as an element (placeAll's check) a <script> is one too, its text
// the map's, so that what projectHtml would have made of the map there is what putMapBack makes of it. A snippet of
// another shape (no map first, a "<" before its end tag, a NUL or a CR in it) is not held apart: read whole, as before.
const MAP_START = '<script type="application/json" id="doc-edit-map" data-doc-dev>';
export function holdMapApart(snippet) {
  if (typeof snippet !== "string" || !snippet.startsWith(MAP_START)) return null;
  const from = MAP_START.length;
  const end = snippet.indexOf("<", from);
  if (end <= from || !snippet.startsWith("</script>", end)) return null;
  const text = snippet.slice(from, end);
  if (/[\0\r]/.test(text) || !/\S/.test(text)) return null;
  const mark = `gm${randomBytes(12).toString("hex")}`;
  return { snippet: snippet.slice(0, from) + mark + snippet.slice(end), mark, text };
}

/** Page `page` (made with `apart`, pageHtml's: { mark, text }, or none) with the editor's map put back where its mark is, its addresses scoped under `base` as projectHtml scopes them. */
export function putMapBack(page, apart, base) {
  if (!apart) return page;
  const at = page.indexOf(apart.mark);
  if (at === -1 || page.indexOf(apart.mark, at + 1) !== -1) throw new Error("the editor's map held apart is not where its mark was put, once");
  return page.slice(0, at) + projectedScript(apart.text, base) + page.slice(at + apart.mark.length);
}
