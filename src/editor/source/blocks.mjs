import { parse } from "parse5";
import { paragraphTree } from "./paragraph-tree.mjs";
import { HOSTS, IDENTITY } from "../components/registry.mjs";
import { FILES } from "../components/files.mjs";
import { CODE, MATH, MEDIA, PAGE, TABLE } from "../components/kit.mjs";
import { TAB } from "../components/paragraph/index.mjs";
import { COMPONENTS, componentOf, isInstance, matchesNode, partOf } from "../../shared/components/index.mjs";
import { texSource } from "../components/math/index.mjs";
import { MENTION, MENTION_ICON, MENTION_PAGE, MENTION_TARGET } from "../../shared/components/mention.mjs";
import { cellPictureFile, refs } from "../../shared/document-refs.mjs";
import { isInkClass } from "../page/marks.mjs";
import { ownInline } from "../page/own.mjs";
import { BLOCK_LEVEL, hashOf } from "./html.mjs";
import { attr, hasClass } from "../../shared/html-tree.mjs";
import { currentCatalog } from "../../shared/component-catalog.mjs";
import { calloutHead, flowNode, heldBoxesOf, isComponent, scanUnits, trailingBlocks, unitKind } from "./units.mjs";

// Finding the text blocks of a report (docs/editor.md, "In-place text editing"): which elements are
// editable text (flow text, a title, code, a card's fields, cells, a disclosure's title, a Sheet tab,
// text of the report's own elements), what each may do (its capabilities), where its source starts and ends, and why a candidate stays read-only. scan() also finds the units
// (units.mjs) in the same pass. An inline element of the report's own (page/own.mjs: a badge, a
// citation) is an atom of the text block it stands in, kept as written.

const FLOW_TAGS = new Set(["h1", "h2", "h3", "h4", "p", "li"]);

// Deep headings are native Markdown blocks. An author’s own HTML headings keep their original editing rules.
function inMarkdown(node) {
  for (let parent = node.parentNode; parent; parent = parent.parentNode) {
    if (parent.tagName === "main") return attr(parent, "data-md-page") !== undefined;
  }
  return false;
}

const FIELD_TAGS = new Set(["h3", "h4", "p", "figcaption"]); // text children of a figure card

// The text blocks that are parts of a component: its description's parts edited as text (`edit:
// "text"`), each of the kind of text block that names it (HOSTS `parts`).
const TEXT_PARTS = Object.entries(HOSTS).flatMap(([kind, host]) => (host.parts ?? []).map(([id, name]) => {
  const component = componentOf(id);
  if (component?.parts?.[name]?.edit !== "text") throw new Error(`Host ${kind}: ${id} has no part ${name} edited as text`);
  return { kind, match: component.match, at: component.parts[name].at };
}));
const textPartsOf = (node) => TEXT_PARTS.filter(({ match }) => matchesNode(node, match)).flatMap(({ kind, at }) => partOf(node, at).map((part) => ({ kind, part })));
const inFileOrder = (parts) => parts.sort((a, b) => a.part.sourceCodeLocation.startOffset - b.part.sourceCodeLocation.startOffset);

// The kit's components whose drawing writes their parts (a database: its JSON and its table, edited as data):
// what stands in one is its drawing's to write, no text block of the document's, as an instance's own region is.
const WRITTEN_WHOLE = COMPONENTS.filter((component) => component.match && Object.values(component.parts ?? {}).some((part) => part.edit === "data")).map((component) => component.match).join(", ");

const INLINE_TAGS = new Set(["strong", "em", "b", "i", "u", "s", "code", "a", "br", "sup", "sub"]);

const LIST_WRAPPERS = new Set(["ul", "ol", "blockquote"]); // removed with their last block

// Text inside these is code, interactive UI or drawing, never an editable block.
const STOP = new Set([
  "pre", "summary", "button", "label", "select", "textarea", "form", "template", "script", "style",
  "svg", "math", "iframe", "object", "noscript", "canvas", "video", "audio",
]);

// Enter splits a block into a new sibling of this type (a heading into a paragraph).
export const NEW_SIBLING = { p: "p", h1: "p", h2: "p", h3: "p", h4: "p", h5: "p", h6: "p", li: "li" };

// What the reader may do with a block beyond changing its text:
//   split   Enter makes a new sibling block     remove  the block may be deleted
//   merge   joins a neighbouring block          empty   may be saved with no text (table cells)
//   plain   no format from the editor (the report title, mirrored in <title> and report.json, and
//           Sheet tab labels, which are buttons and are renamed through a small input: text alone;
//           the text of an inline element of the report's own: the markup the file gives it kept)
//   links   links may be added
// A block is bound when something refers to its element: another element (a link, ARIA, a dialog
// trigger) by its id, or the report's script by its id, a data-* attribute or its class
// (keepReferenced). Its attributes alone bind nothing (an id with nothing pointing at it is an
// anchor like any other), nor does data-block-id (IDENTITY), the block's identity. A bound block
// keeps its element: it still splits (the element keeps the first part) and takes the next block
// in, but does not go, nor merge into the one before.
// What each kind of text block can do is its component's (HOSTS: components/registry.mjs).
function capsOf(kind, tag, bound) {
  const host = HOSTS[kind];
  if (!host) throw new Error(`Unknown block kind ${kind}`);
  return host.caps({ bound, blockLevel: BLOCK_LEVEL.has(tag) });
}

