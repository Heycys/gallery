import { defaultTreeAdapter } from "parse5";
import { escapeAttribute, escapeText } from "../../shared/escape.mjs";
import { guardedFragment } from "../../shared/guarded-parse.mjs";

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
//
// Bounded (md-fix-html, 2026-12-12; the user's word of that day: 嵌套极深的 HTML 块显示成灰色的提示块，原文不动): parse5 reads
// the block within bounds of its own (../../shared/guarded-parse.mjs guardedFragment: HTML_DEEPEST elements open at once,
// elementsMost(its length) made in all, clones among them, 500 attributes on a tag), stopped as soon as it is past one, and
// the safe HTML built of it within outMost(its length) characters and no deeper than HTML_DEEPEST: a block past any of them
// is `limited` (deep, costly), nothing built of it, and the view shows a grey line saying so where it stands (render.mjs:
// div.doc-md-limit), its source in the file as it was. No ordinary block comes near them (docs/folders.md "The safe preview":
// the numbers and why). The tree is walked by a loop over a stack of its own, its pieces joined once, and the parser's top
// nodes taken as they are (guardedFragment): a block of hundreds of thousands of elements side by side is linear.

const BLOCK_TAGS = ["p", "div", "hr", "details", "summary", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre"];
const INLINE_TAGS = ["span", "img", "a", "br", "kbd", "sub", "sup", "code", "b", "strong", "i", "em", "s", "del"];
const ALLOWED = new Set([...BLOCK_TAGS, ...INLINE_TAGS]);
const INLINE = new Set(INLINE_TAGS);
const VOID = new Set(["img", "br", "hr"]);
// Gone with everything in them (a Markdown file's HTML holding one is never written into a Gallery document as it is either:
// src/transfer/convert/markdown-gallery.mjs).
export const DROPPED = new Set(["script", "style", "iframe", "frame", "frameset", "object", "embed", "applet", "form", "input", "button", "select", "textarea", "option", "base", "meta", "link", "title", "head", "template", "noscript", "noembed", "noframes", "svg", "math", "canvas", "audio", "video", "source", "track", "portal", "dialog", "xmp", "plaintext", "param"]);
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

/** The deepest an HTML block is read and built: elements open at once in parse5's reading, and the tree's depth built. */
export const HTML_DEEPEST = 256;
/** The most elements parse5 makes of one HTML block: HTML_ELEMENTS_BASE and one for each character of it, never past HTML_ELEMENTS_MOST. */
export const HTML_ELEMENTS_BASE = 20_000;
export const HTML_ELEMENTS_MOST = 200_000;
/** The most characters of safe HTML one block makes: HTML_OUT_BASE and HTML_OUT_TIMES for each character of it. */
export const HTML_OUT_BASE = 20_000;
export const HTML_OUT_TIMES = 20;
export const elementsMost = (source) => Math.min(HTML_ELEMENTS_MOST, HTML_ELEMENTS_BASE + source.length);
export const outMost = (source) => HTML_OUT_BASE + HTML_OUT_TIMES * source.length;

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

// An Obsidian vault's looks (`looks`, S12 of the Obsidian alignment: a vault's Markdown page, render.mjs; docs/folders.md "The
// safe preview"): its HTML drawn as Obsidian's reading view draws it (1.15.0, measured), these elements kept besides the list's:
// <small> <big> (a size smaller, larger), <var> <cite> (italic), <samp> <tt> (monospace), <abbr> (its title), <q>, and as the view
// writes their formats elsewhere <u> <ins> (its plain thin underline), <mark> (its yellow highlight), <font> (a <span> of its
// colour). And of an element's `style` and a <font>'s `color` its colour and fill alone (COLOURED: `color`, `background-color`,
// a `background` of one colour, written as `background-color`), each value a colour of a closed grammar (colourOf) written anew
// from what it reads, never the file's text: no other property (a position, a size, a font), no url(), expression(), var() or
// other function, no escape, no comment, nothing but a colour can come of it. Each element of a look of its own and each one
// given a style is marked LOOK (doc-md-look), which the kit's obsidian.css draws them by (their sizes and faces) and which keeps
// them as written through the editor's natural HTML (src/editor/source/natural.mjs: its rules take an unmarked <small> for gray
// words, a <var> for code, a <span style="color: …"> for the kit's nearest colour, so that the view would be no fixed point of it).
// None of this outside a vault: there the preview is as it was, its style and its <font> words alone.
const LOOK_TAGS = new Set(["small", "big", "samp", "var", "tt", "abbr", "q", "cite", "u", "ins", "mark", "font"]);
const LOOK = "doc-md-look";
const LOOKED = { u: ["u", "doc-underline-plain doc-underline-thin"], ins: ["u", "doc-underline-plain doc-underline-thin"], mark: ["span", "doc-highlight-yellow"], font: ["span", ""] };
// CSS's colour keywords (CSS Color 4's named colours, transparent, currentcolor).
const NAMED = new Set(("aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse " +
  "chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen " +
  "darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray " +
  "dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred " +
  "indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey " +
  "lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon " +
  "mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue " +
  "mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred " +
  "papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna " +
  "silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow " +
  "yellowgreen transparent currentcolor").split(" "));
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/;
const NUMBER = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?:%|deg)?`;
// rgb() rgba() hsl() hsla() of numbers alone, their commas (legacy) or their spaces and a slash before the alpha (modern).
const COMMAS = new RegExp(String.raw`^(rgba?|hsla?)\(\s*(${NUMBER})\s*,\s*(${NUMBER})\s*,\s*(${NUMBER})\s*(?:,\s*(${NUMBER})\s*)?\)$`);
const SPACED = new RegExp(String.raw`^(rgba?|hsla?)\(\s*(${NUMBER})\s+(${NUMBER})\s+(${NUMBER})\s*(?:\/\s*(${NUMBER})\s*)?\)$`);
const COLOURED = { color: "color", "background-color": "fill", background: "fill" };
// CSS's own white space trimmed and its ASCII letters lowered, as CSS reads a name or a keyword (JavaScript's trim() takes a no-break
// space too, its toLowerCase() makes the Kelvin sign a k: `blac\u212A` is no black to a browser). Both by an index from either end,
// not a regular expression: an unanchored [ws]+$ tries again from each space of a long run, a style of 32,000 spaces 2 s (the S12 check).
const CSS_SPACE = new Set([" ", "\t", "\n", "\r", "\f"]);
function cssTrim(text, start = 0, end = text.length) {
  while (start < end && CSS_SPACE.has(text[start])) start++;
  while (end > start && CSS_SPACE.has(text[end - 1])) end--;
  return text.slice(start, end);
}
const cssWords = (value) => cssTrim(String(value ?? "")).replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
// A value of cssWords with its `!important` (white space either side of the !) taken off, read from the end alone.
function unimportant(read) {
  if (!read.endsWith("important")) return read;
  const rest = cssTrim(read, 0, read.length - "important".length);
  return rest.endsWith("!") ? rest.slice(0, -1) : read;
}

/** A CSS value read as one colour of the closed grammar (a keyword, #hex, rgb()/rgba()/hsl()/hsla() of numbers), written anew in lower case; else null. */
export function colourOf(value) {
  const read = cssTrim(unimportant(cssWords(value)));
  if (NAMED.has(read) || HEX.test(read)) return read;
  const commas = COMMAS.exec(read);
  if (commas) return `${commas[1]}(${commas.slice(2).filter((part) => part !== undefined).join(", ")})`;
  const spaced = SPACED.exec(read);
  if (spaced) return `${spaced[1]}(${spaced.slice(2, 5).join(" ")}${spaced[5] === undefined ? "" : ` / ${spaced[5]}`})`;
  return null;
}

// A <font>'s color as a browser reads it (HTML's legacy colour: a keyword, #rgb, #rrggbb or rrggbb), written as CSS; else null
// (what else it reads a browser makes up: rgb(0,0,255) is no blue there).
function legacyColour(value) {
  const read = cssWords(value);
  if (NAMED.has(read) && read !== "transparent" && read !== "currentcolor") return read;
  if (/^#[0-9a-f]{3}$/.test(read)) return read;
  return /^#?[0-9a-f]{6}$/.test(read) ? `#${read.replace("#", "")}` : null;
}

