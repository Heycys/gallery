import fs from "node:fs";
import { JSDOM } from "jsdom";
import { defaultTreeAdapter, parse as parseHtml, parseFragment } from "parse5";
import { newNativeId } from "../../core/ids.mjs";
import { headSplices, withSplices } from "../../formats/gallery-html/index.mjs";
import { writePropertiesInto } from "../../formats/gallery-html/properties.mjs";
import { frontLines } from "../../formats/markdown/front-matter.mjs";
import { hashText, parseMarkdown } from "../../formats/markdown/parse.mjs";
import { renderView } from "../../formats/markdown/render.mjs";
import { DROPPED, HTML_DEEPEST, elementsMost, sanitizeHtml } from "../../formats/markdown/sanitize.mjs";
import { cardNote, embedTakes, ownFrame } from "../../formats/markdown/cards.mjs";
import { backgroundTags } from "../../formats/markdown/ink.mjs";
import { colourAt } from "../../formats/markdown/obsidian-marks.mjs";
import { footnotesOf } from "../../formats/markdown/notes.mjs";
import { readNote, readPictureCrops, readPictureSides } from "../../formats/markdown/table-looks.mjs";
import { withNeededKitTags } from "../../render/assets.mjs";
import { starterPage } from "../../render/reports.mjs";
import { escapeText } from "../../shared/escape.mjs";
import { fileLanguage, htmlLang } from "../../shared/file-language.mjs";
import { GALLERY_EDIT_LIMIT } from "../../shared/folders.mjs";
import { guardedFragment } from "../../shared/guarded-parse.mjs";
import { widthOfShare } from "../../shared/markdown-picture.mjs";
import { randomBlockId } from "../../shared/ids.mjs";

// A Markdown file made a Gallery document on the Markdown page's own view (转换为 › Gallery 文档; docs/folders.md "Converting",
// "Markdown into a Gallery document"): the file read as the page reads it (parseMarkdown, renderView: what the reader looked at when
// they chose to convert it is what the document shows), the view's main then made a document's (one jsdom of it, in the conversion
// worker), the head written as a new document's (a new Native ID, gallery:format, its title and language, the front matter in the
// properties script: src/formats/gallery-html/properties.mjs), and what it could not carry counted. Pure but for reading the
// emoji's shortcodes (a JSON file of the package) and the starter page.
//
// What the view writes for the page alone goes: the shadow block ids (data-block-id), contenteditable, the hash of the source a
// read-only piece shows (data-md: a footnote's reference keeps it, its component's markup), the front matter's bar (the document's
// properties table is drawn from its head). What the view shows read only is carried as Markdown's source: an HTML block or an
// inline piece of HTML that is safe (no element of the sanitizer's dropped ones, no on* attribute, no javascript:, vbscript: or
// data: address; read by parse5, never a regular expression) and closes every element it opens, ending outside any tag, is
// written as it is, natural HTML of the document; any other a read-only block (div.doc-md-raw) or atom (span.doc-md-atom) whose
// source is data-md-src, byte for byte, showing what the page showed (an HTML block the sanitizer's safe preview, the editable
// words of the page's left out). A wikilink, a format CommonMark leaves as words, a link of an address not let through and an
// inline comment are such atoms too. A <kbd> holding words alone stays a <kbd>.
// A <details> block and its </details> block are a fold of what stands between them. A picture of a badge or amid words is the
// picture; an embed of Obsidian's (![[图.png]]) is a picture of the path the folder found for its name (`wikiTargets`, the
// server's: the worker has no index of the folder), its source in data-md-src. Footnotes defined in a quote or a list go to the
// area at the end (the user's 2026-12-06: 脚注统一放在文档最后), in their numbers' order; a second definition of a label is kept
// under the next free `label-N`. A heading a link of the document points to (#slug, GitHub's anchor) is given a block id and the
// link points to it. Comments between blocks are written as they are (the table looks' note the view used aside). In a vault
// ==x== is a highlight, %%x%% a hidden comment atom and ^[x] a footnote; elsewhere a :shortcode: GitHub knows is its emoji.
//
// Two checks of its own: the words of the Markdown's syntax tree each found in the document (a read-only piece's source counted
// as found: `dropped`), and the document's blocks, their nesting, a quote's and a callout's type, a task's mark and a cell's
// alignment the view's, its moved footnotes and its folds counted where they went (`structure`).