const isAtom = (node) => node.tagName === "span" && matchesNode(node, MATH.inline);

// A link shown as its page's icon and title (图标视图, page/links/), or a page block, the same element
// with a document's address as a file writes it: <a class="doc-link-mention"> with nothing but its
// address, its icon first (a picture of the report's folder, or an empty <span> the kit draws in),
// then its title, text only. A whole, as a formula is: written back as it was. One left empty (the
// "/" menu's 链接 or 页面 given no address) is <a class="doc-link-mention"></a>, or with data-doc-page
// alone, which the kit shows to no reader. Written any other way, it locks its block, with a reason
// of its own: the form is what an Agent has to be told. Its address and target are the document's rule's
// to take (refs().mention: the old layout's ../<slug>/doc.html, no target, as before; a local folder's
// document's a path from its folder to a document, with data-doc-target="<its Native ID>" beside it where
// written: 3e, docs/folders.md "References between documents").
const isMention = (node) => node.tagName === "a" && hasClass(node, MENTION);
const names = (node) => node.attrs.map((entry) => entry.name).sort().join();
const leftEmpty = (node) => attr(node, "class") === MENTION && node.childNodes.length === 0 && (names(node) === "class" || (names(node) === `class,${MENTION_PAGE}` && attr(node, MENTION_PAGE) === ""));
function mentionProblem(node) {
  if (leftEmpty(node)) return null;
  const named = names(node);
  const target = named === `class,${MENTION_TARGET},href` ? attr(node, MENTION_TARGET) : named === "class,href" ? null : undefined;
  if (target === undefined || attr(node, "class") !== MENTION || !refs().mention(attr(node, "href"), target)) return "mention";
  const [icon, ...title] = node.childNodes;
  const drawn = icon?.tagName === "img"
    ? names(icon) === "alt,class,src" && attr(icon, "class") === MENTION_ICON && attr(icon, "alt") === "" && refs().file(attr(icon, "src"), "picture")
    : icon?.tagName === "span" && names(icon) === "class" && attr(icon, "class") === MENTION_ICON && icon.childNodes.length === 0;
  return drawn && title.length > 0 && title.every((child) => child.nodeName === "#text") && title.some((child) => child.value.trim()) ? null : "mention";
}

// Text color or highlight from the shared kit: a span with nothing but those classes.
const isInk = (node) => node.tagName === "span" && node.attrs.length === 1 && node.attrs[0].name === "class"
  && node.attrs[0].value.trim().split(/\s+/).every(isInkClass);

// Small text's end part (the page editor's Tab in 小字), at the line's right end: a span with that class alone.
const isTab = (node) => node.tagName === "span" && node.attrs.length === 1 && node.attrs[0].name === "class" && node.attrs[0].value === TAB;

const isInline = (node) => INLINE_TAGS.has(node.tagName) || isInk(node) || isTab(node);

const hasWords = (node) => (node.childNodes ?? []).some((child) => child.nodeName === "#text" ? child.value.trim() !== "" : hasWords(child));

// An inline element of the report's own (page/own.mjs): an atom, written back as it was.
const isOwn = (node) => ownInline(node.tagName, node.attrs, hasWords(node));

const isBound = (node) => node.attrs.some((entry) => entry.name === "id" || (entry.name.startsWith("data-") && entry.name !== IDENTITY));

const unsafeHref = (value) => /^(javascript|vbscript|data):/i.test(value.replace(/[\u0000- ]/g, ""));

// What a text block of `kind` (its element's `tag`, its `caps` when known) holds besides words:
// false, the editor's inline markup and atoms (any text block); true, nothing (the report's title,
// code, TeX, a Sheet tab's label); "atoms", nothing the editor makes, each element in it an atom kept
// as written (the text of an inline element of the report's own, plain: a word in <i>, a drawn
// swatch, <span><i class="dot"></i>words</span>). The page reads the same (core.mjs prepareBlock).
export const inlineMode = (kind, tag, caps = {}) => kind === "text" ? (BLOCK_LEVEL.has(tag) ? false : "atoms")
  : kind === "title" || kind === "code" || kind === "codeTitle" || kind === "tex" || Boolean(caps.plain);

