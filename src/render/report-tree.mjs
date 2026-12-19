import { parse } from "parse5";

// The one way the render reads a report's HTML as a tree (the helpers on it are shared/html-tree.mjs:
// attr, hasClass, walk; the components' selectors, shared/components/index.mjs: matchesNode, partOf,
// instancesOf). Every element has its place in the source (`sourceCodeLocation`: offsets and
// lines), read as a browser with scripts reads it: what a <noscript> holds is text, no element.
//
// What stays text: the embeds (images.mjs, files.mjs, embeds.mjs, emoji.mjs) put a data: URL or a
// served address in the file's own text where they find a block (the media blocks' elements found on
// this tree, at their place in the file: media-ref.mjs), so that nothing else of it changes by a
// byte; the shared asset tags are lines of that text (assets.mjs); the structure checks look at the
// text for what is no element (a placeholder).

/**
 * The report's HTML as parse5's tree, with the source place of every element. A byte order mark
 * the file starts with (an editor that saves UTF-8 "with BOM" writes one) is read as a browser
 * decodes it away: parse5 would take it for text and leave the page's own <html> and <head> unread.
 * A space stands in its place, which the parser passes over, so every offset and line stays the file's.
 * While a page is made (sharingTrees), the tree of the text read last is handed again to whoever asks for the same text.
 */
export const parseReport = (html) => (shared ? shared(html) : freshTree(html));
const freshTree = (html) => parse(html.replace(/^\uFEFF/, " "), { sourceCodeLocationInfo: true });

// The tree of one text read once while a page is made (md-s11, 2026-12-12): a page's steps each read the page as a tree
// (its kit's tags, its icon, its scripts judged and its marks: render/report-html.mjs, src/server/trusted-page.mjs), and
// several of them the very same text, one after another (seven of them on a Markdown page, each a parse of megabytes). Within
// `make` (a page's steps, all synchronous: src/server/page-pipeline.mjs pageHtml, the folder runtime's pages), parseReport
// of a text equal to the one read last hands its tree again; another text drops that tree before it is read (never two
// trees kept), and none is kept once `make` returns. Every reader of the tree reads it alone (none changes it: a node, an
// attribute, a child list); a text that is not the same, a probe of placeAll's among them (tagsStartAt: Gallery's places
// checked with a mark in the text), is read anew. `check(tree)`: the tests' fingerprint of a tree, asked as it is read and
// each time it is handed again, an error when the two differ (a reader that changed it). Nested: the outer one's.
let shared = null;
export function sharingTrees(make, { check = null } = {}) {
  if (shared) return make();
  let kept = null; // { html, tree, print }
  shared = (text) => {
    if (typeof text !== "string") return freshTree(text);
    if (kept && kept.html === text) {
      if (check && check(kept.tree) !== kept.print) throw new Error("a tree shared while the page was made was changed by one of its readers");
      return kept.tree;
    }
    kept = null; // the last text's tree let go before the next is read
    const tree = freshTree(text);
    kept = { html: text, tree, print: check ? check(tree) : null };
    return tree;
  };
  try {
    return make();
  } finally {
    shared = null;
    kept = null;
  }
}

/**
 * The page's root start tag as the parser reads it: { start, end } (the offsets of its `<html …>` in `html`) and `attributes`,
 * each { name (lowercase), start, end } in the tag (the first of a name written twice: the one a browser keeps), or null when
 * the page writes none (its root made by the parser: a fragment, or a page whose first tag or words are not <html>'s). So what
 * is put on a page's root goes in that tag: never in an <html> of a comment before it, nor at a ">" inside an attribute's
 * value (src/render/page-root.mjs). Read from the page's start alone (nothing of a page comes before its root's start tag but
 * a doctype, comments and blanks), a longer part only when the part read ends before the tag does; a tree of its own, never
 * the shared one (sharingTrees: a part is another text).
 */
