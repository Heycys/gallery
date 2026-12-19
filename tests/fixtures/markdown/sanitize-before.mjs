// The Markdown view's sanitizeHtml as main had it before md-fix-html (2026-12-12, at 5e23e936a: src/formats/markdown/sanitize.mjs,
// MF-15's <div> context and all), kept as it was for tests/unit/markdown-sanitize.mjs to hold the new one to: the same output,
// piece for piece, for every input within the new one's bounds. Never imported by Gallery itself.
import { defaultTreeAdapter, parseFragment } from "parse5";
import { escapeAttribute, escapeText } from "../../../src/shared/escape.mjs";

// The HTML a Markdown file writes, made safe to show: the page a
// .md is shown in may edit and holds the editor's token, so nothing of the file's HTML may come alive in it. What the
// file writes is read by parse5 as a browser reads it, and a new piece of HTML is built from that tree by hand (never
// a regular expression over the text): the elements of a short list alone, each with the attributes of a short list
// alone, every text and value escaped again. An element of the list of the dangerous (a script, a style, a frame, an
// object, a form, an SVG…) goes with all it holds; any other element not on the list is taken away and what it holds
// kept (a <center>'s words, a <picture>'s <img>). A link's address is kept when it is http, https, mailto, a relative
// path or an anchor; a picture's when it is http, https or a relative path (the page shows a relative one through the
// folder's media route, render/serve: folder-runtime.mjs): any other (javascript:, vbscript:, data:) leaves the link
// words that go nowhere and the picture out. Deterministic: the same HTML gives the same result.
//
// The list is the plan's (3.9) with the six plain formats of words added (b strong i em s del), which hold no
// attribute and nothing that runs. `inline`: the piece stands amid a paragraph's words (an atom of the view): block
// elements are taken away too, what they hold kept, so that nothing a browser would move out of the paragraph is in it;
// `links: false` (an atom inside a link): no <a>, its words kept.