// A block may contain only text, allowlisted inline tags, the kit's color spans, and inline formulas,
// links shown with their icon and inline elements of the report's own (atoms, written back verbatim).
// Anything else (comments, block or interactive tags, implied end tags, event handlers...) makes it
// read-only, so content can never be dropped silently. `known(location)`: whether an inline element
// of the report's own at that place is one the file has (a commit's text is checked so: the page
// writes each back as it was, and nothing else); none given, any. `cell`: a table cell's text, which
// holds lists (单元格里的列表) and pictures too (cellPictureProblem), a picture anywhere in it (in a
// link, a mark, a list's item). Returns the reason, or null.
export function inlineProblem(node, atoms, plain = false, { cell = false, pictures = cell, known = null } = {}) {
  for (const child of node.childNodes) {
    if (child.nodeName === "#text") continue;
    if (!child.tagName) return "comment";
    if (plain === true) return `tag:${child.tagName}`;
    if (child.attrs.some((entry) => /^on/i.test(entry.name))) return "markup";
    if (plain === "atoms") {
      if (!child.sourceCodeLocation?.endTag && child.tagName !== "br") return "markup";
      if (known && !known(child.sourceCodeLocation)) return `tag:${child.tagName}`;
      atoms.push(child.sourceCodeLocation);
      continue;
    }
    if (cell && (child.tagName === "ul" || child.tagName === "ol")) {
      const problem = listProblem(child, atoms, known);
      if (problem) return problem;
      continue;
    }
    if (pictures && child.tagName === "img") {
      if (cellPictureProblem(child)) return "picture";
      continue;
    }
    if (isAtom(child)) {
      if (child.childNodes.some((inner) => inner.nodeName !== "#text")) return "markup";
      atoms.push(child.sourceCodeLocation);
      continue;
    }
    if (isMention(child)) {
      const problem = mentionProblem(child);
      if (problem) return problem;
      atoms.push(child.sourceCodeLocation);
      continue;
    }
    if (isOwn(child)) {
      if (!child.sourceCodeLocation?.endTag) return "markup";
      if (known && !known(child.sourceCodeLocation)) return `tag:${child.tagName}`;
      atoms.push(child.sourceCodeLocation);
      continue;
    }
    if (!isInline(child)) return `tag:${child.tagName}`;
    if (child.tagName !== "br" && !child.sourceCodeLocation?.endTag) return "markup";
    if (child.tagName === "a" && unsafeHref(attr(child, "href") ?? "")) return "link";
    const inner = inlineProblem(child, atoms, false, { known, pictures });
    if (inner) return inner;
  }
  return null;
}

// A picture in a table cell's text (单元格里的图片: no image block, a light one amid the words): an <img>
// of a picture of the report's folder (src="assets/<file>"; a folder's document a path from it, shared/document-refs.mjs; a Markdown
// document's any picture its .md names by a path from its folder, MARKDOWN_REFS' cellPicture), its alt words and its width in pixels at
// most (width="120"; none: the kit's own size), no other attribute. A whole, as a line break is: the
// page writes it back from its element (core.mjs serializeNode), its width the one a drag of its edge
// set (page/table/pictures.mjs). Any other <img> in a cell locks the cell (reason "picture"). Null, or
// what is wrong with it.
export const CELL_PICTURE_ATTRIBUTES = ["src", "alt", "width"];
const PICTURE_WIDTH = /^[1-9]\d{0,3}$/; // pixels, 1 to 9999
export function cellPictureProblem(node) {
  const names = node.attrs.map((entry) => entry.name);
  const other = names.find((name) => !CELL_PICTURE_ATTRIBUTES.includes(name));
  if (other) return `the attribute ${other}`;
  const src = attr(node, "src");
  // By the document's rule (shared/document-refs.mjs, 2a): the old layout's assets/<file>, a folder's a picture's path from the document.
  if (!cellPictureFile(src)) return `its src (${src === undefined ? "none" : src.slice(0, 80)}): no picture of the document's ${refs().name === "assets" ? "assets/ folder" : "folder"}`;
  const width = attr(node, "width");
  return width === undefined || PICTURE_WIDTH.test(width) ? null : `its width (${width}): a whole number of pixels`;
}

// A list in a table cell (单元格里的列表: part of the cell's text, `cell` above): no attributes,
// explicit items alone (blank text between them), each of inline content (no list in it).
function listProblem(list, atoms, known) {
  if (list.attrs.length > 0 || !list.sourceCodeLocation?.endTag) return "markup";
  for (const item of list.childNodes) {
    if (item.nodeName === "#text" && !item.value.trim()) continue;
    if (item.tagName !== "li") return `tag:${item.tagName ?? "text"}`;
    if (item.attrs.length > 0 || !item.sourceCodeLocation?.endTag) return "markup";
    const problem = inlineProblem(item, atoms, false, { known, pictures: true });
    if (problem) return problem;
  }
  return null;
}

