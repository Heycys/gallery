import { withLook } from "../render/page-root.mjs";
import { placeAll } from "../render/report-tree.mjs";
import { pageHtml, presentStyle } from "./page-pipeline.mjs";
import { versionScript } from "./page-scripts.mjs";
import { projectHtml } from "./project-html.mjs";
import { nonced } from "./trusted-page.mjs";

// A document's page with no editor on it, made of a text and nothing of a folder (docs/embed.md):
// what a folder's frozen page (./folder-runtime.mjs frozenPage: 历史版本's version, the review's page as it was, 演示视图, 下载为图片)
// and a snapshot's page (./snapshot-page.mjs) share. Whatever names a folder (its documents' places and resolver, its look
// service, where the kit and the pictures are served, the scripts a page of it carries) is handed in; this module reads no
// file and knows no folder.
//
// The steps, in the order a frozen page has always taken them: the shared pipeline (./page-pipeline.mjs pageHtml: the view, the
// kit's tags, the trusted page's marks, the language, the drop and link guards; no workspace query route), then the frozen
// script first in its head unless the page is live (`live`: the live script of the rendered page, ./page-scripts.mjs
// liveReloadScript; none: ./page-scripts.mjs versionScript, the page's storage its own), the presented style (the display
// button hidden), the caller's snippets (`head`, `body`: each nonced already), its look on its <html> and its addresses
// scoped under `base` (./project-html.mjs; none for a page served at the server's root).

/**
 * Text `text` made a page read with no editor: a string of HTML. Options: `place`, `places`, `looks`, `kit`, `view` (pageHtml's);
 * `live(html)` (none: frozen); `look` (withLook's: the look on its <html>); `base` (projectHtml's, null for none); `head` and
 * `body`, Gallery's own snippets for the end of its head and of its body, in order (nonced: ./trusted-page.mjs).
 */
export function composeFrozenPage(text, { place, places, looks, kit, view = null, live = null, look = null, base = null, head = [], body = [] }) {
  let { html } = pageHtml(text, { place, places, looks, kit, workspace: false, view, ...(live ? { live } : {}) });
  html = placeAll(html, [
    ...(live ? [] : [{ where: "head-start", text: nonced(versionScript, 1) }]),
    { where: "head-end", text: presentStyle },
    ...head.map((snippet) => ({ where: "head-end", text: snippet })),
    ...body.map((snippet) => ({ where: "body-end", text: snippet })),
  ]);
  return projectHtml(withLook(html, look), base);
}
