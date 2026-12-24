import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseFragment } from "parse5";
import { CHART_SCRIPT_KINDS, pagePolicy, policyText } from "../core/security.mjs";
import { documentScripts } from "../render/chart-scripts.mjs";
import { withRootAttributes } from "../render/page-root.mjs";
import { parseReport, placeAll } from "../render/report-tree.mjs";
import { escapeAttribute, escapeText, scriptJson } from "../shared/escape.mjs";
import { inLanguage, t } from "../shared/i18n/index.mjs";
import { diskFiles } from "../shared/disk-files.mjs";
import { globalPlaces } from "../shared/gallery-paths.mjs";
import { serve } from "../shared/http.mjs";
import { sameFile } from "../shared/same-file.mjs";
import { FILE_SANDBOX, WEB_SANDBOX } from "../shared/web-links.mjs";

// The trusted page (stage 1e; src/core/security.mjs; docs/render.md
// "The trusted page"): every page Gallery serves that shows a document's HTML (a workspace's document edited, read,
// presented, a version of 历史版本, the review's "before", a custom page, a local folder's page, the picture 下载为图片
// takes) runs Gallery's scripts alone:
//   - each script Gallery puts in carries the response's nonce, put on where Gallery writes it, never by an attribute the
//     document could write too (data-doc-dev, data-doc-kit): the kit's tags (render/assets.mjs withKitTags with `nonce`),
//     a package's (render/package-files.mjs), the descriptions of the packages (render/report-html.mjs), the server's own
//     snippets (`nonced`), and what the editor loads later carries the nonce its entry script kept (editor/page/ui.mjs
//     pageNonce). In the HTML kept for a page (the page cache) the nonce is NONCE_MARK, random for this process and never
//     served: each answer puts a fresh nonce in its place (`sendTrusted`, `freshPage`), and the policy names that one;
//   - the policy (src/core/security.mjs pagePolicy): scripts by that nonce alone; pictures, fonts and fetches to Gallery's
//     own origin and data: (the folder's 显示网上的图片 lets pictures of the web in); frames of the chart sandbox, and of
//     the web only where an embed block is; no plugin, no <base>, no form; framed by Gallery's pages alone. A page that
//     forgets it is a hole, so every such page goes out through `sendTrusted` (or carries `freshPage`'s header), whether it
//     holds a nonce or not;
//   - the document's view (`trustView`, its file never touched): each of its running scripts marked with what the judge
//     made of it (data-doc-script: render/chart-scripts.mjs; one that is not a chart's shows a placeholder where it stands,
//     PLACEHOLDER_STYLE), each <meta http-equiv="refresh"> made inert (the policy does not govern it: it would take the
//     page, and the workbench's frame with it, to another address), each frame of its own words (<iframe srcdoc>) sandboxed
//     (its links would take the workbench away: frameMarks, 5a-Q2), each shadow tree it declares open (a closed one hides its
//     links from the page's guard of them: shadowMarks), and the chart frames' config (the sandbox's address,
//     the document's chart scripts, the types they define) first in the head for chart-frames.js.

/** The nonce mark of the HTML kept for a page: random for the process, never served (each answer's own nonce in its place). */
export const NONCE_MARK = `gn${randomBytes(18).toString("hex")}`;
const MARK_ATTRIBUTE = ` nonce="${NONCE_MARK}"`;

// The chart frame's address in the HTML kept for a page, put in as each answer goes out (the chart sandbox's port and its
// files' stamp are the server's now, not the page's when it was made).
const FRAME_MARK = `gf${randomBytes(12).toString("hex")}`;

/**
 * A snippet Gallery wrote, holding `count` scripts (its call says how many it wrote: a script of data, JSON, among them),
 * each of them given the nonce mark, last in its start tag, where the parser read that tag (never a pattern of the text):
 * the snippet is refused (an error) when the parser reads another number of scripts in it, or the text names another
 * number of "<script", so that a document's words that found their way into it (a JSON value that ended its script: none
 * since every JSON is written by shared/escape.mjs scriptJson) never get the nonce. A script of the snippet that names a
 * nonce of its own keeps it (none of Gallery's does).
 */
export function nonced(snippet, count) {
  if (!snippet) return snippet;
  if (!Number.isInteger(count)) throw new Error("nonced: how many scripts the snippet holds is its caller's to say");
  const scripts = [];
  const visit = (node) => {
    if (node.tagName === "script") scripts.push(node);
    for (const child of node.childNodes ?? []) visit(child);
    if (node.content) visit(node.content);
  };
  visit(parseFragment(snippet, { sourceCodeLocationInfo: true }));
  const written = (snippet.match(/<script\b/gi) ?? []).length;
  if (scripts.length !== count || written !== count || scripts.some((node) => !node.sourceCodeLocation?.startTag)) {
    throw new Error(`a snippet of Gallery's holds ${scripts.length} script(s) (${written} written), not ${count}: refused, none of it given the nonce`);
  }
  let out = "";
  let cursor = 0;
  for (const node of scripts) {
    if ((node.attrs ?? []).some(({ name }) => name === "nonce")) continue;
    const at = node.sourceCodeLocation.startTag.endOffset - (snippet[node.sourceCodeLocation.startTag.endOffset - 2] === "/" ? 2 : 1);
    out += snippet.slice(cursor, at) + MARK_ATTRIBUTE;
    cursor = at;
  }
  return out + snippet.slice(cursor);
}