// One step's scans of the same text shared (withScans): a commit's steps each scan the texts it works on again (its base in
// commitEdits and applyEdits, its result in the receipt's facts, a Markdown write's degrade, put and checks, 2026-12-12:
// nine scans of three texts a save, seconds at 1.4 MB). Inside run(), a text scanned before under the same tests of its
// references (shared/document-refs.mjs refs()) and the same catalog of blocks is given the scan made then: what scan gives
// is only ever read by its callers (blocks, units, boxes, locks and the parse5 nodes they name). Around a synchronous step
// alone, as withRefs is: a scope ends when run() returns, and a step's await meanwhile would leave another document's scans
// in it. Nested, the outer scope is the one. `scope` (scanScope's): the scope's scans held by the caller once it ends, for
// keepLastScan, or for another synchronous step of the same request to open again (its scans shared too).
// A text no scan of the scope is of is looked for among the scans kept across requests (keepLastScan, below) before it is
// scanned: one kept under the same tests and catalog is the scope's from then on.
let scans = null; // text -> [{ tests, catalog, scanned }] while a scope is open
export function withScans(run, scope = null) {
  if (scans) return run();
  scans = scope ?? new Map();
  try {
    return run();
  } finally {
    scans = null;
  }
}

/** A scope of a step's scans (withScans' `scope`), which its caller holds once the step ends. */
export const scanScope = () => new Map();

/**
 * Scope `scope` (scanScope's) holding the scans of `text` alone from now on (the rest let go): what a request goes on to read
 * of it after a step whose other texts it reads no more (a commit's base once its write is made: md-agent-save, the review of
 * N1's low). Nothing when there is no scope.
 */
export function narrowScope(scope, text) {
  if (!(scope instanceof Map)) return;
  for (const key of [...scope.keys()]) if (key !== text) scope.delete(key);
}

// ---------- the scan of what a document's pages see, kept across requests (N1, 2026-12-12) ----------
// A commit scans the view its pages see (commitEdits' base) and the text it made (its answer's facts): two parses of the
// whole view a save, each 0.3 s at 1 MB of Markdown. The view was scanned already, by the page's open (preview's instrument)
// or by the save before (whose text made is the view the file holds now), but a scope ends with its request. So each
// document keeps one scan, of the text its pages see now (keepLastScan, by the service: after its page is made and after
// each commit), which the next step's scope takes as its own when it scans that very text under the same tests of its
// references and the same catalog of blocks (scopeScan): a cache that only saves time, the text itself its key (a scan is a
// function of its text, the tests and the catalog alone, and only ever read), so that a file written since (an Agent's
// write, another program's), a view made again (another dialect, a file renamed) or another catalog is simply none of it.
// LAST_SCANS documents keep one each at most, LAST_SCAN_BYTES of the heap at most by their weight (scanWeight), the one kept
// longest ago going first; one heavier than all of it is not kept.
export const LAST_SCANS = 4;
export const LAST_SCAN_BYTES = 160 * 1024 * 1024;
const lastScans = new Map(); // key (a document's, its service's) -> { text, tests, catalog, scanned, weight }, the one kept last last
let lastScanBytes = 0;

// What a scan holds of the heap goes by its parse5 tree, not its text's length: its nodes (an element's location, attributes
// and children, a text node's location, the blocks and units made of them) and the characters of the strings they hold (a
// text node's value, an attribute's, a comment's: one decoded of entities, as a raw HTML block's view is, a string of a piece
// a character, some 31 bytes each; one the scan's tests read, flat, 1 or 2). A view's characters alone said 40 bytes each,
// right of the mixed samples and 3.4 times too little of a table of short cells (137 a character: the review of N1,
// 2026-12-12). Weighed at SCAN_BYTES_A_NODE a node (the most measured, 805, of items nested three deep) and
// SCAN_BYTES_A_CHARACTER a character of those strings (the worst), never less than what it holds (gc()'d heapUsed before and
// after a scan and its groupsOf) of each of 19 shapes measured: 1.02 to 2 times, the mixed samples of 145 KB to 2 MB 1.32 to
// 1.44, an image's base64 read as its text far more, so that what is kept is never more than
// LAST_SCAN_BYTES. A scan that is not scanFresh's (a test's stand-in, none in the service) weighs its text's characters.
export const SCAN_BYTES_A_NODE = 850;
export const SCAN_BYTES_A_CHARACTER = 32;
const scannedDocuments = new WeakMap(); // a scan (scanFresh's) -> the parse5 document its nodes are of

/** The read-only parse5 document already made for this scan, with source locations. */
export const documentOfScan = (scanned) => scannedDocuments.get(scanned);
const scanWeights = new WeakMap(); // a scan -> its weight, once weighed (a scan kept again is not walked again)