// A style attribute's declarations as a browser splits them: at a `;` outside a string, a comment and parentheses (a comment
// read as a space), each [name, value] in order; one with no `:` none.
function declarationsOf(text) {
  const pieces = [];
  let current = "";
  let depth = 0;
  let quote = null;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (char === "\\") {
      current += char + (text[at + 1] ?? "");
      at++;
    } else if (quote) {
      current += char;
      if (char === quote) quote = null;
    } else if (char === "/" && text[at + 1] === "*") {
      const end = text.indexOf("*/", at + 2);
      at = end < 0 ? text.length : end + 1;
      current += " ";
    } else if (char === "\"" || char === "'") {
      quote = char;
      current += char;
    } else if (char === ";" && depth === 0) {
      pieces.push(current);
      current = "";
    } else {
      if (char === "(") depth++;
      else if (char === ")") depth = Math.max(0, depth - 1);
      current += char;
    }
  }
  pieces.push(current);
  return pieces.map((piece) => {
    const colon = piece.indexOf(":");
    return colon < 0 ? null : [cssWords(piece.slice(0, colon)), piece.slice(colon + 1)];
  }).filter(Boolean);
}

/** What a vault's looks keep of an element's `style` (and a <font>'s `color`): "color: …; background-color: …" of the colours it reads (above), "" for none. */
export function lookStyle(node) {
  const attribute = (name) => node.attrs?.find((entry) => entry.name === name)?.value;
  const kept = { color: node.tagName === "font" ? legacyColour(attribute("color")) : null, fill: null };
  const style = attribute("style");
  // (The last of a property it reads wins, one it cannot read passed over; a style's colour over a <font>'s, as CSS's over a
  // presentational hint. Close to a browser's reading, not the same: a var() or a colour function past the grammar (oklch()) a
  // browser takes and so unsets or draws what came before, an !important it ranks, a ; in [] or {} it splits nothing at, and the
  // grammar takes a few it does not (rgb() of deg, legacy commas mixing % and numbers, a legacy hsl() of bare numbers). The
  // colour may so differ from Obsidian's; what is written is a colour of the grammar all the same.)
  if (style !== undefined) {
    for (const [name, value] of declarationsOf(style)) {
      const colour = COLOURED[name] && colourOf(value);
      if (colour) kept[COLOURED[name]] = colour;
    }
  }
  return [kept.color && `color: ${kept.color}`, kept.fill && `background-color: ${kept.fill}`].filter(Boolean).join("; ");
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
// A comment shown (`comments`: a vault's HTML block that opens with one, render.mjs), read only, which the kit's obsidian.css draws faint.
const COMMENT = "doc-md-comment";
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

// The safe HTML of `nodes` (above), built by a loop over a stack of its own (md-perf-server's, 2026-12-11: the recursion it
// was overflowed the stack at about 8,500 nested <div>s, and each level's string was added to its parent's): the same
// pieces in the same order, joined once at the end. { html }, or { reason } past the bounds: `most` characters (costly),
// HTML_DEEPEST deep (deep: parse5's adoption agency can nest what it moves deeper than its stack ever was).
function build(nodes, options, most = Infinity) {
  const comments = options.comments ?? null; // the source a comment is shown from (sanitizeHtml's `comments`), or none shown
  const out = [];
  let size = 0;
  const add = (piece) => {
    out.push(piece);
    size += piece.length;
  };
  const stack = [{ nodes, index: 0, options, close: null }];
  while (stack.length) {
    if (size > most) return { reason: "costly" };
    if (stack.length > HTML_DEEPEST) return { reason: "deep" };
    const frame = stack[stack.length - 1];
    if (frame.index >= frame.nodes.length) {
      stack.pop();
      if (frame.close) add(frame.close);
      continue;
    }
    const node = frame.nodes[frame.index++];
    const { inline, links, table, collect = null, pre = false, looks = false } = frame.options;
    if (node.nodeName === "#text") {
      add(collect && !inline && !pre ? words(node, collect) : escapeText(node.value));
      continue;
    }
    if (!node.tagName) {
      // A comment (a doctype: nothing), shown when asked as its source in a span of its own (`comments`), a bogus one (<?x>, <!x>) not,
      // nor one between a table's parts (a browser would move the span out of the table).
      const at = comments && !table && node.nodeName === "#comment" ? node.sourceCodeLocation : null;
      const written = at ? comments.slice(at.startOffset, at.endOffset) : "";
      if (written.startsWith("<!--")) add(`<span class="${COMMENT}">${escapeText(written)}</span>`);
      continue;
    }
    const tag = node.tagName;
    const kids = node.tagName === "template" ? [] : node.childNodes ?? [];
    if (DROPPED.has(tag)) continue;
    const looked = looks && LOOK_TAGS.has(tag); // (a vault's: inline elements all)
    const kept = (ALLOWED.has(tag) || looked) && (!inline || INLINE.has(tag) || looked) && (links || tag !== "a") && !(tag === "img" && !safeSrc(node.attrs?.find((entry) => entry.name === "src")?.value));
    if (!kept) {
      if (tag === "img") continue; // a picture of an address not let through: none
      if (table) continue;
      stack.push({ nodes: kids, index: 0, options: { inline, links, table: false, collect, pre, looks }, close: null });
      continue;
    }
    // (In a vault's looks its colours after them, a style of their own making: none on a void element.)
    const style = looks && !VOID.has(tag) ? lookStyle(node) : "";
    const attributes = attributesOf(node) + (style ? ` style="${escapeAttribute(style)}"` : "");
    // (A <span> with no attribute kept is its words, and so is a vault's <font> of no colour read.)
    if ((tag === "span" || tag === "font") && !attributes) {
      stack.push({ nodes: kids, index: 0, options: { inline, links, table: false, collect, pre, looks }, close: null });
      continue;
    }
    const [written, format = ""] = (looked && LOOKED[tag]) || [RENAMED[tag] ?? tag];
    const classes = [format, (looked && !format) || style ? LOOK : ""].filter(Boolean).join(" ");
    add(`<${written}${classes ? ` class="${classes}"` : ""}${attributes}>`);
    if (VOID.has(tag)) continue;
    stack.push({ nodes: kids, index: 0, options: { inline, links: links && tag !== "a", table: TABLE_PARTS.has(tag), collect, pre: pre || tag === "pre", looks }, close: `</${written}>` });
  }
  if (size > most) return { reason: "costly" };
  return { html: out.join("") };
}

// What a block past the bounds gives (above): nothing built, nothing shown, no words; `limited` why.
const limitedBy = (reason) => ({ html: "", words: [], shows: false, limited: reason });

/**
 * HTML `html` (a Markdown file's) made safe to show (above): { html, shows, words } (`shows`: it shows anything, words or
 * a picture or a rule). `words` (stage P2e: an HTML block's words edited where they show): each text's words in a
 * span.doc-md-words, and `words` their ranges [{ start, end }] in `html`, in the order they show (none for a piece amid
 * words). Past the bounds (above): { html: "", shows: false, words: [], limited: "deep" | "costly" }, `limited` in no other
 * answer. `looks` (an Obsidian vault's page): its elements of looks and its colours kept as well (LOOK_TAGS, lookStyle); the
 * same texts in the same order either way, so the words' ranges are the same with it and without it (html-words.mjs reads them without).
 */
export function sanitizeHtml(html, { inline = false, links = true, words: edited = false, comments = false, looks = false } = {}) {
  const source = String(html ?? "");
  const parsed = guardedFragment(BLOCK, source, { sourceCodeLocationInfo: edited || comments }, { depth: HTML_DEEPEST, elements: elementsMost(source) });
  if (parsed.reason) return limitedBy(parsed.reason);
  const collect = edited && !inline ? { source, words: [] } : null;
  const built = build(parsed.fragment.childNodes, { inline, links, table: false, collect, comments: comments ? source : null, looks }, outMost(source));
  if (built.reason) return limitedBy(built.reason);
  const out = built.html;
  return { html: out, words: collect?.words ?? [], shows: /<(?:img|hr)\b/.test(out) || /\S/.test(out.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, "")) };
}

