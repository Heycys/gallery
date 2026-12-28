import { parse } from "parse5";
import { parseMarkdown } from "../../formats/markdown/parse.mjs";
import { renderView } from "../../formats/markdown/render.mjs";
import { FORMULA_MARKS } from "../../shared/components/markdown.mjs";
import { readVault, withEmoji } from "./markdown-gallery.mjs";

// A Markdown file and the Markdown written back from the Gallery document it was converted into (转换为 › Gallery 文档, then
// 转换为 › Markdown), compared (docs/folders.md "Converting", the round trip): read as the conversion reads Markdown, and the
// pieces the Markdown is to hold byte for byte.
//
// The reading (markdownReading): the Markdown page's view (parseMarkdown, renderView, the folder's dialect), in a vault its
// ==highlight==, %%comment%% and ^[footnote] read in (./markdown-gallery.mjs readVault), elsewhere GitHub's :shortcodes: its
// emoji, as the conversion shows them. Two readings are compared block by block, the block ids the view makes up and the
// hashes of the sources it shows read only left out, their words' white space folded; the footnotes apart, by their labels
// (a definition in a quote or a list goes to the area at the end), and so the title and the front matter. What Markdown
// writes in more than one way (a list's marker, setext headings, escapes, soft line breaks, a table's delimiter row, a formula's marks,
// autolinks, entities, indented code) reads the same, and so compares the same; so does what a reader shows alike: a piece of
// inline HTML, a link or a picture the view shows read only as written and the same written in Markdown (its atom left out),
// a whole block of HTML the view shows read only and the same blocks written in Markdown (each element of it a block), a
// picture of no alt and one of an empty alt, a linked picture alone shown as a picture block of no look of its own and as a
// paragraph (./markdown-gallery.mjs makes the one the other: as GitHub shows it, inline), bold around italics and italics
// around bold, white space beside a line break, and a line break or white space with nothing to see after it in its block.
//
// The pieces (exactPieces): what the conversion carries as it is written, which the Markdown written back holds byte for
// byte: the front matter; in a vault a callout's line from its [!type] on (the type's case aside: Obsidian reads it either
// way, and so is it written back); a task's box and its words; a heading of level 5 or 6; the address of a link to a place
// of the page or to a file (its words are compared by the reading: `_x_` written `*x*` reads the same); a link to an
// address that runs nothing, whole; a comment; HTML Gallery keeps read only (a block or an inline piece the
// safety rule did not let through); a mermaid diagram's code; a formula's TeX; in a vault a wikilink, an embed, a
// ==highlight== and a %%comment%%. What is kept as words where its dialect reads nothing of it (a vault's syntax in a
// folder of GitHub's, :shortcodes: in a vault, [TOC], an abbreviation, a definition list) is compared as its words: the
// writer escapes what Markdown would read as its syntax and writes a paragraph on one line.

// The attributes the view writes for the page alone (its shadow ids, the hash of a read-only piece's source, the marks a formula has in its file,
// the name an empty title shows, editability).
const PAGE_ONLY = new Set(["data-block-id", "data-md", "data-md-default", FORMULA_MARKS, "contenteditable", "data-ge-untitled"]);
// What holds no words GitHub's shortcodes are read in (code, a formula, a piece shown as its source).
const NO_SHORTCODES = new Set(["code", "kbd", "pre"]);
const NO_SHORTCODE_CLASSES = ["doc-code", "doc-math-inline", "doc-math-block", "doc-md-atom", "doc-md-raw"];
// Elements of one meaning written two ways (the view keeps an HTML <b> as it is, ** as <strong>).
const SAME_AS = { b: "strong", i: "em", del: "s", strike: "s" };
// The kinds of the view's read-only inline pieces that only say how the source wrote what they show (inline HTML, a link or a
// picture of HTML in it): what they show compared.
const SHOWN_AS_WRITTEN = new Set(["html", "link", "image"]);
// A read-only block of the view's showing a Markdown file's HTML (its elements in .doc-md-html, their words in .doc-md-words).
const rawHtml = (node) => node.tagName === "div" && classesOf(node).includes("doc-md-raw") && attrOf(node, "data-md-kind") === "html"
  ? (node.childNodes ?? []).find((child) => child.tagName === "div" && classesOf(child).includes("doc-md-html")) ?? null
  : null;