/** The weight of scan `scanned` of `text` (what keepLastScan counts it at, in bytes of the heap): above. */
export function scanWeight(scanned, text) {
  const known = scanWeights.get(scanned);
  if (known !== undefined) return known;
  const document = scannedDocuments.get(scanned);
  let weight = SCAN_BYTES_A_CHARACTER * (typeof text === "string" ? text.length : 0);
  if (document) {
    let nodes = 0;
    let characters = 0;
    const stack = [document];
    while (stack.length) {
      const node = stack.pop();
      nodes += 1;
      if (typeof node.value === "string") characters += node.value.length;
      else if (typeof node.data === "string") characters += node.data.length;
      if (node.attrs) for (const { value } of node.attrs) characters += value.length;
      const children = node.childNodes;
      if (children) for (let at = 0; at < children.length; at++) stack.push(children[at]);
      if (node.content) stack.push(node.content); // a <template>'s
    }
    weight = SCAN_BYTES_A_NODE * nodes + SCAN_BYTES_A_CHARACTER * characters;
  }
  scanWeights.set(scanned, weight);
  return weight;
}

/** The scan kept across requests of text `source` under `tests` and `catalog`, now the one used last, or null. */
function lastScanOf(source, tests, catalog) {
  for (const [key, entry] of lastScans) {
    if (entry.text !== source || entry.tests !== tests || entry.catalog !== catalog) continue;
    lastScans.delete(key);
    lastScans.set(key, entry);
    return entry;
  }
  return null;
}

/** Document `key`'s scan kept across requests forgotten (when `unless` is given, only if it is of another text than it). */
export function forgetLastScan(key, unless = undefined) {
  const entry = lastScans.get(key);
  if (!entry || (unless !== undefined && entry.text === unless)) return;
  lastScans.delete(key);
  lastScanBytes -= entry.weight;
}

/** Every scan kept across requests whose key starts with `prefix` forgotten (a service's documents, its runtime closed). */
export function forgetLastScans(prefix) {
  for (const key of [...lastScans.keys()]) if (key.startsWith(prefix)) forgetLastScan(key);
}

/**
 * Document `key`'s scan kept across requests: the scan of `text` that scope `scope` (scanScope's, its step ended) made or
 * took under the tests and catalog of now (withRefs of the document's), in place of the one it kept before. None there:
 * nothing kept for it (the one before forgotten, of a text its pages no longer see).
 */
export function keepLastScan(key, scope, text) {
  forgetLastScan(key);
  if (typeof text !== "string" || !(scope instanceof Map)) return;
  const tests = refs();
  const catalog = currentCatalog();
  const scanned = scope.get(text)?.find((entry) => entry.tests === tests && entry.catalog === catalog)?.scanned;
  if (!scanned) return;
  const weight = scanWeight(scanned, text);
  if (weight > LAST_SCAN_BYTES) return;
  lastScans.set(key, { text, tests, catalog, scanned, weight });
  lastScanBytes += weight;
  while (lastScans.size > LAST_SCANS || lastScanBytes > LAST_SCAN_BYTES) forgetLastScan(lastScans.keys().next().value);
}

/** What is kept across requests: { count, bytes (by their weight), entries: [{ key, text, scanned }], the one kept longest ago first }; the tests'. */
export const lastScansHeld = () => ({ count: lastScans.size, bytes: lastScanBytes, entries: [...lastScans].map(([key, { text, scanned }]) => ({ key, text, scanned })) });

export function scan(source) {
  if (!scans || typeof source !== "string") return scanFresh(source);
  const kept = scopeScan(source);
  if (kept) return kept;
  const scanned = scanFresh(source);
  keepScan(source, scanned);
  return scanned;
}

// The scan of `source` the step's scope holds under the tests and catalog of now, or null: one kept across requests
// (keepLastScan) of that very text taken into the scope.
const scopeScan = (source) => {
  if (!scans) return null;
  const tests = refs();
  const catalog = currentCatalog();
  const held = scans.get(source)?.find((entry) => entry.tests === tests && entry.catalog === catalog)?.scanned;
  if (held) return held;
  const last = lastScans.size ? lastScanOf(source, tests, catalog) : null;
  if (!last) return null;
  scans.set(source, [...(scans.get(source) ?? []), { tests, catalog, scanned: last.scanned }]);
  return last.scanned;
};

/**
 * scan() of a text a step makes and checks once (a Markdown put's rounds: the file each round writes, the new file's notes
 * in its order, formats/markdown/put.mjs): the step's scan of it when there is one, else made and never kept in the step's
 * scope, so that a put of many rounds holds one round's at a time, not all of them to the step's end (a scan of a view of
 * 1.4 MB holds some 75 MB; the review of md-fix-server, 2026-12-12). keepScan keeps the one a step reads again (the
 * round written: formats.mjs shownOf scans its view next).
 */
export function scanOnce(source) {
  if (!scans || typeof source !== "string") return scanFresh(source);
  return scopeScan(source) ?? scanFresh(source);
}

/** Scan `scanned` (scanOnce's of `source`, under the tests and catalog of now) kept in the step's scope, if one is open. */
export function keepScan(source, scanned) {
  if (!scans || typeof source !== "string" || scopeScan(source)) return;
  scans.set(source, [...(scans.get(source) ?? []), { tests: refs(), catalog: currentCatalog(), scanned }]);
}