/** Whether `html` is one element's opening tag alone that holds something (not void, not self-closing): its tag name lower case, else null. */
export function openingTag(html) {
  const found = /^<([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^<>]*)?>$/.exec(String(html).trim());
  if (!found || /\/>$/.test(html.trim())) return null;
  const tag = found[1].toLowerCase();
  return VOID.has(tag) || tag === "wbr" || tag === "input" ? null : tag;
}

const CLOSING = /^<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>$/;
/** Whether `html` is one element's closing tag alone (</kbd>, </SPAN >): its tag name lower case, else null. */
export function closingName(html) {
  const found = CLOSING.exec(String(html).trim());
  return found ? found[1].toLowerCase() : null;
}

/**
 * Which of inline nodes `nodes` (one run of them: a paragraph's, a link's, a format's) closes the element each opens among the
 * same nodes (<kbd>Ctrl</kbd>): at each node's index the index of the node that closes it, else -1 (no opening tag, or nothing
 * after it closing it). A closing tag closes the nearest opening of its name not yet closed, tags of other names not counting:
 * what a scan forward from each opening tag counting its name's depth finds (render.mjs did so until md-closing, 2026-12-12:
 * quadratic, a paragraph of 20,000 unclosed <span>s took 30 seconds), found here for all of them in one pass, a stack for each
 * name (tests/unit/markdown-closing.mjs holds it to that scan).
 */
export function closingsOf(nodes) {
  const closes = new Array(nodes.length).fill(-1);
  const open = new Map(); // a tag name -> the indexes of its openings not yet closed
  for (let at = 0; at < nodes.length; at++) {
    if (nodes[at].type !== "html") continue;
    const value = nodes[at].value;
    const tag = openingTag(value);
    if (tag) {
      if (open.has(tag)) open.get(tag).push(at);
      else open.set(tag, [at]);
      continue;
    }
    const unclosed = open.get(closingName(value));
    if (unclosed?.length) closes[unclosed.pop()] = at;
  }
  return closes;
}

/** Whether `html` is one void element alone (<img …>, <br>, <hr>): its tag name, else null. */
export function voidTag(html) {
  const found = /^<(img|br|hr)\b[^<>]*\/?>$/i.exec(String(html).trim());
  return found ? found[1].toLowerCase() : null;
}