// The blocks whose end a line break or white space before nothing to see is no part of (a browser shows none of it).
const BLOCKISH = new Set(["p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "td", "th", "dt", "dd", "summary", "figcaption", "blockquote", "div"]);
// The elements whose white space at the edges is the words' around them.
const INLINE = new Set(["a", "strong", "em", "s", "code", "span", "sub", "sup", "u", "mark", "kbd", "abbr", "cite", "small", "q", "ins", "samp", "var"]);
// Words as written below (a word's < > & not to be read as a tag's).
const markup = (words) => words.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Inline HTML (a block's or an element's as written below) that ends in elements holding nothing to see (an anchor of no words:
// <a name>), white space and line breaks before them.
const INVISIBLE_TAIL = /(?:\s|<br><\/br>)+((?:<(?!img\b|input\b|svg\b|video\b|audio\b|iframe\b|object\b|embed\b|canvas\b)[^<>]*>)*)$/;

const attrOf = (node, name) => node.attrs?.find((each) => each.name === name)?.value ?? null;
const classesOf = (node) => (attrOf(node, "class") ?? "").split(/\s+/).filter(Boolean);
const folded = (text) => text.replace(/\s+/g, " ");
const cleaned = (md) => String(md ?? "").replace(/^﻿/, "").replace(/\r\n?/g, "\n");

/**
 * Markdown `md` as the conversion reads it (above), for comparing: { title { text, source }, front ({ type, source } or null),
 * blocks (each top-level block of the page a string, its words' white space folded), notes ([label, string] sorted) }.
 * `name`: the file's (a title of none); `dialect`: the folder's (dialectOf: { obsidian, wikilinks, breaks }).
 */
export function markdownReading(md, { name = "", dialect = {} } = {}) {
  const text = cleaned(md);
  const parsed = parseMarkdown(text);
  const vault = Boolean(dialect?.obsidian);
  if (vault) readVault(parsed);
  const view = renderView(parsed, { name, lang: "zh-CN", dialect: { wikilinks: Boolean(dialect?.wikilinks), breaks: Boolean(dialect?.breaks), obsidian: vault }, page: false }); // (the conversion's reading: its comments the pieces', as its view hides them)
  const page = parse(view.text);
  const main = find(page, (node) => node.tagName === "main");
  const notes = [];
  const blocks = [];
  const write = (node, emoji) => {
    if (node.nodeName === "#text") return markup(emoji ? withEmoji(folded(node.value)) : folded(node.value));
    if (!node.tagName) return "";
    const tag = SAME_AS[node.tagName] ?? node.tagName;
    const children = node.content?.childNodes ?? node.childNodes ?? [];
    // Bold around italics alone written as italics around bold (***x*** and **_x_** read so, and show alike).
    const shown = children.filter((child) => child.tagName || (child.nodeName === "#text" && child.value.trim()));
    const inside = shown.length === 1 ? shown[0] : null;
    if (tag === "strong" && (node.attrs ?? []).length === 0 && inside && (SAME_AS[inside.tagName] ?? inside.tagName) === "em" && (inside.attrs ?? []).length === 0) {
      return write({ nodeName: "em", tagName: "em", attrs: [], childNodes: [{ ...node, content: null, childNodes: inside.childNodes }] }, emoji);
    }
    // A linked picture alone, of no side, width or caption: a paragraph of it.
    if (tag === "figure" && classesOf(node).join(" ") === "doc-image" && attrOf(node, "style") === null) {
      const link = shown.filter((child) => child.tagName !== "figcaption" || (child.childNodes ?? []).length > 0);
      if (link.length === 1 && link[0].tagName === "a") return `<p>${write(link[0], emoji)}</p>`;
    }
    const shortcodes = emoji && !NO_SHORTCODES.has(node.tagName) && !classesOf(node).some((name) => NO_SHORTCODE_CLASSES.includes(name));
    // An inline piece shown as written (above), and a raw block's words: what they hold.
    if ((tag === "span" && classesOf(node).includes("doc-md-atom") && SHOWN_AS_WRITTEN.has(attrOf(node, "data-md-kind"))) || (tag === "span" && classesOf(node).join(" ") === "doc-md-words")) {
      return children.map((child) => write(child, false)).join("");
    }
    const attrs = (node.attrs ?? []).filter(({ name: attribute }) => !PAGE_ONLY.has(attribute) && !attribute.startsWith("data-ge-")).map(({ name: attribute, value }) => ({ name: attribute, value }));
    if (tag === "img" && !attrs.some(({ name: attribute }) => attribute === "alt")) attrs.push({ name: "alt", value: "" });
    const attributes = attrs.map(({ name: attribute, value }) => `${attribute}="${folded(value)}"`).sort().join(" ");
    let inner = children.map((child) => write(child, shortcodes)).join("").replace(/ {2,}/g, " ").replace(/\s*<br><\/br>\s*/g, "<br></br>");
    if (BLOCKISH.has(tag)) inner = inner.replace(INVISIBLE_TAIL, (all, tail) => tail.replaceAll("<br></br>", ""));
    const element = `<${tag}${attributes ? ` ${attributes}` : ""}>${inner.trim()}</${tag}>`;
    // An inline element's white space at its edges stood beside it (`static `**x** written `static` **x**: a space either way).
    return INLINE.has(tag) ? `${/^\s/.test(inner) ? " " : ""}${element}${/\s$/.test(inner) ? " " : ""}` : element;
  };
  const emoji = !vault;
  // The footnotes, wherever the view put them, apart; the area and the properties' bar (the front matter's, below) none.
  const take = (node) => {
    for (const child of [...(node.childNodes ?? [])]) {
      if (child.tagName === "div" && classesOf(child).includes("doc-md-footnote")) {
        notes.push([attrOf(child, "data-md-footnote") ?? "", write(child, emoji)]);
        node.childNodes.splice(node.childNodes.indexOf(child), 1);
      } else take(child);
    }
  };
  if (main) take(main);
  for (const child of main?.childNodes ?? []) {
    if (!child.tagName || child.tagName === "header") continue;
    const kinds = classesOf(child);
    if (kinds.includes("doc-md-front")) continue;
    if (kinds.includes("doc-md-footnotes") && !(child.childNodes ?? []).some((each) => each.tagName)) continue;
    const html = rawHtml(child);
    if (html) for (const each of html.childNodes ?? []) {
      if (each.tagName || (each.nodeName === "#text" && each.value.trim())) blocks.push(write(each, false));
    }
    else blocks.push(write(child, emoji));
  }
  notes.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const front = view.frontMatter ? { type: view.frontMatter.type, source: text.slice(view.frontMatter.start, view.frontMatter.end) } : null;
  return { title: { text: view.title.text, source: view.title.source }, front, blocks, notes };
}

function find(node, test) {
  if (test(node)) return node;
  for (const child of node.content?.childNodes ?? node.childNodes ?? []) {
    const found = find(child, test);
    if (found) return found;
  }
  return null;
}

/**
 * Where two readings (markdownReading's) differ: [{ what, a, b }], none where they read the same. The blocks are matched in
 * order (their longest common run): each left over on either side is one; so is each footnote, the title and the front matter.
 */
export function readingDiffs(a, b) {
  const out = [];
  if (a.title.text.trim() !== b.title.text.trim() || a.title.source !== b.title.source) out.push({ what: "title", a: a.title, b: b.title });
  if ((a.front?.type ?? null) !== (b.front?.type ?? null) || (a.front?.source ?? null) !== (b.front?.source ?? null)) out.push({ what: "front", a: a.front, b: b.front });
  out.push(...unmatched(a.blocks, b.blocks).map(([x, y]) => ({ what: "block", a: x, b: y })));
  const notesA = a.notes.map(([label, body]) => `${label}:${body}`);
  const notesB = b.notes.map(([label, body]) => `${label}:${body}`);
  out.push(...unmatched(notesA, notesB).map(([x, y]) => ({ what: "footnote", a: x, b: y })));
  return out;
}

/** markdownReading's of `original` and of `written` compared (readingDiffs'): [{ what, a, b }]. */
export const roundtripDiffs = (original, written, options = {}) => readingDiffs(markdownReading(original, options), markdownReading(written, options));

/** The items of `a` and of `b` outside their longest common subsequence, paired where they stand side by side: [[a or null, b or null]]. */
function unmatched(a, b) {
  // Their equal ends first (most of a long page), the rest by dynamic programming.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  if (x.length === 0 || y.length === 0) return [...x.map((each) => [each, null]), ...y.map((each) => [null, each])];
  // Too many to match (a page rewritten whole): side by side.
  if (x.length * y.length > 4_000_000) return x.map((each, index) => [each, y[index] ?? null]).concat(y.slice(x.length).map((each) => [null, each]));
  const table = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) table[i][j] = x[i] === y[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const out = [];
  let i = 0;
  let j = 0;
  const lone = [];
  const flush = () => {
    const left = lone.filter(([side]) => side === "a").map(([, each]) => each);
    const right = lone.filter(([side]) => side === "b").map(([, each]) => each);
    for (let k = 0; k < Math.max(left.length, right.length); k++) out.push([left[k] ?? null, right[k] ?? null]);
    lone.length = 0;
  };
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      flush();
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) lone.push(["a", x[i++]]);
    else lone.push(["b", y[j++]]);
  }
  while (i < x.length) lone.push(["a", x[i++]]);
  while (j < y.length) lone.push(["b", y[j++]]);
  flush();
  return out;
}

// ---------- the pieces kept byte for byte ----------

// A callout's line (in a vault): its quote marks, its [!type] (its metadata after a |), its fold, then the line's end or a
// space and its title (`[!tip]Title` and `[![x] y` are a plain quote's words, render.mjs CALLOUT_HEAD).
const CALLOUT_LINE = /^(?:[ \t]*>[ \t]?)+\[!([^\]\s[]+)\]([+-]?)((?:[ \t].*)?)$/;
// The piece of a callout's line: the type in small letters (Obsidian reads it either way), its metadata as written.
const calloutPiece = (found) => {
  const bar = found[1].indexOf("|");
  return `[!${bar < 0 ? found[1].toLowerCase() : found[1].slice(0, bar).toLowerCase() + found[1].slice(bar)}]${found[2]}${found[3].trimEnd()}`;
};
// A task's box and its words, after a list item's marker (and what holds the list: quote marks, indentation).
const TASK_LINE = /^[ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]+(\[[ xX]\][ \t].*)$/;
const DEEP_HEADING = /^#{5,6}[ \t].*$/;
// An address that is no web address nor any scheme's: a file of the folder (B6); one of a scheme that runs (B18).
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const RUNS = /^(?:javascript|vbscript|data|livescript):/i;
// The table looks' note the Markdown page writes (table-looks.mjs), which the writer writes again (not as it was).
const LOOKS_NOTE = /^<!--\s*gallery\s/;
// A vault's own syntax: a wikilink or an embed, a ==highlight==, a %%comment%% (it may span lines, not a paragraph's end).
const VAULT_PIECES = [/!?\[\[[^\]\n]+\]\]/g, /==[^=\n]+==/g, /%%(?:(?!\n[ \t]*\n)[\s\S])+?%%/g];
// What a folder of GitHub's keeps as words: a ==…== its page reads as no highlight, a vault's %%comment%%, ^[footnote]; and what no
// dialect reads.
const EQUALS_WORDS = /==[^=\n]+==/g;
const GITHUB_WORDS = [/%%(?:(?!\n[ \t]*\n)[\s\S])+?%%/g, /\^\[[^\]\n]+\]/g];
// A piece of the Markdown's source the Gallery document keeps (read-only HTML, a wikilink, an embed, a %%comment%%…).
const KEPT_SOURCE = /\sdata-md-src="([^"]*)"/g;
const ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
const unentity = (value) => value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name) => (name[0] === "#"
  ? String.fromCodePoint(name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : Number(name.slice(1)))
  : ENTITY[name.toLowerCase()] ?? all));