/** Try to seed the current scope with the committed Markdown view, reusing the previous HTML parse. */
export function scanParagraph(source, result, before) {
  if (!scans || result.length < 65536 || scopeScan(result)) return;
  const tree = paragraphTree(scannedDocuments.get(before), before.blocks, source, result);
  if (tree) keepScan(result, scanFresh(result, tree));
}

function scanFresh(source, tree = null) {
  const blocks = [];
  const locks = [];
  const byNode = new Map();
  let packages = null; // the workspace's component packages, asked for at the first instance of a page

  // Returns true when the node became a block; otherwise records why it stays read-only. `until`:
  // the first of the lists a list item holds after its text, where its text block ends. A kind no
  // component defines is no text block: what a file holds of a component that is gone stays as written.
  const candidate = (node, kind, until = null) => {
    const location = node.sourceCodeLocation;
    if (!HOSTS[kind] || !location?.startTag || attr(node, "contenteditable") !== undefined) return false;
    const atoms = [];
    const plain = inlineMode(kind, node.tagName);
    const own = until ? { childNodes: node.childNodes.slice(0, node.childNodes.indexOf(until)) } : node;
    const problem = !location.endTag ? "markup"
      : inlineProblem(own, atoms, plain, { cell: kind === "cell" }); // a cell's sort key follows its text (apply.mjs sortKey)
    if (problem) {
      locks.push({ at: location.startTag.endOffset - 1, reason: problem });
      return false;
    }
    const innerStart = location.startTag.endOffset;
    // An item's text ends before its lists, without the line break and indentation ahead of them.
    const innerEnd = until ? innerStart + source.slice(innerStart, until.sourceCodeLocation.startOffset).replace(/[ \t\r\n\f]+$/, "").length : location.endTag.startOffset;
    const block = {
      id: blocks.length,
      tag: node.tagName,
      kind,
      bound: false, // and caps: once the references are known (below)
      caps: {},
      start: location.startOffset,
      end: location.endOffset,
      innerStart,
      innerEnd,
      atoms: atoms.map((atom) => [atom.startOffset - innerStart, atom.endOffset - innerStart]),
      wrapper: null,
      nested: Boolean(until), // a list item holding blocks: its text block is only its text
      node,
    };
    blocks.push(block);
    byNode.set(node, block);
    return true;
  };

  const elements = (node) => (node.childNodes ?? []).filter((child) => child.tagName);
  // An element's source between its tags, as written (entities and all).
  const rawInner = (node) => {
    const location = node.sourceCodeLocation;
    return location?.startTag && location.endTag ? source.slice(location.startTag.endOffset, location.endTag.startOffset) : null;
  };
  // An element of the report's own holding text and nothing but inline markup (a footer, a label
  // in a widget). Not a link, and not one a script may hook into (id, data-*): scripts rewrite
  // such text. One holding an inline element of the report's own with words in it (a step's title
  // in a <b> and its description in a <span>) is walked into instead, so those words are a text
  // block of their own rather than an atom of it; one with no words (a drawn arrow) is its atom.
  const textLeaf = (node) => node.tagName !== "a" && !isBound(node) && hasWords(node)
    && elements(node).every((inner) => isOwn(inner) ? !hasWords(inner) : isInline(inner) || isAtom(inner));

  const table = (node) => {
    for (const child of elements(node)) {
      if (child.tagName === "td" || child.tagName === "th") candidate(child, "cell");
      else if (["thead", "tbody", "tfoot", "tr"].includes(child.tagName)) table(child);
    }
  };

  // Inside a component only tables are searched (for cells); everything else is its own UI.
  const component = (node) => {
    for (const child of elements(node)) {
      if (child.tagName === "table") table(child);
      else if (!STOP.has(child.tagName) && !isInstance(child)) component(child);
    }
  };

  // A code block's text: its one `code` element, or the `pre` itself; plain text only.
  const codeBlock = (pre) => {
    const kids = elements(pre);
    if (kids.length === 1 && kids[0].tagName === "code" && pre.childNodes.every((child) => child.tagName || !child.value?.trim())) candidate(kids[0], "code");
    else if (kids.length === 0) candidate(pre, "code");
    else if (pre.sourceCodeLocation?.startTag) locks.push({ at: pre.sourceCodeLocation.startTag.endOffset - 1, reason: "markup" });
  };

  // `own`: text of the report's own elements counts too (textLeaf); not inside the kit's
  // components, whose labels are their UI, nor inside text that stays read-only.
  const flow = (node, own = true) => {
    for (const child of elements(node)) {
      const tag = child.tagName;
      // The parts of a component that are text blocks of their own (a code block's title, a disclosure's
      // title, a Sheet's tabs, a media block's caption), as its description says.
      // Of an instance of a component package, those its manifest declares: all else in it is the component's.
      // What its slots hold is the document's: blocks as in any flow, each of its own unit.
      const instance = isInstance(child);
      for (const { kind, part } of inFileOrder(instance ? FILES[unitKind(child)].textParts(child, packages ??= currentCatalog().packages) : textPartsOf(child))) candidate(part, kind);
      if (instance) {
        for (const { element } of heldBoxesOf(child)) flow(element, own);
        continue;
      }
      // A database: its drawing's, none of its words a text block, but for its records' bodies (the boxes its
      // file says: the document's blocks, as in an instance's slots).
      if (WRITTEN_WHOLE && matchesNode(child, WRITTEN_WHOLE)) {
        for (const { element } of FILES[unitKind(child)]?.boxes ? heldBoxesOf(child) : []) flow(element, own);
        continue;
      }
      // A code block: its title (above) and its code (plain text).
      if (tag === "div" && matchesNode(child, CODE.match)) {
        for (const part of elements(child)) if (part.tagName === "pre" && attr(part, "contenteditable") === undefined) codeBlock(part);
        continue;
      }
      if (STOP.has(tag) || attr(child, "contenteditable") !== undefined) continue; // the report's own input areas
      if (calloutHead(child, node)) continue; // an Obsidian callout's title row: its label is a text part of the quote's (above)
      if (tag === "table") table(child);
      else if (tag === "figure") {
        const media = matchesNode(child, MEDIA);
        for (const part of elements(child)) {
          if (media && part.tagName === "figcaption") continue; // a media block's caption: a text part (above)
          if (FIELD_TAGS.has(part.tagName)) candidate(part, "field");
          else if (part.tagName === "table") table(part);
          else if (STOP.has(part.tagName)) continue;
          else if (isInstance(part)) flow({ childNodes: [part] }, own);
          else if (media || isComponent(part) || isBound(part)) component(part); // a chart, or a host a script may draw in (id, data-*)
          else flow({ childNodes: [part] }, own); // a drawing of the report's own (step cards, boxes and their labels): its words its elements' text
        }
      } else if (tag === "details") {
        for (const part of elements(child)) {
          if (isInstance(part)) flow({ childNodes: [part] }, own);
          else if (part.tagName !== "summary") flow(part, own); // its title is a text part (above)
        }
      } else if (tag === "h1" && (node.tagName === "header" || matchesNode(child, PAGE.title))) {
        candidate(child, "title"); // the report's title, mirrored in <title> and report.json
      } else if (tag === "li" && flowNode(child)) {
        flow({ childNodes: elements(child) }, own); // a flowchart's step written as a node: its blocks (its title a paragraph), no text of its own
      } else if (FLOW_TAGS.has(tag) || ((tag === "h5" || tag === "h6") && inMarkdown(child))) {
        // A list item holding blocks after its text (lists, paragraphs, images…): its text is a
        // block, and what they hold is walked as a flow's (a list's items, a paragraph, a figure's caption).
        const held = tag === "li" ? trailingBlocks(child) : [];
        if (held?.length > 0) {
          candidate(child, "flow", held[0]);
          flow({ childNodes: held }, own);
        } else if (!candidate(child, "flow")) flow(child, false); // e.g. an <li> with a list amid its text: its inner items stay editable
      } else if (tag === "div" && matchesNode(child, MATH.block) && elements(child).length === 0 && texSource(rawInner(child))) {
        candidate(child, "tex"); // a display formula: its TeX alone (components/math/)
      } else if (tag === "div" && matchesNode(child, TABLE.lead)) {
        for (const part of elements(child)) if (part.tagName === "span") candidate(part, "field");
      } else if (own && !isComponent(child) && textLeaf(child)) {
        candidate(child, "text");
      } else {
        flow(child, own && !isComponent(child));
        if (LIST_WRAPPERS.has(tag)) wrap(child);
      }
    }
  };

  // A list or quote made only of blocks goes away with its last block instead of staying empty.
  const wrap = (node) => {
    const location = node.sourceCodeLocation;
    const members = elements(node).map((child) => byNode.get(child));
    const onlyBlocks = members.length > 0 && members.every(Boolean)
      && node.childNodes.every((child) => child.tagName || (child.nodeName === "#text" && !child.value.trim()));
    if (!onlyBlocks || !location?.endTag) return;
    const wrapper = { start: location.startOffset, end: location.endOffset, ids: members.map((block) => block.id) };
    members.forEach((block) => (block.wrapper = wrapper));
  };

  const outside = (node) => {
    for (const child of elements(node)) (child.tagName === "main" ? flow : outside)(child);
  };
  const document = tree ?? parse(source, { sourceCodeLocationInfo: true });
  outside(document);
  const { units, boxes, referenced } = scanUnits(document, source);
  // A unit the page's tools for its rows and cells are for (a table written as the kit writes one: files.mjs `plain`).
  for (const unit of units) unit.grid = Boolean(FILES[unit.kind]?.plain?.(unit.node));
  // What its component writes, part by part, as hashes of what the file holds (an instance's data parts:
  // files.mjs `dataOf`), which a write of a part is held to where someone else changed the rest of the
  // unit (source/commit.mjs).
  for (const unit of units) {
    const data = FILES[unit.kind]?.dataOf?.(source, unit.node, packages ??= currentCatalog().packages);
    if (data) unit.parts = Object.fromEntries(Object.entries(data).map(([name, inside]) => [name, hashOf(inside)]));
  }
  // Each text block belongs to the innermost unit around it (`self` when it is that unit); a
  // table's scope line counts as part of the table.
  const owners = innermostUnits(blocks, units);
  for (const block of blocks) {
    const inner = owners.get(block);
    block.unit = inner?.id ?? null;
    block.self = inner && inner.at === block.innerStart - 1 ? inner.id : null;
    if (block.self !== null) inner.text = block.id; // the unit is this text block
    block.path = inner && block.self === null ? pathIn(inner, block.node) : null;
    // A paragraph, a heading or an item inside a whole block (the report's own, or one of the kit's:
    // a filter's items) or a card's drawing, no unit of its own: words only (the `text` host, as
    // a text leaf there is), fixed in place but never split, joined or taken out on its own, nor
    // turned into another block; its element goes with its block (docs/editor.md, "Editable blocks").
    // With no component to define that host it stays the text block it was found to be.
    if (HOSTS.text && block.kind === "flow" && block.self === null && (inner?.kind === "block" || inner?.kind === "figure")) block.kind = "text";
    block.bound = referenced(block.node) !== null;
    block.caps = Object.fromEntries(capsOf(block.kind, block.tag, block.bound).map((cap) => [cap, true]));
  }
  const scanned = { blocks, locks, units, boxes };
  scannedDocuments.set(scanned, document); // its weight's, if it is kept (scanWeight)
  return scanned;
}