/**
 * The page's own nonce kept where the editor's modules and the kit read it (src/editor/page/ui.mjs pageNonce: what they load
 * later, a kit file, KaTeX, a package's tags, carries it; the maps and data of Gallery's they take are those of that nonce),
 * first in the head of every trusted page; a document cannot set it (none of its scripts runs), nor read it from an
 * attribute (a browser hides a nonce from the page's markup). Read past what a document's markup may name over
 * document.currentScript (an <img name="currentScript">, a <form name>: the document's named elements shadow its
 * properties), by the getters themselves, and kept as a property of the window no element's id shadows and no one changes.
 * It runs before any of the document's markup is read, and makes document.currentScript an own property of the document
 * that reads the getter, which no named element of the document's shadows after (an own property wins over a named one):
 * every later script of Gallery's that takes itself away (document.currentScript.remove()) finds itself.
 */
export const nonceKeeper = nonced(`<script data-doc-dev>(() => { const current = Object.getOwnPropertyDescriptor(Document.prototype, "currentScript").get; try { Object.defineProperty(document, "currentScript", { get: () => current.call(document), configurable: false, enumerable: true }); } catch {} const own = current.call(document); const nonce = own instanceof HTMLScriptElement ? Object.getOwnPropertyDescriptor(HTMLElement.prototype, "nonce").get.call(own) : ""; Object.defineProperty(globalThis, "__galleryNonce", { value: typeof nonce === "string" ? nonce : "", writable: false, configurable: false, enumerable: false }); own?.remove(); })();</script>`, 1);

/** A fresh nonce for one answer (base64 of 18 random bytes: src/core/security.mjs isNonce). */
export const freshNonce = () => randomBytes(18).toString("base64");

// The placeholder of a script of the document's that does not run on the trusted page (a mixed or other one: CHART_SCRIPT_KINDS
// placeholder), drawn by a stylesheet of Gallery's where the script stands (in the body: one in the head is no box), the
// page's own elements untouched; its words in the UI's language (data-ge-language, which the server puts on the root).
const blockedSelector = Object.entries(CHART_SCRIPT_KINDS).filter(([, kind]) => kind.placeholder).map(([name]) => `body script[data-doc-script="${name}"]`).join(", ");
const cssString = (text) => JSON.stringify(text);
const words = (language) => inLanguage(language, () => ({
  script: t("这段脚本在 Gallery 里不运行。要看它运行的样子，用顶栏「更多」里的「隔离预览」。"),
  handlers: t("这份文档里的行内事件和 javascript: 链接在 Gallery 里不运行。要看它们运行的样子，用顶栏「更多」里的「隔离预览」。"),
}));
const PLACEHOLDER_STYLE = (() => {
  const zh = words("zh");
  const en = words("en");
  return `<style data-doc-dev data-doc-blocked-style>
  ${blockedSelector} { display: block !important; box-sizing: border-box; max-width: var(--doc-width, 712px); margin: 12px auto !important; padding: 6px 12px !important;
    border-radius: 6px; background: light-dark(rgb(55 53 47 / 6%), rgb(255 255 255 / 6%)); color: transparent !important; font-size: 0 !important; line-height: 0 !important;
    white-space: normal !important; overflow: hidden !important; height: auto !important; user-select: none; cursor: default; }
  ${blockedSelector.split(", ").map((selector) => `${selector}::before`).join(", ")} { content: ${cssString(zh.script)}; display: block; color: var(--doc-muted, #787774); font: 13px/1.6 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
  ${blockedSelector.split(", ").map((selector) => `:root[data-ge-language="en"] ${selector}::before`).join(", ")} { content: ${cssString(en.script)}; }
  .doc-scripts-note { box-sizing: border-box; max-width: var(--doc-width, 712px); margin: 12px auto; padding: 6px 12px; border-radius: 6px;
    background: light-dark(rgb(55 53 47 / 6%), rgb(255 255 255 / 6%)); color: var(--doc-muted, #787774); font: 13px/1.6 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
  .doc-scripts-note::before { content: ${cssString(zh.handlers)}; }
  :root[data-ge-language="en"] .doc-scripts-note::before { content: ${cssString(en.handlers)}; }
</style>`;
})();

// The ids and attributes only Gallery gives its own elements (the editor's map, the chart frames' config, the custom page's
// map, a workspace snapshot, the editor's ids ge-…: what its scripts and the kit read off the page; the version's ghosts are
// put into the text before the view is made, and read as the last of the page):
// a document's element that names one has it renamed in the view (data-doc-was-…), so that what reads the page finds
// Gallery's alone; and each reader takes only the element of the page's own nonce besides.
const GALLERY_IDS = /^(?:doc-edit-map|doc-display-menu|doc-chart-frames|gallery-data|gallery-web|ge-.*)$/i;
const GALLERY_ATTRIBUTES = new Set(["data-ge-page", "data-doc-snapshot", "data-ge-hist-ghosts"]);


/**
 * Page `html` as the render made it with the nonce mark (render/report-html.mjs renderReportHtml with `nonce: NONCE_MARK`),
 * made the trusted page's view (above): { html, judged } (`judged`, documentScripts' of it). The chart frame's address is
 * a mark the answer fills in (freshPage's `frameSrc`).
 */
