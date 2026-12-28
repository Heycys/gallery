import { emojiAhead } from "../../shared/emoji/icon-value.mjs";
import { lineStart, skipPrefix } from "./align.mjs";
import { escapeWords } from "./escape.mjs";
import { headAt, LAYOUT_TAG, layoutAlone, summaryAt } from "./folds.mjs";
import { contentEdges, referenceValue, titlePlain } from "./parse.mjs";

// A container of Markdown wrapped in HTML (0.5.2's notes 6.5, 03 §4: 折叠容器): an HTML block that opens it, the blocks of
// Markdown after it, and an HTML block that closes it, each block its own (a blank line after the opening and before the closing:
// CommonMark ends an HTML block at a blank line alone, and reads what follows as Markdown), all of them siblings of one container
// (the page, a quote, a list item, another such container). GitHub's README way of folding a table or a long log:
//
//     <details><summary>评测明细</summary>
//
//     | 模型 | 得分 |
//     | --- | --- |
//
//     </details>
//
// GitHub folds it, its table and code drawn inside; Obsidian shows an empty fold and the table and code under it; any other
// reader of CommonMark the table, the code and the words. A Markdown page (render.mjs) reads it as the editor's container of that
// kind, the blocks between its two HTML blocks its blocks: a disclosure (折叠列表, details.doc-details) for `details`, and a run of
// blocks of one alignment for `<div align>` (alignOf). A disclosure in every spelling of it (0.5.5): `<details>` with any attributes
// (kept as written, `open` the one that says something), its summary on that line, the next, over lines, after a blank line or none
// at all, tags and Markdown in its words (parse.mjs readTitle), and its blocks with or without the blank lines around them, which
// folds.mjs reads in for the parse. Its closing pairs with its opening as HTML pairs them, among the siblings of one container (a
// disclosure in a disclosure). What is still none (an opening of no closing, a closing of no opening) shows as it is written, and
// what stands after it as the blocks it is; a fold that stands whole inside another element's HTML block is that HTML's. put.mjs
// writes into one as into any box of blocks, its opening and closing as they are but for the summary's words; blocks.mjs writes a
// new one. An `<aside>` of no attributes (0.5.5: how Notion's export writes a callout), its words right under the tag as Notion writes
// them or a blank line between, is read by the same means as the page's highlight block: the emoji it opens with its icon (iconOpening).