// (A cell's list's tag and a cell's picture, render.mjs cellWords and cellPictureOf: the cell's words, carried as such.)
const NOT_ATOMS = new Set(["break", "html-break", "soft", "math", "cell-list", "cell-picture"]);
// An inline element written as the file has it (Gallery's own inline elements: src/editor/page/own.mjs, and the format tags).
const INLINE_KEPT = new Set([
  "span", "abbr", "cite", "dfn", "small", "mark", "q", "time", "data", "bdi", "bdo", "kbd", "samp", "var", "ins", "del", "strike",
  "font", "big", "tt", "nobr", "acronym", "a", "b", "strong", "i", "em", "u", "s", "sub", "sup", "code", "br", "img", "wbr",
]);
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
// Elements whose end tag HTML lets go unwritten (the parser closes them), within an element that is closed.
const IMPLIED_END = new Set(["p", "li", "dt", "dd", "tr", "td", "th", "thead", "tbody", "tfoot", "option", "optgroup", "colgroup", "caption", "rb", "rt", "rtc", "rp"]);
// The attributes that hold an address a browser loads or follows.
const ADDRESS = new Set(["href", "src", "action", "formaction", "xlink:href", "poster", "background", "cite", "data", "codebase", "lowsrc", "dynsrc", "longdesc", "manifest", "ping", "srcset", "imagesrcset", "usemap", "icon", "profile", "archive", "classid"]);
const CONTROLS = new RegExp("[" + String.fromCharCode(0) + "-" + String.fromCharCode(32) + "\\u007f]", "g");
const LIVE_SCHEME = /(?:^|[\s,])(?:javascript|vbscript|data|livescript):/i;
const CONTEXT = defaultTreeAdapter.createElement("div", "http://www.w3.org/1999/xhtml", []);
const PHRASING_PARENTS = new Set(["paragraph", "heading", "tableCell", "emphasis", "strong", "delete", "link", "linkReference"]);
const DETAILS_OPEN = /^<details(\s+open(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)?\s*>\s*(?:<summary>([\s\S]*?)<\/summary>\s*)?$/i;
const DETAILS_CLOSE = /^<\/details\s*>\s*$/i;
const CHINESE = /[\u3400-\u9fff]/;
const SHORTCODE = /:([a-z0-9_+-]+):/g;
const WORD_CHAR = /[A-Za-z0-9]/;
// An HTML block of comments alone (the view shows none: hidden at any level).
const COMMENTS = /^\s*(?:<!--[\s\S]*?-->\s*)+$/;
// Read after a piece of HTML to see that what is written after it in the document stays out of it: a piece that stops inside a
// tag (CommonMark's sixth kind of HTML block runs to a blank line, so it can end at `<link title="` or `<legend hidden`), or at the
// opening of a comment or an end tag (`<!`, `</`), takes it in, and it is no element of its own where it was put.
const END_MARK = "<br data-mg-end>";
// CommonMark's backslash escapes (of ASCII punctuation).
const ESCAPED = /\\([!-\/:-@[-`{-~])/g;

const shortHash = (text) => hashText(text).slice(0, 8);
const unmarked = (text) => text.replace(/[\s*_~]+/g, "");

// ---------- HTML judged by parse5 ----------

const attrsOf = (node) => node.attrs ?? [];
/** Whether an attribute could bring something alive: an on* handler, or an address of a scheme that runs or embeds (javascript:, vbscript:, data:). */
function liveAttribute({ name, value }) {
  const lower = name.toLowerCase();
  if (lower.startsWith("on")) return true;
  if (!ADDRESS.has(lower)) return false;
  const plain = String(value ?? "").replace(CONTROLS, "");
  return LIVE_SCHEME.test(plain) || (lower === "srcset" && /(?:javascript|vbscript|data|livescript):/i.test(plain));
}

/** Whether comment `node` (parse5's) of `source` is closed where it ends (a bogus one, <?…> or <!X…>, at its >; one of <!-- at --> or --!>). */
function commentClosed(node, source) {
  const location = node.sourceCodeLocation;
  if (!location) return false;
  const text = source.slice(location.startOffset, location.endOffset);
  if (!text.startsWith("<!--")) return text.endsWith(">");
  return text === "<!-->" || text === "<!--->" || ((text.endsWith("-->") || text.endsWith("--!>")) && text.length >= 7);
}

/**
 * HTML `source` judged as a block (or, `inline`, a piece amid words) of a Gallery document: "safe" (written as it is: no dropped
 * element, no live attribute, every element it opens closed, every comment closed, no end tag that closes nothing; `inline`:
 * inline elements alone), "unsafe" (also: parsed as a whole document, it gives the document's own <html> or <body> an attribute,
 * as <body style="display:none"> would where the fragment's parser drops it), "open" (an element or a comment left open, a tag
 * it stops inside, or an end tag of none: it would take in what follows it) or "limited" (past the parser's bounds).
 */
export function htmlVerdict(source, { inline = false } = {}) {
  // Read with the end mark after it, which has to come out an element of its own where it was put (else "open").
  const probe = source + END_MARK;
  const parsed = guardedFragment(CONTEXT, probe, { sourceCodeLocationInfo: true }, { depth: HTML_DEEPEST, elements: elementsMost(probe) });
  if (parsed.reason) return "limited";
  let unsafe = false;
  let open = false;
  let closed = 0;
  let foreign = false;
  let ended = false;
  const visit = (node, parentClosed) => {
    for (const child of node.childNodes ?? []) {
      if (child.nodeName === "#comment" && !commentClosed(child, probe)) open = true;
      if (!child.tagName) continue;
      if (child.tagName === "br" && child.sourceCodeLocation?.startOffset === source.length) {
        ended = true;
        continue;
      }
      const tag = child.tagName.toLowerCase();
      if (DROPPED.has(tag) || attrsOf(child).some(liveAttribute)) unsafe = true;
      if (inline && !INLINE_KEPT.has(tag)) foreign = true;
      const location = child.sourceCodeLocation;
      const explicit = Boolean(location?.startTag);
      const ends = Boolean(location?.endTag);
      if (ends) closed++;
      const implied = IMPLIED_END.has(tag) && parentClosed;
      if (explicit && !ends && !VOID.has(tag) && !implied) open = true;
      visit(child.content ?? child, explicit ? ends || implied : parentClosed);
    }
  };
  visit(parsed.fragment, false);
  if (!unsafe && /<(?:html|body)[\s/>]/i.test(source)) {
    const whole = parseHtml(source);
    const root = whole.childNodes.find((node) => node.tagName === "html");
    const body = root?.childNodes.find((node) => node.tagName === "body");
    if (attrsOf(root ?? {}).length || attrsOf(body ?? {}).length) unsafe = true;
  }
  if (unsafe) return "unsafe";
  // An end tag the parser threw away (one closing no element) is one more in the text than the elements it ended.
  const ends = (source.replace(/<!--[\s\S]*?(?:-->|$)/g, "").match(/<\/[A-Za-z][^\s/>]*\s*>/g) ?? []).length;
  if (open || !ended || ends > closed) return "open";
  if (foreign) return "foreign";
  return "safe";
}

// ---------- the Obsidian syntax of a vault (D11) ----------

/** The line and column of each offset of `md` (mdast's positions as the parser gives them). */
function positionsOf(md) {
  const starts = [0];
  for (let index = 0; index < md.length; index++) if (md[index] === "\n") starts.push(index + 1);
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return { line: low + 1, column: offset - starts[low] + 1, offset };
  };
}

/**
 * The vault's ==highlight==, %%comment%% and ^[inline footnote] read into `parsed`'s tree in place (Obsidian reads them; GitHub
 * shows their characters): a highlight a pair of HTML nodes <mark>, </mark> the view makes a highlight of; a comment one HTML node
 * of a comment's, the view's hidden atom, its source the %%…%%; an inline footnote a reference to a footnote of the next free
 * number, its definition put at the top level. Only within the words of one run of a block, in text nodes that are their source
 * as written (no escape in them); never in code, a formula or an address. Returns how many of each.
 */
export function readVault(parsed) {
  const { md, tree } = parsed;
  const at = positionsOf(md);
  const place = (start, end) => ({ start: at(start), end: at(end) });
  const literal = (node) => node.type === "text" && node.position && md.slice(node.position.start.offset, node.position.end.offset) === node.value;
  const piece = (node, from, to) => ({ type: "text", value: node.value.slice(from, to), position: place(node.position.start.offset + from, node.position.start.offset + to) });
  const taken = new Set();
  const collect = (node) => {
    if (node.type === "footnoteDefinition") taken.add(node.identifier);
    for (const child of node.children ?? []) collect(child);
  };
  collect(tree);
  let number = 0;
  const nextLabel = () => {
    do number++;
    while (taken.has(String(number)));
    taken.add(String(number));
    return String(number);
  };
  const made = { highlights: 0, comments: 0, notes: 0 };
  const definitions = [];

  // The first `needle` in the literal text nodes of `children` from (index, offset).
  const find = (children, index, offset, needle) => {
    for (let i = index; i < children.length; i++) {
      if (!literal(children[i])) continue;
      const found = children[i].value.indexOf(needle, i === index ? offset : 0);
      if (found >= 0) return { i, k: found };
    }
    return null;
  };
  // The bracket closing a ^[ (its depth counted in the literal text nodes alone).
  const closing = (children, index, offset) => {
    let depth = 0;
    for (let i = index; i < children.length; i++) {
      if (!literal(children[i])) continue;
      const value = children[i].value;
      for (let k = i === index ? offset : 0; k < value.length; k++) {
        if (value[k] === "[") depth++;
        else if (value[k] === "]" && depth-- === 0) return { i, k };
      }
    }
    return null;
  };
  // `children` cut at an opening (o, its length) and a closing (c, its length): { before, inner, after, open, close } (source ranges).
  const cut = (children, o, openLength, c, closeLength) => {
    const first = children[o.i];
    const last = children[c.i];
    const before = children.slice(0, o.i);
    if (o.k > 0) before.push(piece(first, 0, o.k));
    const inner = [];
    if (o.i === c.i) {
      if (c.k > o.k + openLength) inner.push(piece(first, o.k + openLength, c.k));
    } else {
      if (first.value.length > o.k + openLength) inner.push(piece(first, o.k + openLength, first.value.length));
      inner.push(...children.slice(o.i + 1, c.i));
      if (c.k > 0) inner.push(piece(last, 0, c.k));
    }
    const after = [];
    if (last.value.length > c.k + closeLength) after.push(piece(last, c.k + closeLength, last.value.length));
    after.push(...children.slice(c.i + 1));
    const base = (node, k) => node.position.start.offset + k;
    return { before, inner, after, open: [base(first, o.k), base(first, o.k + openLength)], close: [base(last, c.k), base(last, c.k + closeLength)] };
  };
  const words = (nodes) => nodes.some((node) => (node.type === "text" ? /\S/.test(node.value) : node.type !== "html"));

  // Each pair of `open` and `close` in `children` made what `make` makes of it ({ before, inner, after, open, close } → nodes, or
  // null: not a pair, searched again past its opening).
  const pairs = (children, open, close, make, closer = null) => {
    let rest = children;
    const out = [];
    let from = { i: 0, k: 0 };
    for (;;) {
      const o = find(rest, from.i, from.k, open);
      if (!o) break;
      const c = closer ? closer(rest, o.i, o.k + open.length) : find(rest, o.i, o.k + open.length, close);
      if (!c) break;
      const parts = cut(rest, o, open.length, c, close.length);
      const nodes = make(parts);
      if (!nodes) {
        from = { i: o.i, k: o.k + 1 };
        continue;
      }
      out.push(...parts.before, ...nodes);
      rest = parts.after;
      from = { i: 0, k: 0 };
    }
    return [...out, ...rest];
  };
  const run = (children) => {
    // Comments first (what they hide is no highlight or footnote), then the inline footnotes, then the highlights.
    let out = pairs(children, "%%", "%%", (parts) => {
      made.comments++;
      return [{ type: "html", value: "<!---->", position: place(parts.open[0], parts.close[1]) }];
    });
    out = pairs(out, "^[", "]", (parts) => {
      if (!words(parts.inner)) return null;
      made.notes++;
      const label = nextLabel();
      const inner = run(parts.inner);
      definitions.push({ type: "footnoteDefinition", identifier: label, label, children: [{ type: "paragraph", children: inner, position: place(parts.open[1], parts.close[0]) }], position: place(parts.open[0], parts.close[1]) });
      return [{ type: "footnoteReference", identifier: label, label, position: place(parts.open[0], parts.close[1]) }];
    }, closing);
    out = pairs(out, "==", "==", (parts) => {
      const first = parts.inner[0];
      const last = parts.inner.at(-1);
      if (!words(parts.inner) || (first.type === "text" && /^\s/.test(first.value)) || (last.type === "text" && /\s$/.test(last.value))) return null;
      made.highlights++;
      // A colour of Obsidian's right after the opening (==🔴…==): the page's reading (obsidian-marks.mjs), the emoji the opening's,
      // the background that colour's (052-md-marks: the tags of its light value the view reads as it, ink.mjs backgroundTags). But
      // 🟡's, the yellow one: among the words as before (a yellow background is written back ==…==, of no emoji, so read so the
      // file comes back as it was, byte for byte: the round trip's gate, md-roundtrip.mjs; documents.mjs VAULT_MARKS alike).
      const found = literal(first) ? colourAt(first.value, 0) : null;
      const colour = found === "yellow" ? null : found;
      const inner = colour ? [...(first.value.length > 2 ? [piece(first, 2, first.value.length)] : []), ...parts.inner.slice(1)] : parts.inner;
      if (colour && words(inner) && !(inner[0].type === "text" && /^\s/.test(inner[0].value))) {
        const [opening, closing] = backgroundTags(colour);
        return [{ type: "html", value: opening, position: place(parts.open[0], parts.open[1] + 2) }, ...inner, { type: "html", value: closing, position: place(...parts.close) }];
      }
      return [{ type: "html", value: "<mark>", position: place(...parts.open) }, ...parts.inner, { type: "html", value: "</mark>", position: place(...parts.close) }];
    });
    for (const node of out) if (PHRASING_PARENTS.has(node.type) && node.children) node.children = run(node.children);
    return out;
  };
  const visit = (node) => {
    if (PHRASING_PARENTS.has(node.type)) {
      node.children = run(node.children ?? []);
      return;
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  tree.children.push(...definitions);
  return made;
}

// ---------- GitHub's emoji shortcodes ----------

let shortcodes = null;
/** GitHub's and Slack's shortcodes (:smile:) → their emoji, from the emoji data's English keywords. */
function shortcodeTable() {
  if (shortcodes) return shortcodes;
  shortcodes = new Map();
  try {
    const data = JSON.parse(fs.readFileSync(new URL("../../shared/emoji/data/keywords-en.json", import.meta.url), "utf8"));
    for (const [emoji, words] of Object.entries(data)) for (const word of words) if (/^:[a-z0-9_+-]+:$/.test(word) && !shortcodes.has(word)) shortcodes.set(word, emoji);
  } catch {}
  return shortcodes;
}
/** `text` with each :shortcode: GitHub knows (not inside a word) its emoji. */
export function withEmoji(text) {
  if (!text.includes(":")) return text;
  const table = shortcodeTable();
  return text.replace(SHORTCODE, (whole, _code, at, all) => {
    if (WORD_CHAR.test(all[at - 1] ?? "") || WORD_CHAR.test(all[at + whole.length] ?? "")) return whole;
    return table.get(whole) ?? whole;
  });
}

// ---------- the skeleton the structure check compares ----------

const DOM = {
  kids: (node) => [...node.childNodes],
  isElement: (node) => node.nodeType === 1,
  tag: (node) => node.localName,
  attr: (node, name) => node.getAttribute(name),
};
const P5 = {
  kids: (node) => node.content?.childNodes ?? node.childNodes ?? [],
  isElement: (node) => Boolean(node.tagName),
  tag: (node) => node.tagName,
  attr: (node, name) => node.attrs?.find((each) => each.name === name)?.value ?? null,
};
const BLOCK = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "hr", "dl", "dt", "dd", "div", "section", "aside", "article", "nav", "center", "address", "figure", "details", "pre"]);
const classesOf = (A, node) => (A.attr(node, "class") ?? "").split(/\s+/).filter(Boolean);

/**
 * The blocks under `root` as tokens (depth, tag and what the check compares of it) and its footnotes ({ label: tokens }), read by
 * adapter `A`; `raw(node)`: what a read-only block stands for ({ tokens: [[A, node]…] of what it is written as, open, close, or
 * null: "raw").
 */
function skeleton(A, root, raw = () => null) {
  const flow = [];
  const notes = new Map();
  const walk = (A, node, depth, out) => {
    let extra = 0;
    for (const child of A.kids(node)) {
      if (!A.isElement(child)) continue;
      const tag = A.tag(child);
      const classes = classesOf(A, child);
      const level = depth + extra;
      if (tag === "header" || tag === "template") continue;
      if (classes.includes("doc-md-footnote")) {
        const own = [];
        walk(A, child, 0, own);
        notes.set(A.attr(child, "data-md-footnote") ?? "", (notes.get(A.attr(child, "data-md-footnote") ?? "") ?? []).concat(own.join(",")));
        continue;
      }
      if (classes.includes("doc-md-footnotes")) {
        walk(A, child, level, out);
        continue;
      }
      if (classes.includes("doc-md-raw")) {
        if (COMMENTS.test(A.attr(child, "data-md-src") ?? "")) continue; // a comment between blocks read only (the view shows none)
        const stands = raw(child);
        if (stands?.open !== undefined) {
          out.push(`${level}:details${stands.open ? "[open]" : ""}`);
          extra++;
        } else if (stands?.close) extra = Math.max(0, extra - 1);
        else if (stands?.nodes) for (const [B, each] of stands.nodes) walk(B, each, level, out);
        else out.push(`${level}:raw`);
        continue;
      }
      // A linked picture's figure the conversion writes as a paragraph (Gallery's image block holds no link).
      if (tag === "figure" && A.kids(child).some((each) => A.isElement(each) && A.tag(each) === "a")) {
        out.push(`${level}:p`);
        continue;
      }
      if (classes.includes("doc-code") || classes.includes("doc-math-block") || tag === "figure" || tag === "pre") {
        out.push(`${level}:${classes.includes("doc-code") ? "code" : classes.includes("doc-math-block") ? "math" : tag}`);
        continue;
      }
      // An Obsidian callout's title row (no block: its words are the callout's, compared as words).
      if (classes.includes("doc-md-callout-title")) continue;
      if (tag === "details") {
        out.push(`${level}:details${A.attr(child, "open") !== null ? "[open]" : ""}`);
        const content = A.kids(child).find((each) => A.isElement(each) && classesOf(A, each).includes("doc-details-content"));
        if (content) walk(A, content, level + 1, out);
        continue;
      }
      if (!BLOCK.has(tag)) {
        walk(A, child, level, out);
        continue;
      }
      let token = `${level}:${tag}`;
      if (tag === "blockquote") {
        if (A.attr(child, "data-md-alert") !== null) token += `[alert=${A.attr(child, "data-md-alert")}]`;
        if (A.attr(child, "data-md-callout") !== null) token += `[callout=${A.attr(child, "data-md-callout")}][fold=${A.attr(child, "data-md-fold") ?? ""}]`;
      }
      // A callout (0.5.2: `[!WARNING]`, `[!callout]`) of its type or of none.
      if (tag === "div" && classes.includes("doc-callout")) token += `[callout=${A.attr(child, "data-callout") ?? ""}]`;
      if (tag === "li" && A.attr(child, "data-md-task") !== null) token += `[task${A.attr(child, "data-checked") !== null ? "=x" : ""}]`;
      if (tag === "ul" && classes.includes("doc-todo")) token += "[todo]";
      if (tag === "ol" && A.attr(child, "start") !== null) token += `[start=${A.attr(child, "start")}]`;
      if (tag === "td" || tag === "th") token += `[${classes.filter((name) => name.startsWith("doc-align-")).join(" ")}${A.attr(child, "align") ?? ""}]`;
      out.push(token);
      if (tag !== "hr") walk(A, child, level + 1, out);
    }
  };
  walk(A, root, 0, flow);
  return { flow, notes };
}

/** How many places two skeletons differ: the flows' tokens between their common start and end, and each footnote not alike. */
function skeletonDiff(a, b) {
  let start = 0;
  while (start < a.flow.length && start < b.flow.length && a.flow[start] === b.flow[start]) start++;
  let end = 0;
  while (end < a.flow.length - start && end < b.flow.length - start && a.flow[a.flow.length - 1 - end] === b.flow[b.flow.length - 1 - end]) end++;
  let diff = Math.max(a.flow.length, b.flow.length) - start - end;
  for (const label of new Set([...a.notes.keys(), ...b.notes.keys()])) if (JSON.stringify(a.notes.get(label) ?? null) !== JSON.stringify(b.notes.get(label) ?? null)) diff++;
  return diff;
}

// ---------- the words the Markdown shows ----------

/**
 * The words of a Markdown syntax tree (its text, code and formulas), in order, each squeezed and its * _ ~ taken off; `emoji`:
 * words with a :shortcode: either way (its emoji, or as written where none is put: code, a key, HTML written as it is).
 */
function leavesOf(tree, emoji) {
  const out = [];
  const visit = (node, up) => {
    if (node.type === "text" || node.type === "inlineCode" || node.type === "code" || node.type === "inlineMath" || node.type === "math") {
      let words = node.value ?? "";
      if (node.type === "text") {
        // A quote's [!NOTE] or callout's marker is its type, no words: as render.mjs reads one (`[!My Type]`, `[! ]` too; not
        // `[!tip]Title` nor `[![x] y`, a plain quote's words).
        const parent = up.at(-1);
        const quote = up.at(-2);
        if (quote?.type === "blockquote" && quote.children[0] === parent && parent?.children[0] === node) words = words.replace(/^\s*\[![^\][\r\n]+\][+-]?(?=\s|$)/, "");
        const shown = emoji ? withEmoji(words) : words;
        if (shown !== words) {
          out.push([unmarked(shown), unmarked(words)]);
          return;
        }
      }
      out.push(unmarked(words));
      return;
    }
    if (node.type === "yaml" || node.type === "toml") return;
    // An embed's link (052-md-links, [演示](演示.html)<!-- gallery:embed -->): its words none the page shows (its frame alone).
    if (embedCard(node)) return;
    for (const child of node.children ?? []) visit(child, [...up, node]);
  };
  visit(tree, []);
  return out;
}
// A paragraph that is an embed of a Markdown page's (render.mjs cardOf): its link, the comment that says so right after it.
const embedCard = (node) => {
  const [link, note] = node.type === "paragraph" && node.children?.length === 2 ? node.children : [];
  return link?.type === "link" && note?.type === "html" && cardNote(note.value) === "embed" && link.position?.end?.offset === note.position?.start?.offset && embedTakes(link.url);
};
/** How many of `needles` (each a string, or the strings it may be found as) are not in `haystack`, each looked for after the last found, else anywhere. */
function notFound(needles, haystack) {
  let missing = 0;
  let from = 0;
  for (const needle of needles) {
    const ways = (Array.isArray(needle) ? needle : [needle]).filter(Boolean);
    if (!ways.length) continue;
    let at = -1;
    let length = 0;
    for (const way of ways) {
      const found = haystack.indexOf(way, from);
      if (found >= 0 && (at < 0 || found < at)) [at, length] = [found, way.length];
    }
    if (at >= 0) from = at + length;
    else if (!ways.some((way) => haystack.includes(way))) missing++;
  }
  return missing;
}
/**
 * A read-only piece's source as the syntax tree reads its words: its backslash escapes taken off and its character references
 * read (a wikilink's [[笔记\|别名]] in a table's cell is the tree's [[笔记|别名]], a link's a\_b its a_b, &amp; its &).
 */
function sourceWords(text) {
  const plain = text.replace(ESCAPED, "$1");
  if (!plain.includes("&")) return plain;
  return parseFragment(plain.replace(/</g, "&lt;")).childNodes.map((node) => node.value ?? "").join("");
}
/** The words a parse5 tree of a Gallery document's main shows, a read-only piece's source (data-md-src) in place of what it shows. */
function documentWords(main) {
  const out = [];
  const visit = (node) => {
    for (const child of P5.kids(node)) {
      if (child.nodeName === "#text") out.push(child.value);
      if (!child.tagName) continue;
      const source = P5.attr(child, "data-md-src");
      if (source !== null) {
        out.push(source);
        const words = sourceWords(source);
        if (words !== source) out.push(words);
        if (child.tagName === "img") continue;
        if (classesOf(P5, child).some((name) => name === "doc-md-raw" || name === "doc-md-atom")) continue;
      }
      visit(child);
    }
  };
  visit(main);
  return unmarked(out.join(""));
}

const findElement = (node, test) => {
  if (test(node)) return node;
  for (const child of P5.kids(node)) {
    const found = child.tagName ? findElement(child, test) : null;
    if (found) return found;
  }
  return null;
};

// ---------- the last guard: the document written as a browser reads it ----------

/** The attributes of the <html> and <body> of parse5's `document`, as one string. */
const rootAttributes = (document) => {
  const html = document.childNodes.find((node) => node.tagName === "html");
  const body = html?.childNodes.find((node) => node.tagName === "body");
  return JSON.stringify([attrsOf(html ?? {}), attrsOf(body ?? {})].map((list) => list.map(({ name, value }) => [name, value])));
};

/**
 * Whether the document written (`out`, parse5's with source locations, `main` its main) is what was meant to be written, whatever
 * htmlVerdict let through: nothing alive in its main (no element of the sanitizer's dropped ones, no live attribute), its <html>
 * and <body> given no attribute but `bare`'s (the same document with nothing in its main), its main ended by its own end tag (at
 * `mainEnd`), and no tag or comment begun within a piece written as it is and ended past it (`ends`: where each piece ends).
 */
function writtenSound(out, main, { ends, mainEnd, bare }) {
  const sorted = [...ends].sort((a, b) => a - b);
  const across = (start, end) => {
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (sorted[mid] <= start) low = mid + 1;
      else high = mid;
    }
    return low < sorted.length && sorted[low] < end;
  };
  let sound = true;
  const visit = (node) => {
    for (const child of P5.kids(node)) {
      const location = child.sourceCodeLocation;
      if (child.nodeName === "#comment" && location && across(location.startOffset, location.endOffset)) sound = false;
      if (!child.tagName) continue;
      // (An embed's frame of a Markdown file's [演示](演示.html)<!-- gallery:embed -->, 052-md-links: the embed block's own, its
      // address and sandbox the block's and nothing else, cards.mjs ownFrame.)
      if ((DROPPED.has(child.tagName) && !ownFrame(child, node)) || attrsOf(child).some(liveAttribute)) sound = false;
      if (location?.startTag && across(location.startTag.startOffset, location.startTag.endOffset)) sound = false;
      if (sound) visit(child);
    }
  };
  visit(main);
  return sound && main.sourceCodeLocation?.endTag?.startOffset === mainEnd && rootAttributes(out) === rootAttributes(bare);
}

// ---------- the conversion ----------

/** A path of the disk written as an address of the document (only what an address cannot hold as it is escaped). */
const addressOf = (relative) => relative.replace(/[%#? "<>]/g, (char) => encodeURIComponent(char));

/**
 * Markdown `md` as a Gallery document. `name`: the file's name (its title when it has none); `dialect`: the folder's (a vault's
 * Obsidian syntax and its callouts, wikilinks, its line breaks: dialectOf); `lang`: the document's (else Chinese in it the file
 * language's, else English); `wikiTargets`: { name of an embed's picture: its path from the file's folder }. Resolves to { text, title (what
 * it shows), counts ([key, n] of ./losses.mjs), copies ([]: the pictures stay where the Markdown names them), checks { dropped, structure },
 * made { highlights, comments, notes } }. `tamper`: the tests', called with the converted main and { slots } (the texts written
 * as they are) before it is written (the structure check's, to see it say what was broken; the last guard's).
 *
 * The last guard (writtenSound): a document that, as a browser reads it, would hold something of the Markdown's alive or a piece
 * written as it is that what follows completes (whatever the rule let through) is converted again with every piece of HTML read
 * only (no fold made of a <details> pair either; its answer says `strict: true`); when even that is not sound, the conversion
 * fails, nothing written.
 */
export async function markdownGallery(source, options = {}) {
  const first = await converted(source, options, false);
  if (first.sound) return first.result;
  const strict = await converted(source, options, true);
  if (strict.sound) return { ...strict.result, strict: true };
  throw new Error("the converted document would hold what may not live in it: nothing written");
}

async function converted(source, { name = "", dialect = {}, lang = null, wikiTargets = {}, tamper = null } = {}, strict = false) {
  // A Gallery document's line ends are LF: a file of CRLF (or CR) read as LF (every source it keeps with them).
  const md = String(source ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const parsed = parseMarkdown(md);
  const vault = Boolean(dialect?.obsidian);
  const made = vault ? readVault(parsed) : { highlights: 0, comments: 0, notes: 0 };
  const emoji = !vault;
  const language = lang ?? (CHINESE.test(md) ? htmlLang(fileLanguage()) : "en");
  // (A vault's comments between blocks hidden from the view as GitHub hides them, page: false: they are put back below, each where
  // it stands; a footnote's reference to no footnote words as written.)
  const view = renderView(parsed, { name, lang: language, dialect: { wikilinks: Boolean(dialect?.wikilinks), breaks: Boolean(dialect?.breaks), obsidian: vault }, page: false });
  const { tree } = parsed;
  const counts = new Map();
  const add = (key, n = 1) => counts.set(key, (counts.get(key) ?? 0) + n);

  const dom = new JSDOM(view.text);
  const { document } = dom.window;
  try {
    const main = document.querySelector("main");
    const ordinalOf = new Map(view.ids.map((id, ordinal) => [id, ordinal]));
    const elementOf = new Map(); // a unit's ordinal -> its element
    for (const element of main.querySelectorAll("[data-block-id]")) {
      const ordinal = ordinalOf.get(element.getAttribute("data-block-id"));
      if (ordinal !== undefined) elementOf.set(ordinal, element);
    }
    const unitOf = (element) => {
      const ordinal = ordinalOf.get(element.getAttribute("data-block-id"));
      return ordinal === undefined ? null : view.units[ordinal];
    };
    const replaced = new Map(); // an element of the view -> what took its place
    const swapped = (element, by) => {
      replaced.set(element, by);
      element.replaceWith(by);
    };
    const current = (element) => {
      let at = element;
      while (at && replaced.has(at)) at = replaced.get(at);
      return at;
    };
    const slots = [];
    const nonce = randomBlockId(); // no text of the document's can name a slot
    const slot = (text) => {
      const holder = document.createElement("template");
      holder.setAttribute("data-mg", `${nonce}-${slots.push(text) - 1}`);
      return holder;
    };
    // A read-only block of `text`, the Markdown's source, showing what the page shows (an HTML block the sanitizer's safe preview).
    const readOnly = (text, kind = "html", verdict = null) => {
      const preview = verdict === "limited" || kind === "deep" ? null : sanitizeHtml(text, { words: false });
      const block = document.createElement("div");
      block.className = "doc-md-raw";
      block.setAttribute("data-md-kind", kind);
      block.setAttribute("data-md-src", text);
      if (!preview || preview.limited) block.innerHTML = '<div class="doc-md-limit"></div>';
      else if (preview.shows) block.innerHTML = `<div class="doc-md-html">${preview.html}</div>`;
      else block.innerHTML = `<pre>${escapeText(text)}</pre>`;
      return block;
    };

    // B10: a <kbd> of the file's holding words alone, which the view shows as inline code, kept a <kbd> (Gallery shows one as
    // inline code; writing the document back into Markdown writes it as HTML). The view's inline code of each unit's text blocks
    // in order (its elements) are the unit's <code> elements in order (none in an atom or a read-only block).
    const keyed = (each) => each.html === true && /^<kbd[\s>]/i.test(md.slice(each.open[0], each.open[1]));
    const codesOf = new Map();
    for (const block of view.blocks) {
      const list = codesOf.get(block.unit) ?? [];
      for (const each of block.elements) if (each.type === "code") list.push(each);
      codesOf.set(block.unit, list);
    }
    for (const [ordinal, list] of codesOf) {
      const holder = list.some(keyed) ? elementOf.get(ordinal) : null;
      if (!holder) continue;
      const codes = [...holder.querySelectorAll("code")].filter((code) => code.closest("[data-block-id]") === holder && !code.closest(".doc-md-atom, .doc-md-raw, pre"));
      if (codes.length !== list.length) continue;
      list.forEach((each, index) => {
        if (!keyed(each)) return;
        const key = document.createElement("kbd");
        key.append(...codes[index].childNodes);
        codes[index].replaceWith(key);
      });
    }

    // What each read-only block is written as (decided before anything changes, the structure check reads it).
    const raws = new Map(); // element -> { kind: "verbatim" | "raw" | "open" | "close", source, summary?, open? }
    const sourceOf = (element) => {
      const unit = unitOf(element);
      const node = unit?.node;
      return node ? (typeof node.value === "string" ? node.value : md.slice(unit.start, unit.end)) : null;
    };
    for (const element of main.querySelectorAll("div.doc-md-raw")) {
      const text = sourceOf(element);
      if (text === null) continue;
      const kind = element.getAttribute("data-md-kind");
      if (kind !== "html") {
        raws.set(element, { kind: "raw", source: text });
        continue;
      }
      const verdict = htmlVerdict(text);
      raws.set(element, { kind: !strict && verdict === "safe" ? "verbatim" : "raw", source: text, verdict });
    }

    // <details> and its </details>, blocks of HTML side by side in one container, a fold of what is between them.
    const containers = strict ? new Set() : new Set([...raws.keys()].map((element) => element.parentElement));
    for (const container of containers) {
      const stack = [];
      for (let child = container.firstElementChild; child; child = child.nextElementSibling) {
        const raw = raws.get(child);
        if (!raw || raw.kind === "verbatim") continue;
        const opening = DETAILS_OPEN.exec(raw.source.trim());
        if (opening) {
          const summary = opening[2] ?? "";
          if (!summary.includes("<") || htmlVerdict(summary, { inline: true }) === "safe") stack.push({ element: child, open: Boolean(opening[1]), summary });
          continue;
        }
        if (DETAILS_CLOSE.test(raw.source.trim()) && stack.length) {
          const start = stack.pop();
          raws.set(start.element, { ...raws.get(start.element), kind: "open", open: start.open, summary: start.summary, close: child });
          raws.set(child, { ...raw, kind: "close" });
        }
      }
    }

    // The footnotes: each definition's label (a second one of a label renamed), in the area's order.
    const notes = (() => {
      const definitions = new Map();
      const { numbers } = footnotesOf(tree); // numbered as the page numbers them (notes.mjs)
      const all = [];
      for (const element of main.querySelectorAll("div.doc-md-footnote")) {
        const node = unitOf(element)?.node;
        if (node) all.push({ element, node });
      }
      const taken = new Set(all.map(({ node }) => node.identifier));
      for (const each of all) {
        if (!definitions.has(each.node.identifier)) {
          definitions.set(each.node.identifier, each);
          each.label = each.node.identifier;
          continue;
        }
        let n = 2;
        while (taken.has(`${each.node.identifier}-${n}`)) n++;
        each.label = `${each.node.identifier}-${n}`;
        taken.add(each.label);
        add("footnote-twice");
      }
      const numbered = all.filter((each) => definitions.get(each.node.identifier) === each && numbers.has(each.label)).sort((a, b) => numbers.get(a.label) - numbers.get(b.label));
      const rest = all.filter((each) => !numbered.includes(each)).sort((a, b) => a.node.position.start.offset - b.node.position.start.offset);
      return [...numbered, ...rest];
    })();
    for (const each of notes) if (each.label !== each.node.identifier) each.element.setAttribute("data-md-footnote", each.label);


    // The structure the document is to have: the view's, each read-only block as it is written.
    const fragmentOf = (text) => guardedFragment(CONTEXT, text, {}, { depth: HTML_DEEPEST, elements: elementsMost(text) }).fragment;
    const expected = skeleton(DOM, main, (element) => {
      const raw = raws.get(element);
      if (!raw) return null;
      if (raw.kind === "open") return { open: raw.open };
      if (raw.kind === "close") return { close: true };
      if (raw.kind === "verbatim") return { nodes: [[P5, fragmentOf(raw.source)]] };
      return null;
    });


    // ---------- the changes ----------
    // A heading a link points to (#slug: GitHub's anchor of it), its element by its shadow id.
    const anchors = new Map();
    for (const heading of view.headings) if (heading.id && !heading.title && !anchors.has(heading.anchor)) anchors.set(heading.anchor, heading);
    const headingIds = new Map(); // shadow id -> the block id given
    const pointed = [];
    for (const link of main.querySelectorAll('a[href^="#"]')) {
      if (link.closest(".doc-md-raw, .doc-md-atom")) continue;
      let slug = link.getAttribute("href").slice(1);
      try {
        slug = decodeURIComponent(slug);
      } catch {}
      const heading = anchors.get(slug) ?? anchors.get(slug.toLowerCase());
      if (!heading) continue;
      const element = elementOf.get(ordinalOf.get(heading.id));
      if (!element) continue;
      if (!headingIds.has(heading.id)) {
        let id;
        do id = randomBlockId();
        while ([...headingIds.values()].includes(id));
        headingIds.set(heading.id, id);
        pointed.push([element, id]);
      }
      link.setAttribute("href", `#${headingIds.get(heading.id)}`);
    }


    // The inline read-only pieces, each with its source: the view's atoms in its order are its text blocks' (their atomAt).
    const sources = [];
    for (const block of view.blocks) for (const atom of block.atomAt) if (!NOT_ATOMS.has(atom.kind) && atom.start >= 0) sources.push({ start: atom.start, end: atom.end, hash: shortHash(md.slice(atom.start, atom.end)) });
    const byHash = new Map();
    for (const each of sources) if (!byHash.has(each.hash)) byHash.set(each.hash, each);
    // The inline nodes of the tree (a block's words and what holds them), by where they start: what an atom's source holds.
    const inlineNodes = [];
    const collect = (node, inside) => {
      for (const child of node.children ?? []) {
        if (inside && child.position) inlineNodes.push(child);
        collect(child, inside || PHRASING_PARENTS.has(child.type));
      }
    };
    collect(tree, false);
    inlineNodes.sort((a, b) => a.position.start.offset - b.position.start.offset);
    const definitions = new Map(); // a link's or picture's definition by its identifier (the first: CommonMark's)
    const define = (node) => {
      if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
      for (const child of node.children ?? []) define(child);
    };
    define(tree);
    const nodesWithin = (start, end) => {
      let low = 0;
      let high = inlineNodes.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (inlineNodes[mid].position.start.offset < start) low = mid + 1;
        else high = mid;
      }
      const out = [];
      for (let index = low; index < inlineNodes.length && inlineNodes[index].position.start.offset < end; index++) if (inlineNodes[index].position.end.offset <= end) out.push(inlineNodes[index]);
      return out;
    };
    let next = 0;
    let unmatched = 0;
    for (const atom of [...main.querySelectorAll("span.doc-md-atom")]) {
      if (atom.closest(".doc-md-raw")) continue;
      const hash = atom.getAttribute("data-md");
      let found = null;
      for (let index = next; index < Math.min(sources.length, next + 64); index++) {
        if (sources[index].hash === hash) {
          found = sources[index];
          next = index + 1;
          break;
        }
      }
      found ??= byHash.get(hash) ?? null;
      const kind = atom.getAttribute("data-md-kind");
      if (kind === "footnote") continue; // its component's markup, kept as it is
      if (!found) {
        unmatched++;
        atom.removeAttribute("data-md");
        continue;
      }
      const text = md.slice(found.start, found.end);
      const pictures = [...atom.querySelectorAll("img")];
      if ((kind === "image" || kind === "link") && pictures.length > 0) {
        // A picture amid words, a badge: the picture (in its link), its title the Markdown's (the view shows none amid words).
        const images = nodesWithin(found.start, found.end).filter((node) => node.type === "image" || node.type === "imageReference");
        pictures.forEach((picture, index) => {
          const node = images[index];
          const title = node?.type === "image" ? node.title : node ? definitions.get(node.identifier)?.title : null;
          if (typeof title === "string" && !picture.hasAttribute("title")) picture.setAttribute("title", title);
        });
        atom.replaceWith(...atom.childNodes);
        continue;
      }
      if (kind === "embed" && pictures.length === 1 && pictures[0].hasAttribute("data-md-wiki")) {
        const picture = pictures[0];
        const target = wikiTargets[picture.getAttribute("src")];
        if (target) {
          picture.setAttribute("src", addressOf(target));
          picture.removeAttribute("data-md-wiki");
        }
        picture.setAttribute("data-md-src", text);
        atom.replaceWith(picture);
        continue;
      }
      if (kind === "html" && !strict) {
        const nodes = nodesWithin(found.start, found.end);
        const plain = nodes.every((node) => (node.type === "html" && !/^<!--/.test(node.value)) || (node.type === "text" && md.slice(node.position.start.offset, node.position.end.offset) === node.value));
        if (plain && htmlVerdict(text, { inline: true }) === "safe") {
          atom.replaceWith(slot(text));
          continue;
        }
      }
      atom.removeAttribute("data-md");
      atom.setAttribute("data-md-src", text);
    }


    // The read-only blocks: a fold, the HTML as it is, or a read-only block of its source.
    for (const [element, raw] of raws) {
      if (raw.kind === "close") continue;
      if (raw.kind === "open") {
        const fold = document.createElement("details");
        fold.className = "doc-details";
        if (raw.open) fold.setAttribute("open", "");
        const summary = document.createElement("summary");
        const label = document.createElement("span");
        label.className = "doc-details-summary-label";
        label.innerHTML = raw.summary.trim();
        summary.append(label);
        const content = document.createElement("div");
        content.className = "doc-details-content";
        while (element.nextSibling && element.nextSibling !== raw.close) content.append(element.nextSibling);
        if (!content.querySelector("*")) content.append(document.createElement("p"));
        fold.append(summary, content);
        raw.close.remove();
        swapped(element, fold);
        continue;
      }
      if (raw.kind === "verbatim") {
        swapped(element, slot(raw.source));
        continue;
      }
      swapped(element, readOnly(raw.source, element.getAttribute("data-md-kind") ?? "html", raw.verdict));
    }

    // An embed's picture alone in its paragraph: the path the folder found for its name, its source kept.
    for (const picture of main.querySelectorAll("figure.doc-image > img[data-md-wiki]")) {
      const unit = unitOf(picture.parentElement);
      if (unit) picture.setAttribute("data-md-src", md.slice(unit.start, unit.end));
      const target = wikiTargets[picture.getAttribute("src")];
      if (target) {
        picture.setAttribute("src", addressOf(target));
        picture.removeAttribute("data-md-wiki");
      }
    }
    // A linked picture alone in its paragraph (a badge): Gallery's image block holds no link, so a paragraph of the linked picture
    // (as GitHub shows it: inline), its caption the view never writes for one. One the view shows with a look of its own (an HTML
    // picture of a width or an align, <a><img width=200></a>: its side, its share) says it as that HTML does: the paragraph's
    // align its side, the picture's width its share (pictures.mjs), so that it is written back as the picture it was (the
    // round trip's, src/transfer/markdown.mjs ownParagraphLines).
    // One with a caption (a figure's, 052-md-image) the same, its caption a paragraph after it.
    for (const figure of main.querySelectorAll("figure.doc-image")) {
      if (!figure.querySelector(":scope > a")) continue;
      const caption = figure.querySelector(":scope > figcaption")?.textContent.trim() ?? "";
      const paragraph = document.createElement("p");
      const side = figure.classList.contains("doc-image--left") ? "left" : figure.classList.contains("doc-image--right") ? "right" : null;
      const share = /(?:^|;)\s*--doc-span\s*:\s*([^;]+)/.exec(figure.getAttribute("style") ?? "")?.[1].trim() ?? null;
      if (side || share !== null) paragraph.setAttribute("align", side ?? "center");
      const picture = figure.querySelector(":scope > a > img");
      const width = share !== null && picture && !picture.hasAttribute("width") ? widthOfShare(share) : null;
      if (width) picture.setAttribute("width", width);
      paragraph.append(...[...figure.childNodes].filter((node) => node.localName !== "figcaption"));
      swapped(figure, paragraph);
      if (caption) {
        const words = document.createElement("p");
        words.textContent = caption;
        paragraph.after(words);
      }
    }

    // The footnotes into the area at the end, in its order.
    if (notes.length) {
      let area = main.lastElementChild?.classList.contains("doc-md-footnotes") ? main.lastElementChild : null;
      if (!area) {
        area = document.createElement("section");
        area.className = "doc-md-footnotes";
        main.append(area);
      }
      for (const node of [...area.childNodes]) node.remove();
      for (const { element } of notes) area.append("\n", element);
      area.append("\n");
    }


    // The comments between blocks, each where it stands among the blocks (the note of the tables' looks the view used aside): as
    // they are, or read only when they are not safe as they are (one ended early, by --!>, on a tag it leaves open). In a vault a
    // note of its embeds' sides alone is that note too (put.mjs noteNode: S8's check), its sides the figures' classes already;
    // so is one of its pictures' crops alone (052-md-image), its crops the pictures' data-original and data-crop already.
    let note = null;
    for (const node of tree.children) if (node.type === "html" && node.value.startsWith("<!--") && (readNote(node.value) || (vault && readPictureSides(node.value)) || readPictureCrops(node.value))) note = node;
    const elementOfNode = new Map();
    view.units.forEach((unit, ordinal) => elementOfNode.set(unit.node, elementOf.get(ordinal)));
    const comments = (node, holder) => {
      const children = node.children ?? [];
      children.forEach((child, index) => {
        if (child.type === "html" && COMMENTS.test(child.value) && child !== note) {
          const comment = !strict && htmlVerdict(child.value) === "safe" ? slot(child.value) : readOnly(child.value);
          const after = children.slice(index + 1).map((each) => current(elementOfNode.get(each))).find((each) => each?.isConnected);
          const before = children.slice(0, index).reverse().map((each) => current(elementOfNode.get(each))).find((each) => each?.isConnected);
          if (after) after.before(comment);
          else if (before) before.after(comment);
          else (holder ?? main).append(comment);
        }
        if (["blockquote", "listItem", "footnoteDefinition", "list"].includes(child.type)) comments(child, current(elementOfNode.get(child)) ?? holder);
      });
    };
    comments(tree, null);


    // What the view writes for the page alone.
    for (const element of main.querySelectorAll("[data-block-id]")) element.removeAttribute("data-block-id");
    for (const element of main.querySelectorAll("[contenteditable]")) element.removeAttribute("contenteditable");
    for (const [element, id] of pointed) element.setAttribute("data-block-id", id);
    // A Gallery code block holds its title (empty: the kit shows 代码块). The view writes one for every fence since 0.5.2 (its
    // title="…", empty for none, its row hidden by doc-code--notitle where the fence has no title or showtitle=false: the
    // document looks as the Markdown page did, and goes back to the same fence); one it holds of none still gets it.
    for (const code of main.querySelectorAll("div.doc-code")) {
      if (code.closest(".doc-md-raw, .doc-md-atom") || code.querySelector(":scope > .doc-code-title")) continue;
      const heading = document.createElement("div");
      heading.className = "doc-code-title";
      code.prepend(heading);
    }

    // GitHub's shortcodes, its emoji (not in code, a formula or a read-only piece).
    if (emoji) {
      const walker = document.createTreeWalker(main, dom.window.NodeFilter.SHOW_TEXT);
      const texts = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.data.includes(":")) texts.push(node);
      for (const node of texts) {
        if (node.parentElement.closest("code, kbd, pre, .doc-code, .doc-math-inline, .doc-math-block, .doc-md-atom, .doc-md-raw, template")) continue;
        const replaced = withEmoji(node.data);
        if (replaced !== node.data) node.data = replaced;
      }
    }


    // The title, marked with where it came from (the front matter's, the heading's, the file's name), which writing the document
    // back into Markdown goes by: a title of the file's name is not written as a heading.
    const header = main.querySelector("header.doc-header");
    const title = header.querySelector("h1.doc-title");
    for (const name of [...title.getAttributeNames()]) if (name !== "class") title.removeAttribute(name);
    if (view.title.source === "file") title.textContent = view.title.text;
    title.setAttribute("data-md-title", view.title.source);

    tamper?.(main, { slots }); // the tests': the structure check's, the last guard's
    // ---------- written ----------
    const blocks = [];
    for (let child = main.firstElementChild; child; child = child.nextElementSibling) if (child !== header) blocks.push(`    ${child.outerHTML}`);
    // The header and the blocks, each slot its text (where each ends kept, from the header's start: the last guard's).
    const ends = [];
    let shift = 0;
    const chunk = `<header class="doc-header">\n      ${title.outerHTML}\n    </header>\n\n${blocks.join("\n") || "    <p></p>"}\n`.replace(new RegExp(`<template data-mg="${nonce}-(\\d+)"></template>`, "g"), (whole, index, at) => {
      const piece = slots[Number(index)];
      ends.push(at + shift + piece.length);
      shift += piece.length - whole.length;
      return piece;
    });

    const { html: starter } = await starterPage("draft", view.title.text, "", { blank: true, lang: language });
    const placed = /<header class="doc-header">[\s\S]*?<\/header>\n\n {4}<p><\/p>\n/;
    if (!placed.test(starter)) throw new Error("the starter page is not the one markdown-gallery.mjs writes into");
    let text = starter.replace(placed, () => chunk);

    text = withNeededKitTags(text);
    text = withSplices(text, headSplices(text, { format: true, nativeId: newNativeId(), description: "", look: "", syncMain: true }));

    if (view.frontMatter) {
      const kind = view.frontMatter.type;
      const inner = frontLines(md.slice(view.frontMatter.start, view.frontMatter.end)).innerText();
      const written = writePropertiesInto(text, kind, inner);
      if (written.refused) add("front-kept-out");
      else text = written.text;
    }


    // ---------- checked ----------
    const out = parseHtml(text, { sourceCodeLocationInfo: true });
    const outMain = findElement(out, (node) => node.tagName === "main");
    const outHeader = outMain ? P5.kids(outMain).find((node) => node.tagName === "header") : null;
    const chunkAt = outHeader?.sourceCodeLocation?.startOffset ?? -1;
    const sound = chunkAt >= 0 && text.startsWith(chunk, chunkAt) && writtenSound(out, outMain, {
      ends: ends.map((end) => chunkAt + end),
      mainEnd: text.indexOf("</main>", chunkAt + chunk.length),
      bare: parseHtml(text.slice(0, chunkAt) + text.slice(chunkAt + chunk.length)),
    });
    if (!sound) return { sound: false };
    const structure = outMain ? skeletonDiff(expected, skeleton(P5, outMain)) + unmatched : 1;
    const dropped = outMain ? notFound(leavesOf(tree, emoji), documentWords(outMain)) : 1;

    if (dropped) add("dropped", dropped);
    if (structure) add("structure", structure);
    if (Buffer.byteLength(text, "utf8") > GALLERY_EDIT_LIMIT) add("large-out");
    return { sound: true, result: { text, title: view.title.text, counts: [...counts], copies: [], checks: { dropped, structure }, made } };
  } finally {
    dom.window.close();
  }
}