export function rootStartTag(html) {
  const text = String(html);
  for (let size = 8192; ; size *= 8) {
    const whole = size >= text.length;
    const root = freshTree(whole ? text : text.slice(0, size)).childNodes.find((node) => node.nodeName === "html");
    const tag = root?.sourceCodeLocation?.startTag;
    if (tag) return { start: tag.startOffset, end: tag.endOffset, attributes: Object.entries(tag.attrs ?? {}).map(([name, at]) => ({ name, start: at.startOffset, end: at.endOffset })) };
    // None of its own: so in the page, read whole or read past where a root's start tag could be (something of the page's in
    // its root); a part that ended in a comment, the doctype or a tag reads as none of either, and a longer one is read.
    if (whole || placedIn(root)) return null;
  }
}
const placedIn = (node) => (node?.childNodes ?? []).some((child) => child.sourceCodeLocation || placedIn(child));

/** An element's source text. */
export const sourceOf = (html, node) => html.slice(node.sourceCodeLocation.startOffset, node.sourceCodeLocation.endOffset);

/** The line (counted from 1) an offset of the source is on, as the checks name it. */
export function lineAt(html, offset) {
  let line = 1;
  for (let at = html.indexOf("\n"); at !== -1 && at < offset; at = html.indexOf("\n", at + 1)) line++;
  return line;
}

/**
 * lineAt(html, offset) for many offsets of one source: the same numbers (a line is one more than the "\n" before the
 * offset; a lone "\r" starts none, as there), the source's "\n" found once, at the first offset asked, and each offset's
 * line by a binary search. A page's checks ask it of every element they report (render/chart-scripts.mjs documentScripts),
 * which counted from the start each time: O(elements x lines), seconds on a Markdown page of 700 KB (2026-12-12).
 */
export function lineCounter(html) {
  let ends = null;
  return (offset) => {
    if (!ends) {
      ends = [];
      for (let at = html.indexOf("\n"); at !== -1; at = html.indexOf("\n", at + 1)) ends.push(at);
    }
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (ends[middle] < offset) low = middle + 1;
      else high = middle;
    }
    return low + 1;
  };
}

// ---------- where Gallery may put its own tags in a document's page ----------
//
// Gallery puts its tags (its scripts carrying the answer's nonce, its styles, its notes) into a page whose markup a
// document wrote. Text put in where the parser is not reading tags (inside a start tag a document left open, a comment, a
// <script> or <style> it did not close) is read as the document's: Gallery's script swallowed into a document's tag gives
// that tag its nonce (docs/render.md "The trusted page"). So every place is one the parser reads as the start of a tag of
// Gallery's own, as the tree says (never a pattern of the text, which a <style> holding "</head>" fools), checked by
// parsing the page with a mark there. And one where a tag of Gallery's does what it is there for (select-end, 2026-12-13):
// not in a <template>'s content (inert: its scripts never run), not an element of an <svg> or a <math> (a <script> there is
// the SVG's or MathML's: no src loaded, no currentScript), and not where the parser drops it (an open <select>, where
// parse5 reads no <meta>, <div> or <style>, a <frameset>, where it reads none at all).

