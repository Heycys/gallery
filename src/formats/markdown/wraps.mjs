import { referenceValue } from "./parse.mjs";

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
// kind, the blocks between its two HTML blocks its blocks: a disclosure (折叠列表, details.doc-details) for `details`, the one
// kind read so in 0.5.2 (the table WRAPS is where another, a `<div align>` around blocks, would go). Only this shape: an opening
// of that tag and its own few attributes alone (a disclosure's `open`, its summary of plain words on the same line or the next),
// its closing alone on its block, the two paired as HTML pairs them among the siblings (a disclosure in a disclosure). Any other
// (one HTML block holding both, an opening of no closing, an opening holding more HTML, a summary of tags) stays as it was: a
// read-only block of HTML (03: 无法安全解析的原始 HTML，保留原文并限制结构化编辑). put.mjs writes into it as into any box of
// blocks, its two HTML blocks as they are but for the summary's words; blocks.mjs writes a new one.

// `<details>` and `open` (any value, any case: HTML's), then nothing, or its <summary> of plain words (entities, no tag, no line
// break) on its line or alone on the next. (Up to three spaces before it: an HTML block's own indentation, which the node's value
// keeps, a list item's blocks written deeper than its content's column, as 转换为 › Markdown writes them.)
const DETAILS_HEAD = /^[ \t]{0,3}<details(\s+open(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)?\s*>[ \t]*(?:(?:\r\n|\n|\r)[ \t]*(?=<summary>))?(?:<summary>([^<\r\n]*)<\/summary>[ \t]*)?$/i;
const SUMMARY = /<summary>([^<\r\n]*)<\/summary>/i;

// `<div` and its attributes (names, values quoted or not), alone on its HTML block: what alignOf reads of them.
const DIV_HEAD = /^[ \t]{0,3}<div((?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*>[ \t]*$/i;
const ATTRIBUTE = /\s+([A-Za-z_:][\w.:-]*)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;

/** The kinds of container read so: { tag, head (an HTML block's value opening one), close (one closing it) }. */
export const WRAPS = {
  details: { tag: "details", head: DETAILS_HEAD, close: /^[ \t]{0,3}<\/details\s*>[ \t]*$/i, tags: /<(\/?)details(?=[\s>/])/gi },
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

/**
 * What an HTML block (mdast's html node) opening a container says, or null for none: { tag, open (a disclosure's `open` given),
 * summary ({ text (its words as HTML reads them), start, end (where its words are in `md`) } or null for none), at (where a
 * summary given goes: past the opening tag's `>`) }.
 */
export function wrapHead(md, node) {
  if (node?.type !== "html" || !node.position) return null;
  const value = node.value ?? "";
  for (const kind of Object.values(WRAPS)) {
    const found = kind.head.exec(value);
    if (!found) continue;
    const start = node.position.start.offset;
    const end = node.position.end.offset;
    const source = md.slice(start, end);
    const close = source.indexOf(">");
    if (close < 0) return null;
    // A run of blocks of one alignment and indent: { tag: "div", align, indent, at }.
    if (kind.tag === "div") {
      const look = alignOf(found[1]);
      return look ? { tag: "div", ...look, open: false, summary: null, at: start + close + 1 } : null;
    }
    let summary = null;
    if (found[2] !== undefined) {
      // Its words where the file has them (a quote's `>` before the summary's own line, an item's indentation: the value's not).
      const at = SUMMARY.exec(source);
      if (!at || at[1] !== found[2]) return null;
      const from = start + at.index + "<summary>".length;
      summary = { ...htmlWords(md, from, from + at[1].length), start: from, end: from + at[1].length };
    }
    return { tag: kind.tag, open: found[1] !== undefined, summary, at: start + close + 1 };
  }
  return null;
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
const closes = (node, kind) => node?.type === "html" && kind.close.test(node.value ?? "");

/**
 * Sibling blocks `nodes` (mdast's: a container's children) with each container wrapped in HTML among them made one node of its
 * own: { type: "wrap", tag, head (wrapHead's), open, close (its two HTML blocks), children (the blocks between), position (from its
 * opening's start to its closing's end) }; every other node as it is. Its openings and closings paired as HTML pairs them, in one
 * pass over the siblings' HTML blocks (each `<details` and `</details>` in them, in order: one that only opens or only closes, or
 * holds both, counted so), a container read where an opening of the shape pairs with a closing alone on its block.
 */
export function wrapped(md, nodes) {
  const pairs = new Map(); // the index of an opening -> that of its closing
  for (const kind of Object.values(WRAPS)) {
    const stack = [];
    nodes.forEach((node, index) => {
      if (node.type !== "html") return;
      const value = node.value ?? "";
      const head = wrapHead(md, node)?.tag === kind.tag;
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
    out.push({ type: "wrap", tag: wrapHead(md, node).tag, head: wrapHead(md, node), open: node, close, children: nodes.slice(index + 1, end), position: { start: node.position.start, end: close.position.end } });
    index = end;
  }
  return out;
}

/** The opening lines of a new disclosure (`open` its file's, `title` its plain words): `<details><summary>…</summary>`. */
export const detailsHead = (open, title) => `<details${open ? " open" : ""}><summary>${escapeSummary(title)}</summary>`;

/** Plain words as a summary holds them (HTML's escapes for what would read as markup; a line break a space). */
export const escapeSummary = (words) => String(words ?? "").replace(/[\r\n]+/g, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;");