export function trustView(html) {
  const judged = documentScripts(html, { own: NONCE_MARK });
  const changes = [];
  for (const script of judged.scripts) {
    const reason = script.reason ? ` data-doc-script-reason="${escapeAttribute(script.reason.slice(0, 300))}"` : "";
    changes.push({ at: script.tagEnd, end: script.tagEnd, text: ` data-doc-script="${script.kind}"${reason}` });
  }
  for (const rename of documentMarks(html)) changes.push(rename);
  for (const rename of literalMarks(html)) changes.push(rename);
  for (const change of frameMarks(html)) changes.push(change);
  for (const change of shadowMarks(html)) changes.push(change);
  changes.sort((a, b) => a.at - b.at);
  let out = "";
  let cursor = 0;
  for (const { at, end, text } of changes) {
    if (at < cursor) continue;
    out += html.slice(cursor, at) + text;
    cursor = end;
  }
  out += html.slice(cursor);
  // Gallery's own, each where the tree says (render/report-tree.mjs placeAll): the chart frames' config first in the head,
  // where the page draws charts (chart-frames.js among its tags); the placeholders' style; a note of the handlers.
  const insertions = [];
  if (hasFramesKit(out)) {
    const framed = judged.scripts.filter((script) => script.code !== undefined);
    const types = typesOf(framed.map((script) => script.code));
    const config = scriptJson({ src: FRAME_MARK, code: framed.map((script) => script.code), types });
    insertions.push({ where: "head-start", text: `<script type="application/json" id="doc-chart-frames" data-doc-dev${MARK_ATTRIBUTE}>${config}</script>` });
  }
  const blocked = judged.scripts.some((script) => CHART_SCRIPT_KINDS[script.kind].placeholder);
  if (blocked || judged.handlers.length || judged.addresses.length) {
    insertions.push({ where: "head-end", text: PLACEHOLDER_STYLE });
    // What the judgement found, told to the workbench by the page (editor/page/session.mjs unrunPage, the state's `unrun`): its 更多 offers
    // 隔离预览 only for a document with something Gallery does not run (the user's 2026-12-13: it had no use for the rest).
    insertions.push({ where: "head-end", text: '<meta name="gallery-unrun" content="1" data-doc-dev>' });
  }
  if (judged.handlers.length || judged.addresses.length) {
    insertions.push({ where: "main-after", text: `<div class="doc-scripts-note" data-doc-dev role="note" data-doc-handlers="${judged.handlers.length}" data-doc-addresses="${judged.addresses.length}"></div>` });
  }
  return { html: placeAll(out, insertions), judged };
}

// Whether the page loads chart-frames.js, as Gallery's own tag of it (the nonce mark: one a document wrote is not it).
const hasFramesKit = (html) => {
  let found = false;
  const visit = (node) => {
    if (found) return;
    if (node.tagName === "script" && (node.attrs ?? []).some(({ name, value }) => name === "data-doc-kit" && value === "chart-frames") && (node.attrs ?? []).some(({ name, value }) => name === "nonce" && value === NONCE_MARK)) found = true;
    for (const child of node.childNodes ?? []) visit(child);
  };
  visit(parseReport(html));
  return found;
};

// The renames of the view that no tree may miss, made by the text (the security review of 1e, N2): parse5's tree is not the
// browser's everywhere (Chrome reads <select><svg><style> as SVG markup, in which a <meta> breaks out to HTML, where parse5
// reads the style's text), so a meta refresh or a prefetch the tree holds as text may be an element to the browser. An
// attribute's name holds no character reference, so every place the text names one as a tag would (after a space, a slash
// or a quote, before a space, a slash, ">" or "=") is renamed: every http-equiv (data-doc-http-equiv: a meta refresh would
// take the page, and the workbench's frame with it, anywhere), and every rel whose value names what asks with no policy
// governing it (a prefetch, preconnect, DNS prefetch, preload, icon, manifest, dictionary: data-doc-was-rel), but in what the tree holds as a document's words (a text of an HTML
// element that reads markup: no tag can be there for any parser that agrees on the states up to it, and the states differ
// only where one reads an element's text as raw text, a script's, a style's…, or foreign content's CDATA, all renamed), and
// a rel in a tag the tree reads as another element's than a <link>; nor anything of an element of Gallery's own, which carries
// the nonce mark where Gallery wrote it (the tab's icon: render/emoji.mjs withTabIcon).
const NAME_BEFORE = "(^|[\\t\\n\\f\\r /\"'])";
const HTTP_EQUIV = new RegExp(`${NAME_BEFORE}(http-equiv)(?=[\\t\\n\\f\\r />=]|$)`, "gi");
// A rel named as a tag would, and its value as written (quoted, or not); the value is read as a browser reads it, its
// character references decoded (relValue: rel="pre&#102;etch" is a prefetch), before it is asked whether it asks.
const REL_NAMED = new RegExp(`${NAME_BEFORE}(rel)[\\t\\n\\f\\r ]*=[\\t\\n\\f\\r ]*("[^"]*"?|'[^']*'?|[^\\t\\n\\f\\r >]*)`, "gi");
const REL_ASKS = /dns-prefetch|prefetch|preconnect|modulepreload|preload|prerender|icon|manifest|dictionary/i;
const relValue = (written) => {
  const element = parseFragment(`<i a=${written}>`).childNodes.find((node) => node.tagName === "i");
  return element?.attrs?.find(({ name }) => name === "a")?.value ?? written;
};
const RAW_TEXT = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript", "plaintext"]);
const HTML_NS = "http://www.w3.org/1999/xhtml";
function literalMarks(html) {
  const words = []; // [start, end) of a document's words, as the tree holds them
  const tags = []; // [start, end, tagName] of each start tag the tree reads
  const visit = (node) => {
    const location = node.sourceCodeLocation;
    if (node.nodeName === "#text" && location && node.parentNode?.namespaceURI === HTML_NS && !RAW_TEXT.has(node.parentNode.tagName)) words.push([location.startOffset, location.endOffset]);
    if (node.tagName && location?.startTag) tags.push([location.startTag.startOffset, location.startTag.endOffset, node.tagName, (node.attrs ?? []).some(({ name, value }) => name === "nonce" && value === NONCE_MARK)]);
    for (const child of node.childNodes ?? []) visit(child);
    if (node.content) visit(node.content);
  };
  visit(parseReport(html));
  const within = (ranges, at) => ranges.find(([start, end]) => at >= start && at < end);
  const changes = [];
  for (const match of html.matchAll(HTTP_EQUIV)) {
    const at = match.index + match[1].length;
    if (!within(words, at) && !within(tags, at)?.[3]) changes.push({ at, end: at + match[2].length, text: "data-doc-http-equiv" });
  }
  for (const match of html.matchAll(REL_NAMED)) {
    const at = match.index + match[1].length;
    const tag = within(tags, at);
    if (within(words, at) || (tag && (tag[2] !== "link" || tag[3])) || !REL_ASKS.test(relValue(match[3]))) continue;
    changes.push({ at, end: at + match[2].length, text: "data-doc-was-rel" });
  }
  return changes;
}