const RAW_TEXT = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript", "plaintext"]);
const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const markOf = () => `gallery-place-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
const nodesOf = (root, out = []) => {
  for (const child of root.childNodes ?? []) {
    out.push(child);
    nodesOf(child, out);
    if (child.content) nodesOf(child.content, out);
  }
  return out;
};
const holdsMark = (node, mark) => (node.attrs ?? []).some(({ name, value }) => name.includes(mark) || value.includes(mark)) || String(node.value ?? node.data ?? "").includes(mark);
// Whether `node` is of the page itself: its ancestors reach the document, not a <template>'s content (a fragment of its own).
const inPage = (node) => {
  let top = node;
  while (top.parentNode) top = top.parentNode;
  return top.nodeName === "#document";
};
// The probe of a place: a <script> (what Gallery puts in most: where it would be an SVG's or a template's, so is this) and
// a <meta> after it (what parse5 drops in an open <select>, as it drops Gallery's <div> and <style>; a <meta> breaks out of
// an <svg> where a <script> does not, so the <script> goes first). Each named by `id`.
const probeOf = (id) => `<script type="text/x-gallery-place" data-gallery-place="${id}"></script><meta name="${id}">`;
const probeName = (node) => (node.tagName === "meta" ? (node.attrs ?? []).find(({ name }) => name === "name")?.value : node.tagName === "script" ? (node.attrs ?? []).find(({ name }) => name === "data-gallery-place")?.value : null);

// Chrome's reading of a page (select-end's review, 2026-12-13). Since its customizable <select> (Chrome 135 on; 158 tried),
// Chrome reads what a <select> holds as the body reads it: a <style>, an <xmp>, a <title>, a <noscript>, an <iframe>, a
// <noembed>, a <noframes>, a <plaintext> there opens its raw text, an <svg> or a <math> its foreign content, a <table> its
// table. parse5 (8.0.1) reads it as the older parsers did (its "in select" mode): every start tag there but an <option>, an
// <optgroup>, a <script>, a <template> (and an <input>, a <textarea>, which close it) dropped. So a <select> left open with an
// <xmp> in it took Gallery's tags after a </select> into the xmp's text in Chrome (the </select> too), where parse5 read
// them as elements. Chrome's reading is had of parse5 by naming every <select>'s tag, start and end, "xelect": an element of
// no rule of its own, which the body reads as it reads any (as long, so every offset of the page stays its own; a name in an
// attribute, a comment or raw text renamed too, which changes no state of the parser's). It differs from Chrome's where a
// <select> closes (an <input>, a <textarea> or another <select> close it there, a </select> closes it past a <div>), never in
// what is raw text, foreign content or a template's: what decides whether a tag of Gallery's at the end is one. A page with
// no <select> tag is read once (null).
const SELECT_TAG = /<(\/?)select(?=[\t\n\f\r />]|$)/gi;
/** Whether `html` names a <select> as a tag would: a page Chrome's reading and parse5's may read apart (chromeReading). */
export const readsSelectApart = (html) => /<\/?select(?=[\t\n\f\r />]|$)/i.test(html);
export const chromeReading = (html) => (readsSelectApart(html) ? html.replace(SELECT_TAG, "<$1xelect") : null);
const CHROME_SELECT = "xelect";
const CHROME_SELECT_END = /<\/xelect(?=[\t\n\f\r />]|$)/i;

// Which of the probes `expected` ([{ offset, id }], put in `text`) the parser reads as a tag that works there (above);
// `scripts`, the probes' <script>s as the tree has them, wherever that is.
function probesWork(text, expected, scripts = new Map()) {
  const found = new Map(); // id -> { script, meta }: each the offset it starts at, where it works
  const ids = new Set(expected.map(({ id }) => id));
  for (const node of nodesOf(parseReport(text))) {
    const name = probeName(node);
    if (!ids.has(name)) continue;
    if (node.tagName === "script") scripts.set(name, node);
    if (!node.sourceCodeLocation || node.namespaceURI !== HTML_NAMESPACE || !inPage(node)) continue;
    const seen = found.get(name) ?? {};
    seen[node.tagName] = node.sourceCodeLocation.startOffset;
    found.set(name, seen);
  }
  return expected.map(({ offset, id }) => {
    const seen = found.get(id);
    // the <meta> right after the <script>: its start where the probe's text puts it (the script's own text, none, between)
    return seen?.script === offset && seen.meta === offset + probeOf(id).indexOf("<meta");
  });
}

/**
 * Whether the parser reads a tag put in at each of `offsets` of `html` as a tag of its own, starting there, one that works
 * there (above: an HTML element of the page, none a template holds, neither a <script> nor a <meta> dropped), by parse5's
 * reading and by Chrome's (chromeReading: a page with a <select> read twice): a list of booleans in the offsets' order.
 */
export function tagsStartAt(html, offsets) {
  const mark = markOf();
  const sorted = offsets.map((at, index) => ({ at, index })).sort((a, b) => a.at - b.at);
  let text = "";
  let cursor = 0;
  const expected = [];
  for (const [n, { at, index }] of sorted.entries()) {
    text += html.slice(cursor, at);
    expected[index] = { offset: text.length, id: `${mark}-${n}` };
    text += probeOf(`${mark}-${n}`);
    cursor = at;
  }
  text += html.slice(cursor);
  const works = probesWork(text, expected);
  const chrome = works.some(Boolean) ? chromeReading(text) : null;
  if (chrome === null) return works;
  const worksInChrome = probesWork(chrome, expected);
  return works.map((fine, index) => fine && worksInChrome[index]);
}

/**
 * Whether Chrome's reading of page `html` (chromeReading) has every node parse5's has outside a <select>, as parse5 has it:
 * where it starts, its name, its namespace, a template's or not. False where a <select> parse5 closes before the page's end
 * (at its </select>, an <input>, a <keygen>, a <select>) holds what Chrome reads as raw text, foreign content or a template's
 * to past it (a <title>, an <xmp>, a <noscript>, a <plaintext> parse5 drops there): the paragraphs parse5 reads after it are
 * none of Chrome's page, so that an editor's map made by parse5's reading would name blocks the browser does not have. What
 * a <select> holds may differ (Chrome keeps more there: the editor makes no block of it). A page with no <select> tag: true.
 */
export function selectsReadAlike(html) {
  const chrome = chromeReading(html);
  if (chrome === null) return true;
  const keyOf = (node, inert) => {
    const name = node.tagName === CHROME_SELECT ? "select" : node.tagName ?? node.nodeName;
    return `${node.sourceCodeLocation.startOffset} ${name} ${node.namespaceURI ?? ""} ${inert}`;
  };
  const theirs = new Set();
  const read = (node, inert) => {
    for (const child of node.childNodes ?? []) {
      if (child.sourceCodeLocation) theirs.add(keyOf(child, inert));
      read(child, inert);
      if (child.content) read(child.content, true);
    }
  };
  read(parseReport(chrome), false);
  const apart = (node, inert, inSelect) => {
    for (const child of node.childNodes ?? []) {
      if (!inSelect && child.sourceCodeLocation && !theirs.has(keyOf(child, inert))) return true;
      const held = inSelect || (child.tagName === "select" && child.namespaceURI === HTML_NAMESPACE);
      if (apart(child, inert, held) || (child.content && apart(child.content, true, held))) return true;
    }
    return false;
  };
  return !apart(parseReport(html), false, false);
}

// Whether a tag of Gallery's put at the end of `text` works there, by the one reading `text` is (parse5's, or Chrome's as
// chromeReading made it): { works, script }, the probe's <script> as the tree has it.
function endOf(text) {
  const id = markOf();
  const scripts = new Map();
  const [works] = probesWork(`${text}${probeOf(id)}`, [{ offset: text.length, id }], scripts);
  return { works, script: scripts.get(id) ?? null };
}
// Whether `script` (the probe at the end of Chrome's reading) is in a <select> no </select> of the page's comes after (one
// that does Chrome closes there, past a <div> or a <p> it holds, where the reading's "xelect" stays open).
const inOpenChromeSelect = (chrome, script) => {
  for (let up = script?.parentNode; up; up = up.parentNode) {
    if (up.tagName !== CHROME_SELECT || up.namespaceURI !== HTML_NAMESPACE || !up.sourceCodeLocation) continue;
    if (!CHROME_SELECT_END.test(chrome.slice(up.sourceCodeLocation.startOffset))) return true;
  }
  return false;
};

// What closes the element that holds the end of `html` where a tag of Gallery's would not work there (tagsStartAt), as a
// browser reads the closing tag too: "</template>" where the end is in a <template>'s content, the end tag of the <svg> or
// <math> it is in where it is in foreign content (a <script> there being the SVG's; the end tag of its outermost closes the
// innermost of that name, so nested ones take a round each), "</select>" in an open <select> (whose <option> parse5 reads to
// the end, every end tag after it dropped; Chrome's own parser, since its customizable <select>, keeps a <p> or a <div> in it
// as an element, and closes it at this one too); null where none does (a <frameset>, which takes no tag of Gallery's).
function closerOf(html) {
  const mark = markOf();
  let script = null;
  let meta = null;
  for (const node of nodesOf(parseReport(`${html}${probeOf(mark)}`))) {
    if (probeName(node) !== mark) continue;
    if (node.tagName === "script") script = node;
    else meta = node;
  }
  if (!script) return null;
  if (!inPage(script)) return "</template>";
  if (script.namespaceURI !== HTML_NAMESPACE) {
    // the outermost element of the foreign content it is in: the one whose parent is an HTML element (an <svg>, a <math>)
    let root = script;
    while (root.parentNode?.namespaceURI && root.parentNode.namespaceURI !== HTML_NAMESPACE) root = root.parentNode;
    return root.parentNode?.namespaceURI === HTML_NAMESPACE ? `</${root.tagName}>` : null;
  }
  if (!meta) for (let node = script.parentNode; node; node = node.parentNode) if (node.tagName === "select" && node.namespaceURI === HTML_NAMESPACE) return "</select>";
  return null;
}

/**
 * A document's page `html` whose end the parser reads as the start of a tag that works there (tagsStartAt): what Gallery
 * puts after the document's markup is never read as the document's, and does what it is there for. A start tag left open
 * at the end (a browser drops it: the page shows nothing of it) is taken out; a comment left open is closed; a <script>,
 * <style>, <textarea> or other element whose text runs to the end is closed, or taken out where closing does not end it
 * (a <plaintext>, a script's escaped text); a <template>, an <svg> or a <math>, a <select> left open is closed (closerOf),
 * one at a time, the innermost first; by Chrome's reading first (chromeReading: an <xmp>, a <style>, a <title> a select
 * holds, raw text to Chrome alone), then by parse5's. A page that ends well is returned as it is (the same string); one whose end nothing
 * settles (a <frameset>'s, or more open than SETTLE_ROUNDS closes) as far as it got, which placeAll then refuses
 * (`reason` "place"). Only what the page shows Gallery's view changes: the document's file never.
 */
const SETTLE_ROUNDS = 16;
export function settleDocument(html) {
  let out = String(html);
  let closed = null;
  let selectClosed = false; // a </select> put at the end already
  for (let round = 0; round < SETTLE_ROUNDS; round++) {
    // Chrome's reading first (chromeReading: what an open <select> holds, an <xmp>, a <style>, closed before the select
    // that holds it, which parse5's reading then closes: "</xmp></select>"), parse5's next; each closer read by the other
    // as nothing (an end tag of no open element).
    const chrome = chromeReading(out);
    const inChrome = chrome === null ? null : endOf(chrome);
    let reading;
    if (inChrome && !inChrome.works) reading = chrome;
    else if (!endOf(out).works) reading = out;
    else {
      // Both readings take a tag at the end. A </select> where none was put and Chrome's still has the end in a <select>
      // parse5 closed (at an <input> or a <select> that a <title> or a <noscript> holds as its text in Chrome's), so that
      // Gallery's tags are not the select's there either; an end tag of no open <select> is nothing to parse5.
      if (inChrome && !selectClosed && inOpenChromeSelect(chrome, inChrome.script)) {
        selectClosed = true;
        out += "</select>";
        continue;
      }
      return out;
    }
    const mark = markOf();
    const probe = `${reading}<meta name="${mark}">`;
    const nodes = nodesOf(parseReport(probe));
    const holder = nodes.find((node) => node.attrs && node.tagName !== "meta" && holdsMark(node, mark)) ?? nodes.find((node) => node.tagName === "meta" && (node.attrs ?? []).some(({ value }) => value === mark) && node.sourceCodeLocation?.startOffset !== out.length);
    const text = nodes.find((node) => (node.nodeName === "#text" || node.nodeName === "#comment") && holdsMark(node, mark));
    if (holder && holder.attrs?.some(({ name, value }) => (name.includes(mark) || value.includes(mark)) && !(holder.tagName === "meta" && value === mark)) && holder.sourceCodeLocation) {
      out = out.slice(0, holder.sourceCodeLocation.startOffset); // a start tag left open: a browser drops it
    } else if (text?.nodeName === "#comment") {
      out += "-->";
    } else if (text && RAW_TEXT.has(text.parentNode?.tagName) && text.parentNode.sourceCodeLocation) {
      const element = text.parentNode;
      if (closed === element.sourceCodeLocation.startOffset || element.tagName === "plaintext") out = out.slice(0, element.sourceCodeLocation.startOffset);
      else {
        closed = element.sourceCodeLocation.startOffset;
        out += `</${element.tagName}>`;
      }
    } else {
      // Anything else that holds the end (text of foreign content's CDATA…): the page up to where that node starts.
      const node = holder ?? text?.parentNode ?? text;
      const start = node?.sourceCodeLocation?.startOffset;
      if (start !== undefined && start < out.length) {
        out = out.slice(0, start);
        continue;
      }
      // Nothing holds it: an element left open where a tag of Gallery's would not work, closed (closerOf), or none.
      const closer = closerOf(reading);
      if (!closer) return out;
      if (closer === "</select>") selectClosed = true;
      out += closer;
    }
  }
  return out;
}

// The offset of each place of `html` (placeAll's `where`), as the tree says: "head-start" right after the <head …> start
// tag (else after <html …>, else after the doctype, else the page's start), "head-end" right before </head> (else after
// the head's last element, else head-start's), "body-end" right before </body> (else before </html>, else the page's
// end), "main-after" right after </main> (else body-end's).
function anchorsOf(html) {
  const tree = parseReport(html);
  const element = (parent, name) => (parent?.childNodes ?? []).find((node) => node.tagName === name);
  const page = element(tree, "html");
  const head = element(page, "head");
  const body = element(page, "body");
  const doctype = (tree.childNodes ?? []).find((node) => node.nodeName === "#documentType");
  const headStart = head?.sourceCodeLocation?.startTag?.endOffset ?? page?.sourceCodeLocation?.startTag?.endOffset ?? doctype?.sourceCodeLocation?.endOffset ?? 0;
  const lastInHead = (head?.childNodes ?? []).filter((node) => node.sourceCodeLocation).at(-1);
  const headEnd = head?.sourceCodeLocation?.endTag?.startOffset ?? lastInHead?.sourceCodeLocation?.endOffset ?? headStart;
  const bodyEnd = body?.sourceCodeLocation?.endTag?.startOffset ?? page?.sourceCodeLocation?.endTag?.startOffset ?? html.length;
  let main = null;
  for (const node of nodesOf(body ?? {})) if (!main && node.tagName === "main" && node.sourceCodeLocation?.endTag) main = node;
  const mainAfter = main?.sourceCodeLocation?.endTag?.endOffset ?? bodyEnd;
  return { "head-start": headStart, "head-end": headEnd, "body-end": bodyEnd, "main-after": mainAfter };
}

/**
 * Page `html` with Gallery's own `insertions` ([{ where: "head-start" | "head-end" | "body-end" | "main-after", text }],
 * those at one place in the list's order) each where the tree says (anchorsOf), every place checked to be one the parser
 * reads a tag at (tagsStartAt); one that is not (a page whose end runs into its own markup: settleDocument first) goes to
 * the end of the body instead, and where even that is not, an error with `reason` "place" (nothing of Gallery's is put
 * where it would be the document's, or where it would not work: a page of a <frameset>, which has no body; the folder
 * runtime's editing page then shows the document read only, src/server/folder-runtime.mjs editorPage).
 */
export function placeAll(html, insertions) {
  if (!insertions.length) return html;
  const anchors = anchorsOf(html);
  const wanted = [...new Set(insertions.map(({ where }) => where))];
  const good = tagsStartAt(html, wanted.map((where) => anchors[where]));
  const offsets = new Map(wanted.map((where, index) => [where, good[index] ? anchors[where] : null]));
  if ([...offsets.values()].includes(null)) {
    const end = anchors["body-end"];
    const [fine] = tagsStartAt(html, [end]);
    if (!fine) throw Object.assign(new Error("the page's end is not where a tag of Gallery's may go (settleDocument it first)"), { reason: "place" });
    for (const [where, at] of offsets) if (at === null) offsets.set(where, end);
  }
  const pieces = insertions.map(({ where, text }, order) => ({ at: offsets.get(where), order, text }));
  pieces.sort((a, b) => a.at - b.at || a.order - b.order);
  let out = "";
  let cursor = 0;
  for (const { at, text } of pieces) {
    out += html.slice(cursor, at) + `\n  ${text}\n`;
    cursor = at;
  }
  return out + html.slice(cursor);
}