const BLOCK_TAGS = ["p", "div", "hr", "details", "summary", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre"];
const INLINE_TAGS = ["span", "img", "a", "br", "kbd", "sub", "sup", "code", "b", "strong", "i", "em", "s", "del"];
const ALLOWED = new Set([...BLOCK_TAGS, ...INLINE_TAGS]);
const INLINE = new Set(INLINE_TAGS);
const VOID = new Set(["img", "br", "hr"]);
// Gone with everything in them.
const DROPPED = new Set(["script", "style", "iframe", "frame", "frameset", "object", "embed", "applet", "form", "input", "button", "select", "textarea", "option", "base", "meta", "link", "title", "head", "template", "noscript", "noembed", "noframes", "svg", "math", "canvas", "audio", "video", "source", "track", "portal", "dialog", "xmp", "plaintext", "param"]);
// In a table, what is no part of it on the list goes whole (taken away with its words kept, the words would stand in
// the table where a browser moves them out of it).
const TABLE_PARTS = new Set(["table", "thead", "tbody", "tr"]);
const ATTRIBUTES = new Set(["href", "src", "alt", "title", "width", "height", "align", "colspan", "rowspan"]);
// Written as the editor's natural HTML writes them (src/editor/source/natural.mjs), so that the view stays its fixed
// point: a key as code, a deletion as <s>; a <span> with no attribute kept is its words.
const RENAMED = { kbd: "code", del: "s" };
const SIZE = /^\d{1,5}(?:%|px)?$/;
const ALIGN = /^(?:left|right|center|justify|top|middle|bottom)$/i;
const CONTROLS = new RegExp("[" + String.fromCharCode(0) + "-" + String.fromCharCode(32) + "\\u007f]", "g");
const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
// The HTML is read as what a <div> holds (the context element MF-10 gave a JSONL cell's Markdown, snippet.mjs): parse5's own,
// a <template>, reads a <tr>, a <td> or a <col> as a table's, so `<tr> is a row; it holds <td> cells.` showed its words in
// the wrong order (a row made of the last of them, the others after it) and `<col> sets a column; more words` lost them all.
// As a <div> holds them they are words among words, the tag taken away alone.
const BLOCK = defaultTreeAdapter.createElement("div", "http://www.w3.org/1999/xhtml", []);

/** Whether a link's address may stay: http, https, mailto, a relative path or an anchor. */
export function safeHref(value) {
  const plain = String(value ?? "").replace(CONTROLS, "");
  const scheme = SCHEME.exec(plain)?.[1].toLowerCase();
  return scheme === undefined || scheme === "http" || scheme === "https" || scheme === "mailto";
}

/** Whether a picture's address may stay: http, https or a relative path (no data:, no other scheme). */
export function safeSrc(value) {
  const plain = String(value ?? "").replace(CONTROLS, "");
  if (!plain) return false;
  const scheme = SCHEME.exec(plain)?.[1].toLowerCase();
  return scheme === undefined || scheme === "http" || scheme === "https";
}

// The attributes of `node` kept, in the order the file writes them (the first of a name repeated: parse5's), escaped.
function attributesOf(node) {
  let out = "";
  for (const { name, value } of node.attrs ?? []) {
    if (!ATTRIBUTES.has(name)) continue;
    if (name === "href" && (node.tagName !== "a" || !safeHref(value))) continue;
    if (name === "src" && (node.tagName !== "img" || !safeSrc(value))) continue;
    if ((name === "width" || name === "height") && !SIZE.test(value.trim())) continue;
    if ((name === "colspan" || name === "rowspan") && !/^\d{1,3}$/.test(value.trim())) continue;
    if (name === "align" && !ALIGN.test(value.trim())) continue;
    out += ` ${name}="${escapeAttribute(name === "href" || name === "src" ? value.trim() : value)}"`;
  }
  return out;
}

// A text of the file's that the page edits where it shows (stage P2e, `words`): its words (past its spaces at either
// end) in a span.doc-md-words, their range in the source pushed on `words` in the order they show; not in a <pre>
// (spaces and line breaks of its own), nor in a piece amid words (an atom's preview).
const WORDS = "doc-md-words";
const SPACES = /^[ \t\r\n\f]*/;
function words(node, collect) {
  const location = node.sourceCodeLocation;
  const value = node.value;
  const lead = SPACES.exec(value)[0].length;
  const trail = SPACES.exec([...value].reverse().join(""))[0].length;
  if (!location || lead === value.length) return escapeText(value);
  const source = collect.source.slice(location.startOffset, location.endOffset);
  const [sourceLead, sourceTrail] = [SPACES.exec(source)[0].length, SPACES.exec([...source].reverse().join(""))[0].length];
  collect.words.push({ start: location.startOffset + sourceLead, end: location.endOffset - sourceTrail });
  return `${escapeText(value.slice(0, lead))}<span class="${WORDS}">${escapeText(value.slice(lead, value.length - trail))}</span>${escapeText(value.slice(value.length - trail))}`;
}

function build(nodes, { inline, links, table, collect = null, pre = false }) {
  let out = "";
  for (const node of nodes) {
    if (node.nodeName === "#text") {
      out += collect && !inline && !pre ? words(node, collect) : escapeText(node.value);
      continue;
    }
    if (!node.tagName) continue; // a comment, a doctype
    const tag = node.tagName;
    const kids = node.tagName === "template" ? [] : node.childNodes ?? [];
    if (DROPPED.has(tag)) continue;
    const kept = ALLOWED.has(tag) && (!inline || INLINE.has(tag)) && (links || tag !== "a") && !(tag === "img" && !safeSrc(node.attrs?.find((entry) => entry.name === "src")?.value));
    if (!kept) {
      if (tag === "img") continue; // a picture of an address not let through: none
      if (table) continue;
      out += build(kids, { inline, links, table: false, collect, pre });
      continue;
    }
    const attributes = attributesOf(node);
    if (tag === "span" && !attributes) {
      out += build(kids, { inline, links, table: false, collect, pre });
      continue;
    }
    const written = RENAMED[tag] ?? tag;
    out += `<${written}${attributes}>`;
    if (VOID.has(tag)) continue;
    out += build(kids, { inline, links: links && tag !== "a", table: TABLE_PARTS.has(tag), collect, pre: pre || tag === "pre" });
    out += `</${written}>`;
  }
  return out;
}

/**
 * HTML `html` (a Markdown file's) made safe to show (above): { html, shows, words } (`shows`: it shows anything, words or
 * a picture or a rule). `words` (stage P2e: an HTML block's words edited where they show): each text's words in a
 * span.doc-md-words, and `words` their ranges [{ start, end }] in `html`, in the order they show (none for a piece amid
 * words).
 */
export function sanitizeHtml(html, { inline = false, links = true, words: edited = false } = {}) {
  const source = String(html ?? "");
  const fragment = parseFragment(BLOCK, source, { sourceCodeLocationInfo: edited });
  const collect = edited && !inline ? { source, words: [] } : null;
  const out = build(fragment.childNodes, { inline, links, table: false, collect });
  return { html: out, words: collect?.words ?? [], shows: /<(?:img|hr)\b/.test(out) || /\S/.test(out.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, "")) };
}

/** Whether `html` is one element's opening tag alone that holds something (not void, not self-closing): its tag name lower case, else null. */
export function openingTag(html) {
  const found = /^<([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^<>]*)?>$/.exec(String(html).trim());
  if (!found || /\/>$/.test(html.trim())) return null;
  const tag = found[1].toLowerCase();
  return VOID.has(tag) || tag === "wbr" || tag === "input" ? null : tag;
}

/** Whether `html` is the closing tag of `tag` alone. */
export const closingTag = (html, tag) => new RegExp(`^</${tag}\\s*>$`, "i").test(String(html).trim());

/** Whether `html` is one void element alone (<img …>, <br>, <hr>): its tag name, else null. */
export function voidTag(html) {
  const found = /^<(img|br|hr)\b[^<>]*\/?>$/i.exec(String(html).trim());
  return found ? found[1].toLowerCase() : null;
}