// A frame the document writes (<iframe>: 5a-Q2 and its review), each sandboxed in the view, the sandbox first in its start tag (the
// browser takes the first of an attribute written twice: one of the document's after it is none), so that none navigates the
// window around the page (the workbench, whatever it held unsaved), whatever the file says, an old document's frames and an
// author's own too (an embed block's web page had allow-top-navigation-by-user-activation until 5a-Q2; an author may write any
// sandbox or none; one web page's embed block on a page lets its policy frame any https: page):
//   - one of its own words (srcdoc), the one frame no policy keeps out (it fetches nothing), its document of the page's origin,
//     which the page's guard of links (shared/link-guard.mjs) does not reach into: its origin kept (its pictures as the page's),
//     no script, a link of _blank a tab of its own (FRAME_SANDBOX); nothing of it ran before either (it takes the page's policy);
//   - a web page's (https:): an embed block's sandbox (shared/web-links.mjs WEB_SANDBOX, no navigation of the window around it);
//   - a PDF's (its path's last part .pdf): none (a sandboxed frame shows no PDF; the browser's own viewer, which navigates no
//     window but its own: docs/editor.md "Browser side");
//   - any other (an HTML file of the folder, a page of Gallery's own origin, an address of no scheme the page allows): an HTML
//     file's (FILE_SANDBOX: scripts with no origin of their own).
// One the document wrote a sandbox on keeps no more than it: ours narrowed to its tokens, never loosened. A frame of Gallery's own
// (the nonce mark) as it is. A srcdoc the tree does not read on an <iframe> (the browser's tree may differ from parse5's:
// literalMarks) is renamed (data-doc-was-srcdoc), and an <iframe the tree reads as no element's start tag (in a <select>, which
// Chrome's parser now reads as a frame) given the strictest sandbox (sandbox=""), in what is not a document's words, nor the text
// of an element both parsers read as text (a script's, a textarea's), nor another tag's attributes. A <frame> (a <frameset>
// document's) cannot be sandboxed (Chrome reads no sandbox on it: tried, its scripts ran and its link of _top took a workbench,
// of another origin past the workbench's fallback too; 5a-Q2's re-review): its src renamed (data-doc-was-src), it loads nothing
// in the view. An exported file has none of this (its frames as written: a page of the reader's own).
const FRAME_SANDBOX = "allow-same-origin allow-popups allow-popups-to-escape-sandbox";
const SRCDOC = new RegExp(`${NAME_BEFORE}(srcdoc)(?=[\\t\\n\\f\\r />=]|$)`, "gi");
const FRAME_START = /<iframe(?=[\t\n\f\r />])/gi;
const READ_AS_TEXT = new Set(["script", "textarea", "title", "xmp", "noembed", "noframes", "plaintext"]);
// The sandbox a frame of the document's is given (above), or null for none: `attrs` its attributes as the tree reads them.
function frameSandbox(attrs) {
  const value = (name) => attrs.find((attr) => attr.name === name && !attr.namespace)?.value;
  let ours;
  if (value("srcdoc") !== undefined) ours = FRAME_SANDBOX;
  else {
    const src = String(value("src") ?? "").replace(/[\t\n\r]/g, "").replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, "");
    let pathname = "";
    try {
      pathname = new URL(src, "http://page.invalid/").pathname;
    } catch {}
    if (/^https:/i.test(src)) ours = WEB_SANDBOX;
    else if (/\.pdf$/i.test(pathname)) return null;
    else ours = FILE_SANDBOX;
  }
  const own = value("sandbox");
  if (own === undefined) return ours;
  const kept = new Set(own.toLowerCase().split(/[\t\n\f\r ]+/));
  return ours.split(" ").filter((token) => kept.has(token)).join(" ");
}
function frameMarks(html) {
  if (!/srcdoc|<i?frame/i.test(html)) return [];
  const changes = [];
  const words = [];
  const asText = []; // [start, end) of the text of an element both parsers read as text
  const tags = []; // [start, end) of each start tag the tree reads
  const framed = []; // [start, end) of each <iframe> start tag the tree reads, given its sandbox, and of each tag of Gallery's own
  const visit = (node) => {
    const location = node.sourceCodeLocation;
    if (node.nodeName === "#text" && location && node.parentNode?.namespaceURI === HTML_NS) {
      if (!RAW_TEXT.has(node.parentNode.tagName)) words.push([location.startOffset, location.endOffset]);
      else if (READ_AS_TEXT.has(node.parentNode.tagName)) asText.push([location.startOffset, location.endOffset]);
    }
    const attrs = node.attrs ?? [];
    if (location?.startTag) tags.push([location.startTag.startOffset, location.startTag.endOffset]);
    const own = attrs.some(({ name, value }) => name === "nonce" && value === NONCE_MARK);
    if (own && location?.startTag) framed.push([location.startTag.startOffset, location.startTag.endOffset]);
    if (node.tagName === "iframe" && node.namespaceURI === HTML_NS && location?.startTag && !own) {
      framed.push([location.startTag.startOffset, location.startTag.endOffset]);
      const sandbox = frameSandbox(attrs);
      const at = location.startTag.startOffset + "<iframe".length;
      if (sandbox !== null) changes.push({ at, end: at, text: ` sandbox="${sandbox}"` });
    }
    const src = location?.attrs?.src;
    if (node.tagName === "frame" && node.namespaceURI === HTML_NS && src && !own) changes.push({ at: src.startOffset, end: src.startOffset + "src".length, text: "data-doc-was-src" });
    for (const child of node.childNodes ?? []) visit(child);
    if (node.content) visit(node.content);
  };
  visit(parseReport(html));
  const within = (ranges, at) => ranges.some(([start, stop]) => at >= start && at < stop);
  for (const match of html.matchAll(SRCDOC)) {
    const at = match.index + match[1].length;
    if (!within(words, at) && !within(framed, at)) changes.push({ at, end: at + match[2].length, text: "data-doc-was-srcdoc" });
  }
  for (const match of html.matchAll(FRAME_START)) {
    if (within(words, match.index) || within(asText, match.index) || within(tags, match.index)) continue;
    const at = match.index + "<iframe".length;
    changes.push({ at, end: at, text: ' sandbox=""' });
  }
  return changes;
}