// `<div` and its attributes (names, values quoted or not), alone on its HTML block: what alignOf reads of them.
const DIV_HEAD = /^[ \t]{0,3}<div((?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*>[ \t]*$/i;
const ATTRIBUTE = /\s+([A-Za-z_:][\w.:-]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;

/** The kinds of container read so: { tag, head (an HTML block's value opening one: a fold's is headOf's), close (one closing it) }. */
export const WRAPS = {
  details: { tag: "details", head: null, close: /^[ \t]{0,3}<\/details\s*>[ \t]*$/i, tags: /<(\/?)details(?=[\s>/])/gi },
  aside: { tag: "aside", head: /^[ \t]{0,3}<aside\s*>[ \t]*$/i, close: /^[ \t]{0,3}<\/aside\s*>[ \t]*$/i, tags: /<(\/?)aside(?=[\s>/])/gi },
  // A run of paragraphs and headings of one alignment and indent (0.5.2's notes 6.5, 052-md-align): `<div align="center">`,
  // `<div style="margin-left: 2em">`, both: alignOf. No container of the page's: its blocks' look (render.mjs `aligned`).
  div: { tag: "div", head: DIV_HEAD, close: /^[ \t]{0,3}<\/div\s*>[ \t]*$/i, tags: /<(\/?)div(?=[\s>/])/gi },
};

/** How many ems a level of a text block's indent is (the kit's: two body characters a level, styles/flow.css). */
export const INDENT_EM = 2;
/** The deepest indent a text block takes (components/align.mjs INDENT_MOST: doc-indent-1 … doc-indent-8). */
export const INDENT_MOST = 8;

/**
 * What the attributes of a `<div>` opening say of its blocks (`attributes`: the tag's, after `div`): { align ("left",
 * "center", "right"), indent (0 to INDENT_MOST levels) }, or null where they say something else. Its `align` (center, right,
 * left; any case, quoted or not) and its `style` holding one declaration, `margin-left: <a level's ems times n>em` (a last `;`,
 * spaces), each once, nothing else; one of neither (no alignment, no indent) none: a `<div>` of no look is no run's.
 */
export function alignOf(attributes) {
  let align = null;
  let indent = null;
  for (const found of String(attributes ?? "").matchAll(ATTRIBUTE)) {
    const name = found[1].toLowerCase();
    const raw = found[2];
    if (raw === undefined) return null;
    const value = /^["']/.test(raw) ? raw.slice(1, -1) : raw;
    if (name === "align" && align === null) {
      align = /^(left|center|right)$/i.exec(value.trim())?.[1].toLowerCase() ?? null;
      if (align === null) return null;
    } else if (name === "style" && indent === null) {
      const margin = /^\s*margin-left\s*:\s*(\d{1,2}(?:\.0+)?)em\s*;?\s*$/i.exec(value);
      const ems = margin ? Number(margin[1]) : NaN;
      if (!(ems > 0 && ems % INDENT_EM === 0 && ems / INDENT_EM <= INDENT_MOST)) return null;
      indent = ems / INDENT_EM;
    } else return null;
  }
  const look = { align: align ?? "left", indent: indent ?? 0 };
  return look.align === "left" && look.indent === 0 ? null : look;
}

/** The opening tag of a run of blocks of `align` ("left", "center", "right") and `indent` (levels): `<div align="center" style="margin-left: 2em">`. */
export const alignHead = (align, indent) => `<div${align !== "left" ? ` align="${align}"` : ""}${indent > 0 ? ` style="margin-left: ${indent * INDENT_EM}em"` : ""}>`;

/** The closing line of such a run. */
export const ALIGN_CLOSE = "</div>";

/**
 * A paragraph's or a heading's look by its classes (`className`: components/align.mjs doc-align-center, doc-align-right,
 * doc-indent-1 … doc-indent-8): { align, indent }, or null for none (left, not in from the margin).
 */
export function classLook(className) {
  const classes = String(className ?? "").split(/\s+/);
  const align = classes.includes("doc-align-center") ? "center" : classes.includes("doc-align-right") ? "right" : "left";
  const indent = Math.max(0, ...classes.map((name) => Number(/^doc-indent-([1-8])$/.exec(name)?.[1] ?? 0)));
  return align === "left" && indent === 0 ? null : { align, indent };
}

// The marks of quotes the line `at` stands on starts with (a fold's own words on later lines stand after as many).
const quotesBefore = (md, at) => (/^[\s>+*\d.)-]*/.exec(md.slice(lineStart(md, at), at))[0].match(/>/g) ?? []).length;
const past = (md, at) => {
  while (md[at] === " " || md[at] === "\t") at++;
  return at;
};
/** A blank line in a text (of a quote too). */
export const BLANK = /(?:\r\n|\n|\r(?!\n))[ \t>]*(?:\r\n|\n|\r)/;
const blankTo = (md, from, to) => !/[^ \t]/.test(md.slice(from, to));

// The opening of a fold that is all of HTML block `node` (folds.mjs headAt's), or null.
function headOf(md, node) {
  if (!/^[ \t]*<details[\s>/]/i.test(node.value ?? "")) return null;
  const at = past(md, node.position.start.offset);
  const head = headAt(md, at, node.fold?.quotes ?? quotesBefore(md, at));
  return head && head.end <= node.position.end.offset && blankTo(md, head.end, node.position.end.offset) ? head : null;
}

/**
 * What an HTML block (mdast's html node) opening a container says, or null for none: { tag, open (a disclosure's `open` given),
 * summary ({ start, end } (where its words are in `md`: folds.mjs summaryAt's) or null for none), summaryOpen (its words after a blank
 * line), end (past its last tag), at (where a summary given goes: past the opening tag's `>`) }.
 */
export function wrapHead(md, node) {
  if (node?.type !== "html" || !node.position) return null;
  const head = headOf(md, node);
  if (head) return { tag: "details", open: head.open, summary: head.summary, summaryOpen: head.summaryOpen, end: head.end, at: head.tagEnd };
  if (WRAPS.aside.head.test(node.value ?? "")) return { tag: "aside", open: false, summary: null, at: node.position.start.offset + node.value.trimEnd().length };
  // A run of blocks of one alignment and indent: { tag: "div", align, indent, at }.
  const found = DIV_HEAD.exec(node.value ?? "");
  if (!found) return null;
  const start = node.position.start.offset;
  const close = md.slice(start, node.position.end.offset).indexOf(">");
  const look = close < 0 ? null : alignOf(found[1]);
  return look ? { tag: "div", ...look, open: false, summary: null, at: start + close + 1 } : null;
}

// The title of a fold whose opening `head` holds none, among the blocks after it (`kids`): its summary in a block of its own (a blank
// line after `<details>`), or its words between blank lines (`<summary>`, a heading or a paragraph, `</summary>`: GitHub's way to
// Markdown in a title; and one over lines whose words were cleared). { summary (`written` on it: all between its two tags, those blank
// lines too), last (the last of its HTML blocks), kids (the blocks left) }; null where a title is opened and not read (more blocks than
// one in it).
function titleAfter(md, head, kids) {
  if (head.summary) return { summary: head.summary, last: null, kids };
  const [first] = kids;
  const html = (node, pattern) => node?.type === "html" && pattern.test(node.value ?? "");
  let opened = head.summaryOpen ? head.end : null; // past its `<summary>`
  let rest = kids;
  if (opened === null && html(first, /^[ \t]*<summary[\s>/]/i)) {
    const at = past(md, first.position.start.offset);
    const summary = summaryAt(md, at, quotesBefore(md, at));
    if (summary && blankTo(md, summary.stop, first.position.end.offset)) return { summary, last: first, kids: kids.slice(1) };
    if (!summary && /^[ \t]*<summary(?:"[^"]*"|'[^']*'|[^"'<>])*>[ \t]*$/i.test(first.value)) {
      opened = at + first.value.trim().length;
      rest = kids.slice(1);
    }
  }
  if (opened === null) return { summary: null, last: null, kids };
  const close = rest.findIndex((node) => html(node, /^[ \t]*<\/summary\s*>[ \t]*$/i));
  if (close < 0 || close > 1 || (close === 1 && rest[0].type !== "paragraph" && rest[0].type !== "heading")) return null;
  const at = rest[close].position.start.offset;
  const [start, end] = close === 1 ? contentEdges(md, rest[0]) : [at, at];
  return { summary: { start, end, written: [opened, past(md, at)], block: close === 1 ? rest[0] : null }, last: rest[close], kids: rest.slice(close + 1) };
}

/**
 * The characters of md[from, to) as HTML reads them, each with its source range: { text, from, to } (`from`/`to`: one entry for
 * each UTF-16 unit of `text`, a character reference's units all its whole range; a CRLF one "\n").
 */
export function htmlWords(md, from, to) {
  const chars = [];
  const starts = [];
  const ends = [];
  let at = from;
  while (at < to) {
    if (md[at] === "&") {
      const reference = /^&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{0,31});/.exec(md.slice(at, Math.min(to, at + 40)))?.[0];
      const read = reference ? referenceValue(reference) : null;
      if (read) {
        for (let unit = 0; unit < read.length; unit++) {
          chars.push(read[unit]);
          starts.push(at);
          ends.push(at + reference.length);
        }
        at += reference.length;
        continue;
      }
    }
    chars.push(md[at]);
    starts.push(at);
    ends.push(at + 1);
    at++;
  }
  return { text: chars.join(""), from: starts, to: ends };
}

// Whether an HTML block closes a container of `tag` (its closing tag alone on its block).
// HTML whose tags are its words: code, a script, a comment.
const VERBATIM = /^\s*<(?:!--|(?:pre|script|style|textarea)(?=[\s>]))/i;
const closes = (node, kind) => node?.type === "html" && kind.close.test(node.value ?? "");

/**
 * Sibling blocks `nodes` (mdast's: a container's children) with each container wrapped in HTML among them made one node of its
 * own: { type: "wrap", tag, head (wrapHead's), open, close (its two HTML blocks), last (the last block of its opening: its summary's,
 * where that is one of its own), indent (how far in its blocks are written, folds.mjs), children (the blocks between), position (from its
 * opening's start to its closing's end) }; one whose title is not read an html node of all of it, `whole`; every other node as it is. Its openings and closings paired as HTML pairs them, in one
 * pass over the siblings' HTML blocks (each `<details` and `</details>` in them, in order: one that only opens or only closes, or
 * holds both, counted so), a container read where an opening of the shape pairs with a closing alone on its block.
 */
export function wrapped(md, nodes) {
  const boxes = nodes.some((node) => node.box);
  if (!boxes && !nodes.some((node) => node.type === "html")) return nodes;
  const heads = nodes.map((node) => wrapHead(md, node));
  const pairs = new Map(); // the index of an opening -> that of its closing
  for (const kind of Object.values(WRAPS)) {
    const stack = [];
    nodes.forEach((node, index) => {
      if (node.type !== "html" || VERBATIM.test(node.value ?? "")) return;
      const value = node.value ?? "";
      const head = heads[index]?.tag === kind.tag;
      const alone = closes(node, kind);
      for (const found of value.matchAll(kind.tags)) {
        if (found[1] === "") stack.push(head ? index : -1);
        else {
          const opening = stack.pop();
          if (alone && opening !== undefined && opening >= 0) pairs.set(opening, index);
        }
      }
    });
  }
  if (boxes) {
    const at = new Map(nodes.map((node, index) => [node, index]));
    nodes.forEach((node, index) => {
      if (node.box && at.has(node.box.close)) pairs.set(index, at.get(node.box.close));
    });
  }
  if (pairs.size === 0) return nodes;
  const out = [];
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    const end = pairs.get(index);
    if (end === undefined) {
      out.push(node);
      continue;
    }
    const close = nodes[end];
    const position = { start: node.position.start, end: close.position.end };
    const kids = nodes.slice(index + 1, end);
    const head = heads[index];
    index = end;
    if (!head) {
      out.push({ type: "wrap", tag: "box", box: node.box, open: node, last: node, close, indent: 0, children: kids, position });
      continue;
    }
    if (head.tag !== "details") {
      out.push({ type: "wrap", tag: head.tag, head, open: node, last: node, close, indent: node.fold?.indent ?? 0, children: kids, position });
      continue;
    }
    const title = titleAfter(md, head, kids);
    // (A title Gallery does not read: the fold whole as it is written, in one block.)
    out.push(title ? { type: "wrap", tag: head.tag, head: { ...head, summary: title.summary }, open: node, last: title.last ?? node, close, indent: node.fold?.indent ?? 0, children: title.kids, position }
      : { type: "html", value: md.slice(position.start.offset, position.end.offset), whole: true, position });
  }
  return out;
}


/**
 * The emoji an <aside> `node` (wrapped's) opens with, as Notion writes a callout's icon, on the line under the tag or right after it:
 * `💡 文字`, or `💡` on a line of its own. { icon, iconAt ([start, end) in `md`), wordsAt (where the words of its paragraph after it
 * start, or null for none), kids (the blocks without it: that paragraph from there, `onMark`) }. After a blank line it is a word of its
 * paragraph, and none is read (icon null): so a paragraph that only starts with one can be written too. `containers`: those its
 * blocks stand in (render.mjs).
 */
export function iconOpening(md, { open, children: [first, ...nodes] }, containers) {
  const none = { icon: null, iconAt: null, wordsAt: null, kids: first ? [first, ...nodes] : [] };
  const [lead, ...others] = first?.type === "paragraph" ? first.children : [];
  const icon = lead?.type === "text" ? emojiAhead(lead.value) : null;
  const start = lead?.position.start.offset;
  if (icon === null || !md.startsWith(icon, start) || BLANK.test(md.slice(open.position.end.offset, start))) return none;
  const iconAt = [start, start + icon.length];
  const value = lead.value.slice(icon.length).replace(/^\s+/, "");
  if (!value && others[0]?.type === "break") others.shift();
  if (!value && !others.length) return { icon, iconAt, wordsAt: null, kids: nodes };
  let wordsAt = past(md, iconAt[1]);
  if (!value) wordsAt = others[0].position.start.offset;
  else if (/[\r\n]/.test(md[wordsAt])) wordsAt = past(md, skipPrefix(md, wordsAt + (md.startsWith("\r\n", wordsAt) ? 2 : 1), containers));
  const words = value ? [{ type: "text", value, position: { start: { offset: wordsAt }, end: lead.position.end } }] : [];
  return { icon, iconAt, wordsAt, kids: [{ type: "paragraph", children: [...words, ...others], position: { start: { offset: wordsAt }, end: first.position.end }, onMark: true }, ...nodes] };
}

/**
 * The HTML blocks among a fold's blocks `nodes` that hold nothing but tags of layout (folds.mjs layoutAlone: `<br>`; `<p>`, `<div>` or `<blockquote>` before its
 * Markdown and their closing after it, as people and models set a fold's body apart), a set of the nodes: they show nothing of their
 * own (GitHub: a gap, a margin), and their lines stay where they are. One whose tag's other of its pair is not in one of them too is
 * none of them (its source shows, as ever: `<div>甲` closed by a `</div>` of its own, deleted together); a <br> and a <p> need none.
 */
export function layoutOf(nodes) {
  const laid = new Set(nodes.filter((node) => node.type === "html" && !node.whole && layoutAlone(node.value ?? "")));
  if (!laid.size) return laid;
  const shown = []; // those that are none of them, each taking the ones it is paired with along
  const paired = new Map();
  const opened = new Map();
  for (const node of nodes) {
    if (node.type !== "html" || VERBATIM.test(node.value ?? "")) continue;
    if (!laid.has(node)) shown.push(node);
    for (const [, closing, name] of node.value.matchAll(LAYOUT_TAG)) {
      const tag = name.toLowerCase();
      if (tag === "br" || tag === "p") continue;
      if (!opened.has(tag)) opened.set(tag, []);
      const other = closing ? opened.get(tag).pop() : null;
      if (!closing) opened.get(tag).push(node);
      else if (!other) shown.push(node);
      else if (other !== node) for (const [one, two] of [[node, other], [other, node]]) {
        if (!paired.has(one)) paired.set(one, []);
        paired.get(one).push(two);
      }
    }
  }
  for (const left of opened.values()) shown.push(...left);
  for (const node of shown) {
    laid.delete(node);
    for (const other of paired.get(node) ?? []) if (laid.delete(other)) shown.push(other);
  }
  return laid;
}

/** Of a fold's blocks `nodes`, those of layout alone `laid` (layoutOf's), the one its first block goes after: the last that opens before any closes, else a gap first of all; or null (none of an alignment, which would be the block's). */
export function layoutHead(md, nodes, laid) {
  let head = null;
  for (const node of nodes) {
    if (!laid.has(node) || wrapHead(md, node)) break;
    const tags = [...node.value.matchAll(LAYOUT_TAG)].filter(([, , name]) => name.toLowerCase() !== "br");
    if (tags[0]?.[1]) break;
    if (tags.length ? !tags.at(-1)[1] : node === nodes[0]) head = node;
  }
  return head;
}

/** The opening lines of a new disclosure (`open` its file's, `title` its plain words, or `words` as they are written): `<details><summary>…</summary>`. */
export const detailsHead = (open, title, words = null) => `<details${open ? " open" : ""}><summary>${words ?? escapeSummary(title)}</summary>`;

/**
 * Plain words as a summary holds them (HTML's escapes for what would read as markup; a line break a space). What would read as
 * Markdown in it (`*`, a backtick, `[`…) as character references too, which GitHub and Gallery both read as the character.
 */
export function escapeSummary(words) {
  const text = String(words ?? "").replace(/[\r\n]+/g, " ");
  for (const tier of [0, 1, 2]) {
    const written = escapeWords(text, { tier, references: true });
    if (tier === 2 || titlePlain(written, text)) return written;
  }
}