/**
 * Each block's innermost unit: of the units around its start (`start` <= block.start < `end`), the one that starts last,
 * the first of `units` among those of that start; null for none. What a loop over every unit for every block found
 * (O(blocks x units): 20,000 blocks and 16,000 units of a Markdown view of 1.4 MB, 1.5 s a scan and several scans a
 * commit, 2026-12-12), found in one walk: the units by their start (one start, by their order in `units`, the first
 * last), the blocks by theirs, a stack of the units begun so far whose top is the last begun that has not ended. A unit
 * ended at a block's start is ended for every block after it (they start no earlier), so taking ended ones off the top
 * leaves the top the answer for any ranges, nested or not: every unit on the stack began no later than the top.
 */
export function innermostUnits(blocks, units) {
  const order = new Map(units.map((unit, at) => [unit, at]));
  const starts = [...units].sort((a, b) => a.start - b.start || order.get(b) - order.get(a));
  const owners = new Map();
  const open = [];
  let next = 0;
  for (const block of [...blocks].sort((a, b) => a.start - b.start)) {
    while (next < starts.length && starts[next].start <= block.start) open.push(starts[next++]);
    while (open.length && open.at(-1).end <= block.start) open.pop();
    owners.set(block, open.at(-1) ?? null);
  }
  return owners;
}