// A shadow tree the document declares (<template shadowrootmode>: 5a-Q2): a closed one is left out of a click's path as the
// page sees it, and so hides its links from the page's guard of them (shared/link-guard.mjs), so that a link there named _top
// took the workbench away. Opened in the view (its shadowrootmode, as the tree reads it, "closed" in any case: "open", drawn as
// written, its links in the click's path); one of any other value (empty, or a word the browser does not know) the browser
// makes no tree of, and draws the host's own content: left as it is (5a-Q2's review: made open, it hid that). A shadowrootmode the tree does not read on a <template> (the browser's tree may differ: literalMarks), and
// the shadowroot of before (an older browser's), are renamed (data-doc-was-…: no tree drawn), in what is not a document's words.
const SHADOW = new RegExp(`${NAME_BEFORE}(shadowrootmode|shadowroot)(?=[\\t\\n\\f\\r />=]|$)`, "gi");
function shadowMarks(html) {
  if (!/shadowroot/i.test(html)) return [];
  const changes = [];
  const words = [];
  const opened = []; // [start, end) of each <template> start tag the tree reads with a shadowrootmode
  const visit = (node) => {
    const location = node.sourceCodeLocation;
    if (node.nodeName === "#text" && location && node.parentNode?.namespaceURI === HTML_NS && !RAW_TEXT.has(node.parentNode.tagName)) words.push([location.startOffset, location.endOffset]);
    const mode = (node.attrs ?? []).find(({ name }) => name === "shadowrootmode");
    if (node.tagName === "template" && node.namespaceURI === HTML_NS && mode && location?.startTag && location.attrs?.shadowrootmode) {
      opened.push([location.startTag.startOffset, location.startTag.endOffset]);
      const { startOffset, endOffset } = location.attrs.shadowrootmode;
      if (mode.value.toLowerCase() === "closed") changes.push({ at: startOffset, end: endOffset, text: 'shadowrootmode="open"' });
    }
    for (const child of node.childNodes ?? []) visit(child);
    if (node.content) visit(node.content);
  };
  visit(parseReport(html));
  const within = (ranges, at) => ranges.some(([start, end]) => at >= start && at < end);
  for (const match of html.matchAll(SHADOW)) {
    const at = match.index + match[1].length;
    if (within(words, at) || (match[2].toLowerCase() === "shadowrootmode" && within(opened, at))) continue;
    changes.push({ at, end: at + match[2].length, text: `data-doc-was-${match[2].toLowerCase()}` });
  }
  return changes;
}