const WORDS_ANYWHERE = [/^\[TOC\]$/gm, /^\*\[[^\]\n]+\]:.*$/gm, /^[^\n:>#-][^\n]*\n(?::[ \t].*(?:\n|$))+/gm];
const SHORTCODE = /:[a-z0-9_+-]*[a-z0-9][a-z0-9_+-]*:/g;

/** The nodes of a syntax tree, depth first. */
function* nodesIn(node) {
  yield node;
  for (const child of node.children ?? []) yield* nodesIn(child);
}

/**
 * The pieces of Markdown `md` the round trip keeps byte for byte (above), in a folder of `dialect`: [{ what, piece, words, url }]
 * (`words`: compared as its words, the writer's escapes and line breaks aside; `url`: a link's address, compared with the
 * addresses of the links the Markdown written back has). `gallery`: the Gallery document it was
 * converted into, whose pieces of the Markdown's own source (data-md-src: HTML read only, a wikilink, an embed, a comment…)
 * are pieces too.
 */
export function exactPieces(md, { dialect = {}, gallery = null } = {}) {
  const text = cleaned(md);
  const vault = Boolean(dialect?.obsidian);
  const { tree } = parseMarkdown(text);
  const out = [];
  const add = (what, piece, words = false, url = false) => piece && out.push({ what, piece, words, url });
  // What is code (a fence, inline code, a formula, HTML): none of the line rules below look into it.
  const code = [];
  for (const node of nodesIn(tree)) {
    const at = node.position;
    const from = at?.start?.offset;
    const to = at?.end?.offset;
    if (typeof from !== "number" || typeof to !== "number") continue;
    const source = text.slice(from, to);
    if (node.type === "yaml" || node.type === "toml") add("front", source);
    else if (node.type === "code" || node.type === "inlineCode" || node.type === "math" || node.type === "inlineMath" || node.type === "html") code.push([from, to]);
    if (node.type === "code" && /^mermaid\b/i.test(node.lang ?? "")) add("mermaid", node.value);
    else if (node.type === "math" || node.type === "inlineMath") add("formula", node.value);
    else if (node.type === "html") {
      const value = (node.value ?? "").trim();
      if (/^<!--[\s\S]*?-->$/.test(value) && !LOOKS_NOTE.test(value)) add("comment", value);
    } else if (node.type === "link") {
      const url = node.url ?? "";
      if (RUNS.test(url)) add("unsafe-link", source);
      else if (url.startsWith("#") || (!SCHEME.test(url) && !url.startsWith("//"))) add(url.startsWith("#") ? "anchor" : "file-link", url, false, true);
    }
  }
  const outside = (index) => !code.some(([from, to]) => index >= from && index < to);
  let offset = 0;
  for (const line of text.split("\n")) {
    if (outside(offset)) {
      const callout = vault ? CALLOUT_LINE.exec(line) : null;
      if (callout) add("callout", calloutPiece(callout));
      const task = TASK_LINE.exec(line);
      if (task) add("task", task[1].trimEnd());
      if (DEEP_HEADING.test(line)) add("heading", line.trimEnd());
    }
    offset += line.length + 1;
  }
  const matches = (patterns, what, words) => {
    for (const pattern of patterns) for (const found of text.matchAll(pattern)) if (outside(found.index)) add(what, found[0].trimEnd(), words);
  };
  if (vault) matches(VAULT_PIECES, "vault", false);
  else {
    const lit = new Set([...nodesIn(tree)].filter((node) => node.type === "highlight").map((node) => node.position?.start?.offset));
    for (const found of text.matchAll(EQUALS_WORDS)) if (outside(found.index) && !lit.has(found.index)) add("vault-words", found[0], true);
    matches(GITHUB_WORDS, "vault-words", true);
  }
  if (vault) matches([SHORTCODE], "shortcode", true);
  matches(WORDS_ANYWHERE, "words", true);
  if (typeof gallery === "string") for (const found of gallery.matchAll(KEPT_SOURCE)) add("source", unentity(found[1]).trim());
  return out;
}

// A piece as its words: no backslash escape, white space folded (the writer's escapes and a paragraph's lines on one line).
const asWords = (text) => text.replace(/\\([!-/:-@[-`{-~])/g, "$1").replace(/\s+/g, " ").trim();
// A callout's lines of a text, as exactPieces takes them.
const calloutLines = (text) => text.split("\n").map((line) => CALLOUT_LINE.exec(line)).filter(Boolean).map(calloutPiece);

/**
 * The pieces of `original` (exactPieces') that `written` does not hold as often as `original` does: [{ what, piece }], none
 * where every one is there (byte for byte; one of `words`, as its words).
 */
export function missingPieces(original, written, { dialect = {}, gallery = null } = {}) {
  const pieces = exactPieces(original, { dialect, gallery });
  const back = cleaned(written);
  const backWords = asWords(back);
  const callouts = calloutLines(back);
  const urls = pieces.some((each) => each.url) ? [...nodesIn(parseMarkdown(back).tree)].filter((node) => node.type === "link").map((node) => node.url ?? "") : [];
  const needed = new Map();
  for (const each of pieces) {
    const key = `${each.what}\u0000${each.words ? asWords(each.piece) : each.piece}`;
    needed.set(key, { ...each, count: (needed.get(key)?.count ?? 0) + 1 });
  }
  const occurrences = (haystack, needle) => {
    let count = 0;
    for (let at = haystack.indexOf(needle); at >= 0; at = haystack.indexOf(needle, at + needle.length)) count++;
    return count;
  };
  const out = [];
  for (const each of needed.values()) {
    const found = each.what === "callout"
      ? callouts.filter((line) => line === each.piece).length
      : each.url ? urls.filter((url) => url === each.piece).length
      : each.words ? occurrences(backWords, asWords(each.piece)) : occurrences(back, each.piece);
    if (found < each.count) out.push({ what: each.what, piece: each.piece });
  }
  return out;
}