// Where element `at` stands among its parent's children of its tag: [its index among them, how many there are] ([-1, 0] for one
// with no parent). Each parent's children counted once by their tags (md-parse-bound, 2026-12-12: a cell asked it of its row's
// parent, which was walked for each cell, the square of a table's rows; a table of 50,000 rows held a write's checks for minutes).
const SAME_TAG = new WeakMap(); // parent -> Map(tag -> { at: Map(child -> index), count })
function amongSame(at) {
  const parent = at.parentNode;
  if (!parent) return [-1, 0];
  let tags = SAME_TAG.get(parent);
  if (!tags) {
    tags = new Map();
    for (const child of parent.childNodes ?? []) {
      let same = tags.get(child.tagName);
      if (!same) tags.set(child.tagName, (same = { at: new Map(), count: 0 }));
      same.at.set(child, same.count++);
    }
    SAME_TAG.set(parent, tags);
  }
  const same = tags.get(at.tagName);
  return [same?.at.get(at) ?? -1, same?.count ?? 0];
}

// Where a text block sits in the unit it belongs to, when it is not the unit itself (a card's
// title, a cell, a section's title): which of the unit's elements it is under ("unit", or the
// table's scope line, "lead"), then the element steps down to it, each [tag, index among the
// parent's children of that tag, how many of them there are]. Found again in a changed file, the
// counts tell whether the structure around it stayed the same (commitEdits).
function pathIn(unit, node) {
  const steps = [];
  let at = node;
  for (; at && !unit.nodes.includes(at); at = at.parentNode) {
    const [index, count] = amongSame(at);
    steps.unshift([at.tagName, index, count]);
  }
  if (!at) return null;
  return [at === unit.node ? "unit" : at === unit.nodes[0] && unit.lead !== null ? "lead" : "panel", ...steps];
}

export const findBlocks = (source) => scan(source).blocks;

export function findUnits(source) {
  const { units, boxes } = scan(source);
  return { units, boxes };
}