// The renames of the view (GALLERY_IDS, GALLERY_ATTRIBUTES) on a document's elements, each an attribute's
// name changed where the parser read it ({ at, end, text }): an element carrying the nonce mark is Gallery's, never renamed.
function documentMarks(html) {
  const changes = [];
  const visit = (node) => {
    const location = node.sourceCodeLocation;
    const attrs = node.attrs ?? [];
    if (location?.attrs && !attrs.some(({ name, value }) => name === "nonce" && value === NONCE_MARK)) {
      for (const { name, value } of attrs) {
        const at = location.attrs[name];
        if (!at) continue;
        // (A <link>'s rel by its value as the tree decodes it too, beside literalMarks' reading of the text: the same rename.)
        const rename = (name === "id" && GALLERY_IDS.test(String(value).trim())) || GALLERY_ATTRIBUTES.has(name) || (name === "rel" && node.tagName === "link" && REL_ASKS.test(String(value)));
        if (rename) changes.push({ at: at.startOffset, end: at.startOffset + name.length, text: `data-doc-was-${name}` });
      }
    }
    for (const child of node.childNodes ?? []) visit(child);
    if (node.content) visit(node.content);
  };
  visit(parseReport(html));
  return changes;
}

// The chart types the scripts define, each DocCharts.define (or ReportCharts.define) whose first argument is a string; null
// when one names its type by anything else (the page then asks the frame of every chart host).
function typesOf(codes) {
  const types = new Set();
  for (const code of codes) {
    for (const match of code.matchAll(/\b(?:Doc|Report)Charts\s*\.\s*define\s*\(\s*([^,)]*)/g)) {
      const literal = /^\s*(["'`])([a-z][a-z0-9-]*)\1\s*$/.exec(match[1]);
      if (!literal) return null;
      types.add(literal[2]);
    }
  }
  return [...types];
}

/**
 * The trusted page `html` (its scripts' nonce the mark) as one answer serves it: { body (the mark replaced by a fresh nonce,
 * the chart frame's address by `frameSrc`), policy (the Content-Security-Policy that names it) }. `sandbox`: the chart
 * sandbox's origin (none: no frame of it loads, and no chart is drawn: fail closed); `remoteImages`: pictures of the web
 * shown (a local folder's 显示网上的图片; a workspace's, as ever); `embeds`: the absolute address prefix the page's embed
 * blocks frame Gallery's files at. Frames of the web (https:, never http:: this computer's services are http:) are let in
 * only on a page that holds an embed block of a web page (`web`, webFramed: the design's rule; a frame the document's
 * scripts would navigate to the web, or that its markup points there, is none of Gallery's): one put in while the page is
 * edited shows once the page is shown again. `handlers`: the hashes of the on… attributes the page may run (trustOwnPage's: a custom
 * page's own, its file's alone), a script-src-attr of them alone ('unsafe-hashes'); none, and no on… attribute runs.
 */
export function freshPage(html, { sandbox = null, frameSrc = null, remoteImages = false, embeds = null, handlers = [], web = webFramed(html) } = {}) {
  const nonce = freshNonce();
  const body = html.replaceAll(MARK_ATTRIBUTE, ` nonce="${nonce}"`).replaceAll(`"${FRAME_MARK}"`, JSON.stringify(sandbox && frameSrc ? frameSrc : ""));
  const directives = pagePolicy(nonce, { sandbox, remoteImages, web, embeds });
  const hashes = [...new Set(handlers)].filter((hash) => /^[A-Za-z0-9+/]{43}=$/.test(hash));
  if (hashes.length) directives["script-src-attr"] = ["'unsafe-hashes'", ...hashes.map((hash) => `'sha256-${hash}'`)];
  return { body, policy: policyText(directives) };
}

// Whether page `html` holds an embed block of a web page (the kit's figure.doc-embed whose frame, an HTML <iframe>, names an https:
// address; an <iframe> of SVG or MathML is no frame: 5a-Q2's re-review), the one thing of a page that frames the web.
export function webFramed(html) {
  if (!html.includes("doc-embed")) return false; // no embed block: no tree read (each answer asks)
  // No "<iframe" in any case: no <iframe> for the parser, whose element is named by its start tag alone (never by a character
  // reference, never made of another tag), so no tree read either (md-s11: an edited page names doc-embed in its editor's map,
  // and its tree is megabytes).
  if (!/<iframe/i.test(html)) return false;
  let found = false;
  const visit = (node) => {
    if (found) return;
    if (node.tagName === "iframe" && node.namespaceURI === HTML_NS && (node.attrs ?? []).some(({ name, value }) => (name === "src" || name === "data-src") && /^https:\/\//i.test(String(value).trim()))) {
      for (let at = node.parentNode; at; at = at.parentNode) {
        if ((at.attrs ?? []).some(({ name, value }) => name === "class" && /(?:^|\s)doc-embed(?:\s|$)/.test(value))) found = true;
      }
    }
    for (const child of node.childNodes ?? []) visit(child);
  };
  visit(parseReport(html));
  return found;
}

/**
 * The text of a custom page whose own scripts are Gallery's to run (its file really in Gallery's pages folder: readOwnPage,
 * docs/render.md "A custom page, Gallery's own"), as its file holds it, before anything else is put in (its cards' blocks,
 * the kit's tags, Gallery's snippets): { html (each running script of the file, an <svg>'s and a module's too, with the nonce
 * mark, where the parser read its start tag; a nonce the file wrote replaced by it), handlers (the hashes of the file's own
 * on… attributes, as a browser reads each, entities decoded: freshPage's `handlers`) }. Nothing put in after carries
 * either: a script a block's code or the page's own script writes in runs by no nonce of this (but the one a script of the
 * page hands it), and a handler written in later runs only where its code is, byte for byte, one of the file's own.
 */
export function trustOwnPage(text) {
  const judged = documentScripts(text);
  const changes = judged.scripts.map((script) => (script.nonceAt ? { at: script.nonceAt.start, end: script.nonceAt.end, text: MARK_ATTRIBUTE.trim() } : { at: script.tagEnd, end: script.tagEnd, text: MARK_ATTRIBUTE })).sort((a, b) => a.at - b.at);
  let out = "";
  let cursor = 0;
  for (const { at, end, text: put } of changes) {
    out += text.slice(cursor, at) + put;
    cursor = end;
  }
  out += text.slice(cursor);
  return { html: out, handlers: judged.handlers.map(({ value }) => createHash("sha256").update(value, "utf8").digest("base64")) };
}

/**
 * Custom page file `file` read, and whether it is Gallery's own: { text, trusted } (null when it is not there, or is no
 * file). Trusted where the file the one handle read is, as the disk has it, inside one of `folders` (Gallery's pages folder
 * and the scratch copies of gallery page try's: reallyIn, its real path with links and junctions followed, the disk's case
 * and long names): the path is resolved again once the file is read and must name that very file (its device and inode),
 * as render/media-ref.mjs readResource reads a document's file, so that a folder swapped for a link between the check and
 * the read gives no trust to what it points at. Never what the page says of itself.
 */
export function readOwnPage(file, folders) {
  let handle = null;
  try {
    handle = fs.openSync(file, "r");
    const ours = fs.fstatSync(handle, { bigint: true });
    if (!ours.isFile()) return null;
    const text = fs.readFileSync(handle, "utf8");
    const now = diskFiles.realpath(file);
    const theirs = now ? fs.statSync(now, { bigint: true, throwIfNoEntry: false }) : null;
    const same = sameFile(ours, theirs);
    return { text, trusted: same && reallyIn(now, folders) };
  } catch {
    return null;
  } finally {
    if (handle !== null) fs.closeSync(handle);
  }
}

const noStore = { "Cache-Control": "no-store" };
const GALLERY_HOST = /^(?:127\.0\.0\.1|localhost):\d{1,5}$/;

/**
 * The door every trusted page goes out by, for a server whose chart sandbox is `charts` (./chart-sandbox.mjs; none: its
 * pages go out all the same, their charts not drawn): ready(request) starts the sandbox and lets the page's origin frame it
 * (the Host a page is asked by: 127.0.0.1:<port>, as Gallery's pages are: ./request-guard.mjs toLoopback); fresh(html,
 * request, { base, remoteImages, handlers }) gives freshPage's { body, policy }; send(response, html, request, options, headers)
 * answers with it.
 */
export function trustedDoor(charts) {
  const originOf = (request) => (GALLERY_HOST.test(request?.headers?.host ?? "") ? `http://${request.headers.host}` : null);
  const fresh = (html, request, { base = "", remoteImages = true, handlers = [] } = {}) => {
    const origin = originOf(request);
    // The document's own embedded files, and the documents' pages (the review's "before", framed by the editor: changes/before.mjs).
    const embeds = origin && /^[A-Za-z0-9._~%/-]*$/.test(base) ? [`${origin}${base}/__gallery/edit/embed/`, `${origin}${base}/generated/`] : null;
    return freshPage(html, { sandbox: charts?.origin ?? null, frameSrc: charts?.frameAddress() ?? null, remoteImages, embeds, handlers });
  };
  return {
    async ready(request) {
      if (!charts) return;
      const origin = originOf(request);
      if (origin) charts.allow(origin);
      await charts.start().catch(() => {}); // none: the page goes out all the same, its charts not drawn (fail closed)
    },
    fresh,
    send(response, html, request, options = {}, headers = {}) {
      const { body, policy } = fresh(html, request, options);
      return serve(response, { type: "text/html; charset=utf-8", headers: { ...noStore, ...headers, "Content-Security-Policy": policy, "X-Content-Type-Options": "nosniff" }, body });
    },
  };
}

// The page an isolated preview shows when the document makes none (an export of it fails: a script of another address, a
// <head> it does not write…), in the UI's two languages (the preview's frame has no language of the workbench's).
const failedPreview = (message) => `<!doctype html><html><head><meta charset="utf-8"><style>body { margin: 40px auto; max-width: 640px; padding: 0 16px; font: 14px/1.6 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: #37352f; } p { margin: 0 0 8px; } .why { color: #787774; word-break: break-word; }</style></head><body>
<p>${escapeText(inLanguage("zh", () => t("这份文档做不出隔离预览。")))}</p><p>${escapeText(inLanguage("en", () => t("这份文档做不出隔离预览。")))}</p><p class="why">${escapeText(message)}</p></body></html>`;

// The page's own <html> told which theme the workbench shows (data-doc-theme, which the kit takes as the reader's choice: its color-scheme and
// its colors, tokens.css), so that the preview is dark where the workbench is, whatever the system says: the root's start tag of the page
// Gallery made (an export's), as the parser reads it (render/page-root.mjs, withLook's reading too), its own data-doc-theme taken off.
export const withTheme = (html, theme) => withRootAttributes(html, (name) => name === "data-doc-theme", [["data-doc-theme", theme]]);

/**
 * The keys that open an isolated preview (隔离预览): the workbench asks one of the server for a document (POST
 * /__gallery/edit/isolated-key, with the token, as 历史版本's keys are the edit service's to hand out), its frame's address
 * then names it (?isolated&key=…); a key opens that document's preview once, within KEY_MS, and is gone. A page a document
 * shows (its own <iframe> of ?isolated) has none: it never knows the token. At most PREVIEWS_A_MINUTE previews are made a
 * minute (each is an export made in memory).
 */
const KEY_MS = 60_000;
const PREVIEWS_A_MINUTE = 30;
export function isolatedKeys() {
  const keys = new Map(); // key -> { slug, until }
  const made = [];
  return {
    issue(slug) {
      const now = Date.now();
      for (const [key, held] of keys) if (held.until < now) keys.delete(key);
      while (keys.size >= 64) keys.delete(keys.keys().next().value);
      const key = randomBytes(18).toString("base64url");
      keys.set(key, { slug: String(slug), until: now + KEY_MS });
      return key;
    },
    /** Whether `key` opens `slug`'s preview now (taken: it opens none again). */
    take(slug, key) {
      const given = Buffer.from(String(key ?? ""));
      for (const [held, entry] of keys) {
        const mine = Buffer.from(held);
        if (mine.length === given.length && timingSafeEqual(mine, given)) {
          keys.delete(held);
          return entry.slug === String(slug) && entry.until >= Date.now();
        }
      }
      return false;
    },
    /** Whether one more preview may be made now (PREVIEWS_A_MINUTE). */
    room() {
      const now = Date.now();
      while (made.length && made[0] < now - 60_000) made.shift();
      if (made.length >= PREVIEWS_A_MINUTE) return false;
      made.push(now);
      return true;
    },
  };
}

/**
 * 隔离预览 (the topbar's 更多): document `slug`'s page as an offline file runs it (`make()`: its HTML, an export's made in
 * memory, nothing written and no workspace's data in it: render/pipeline.mjs lookPage with no snapshot), held by the chart
 * sandbox under an address of its own (another origin, `sandbox allow-scripts`, framed by a page of the sandbox's that lets
 * it go nowhere: src/server/chart-sandbox.mjs preview), the request answered with a redirect there. Opened by a key the
 * workbench was given (`keys`, isolatedKeys: `keys.take(slug, key)`), once; a request another site started is refused too. `theme`
 * ("light" or "dark": the workbench's own, its request's &theme=): the page and the sandbox's page around it drawn in it from the first frame.
 */
export async function isolatedAnswer(response, request, charts, make, { keys = null, slug = null, key = null, theme = null } = {}) {
  const site = request.headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin" && site !== "none") return serve(response, { status: 403, type: "text/plain; charset=utf-8", headers: noStore, body: "403" });
  if (!keys || !keys.take(slug, key)) return serve(response, { status: 403, type: "text/plain; charset=utf-8", headers: noStore, body: "403" });
  if (!keys.room()) return serve(response, { status: 429, type: "text/plain; charset=utf-8", headers: noStore, body: "429" });
  if (!charts) return serve(response, { status: 503, type: "text/plain; charset=utf-8", headers: noStore, body: "503" });
  let html;
  try {
    html = await make();
  } catch (error) {
    html = failedPreview(String(error?.message ?? error));
  }
  if (html === null) return serve(response, { status: 404, type: "text/plain; charset=utf-8", headers: noStore, body: "404" });
  const origin = GALLERY_HOST.test(request.headers.host ?? "") ? `http://${request.headers.host}` : null;
  if (origin) charts.allow(origin);
  await charts.start();
  const shown = theme === "light" || theme === "dark" ? theme : null;
  return serve(response, { status: 302, headers: { ...noStore, Location: charts.preview(shown ? withTheme(html, shown) : html, { theme: shown }) } });
}

/**
 * The folders a custom page's own scripts are Gallery's in (readOwnPage's and reallyIn's `folders`): Gallery's pages folder and
 * the folder of the scratch copies gallery page try and gallery page check make of its pages: the asset folder's pages/ and try/
 * (~/.gallery/: shared/gallery-paths.mjs globalPlaces). An old workspace's pages/ and .gallery/try/ are folders like any.
 */
export function trustedPageFolders() {
  const { customPages, pageScratch } = globalPlaces();
  return [customPages, pageScratch];
}

/**
 * Whether file `file` is, as the disk has it (its real path: shared/disk-files.mjs, links and junctions followed, the disk's
 * own case and long names), inside one of `folders` (each as the disk has it too): what a custom page's trust is judged by
 * (docs/render.md "The trusted page"), never what the page says of itself. A file not there, or a folder not there: false.
 */
export function reallyIn(file, folders) {
  const real = diskFiles.realpath(file);
  if (!real) return false;
  return folders.some((folder) => {
    const root = diskFiles.realpath(folder);
    if (!root) return false;
    const within = path.relative(root, real);
    return within !== "" && within.split(path.sep)[0] !== ".." && !path.isAbsolute(within);
  });
}
