import { escapeAttribute, escapeText, escapeTyped } from "../../shared/escape.mjs";
import { MARKDOWN_REFS } from "../../shared/document-refs.mjs";
import { alignCodeBlock, alignInlineCode, alignText, lineStart, skipPrefix } from "./align.mjs";
import { anchorsOf, headingText } from "./anchors.mjs";
import { frontMatterModel } from "./front-matter.mjs";
import { isGroup, isTitle, noProperties, pageJson, shortOf, summaryOf } from "../../shared/front-matter.mjs";
import { rereadIds, shadowIds } from "./ids.mjs";
import { formulaForm } from "./math-block.mjs";
import { formulaMarks } from "./math-text.mjs";
import { hashText, parseMarkdown, readTitle } from "./parse.mjs";
import { closingName, closingsOf, openingTag, safeHref, safeSrc, sanitizeHtml, voidTag } from "./sanitize.mjs";
import { linkLabel } from "./inline.mjs";
import { inkClass, inkOfTag, inkPart } from "./ink.mjs";
import { footnotesOf } from "./notes.mjs";
import { CALLOUT, CALLOUT_FOLDED, CALLOUT_HEAD as CALLOUT_ROW, CALLOUT_LABEL, CALLOUT_META, FORMULA_MARKS, TASK, TASK_STATUS, calloutName, readHighlightLine } from "../../shared/components/markdown.mjs";
import { oneEmoji } from "../../shared/emoji/icon-value.mjs";
import { CALLOUT_KIND, isCalloutKind, readCalloutLine } from "../../shared/components/callout.mjs";
import { htmlPicture, imgAttributes } from "./pictures.mjs";
import { cropFor, frameAttributes, headCounts, headOf, looksFor, readNote, readPictureCrops, readPictureSides, sideFor, tableLayout } from "./table-looks.mjs";
import { PICTURE_RATIO, embedParts, markdownAlt, sizeStyle } from "../../shared/markdown-picture.mjs";
import { commentSpans, inSpans, tagsOf } from "./obsidian-marks.mjs";
import { customBox } from "./obsidian-tasks.mjs";
import { openingFence, readFenceInfo } from "../../shared/code-fence.mjs";
import { foldsBox, titleIn } from "./folds.mjs";
import { CALLOUT_LINE, TITLED_LINE, calloutType } from "../../shared/markdown-forms.mjs";
import { iconOpening, layoutHead, layoutOf, wrapped } from "./wraps.mjs";
import { bookmarkTakes, cardMarkup, cardNote, embedTakes, fileTakes, mentionMarkup, mentionTakes } from "./cards.mjs";
import { noTarget, wikiLabel, wikiParts } from "../../shared/wikilinks.mjs";

// The view of a Markdown file: a whole page in the kit's shape,
// made from the syntax tree here (never the parser's HTML), which the editor's engines read as they read a document's
// doc.html: every unit carries a shadow block id (ids.mjs), and the view is natural HTML's fixed point
// (shownSource(view).text === view: src/editor/source/natural.mjs), so nothing that reads it through shownSource
// changes it. With it comes the map back to the Markdown: each unit's range and the prefix of its first line, and for
// each text block, the source range of every character the view shows of it (align.mjs).
//
// Four rules: determined (only the text, the ids given and the options: no time, no randomness, no other file),
// local (a block's HTML comes from its own source alone: tight and loose lists drawn alike, a footnote's reference and
// its definition by its label alone, never its number: the page's script numbers them, notes.mjs), the fixed point, an
// id on every unit. What the block editor cannot edit stays as written: a block of it
// a read-only block (div.doc-md-raw: an HTML block, a closing tag alone…), inline
// a read-only atom (span.doc-md-atom: inline HTML, a footnote reference, a picture amid words, a link of a scheme not
// let through…), never live HTML: an HTML block shows a preview made safe (sanitize.mjs: parse5, a short list of
// elements and attributes, built again by hand) when it shows anything, any other read-only block its source; an
// atom shows what it is (a picture, a badge's picture in its link, a footnote's label, an inline element's safe
// preview) or else its source. A format the file writes as HTML (<strong>, <b>, <em>, <i>, <del>,
// <s>, <strike>, no attribute, closed among the same words) shows as the format, its words editable, and an inline
// <br> as a line break (put.mjs writes both: a format beside Chinese punctuation, a line break in a table's cell). Each
// text block also carries what put.mjs writes its words with: its inline elements and their marks' sources
// (elements), each character's innermost one (within), each atom's and line break's source (atomAt), its node's range
// (start, stop). Link definitions and HTML comments show nothing, as on GitHub (a vault's comments faint, below); the footnotes' definitions show in
// their area at the page's end (area(), below). The front matter is a bar of its properties under the big title (contenteditable=false, no unit). A soft
// line break shows as a space; its character maps to the line ending and the next line's prefix.
//
// The dialect (`dialect`, the folder's: folder-runtime.mjs reads it): `wikilinks`, Obsidian's
// [[链接]] and ![[嵌入]] (an atom naming its target in data-md-href, asked of the server when clicked: the view knows no
// other file; an embed of a picture alone in its paragraph a picture block, its <img> marked data-md-wiki so that the
// page asks the media route to find it as Obsidian does; [[ ]], nothing but spaces before its |, words); `breaks`, a soft line
// break shown as a line break (<br>, Obsidian's strictLineBreaks off); `obsidian`, a vault's: its callouts, its HTML comments
// shown (a comment between blocks a read-only block, data-md-kind="comment"; one amid words the atom as ever; Gallery's own note
// never), the kit drawing them faint on a vault's page alone, and a footnote's reference to no footnote (`[^nope]`) an atom of
// its label. Each heading's anchor is GitHub's (anchors.mjs: `headings`).

const PLACEHOLDER = (ordinal) => String.fromCharCode(1) + ordinal.toString(36).padStart(7, "0"); // as long as an id
const PLACEHOLDERS = new RegExp(String.fromCharCode(1) + "([0-9a-z]{7})", "g");
const SAFE_SCHEMES = /^(?:https?|mailto):/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const CONTROLS = new RegExp("[" + String.fromCharCode(0) + "-" + String.fromCharCode(32) + "]", "g");

/** Whether a link's address is one a view lets through: http, https, mailto, a relative path or an anchor. */
export const safeAddress = (url) => {
  const plain = String(url ?? "").replace(CONTROLS, "");
  return !SCHEME.test(plain) || SAFE_SCHEMES.test(plain);
};

const shortHash = (text) => hashText(text).slice(0, 8);

// A value's line breaks as the view shows them: one "\n" whatever the file's line endings (a browser reads CRLF and CR
// as "\n"), each mapped to its whole line ending (align.mjs).
const lines = (value) => value.replace(/\r\n?/g, "\n");

const textOf = (node) => node.type === "text" || node.type === "inlineCode" ? lines(node.value) : (node.children ?? []).map(textOf).join("");

// A title the front matter gives (its model's, front-matter.mjs): its `title` key's words as the property table reads them
// (shared/front-matter.mjs isTitle: a key of the top level whose value is words on its line; quotes, escapes, an anchor
// and a comment after it as YAML and TOML read them), the very node put.mjs writes the big title into (titleSplices). A
// value over lines, a block, a list: no title of the front matter's (the table shows it, a row of its own).
function frontMatterTitle(model) {
  const row = (model?.rows ?? []).find((each) => isTitle(each) && each.type === "text");
  return row ? String(row.text ?? "").trim() || null : null;
}

// The name a file's title falls back to: its name without the extension.
const nameOf = (file) => String(file ?? "").replace(/^.*[\\/]/, "").replace(/\.(?:md|markdown|mdown|mkd)$/i, "");

// A wikilink or an embed in a text node's value: ! for an embed, then [[target#heading|alias]] on one line.
const WIKILINK = /(!?)\[\[([^[\]\n]+?)\]\]/g;
const PICTURE_FILE = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i;
// A quote's first line that makes it GitHub's alert (alone on its line, any case: Gallery's callout of that type) or Obsidian's callout: something in
// its brackets (spaces alone too: the empty type; `[!]` is none, nor one with a `[` in them: `[![x] y`), a fold sign, then
// the line's end or a space before its title (`[!tip]Title` is a plain quote), as Obsidian reads one (1.13.7's reading view;
// the `[` as 1.14.4's).
// Out of a vault (md-forms, 0.5.5) that is read too, but of brackets that hold a type's name alone (TITLED_LINE: a letter
// first, then letters, figures, `-` and `_` of any script; `|…` after it), so that DocFX's `[!div class="…"]`,
// `[!VIDEO https://…]` and `[!INCLUDE [a](b.md)]` stay the words they are; one of GitHub's five with nothing after its `]`
// is the alert (ALERT_LINE). `[!NOTE] `, one space after it and no more, is the callout whose title has no words: what a title
// emptied leaves in the file (shared/components/markdown.mjs titleGap), its title row the reader's to type in, where the
// alert has none. The two look alike, and GitHub reads both as its alert.
const ALERT_LINE = /^\[!(note|tip|important|warning|caution)\](?! $)[ \t]*$/i;
/** Whether a line that begins a quote makes something else of it, a callout or a highlight block (as quoteHead reads it, below). */
export const opensQuote = (line, { obsidian = false } = {}) => (obsidian ? [CALLOUT_LINE] : [ALERT_LINE, TITLED_LINE]).some((head) => head.test(line)) || (!obsidian && Boolean(readHighlightLine(line, oneEmoji) || readCalloutLine(line)));
// A wikilink's inside read (wikiParts: { target, heading, alias }), what it shows (wikiLabel) and one that is none (noTarget):
// src/shared/wikilinks.mjs, the rule the writer writes one the page made by too (words.mjs newAtom).
export { wikiParts };
// A footnote's reference whose footnote is nowhere (`[^nope]`, its label no definition's: the parser leaves it words), as a
// reference's label is written (no space, no bracket; a backslash none of it either).
const FOOTNOTE_CALL = /\[\^([^\s[\]\\]+)\]/g;

// The front matter's bar under the big title (2.3 of the plan; docs/folders.md "The properties"): no unit
// (contenteditable=false); folded, one line of its properties (not its title, which the big title shows, unless it is
// all), as many as fit, "+N" for the rest (the page's script hides what does not fit: editor/page/front-bar/), a key
// with rows under it showing what it holds; opened with no script (an export, a page read elsewhere), all of them in a
// list, read only. It carries its model (data-md-model: src/shared/front-matter.mjs, front-matter.mjs), which the page's
// property table is drawn from and writes by. Its words only the file's: determined by its source alone.
const lineValue = (node) => {
  if (isGroup(node)) return escapeText(summaryOf(node));
  switch (node.type) {
    case "list": return node.items.map((item) => `<span class="doc-md-tag">${escapeText(item.text)}</span>`).join("");
    case "bool": return `<span class="doc-md-check"${node.on ? " data-on" : ""} role="img" aria-label="${node.on}"></span>`;
    case "empty": return "";
    default: return escapeText(shortOf(node));
  }
};
function frontBar(node, source, model = frontMatterModel(node.type, source, hashText(source))) {
  const entries = model.rows.filter((row) => row.kind === "entry");
  const others = entries.filter((row) => !isTitle(row));
  const lined = others.length ? others : entries;
  const pair = (row) => `<span class="doc-md-pair"><span class="doc-md-k">${escapeText(row.key)}</span><span class="doc-md-v" data-type="${row.type}">${lineValue(row)}</span></span>`;
  const first = node.value.split(/\r\n|\n|\r/).find((each) => each.trim()) ?? "";
  const line = lined.length ? lined.map(pair).join("") : first ? `<span class="doc-md-pair"><span class="doc-md-v" data-type="raw">${escapeText(first)}</span></span>` : "";
  const all = `<dl class="doc-md-props">${others.map((row) => `<div><dt>${escapeText(row.key)}</dt><dd>${lineValue(row)}</dd></div>`).join("")}</dl>`;
  // No property for the table to show (none but the title, which the big title shows, and no comment): marked empty, which
  // the kit hides (md-page-top, 2026-12-13: no folded strip and no 收起 left with nothing in it; the page offers 添加属性
  // beside 添加图标 instead, front-bar/). A front matter the table only shows whole (locked) is never empty.
  const empty = noProperties(model) ? " data-md-empty" : "";
  return `<div class="doc-md-front" contenteditable="false" data-md-kind="${node.type}" data-md="${shortHash(source)}" data-md-model="${escapeAttribute(pageJson(model))}"${empty} data-more><details><summary><span class="doc-md-line">${line}<span class="doc-md-more" hidden></span></span></summary>${all}</details></div>`;
}
/**
 * The bar of a front matter of `kind` ("yaml" | "toml") whose source (fences and all) is `source` and whose lines between the
 * fences are `inner`: the one a Markdown file's view draws under its big title, which a Gallery document's page draws of its
 * properties too (src/formats/gallery-html/property-table.mjs: the same bar, model and table).
 */
export const frontBarOf = (kind, source, inner) => frontBar({ type: kind, value: inner }, source);

/**
 * Whether an HTML block is shown as its source, though the sanitizer would let it through: a fold's opening of no closing, and a fold whose
 * title is not read (wraps.mjs): as written, never an empty fold beside its words.
 */
export function foldSource(node) {
  if (node?.type !== "html" || !/<details/i.test(node.value)) return false;
  let depth = 0;
  for (const tag of node.value.matchAll(/<(\/?)details(?=[\s>/])/gi)) depth += tag[1] ? -1 : 1;
  return Boolean(node.whole) || depth > 0;
}

/**
 * The view of a parsed Markdown file (parse.mjs parseMarkdown). Options: `doc`, the document's id (the page's
 * data-doc-id and part of the seed of new ids); `name`, its file's name (the title when nothing else gives one);
 * `ids`, the ids to keep, by ordinal (put.mjs carries them over a write); `lang`, the page's language; `dialect`
 * ({ wikilinks, breaks, obsidian }: above); `page`, whether it is a vault's page (its default: in a vault; below). Returns { text, ids, units, blocks, title, frontMatter, headings, file, md, stats }:
 *   units   [{ id, type, start, end, prefix }] by ordinal, each unit's source range and its first line's prefix;
 *   blocks  [{ at, end, kind, unit, from, to, node }]: each text block the map knows, at view offsets [at, end) (its
 *           element's inner), `from`/`to` the source range of each character of its text (atoms and line breaks
 *           are none), -1 where the view made it up; `node`, the source node each comes from (-1 for none);
 *   title   { text, source: "front-matter" | "heading" | "file", start, end } (a title of the file's name: no words in
 *           the h1, its text the <title>'s and the search's);
 *   headings [{ id, depth, text, anchor, title }]: every heading of the document in order, its anchor GitHub's
 *           (a repeated one counted), `id` its unit's (null for one inside a read-only block), `title` the one shown
 *           as the big title;
 *   file    { bom, eol, finalNewline, hash }.
 */
export function renderView(parsed, { doc = "", name = "", ids = null, lang = "zh-CN", dialect = {}, page = Boolean(dialect?.obsidian), earlier = false, before = false } = {}) {
  const wikilinks = Boolean(dialect?.wikilinks);
  const breaks = Boolean(dialect?.breaks);
  const callouts = Boolean(dialect?.obsidian); // Obsidian's callouts in place of GitHub's alerts
  // A vault's page (S4 of the Obsidian alignment): its HTML comments shown as Obsidian's live preview shows them (faint: the kit's
  // obsidian.css, on a vault's page alone): a comment between blocks a read-only block of its own (data-md-kind="comment"), one
  // amid an HTML block's other HTML in its preview (sanitize.mjs `comments`), Gallery's own note of its tables' looks never
  // (table-looks.mjs); and a footnote's reference to no footnote an atom of its label (words()). `page: false` (a conversion's
  // reading, src/transfer/convert/: it puts the comments between blocks back itself) reads them as GitHub does.
  const vaultPage = callouts && page;
  const { md, tree } = parsed;
  const out = [];
  let length = 0;
  const emit = (text) => {
    out.push(text);
    length += text.length;
  };
  const units = [];
  const blocks = [];
  const stats = { units: 0, raw: {}, atoms: {}, texts: 0, aligned: 0, imprecise: [], hidden: 0 };
  let nodes = 0;
  let block = null;

  const definitions = new Map();
  const visit = (node) => {
    if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  // The footnotes as GitHub numbers them (notes.mjs): the definitions at the top level go into the area at the page's end
  // in their numbers' order, a definition in a quote or a list stays where it is.
  const notes = footnotesOf(tree);
  // The tables' looks beyond GFM (table-looks.mjs): the file's note, the last comment block of its top level that is one
  // (hidden as any comment between blocks is); each table it names by its place and header row takes its looks.
  let looks = null;
  let pictureSides = null; // the embeds' sides it says (S8), the last note that says any
  let pictureCrops = null; // the pictures' crops it says (052-md-image), the last note that says any
  for (const node of tree.children) {
    if (node.type !== "html" || !node.value.startsWith("<!--")) continue;
    looks = readNote(node.value) ?? looks;
    pictureSides = readPictureSides(node.value) ?? pictureSides;
    pictureCrops = readPictureCrops(node.value) ?? pictureCrops;
  }
  const tables = []; // each table of the page in its order: { head } (put.mjs names it so in the note it writes)
  const images = []; // each picture block of the page in its order: { src } (put.mjs names it so in the note it writes)
  // Each run of paragraphs and headings of one alignment and indent the file wraps in `<div align>` (052-md-align: aligned()), in
  // the page's order: { open, close (its two HTML blocks' ranges), align, indent, members (its blocks' ordinals) }; put.mjs writes by it.
  const aligns = [];
  let runLook = ""; // the classes of such a run's blocks while they are drawn (paragraph(), heading())
  const alike = looks ? headCounts(md, tree) : null; // how many tables have each header row (a line whose place moved: looksFor)

  const source = (node) => md.slice(node.position.start.offset, node.position.end.offset);
  // Each unit: its node's range, the prefix of its first line, the unit it stands in (`parent`, an ordinal: a list's
  // items, an item's or a quote's blocks) and the containers around it (`containers`, as align.mjs skipPrefix takes
  // them: a quote's with the mark its lines start with, an item's with its content's indentation), which put.mjs
  // writes a block's lines with when it moves one or makes one. `node` (not enumerable) is its mdast node.
  const parents = [];
  // The start of the line `at` stands on, the last one asked for kept (many folds on one line: each asks for the same).
  const known = { from: 0, to: 0 };
  const startOfLine = (at) => {
    if (at < known.from || at > known.to) {
      const since = at > known.to ? known.to : 0;
      const from = lineStart(md.slice(since, at), at - since);
      if (from > 0 || since === 0) known.from = since + from;
      known.to = at;
    }
    return known.from;
  };
  // How many units more Gallery 0.5.4 and before read in a unit of a formula (ids.mjs rereadIds): of a ```math fence, a code block then, none; of a formula
  // block of another spelling than `$$` alone above and below, and of the words of a `$$` that closes nowhere (a formula to the file's end then),
  // null, not known. Undefined for any other unit.
  const olderFormula = (node, start, end) => {
    if (node.type === "math") {
      const source = md.slice(start, end).trimStart();
      return /^[`~]/.test(source) ? 0 : /^\${2,}[ \t]*[\r\n]/.test(source) && /[\r\n][ \t>]*\${2,}[ \t]*$/.test(source) ? undefined : null;
    }
    const words = !dollars ? null : node.type === "paragraph" ? node : node.type === "listItem" && node.children[0]?.type === "paragraph" ? node.children[0] : null;
    return words && /(?:^|[\r\n])[ \t>]*\${2,}[^$\r\n]*(?:[\r\n]|$)/.test(md.slice(words.position.start.offset, words.position.end.offset)) ? null : undefined;
  };
  const dollars = md.includes("$$");
  const unit = (tag, attributes, node, containers = []) => {
    const ordinal = units.length;
    const start = node.position.start.offset;
    // (A list in a quote ends, by the parser, past the `>` of the blank line after it: its lines are its own alone.)
    let end = node.position.end.offset;
    const last = startOfLine(end);
    if (last > start && /^[ \t]*>[ \t>]*$/.test(md.slice(last, end))) end = md[last - 2] === "\r" && md[last - 1] === "\n" ? last - 2 : last - 1;
    const record = { type: node.type, start, end, prefix: md.slice(startOfLine(start), start), parent: parents.at(-1) ?? null, containers };
    Object.defineProperty(record, "node", { value: node, enumerable: false });
    const older = before ? undefined : olderFormula(node, start, end);
    if (older !== undefined) record.older = older; // (rereadIds)
    units.push(record);
    return `<${tag}${attributes} data-block-id="${PLACEHOLDER(ordinal)}"`;
  };
  // A text block: its view range [at, end), its kind and unit, the source range of its node ([start, stop): the
  // paragraph's, the heading's, the cell's, the code's), and for put.mjs's writing of its words: each character's source
  // (from, to) and source node (node), the innermost inline element around it (within: an index of `elements`, -1
  // for none), each atom's and line break's source in order (atomAt), the inline elements (elements: a format, a
  // link, inline code, with the source of their opening and closing marks), the edges words could go in at (marks).
  const startBlock = (kind, ordinal, node = null) => {
    block = { at: length, end: length, kind, unit: ordinal, from: [], to: [], node: [], within: [], marks: [], items: 0, atomAt: [], elements: [], start: node?.position?.start.offset ?? -1, stop: node?.position?.end.offset ?? -1 };
    inside.length = 0;
    blocks.push(block);
  };
  const inside = []; // the inline elements open around what is emitted (indices of block.elements)
  // An inline element of the block's: `type`, its source [start, end), its opening and closing marks' sources (open,
  // close: [start, end) each), the style inside it (inline.mjs's names) and the element it stands in.
  const element = (type, start, end, open, close, style, extra = {}) => {
    const index = block.elements.length;
    block.elements.push({ type, start, end, open, close, style, parent: inside.at(-1) ?? -1, chars: block.from.length, ...extra });
    inside.push(index);
    return index;
  };
  const endElement = (index) => {
    block.elements[index].charsEnd = block.from.length;
    inside.pop();
  };
  const endBlock = () => {
    block.end = length;
    block = null;
  };
  // Characters of the view's text, each with its source range (null: made up by the view).
  const chars = (shown, aligned, type, at = -1) => {
    const id = aligned ? nodes++ : -1;
    const within = inside.at(-1) ?? -1;
    for (let index = 0; index < shown.length; index++) {
      block.from.push(aligned ? aligned.from[index] : -1);
      block.to.push(aligned ? aligned.to[index] : -1);
      block.node.push(id);
      block.within.push(within);
    }
    if (type) {
      stats.texts++;
      if (aligned) stats.aligned++;
      else stats.imprecise.push({ type, at });
    }
  };
  // A read-only atom: its source `text` (data-md its hash), what it shows (`shown`: HTML; none, or null: its source,
  // marked data-md-raw, which the kit's markdown.css draws in the code's font).
  // `range`: its source [start, end) (put.mjs writes an atom kept as these bytes).
  const atom = (kind, text, shown = null, extra = "", range = null) => {
    stats.atoms[kind] = (stats.atoms[kind] ?? 0) + 1;
    const own = shown === null || shown === false || shown === undefined;
    emit(`<span class="doc-md-atom" data-md-kind="${kind}" data-md="${shortHash(text)}"${own ? ' data-md-raw=""' : ""}${extra}>${own ? escapeTyped(text) : shown}</span>`);
    if (block) item(kind, range);
  };
  // An atom or a line break of the block's, in order: its source (a hard line break's runs to where the next line's
  // words start, past its container prefix).
  const item = (kind, range) => {
    block.items++;
    block.atomAt.push({ kind, start: range?.[0] ?? -1, end: range?.[1] ?? -1, within: inside.at(-1) ?? -1, chars: block.from.length });
  };
  // Where the words of the line after a line ending at `at` start: past the ending, the prefixes of `containers` and
  // the spaces and tabs ahead of the words.
  const nextWords = (at, containers) => {
    let next = at;
    if (md[next] === "\r") next++;
    if (md[next] === "\n") next++;
    if (next === at && md[at - 1] !== "\n" && md[at - 1] !== "\r") return at;
    next = skipPrefix(md, next, containers);
    while (md[next] === " " || md[next] === "\t") next++;
    return next;
  };
  // A picture as the view writes it: its address as the file writes it (the page shows a relative one through the
  // folder's media route), or null for an address not let through.
  // (A picture block's title, `![alt](src "title")` or its definition's, is its img's: written back with it, docs/folders.md
  // "Pictures".)
  // (A picture amid words of a size in Obsidian's words, `size`: its width and height as Obsidian writes them on its <img>, the
  // box's shape of a height given its style's, PICTURE_RATIO. A picture block's size is its figure's: sizeStyle.)
  const picture = (url, alt, wiki = false, title = null, size = null) => (safeSrc(url) ? `<img src="${escapeAttribute(url)}" alt="${escapeAttribute(alt ?? "")}"${title !== null && title !== undefined ? ` title="${escapeAttribute(title)}"` : ""}${size ? ` width="${size.width}"${size.height ? ` height="${size.height}" style="${PICTURE_RATIO}: ${size.width} / ${size.height}"` : ""}` : ""}${wiki ? ' data-md-wiki=""' : ""}>` : null);
  // A picture's alt and size in the dialect's words (S8 of the Obsidian alignment: shared/markdown-picture.mjs): an embed's
  // `|` parts after its target (its alt the first that is no size, else its name), a Markdown picture's alt in a vault (the words
  // before a `|`, a size after it or all of it); elsewhere a Markdown picture's alt all of it, no size.
  const embedLook = (inside, target) => {
    const read = embedParts(inside.split("|").slice(1));
    return { alt: read.alt ?? target.replace(/^.*\//, ""), size: read.size };
  };
  const pictureLook = (node) => (callouts ? markdownAlt(node.alt) : { alt: node.alt, size: null });
  const addressOf = (node) => (node.type === "image" || node.type === "link" ? node.url : definitions.get(node.identifier)?.url);
  const titleOf = (node) => (node.type === "image" || node.type === "link" ? node.title : definitions.get(node.identifier)?.title) ?? null;
  const isPicture = (node) => node.type === "image" || node.type === "imageReference";
  // Inline nodes as raw HTML for a preview of an inline element (sanitize.mjs makes it safe): the file's own tags as
  // written, the Markdown between them as the HTML it reads as.
  const rawOf = (nodes) => nodes.map((node) => {
    switch (node.type) {
      case "html": return node.value;
      case "text": case "inlineMath": return escapeText(node.value);
      case "inlineCode": return `<code>${escapeText(node.value)}</code>`;
      case "emphasis": return `<em>${rawOf(node.children)}</em>`;
      case "strong": return `<strong>${rawOf(node.children)}</strong>`;
      case "delete": return `<del>${rawOf(node.children)}</del>`;
      case "highlight": return `<mark>${rawOf(node.children)}</mark>`;
      case "break": return "<br>";
      case "link": case "linkReference": return `<a href="${escapeAttribute(addressOf(node) ?? "")}">${rawOf(node.children)}</a>`;
      case "image": case "imageReference": return `<img src="${escapeAttribute(addressOf(node) ?? "")}" alt="${escapeAttribute(node.alt ?? "")}">`;
      default: return node.children ? rawOf(node.children) : "";
    }
  }).join("");

  // ---------- inline ----------
  // An inline element of the file's opens at a node and closes further on among the same nodes (<kbd>Ctrl</kbd>): which
  // node closes it is found for all of a run of nodes at once, as inline() starts on them (sanitize.mjs closingsOf: one
  // pass, linear however many tags are left unclosed).
  // An inline element of the file's own HTML that is a format (no attributes, closed among the same words, holding
  // words; the closed list of 2.4.1, docs/folders.md "The page"): shown as the editor's format of it, its words
  // editable, written back between its own tags (put.mjs, words.mjs; a new one where a ** cannot stand: beside Chinese
  // punctuation, 4 of the plan). <strong> <b> bold, <em> <i> italic, <del> <s> <strike> struck through, <u> <ins>
  // underlined (a plain thin line, as GitHub draws it, not the page's red one), <sup> <sub>, <mark> a yellow highlight,
  // <kbd> <code> holding words alone inline code. None of these is in a Markdown page's format bar (2.4): one there
  // keeps its words and can be taken away, none is made; but since 052-md-marks an underline (<u>, the page's Ctrl+U) and the
  // colors of words: a <span style> of exactly one of Gallery's nine colors' light values (ink.mjs inkOfTag), its class the kit's
  // (doc-text-<name>, doc-highlight-<name>: the dark theme's in the dark), its label "ink-<name>" or "mark-<name>" ("mark" a
  // yellow one, as a <mark>'s); any other span an atom as before. { tag, attributes, label (its style's name, as inline.mjs
  // names it), plain (it holds words alone) }, or null.
  const UNDERLINE = ' class="doc-underline-plain doc-underline-thin"';
  const HTML_FORMATS = {
    strong: ["strong"], b: ["strong"], em: ["em"], i: ["em"], del: ["s"], s: ["s"], strike: ["s"],
    u: ["u", UNDERLINE, "u[class=doc-underline-plain%20doc-underline-thin]"], ins: ["u", UNDERLINE, "u[class=doc-underline-plain%20doc-underline-thin]"],
    sup: ["sup"], sub: ["sub"], mark: ["span", ' class="doc-highlight-yellow"', "mark"], kbd: ["code", "", "code", true], code: ["code", "", "code", true],
  };
  // In a fold's title (`context.title`: a <summary>, whose words are HTML's, where people write a tag for its look as they would on
  // any page) one of these with attributes too (kept as written), and a heading's tag, which GitHub draws large and bold: bold.
  const htmlFormat = (html, title = false) => {
    if (title) {
      const name = /^<([a-z][a-z0-9]*)(?=[\s>/])/i.exec(String(html).trim())?.[1].toLowerCase();
      if (name && /^h[1-6]$/.test(name)) return { tag: "strong", attributes: "", label: "strong", plain: false };
      if (name && name !== "span" && Object.hasOwn(HTML_FORMATS, name)) html = `<${name}>`;
    }
    const ink = inkOfTag(html);
    if (ink) return { tag: "span", attributes: ` class="${inkClass(ink)}"`, label: inkPart(ink.family, ink.name), plain: false };
    const found = /^<([a-z]+)\s*>$/i.exec(String(html).trim());
    const known = found ? HTML_FORMATS[found[1].toLowerCase()] : null;
    return known ? { tag: known[0], attributes: known[1] ?? "", label: known[2] ?? known[0], plain: Boolean(known[3]) } : null;
  };
  // Whether a node holds words (a text or inline code of more than spaces, or a node holding one), each node asked once however
  // deep it stands.
  const wordy = new Map();
  const holds = (node) => {
    let known = wordy.get(node);
    if (known === undefined) {
      known = node.type === "text" || node.type === "inlineCode" || node.type === "inlineMath" ? node.value.trim() !== "" : (node.children ?? []).some(holds);
      wordy.set(node, known);
    }
    return known;
  };
  // A run of inline nodes as inline() reads it, made once for the run (md-closing's second step, 2026-12-12): which node closes
  // each opening tag (closingsOf), and for each index how many nodes before it hold words, have no range, are no text, so that
  // what a format written as HTML holds (a part of the run, never a copy of it) is asked of in steps of one. A format inside
  // another reads the same run: the pairs inside it are those of the run that close before it does (what closingsOf of that
  // part alone gives: a closing tag closes the nearest opening of its name not yet closed, and the part's are the run's).
  const runOf = (children) => {
    const counts = (test) => {
      const before = new Int32Array(children.length + 1);
      for (let index = 0; index < children.length; index++) before[index + 1] = before[index] + (test(children[index]) ? 1 : 0);
      return before;
    };
    return { children, closes: closingsOf(children), words: counts(holds), unplaced: counts((child) => !child.position), others: counts((child) => child.type !== "text") };
  };
  const WRAPPERS = new Set("span font small big p div center label section article header nobr".split(" "));
  const wraps = (html, style) => {
    const name = /^<([a-z][a-z0-9]*)(?=[\s>/])/i.exec(html.trim())?.[1].toLowerCase();
    if (!name) return false;
    if (WRAPPERS.has(name)) return !inkOfTag(html);
    const format = htmlFormat(html, true);
    return format !== null && style.split("/").includes(format.label);
  };
  const inline = (children, context) => inlineRun(runOf(children), 0, children.length, context);
  // The nodes [from, to) of `run`.
  const inlineRun = (run, from, to, context) => {
    const { children, closes } = run;
    for (let index = from; index < to; index++) {
      const node = children[index];
      const paired = node.type === "html" && node.position ? closes[index] : -1;
      const close = paired >= 0 && paired < to ? paired : -1;
      if (close > index && children[close].position) {
        const [start, end] = [node.position.start.offset, children[close].position.end.offset];
        const [first, past] = [index + 1, close]; // what it holds
        // (In a fold's title an element that only wraps words, or gives them a format they are in already: its words, its tags kept
        // where they are, shown as nothing. One of no words at all shows nothing either.)
        if (context.title && !run.unplaced[past] && wraps(node.value, context.style)) {
          inlineRun(run, first, past, context);
          index = close;
          continue;
        }
        const format = htmlFormat(node.value, context.title);
        const words = run.words[past] - run.words[first] > 0;
        const placed = run.unplaced[past] === run.unplaced[first];
        const texts = run.others[past] === run.others[first];
        if (format && words && placed && (!format.plain || (texts && !context.style.split("/").includes("code")))) {
          // A format written as HTML: the format, its words as any format's.
          mark(start, context.style);
          const style = `${context.style}/${format.label}`;
          const at = element(format.tag, start, end, [start, node.position.end.offset], [children[close].position.start.offset, end], style, { html: true });
          emit(`<${format.tag}${format.attributes}>`);
          inlineRun(run, first, past, { ...context, style });
          emit(`</${format.tag}>`);
          endElement(at);
          mark(end, context.style);
          index = close;
          continue;
        }
        // An inline element and what it holds: one atom, showing its safe preview (its source when it shows nothing); on a vault's
        // page drawn as Obsidian draws it (S12: <small> <big> <var> <samp> <tt> <font color>…, a style's colour and fill alone:
        // sanitize.mjs `looks`), its source written back as it is either way.
        const text = md.slice(start, end);
        // (A fold amid words, in a table's cell say: as written, which no words run together could say.)
        const preview = /^<details[\s>/]/i.test(node.value) ? null : sanitizeHtml(rawOf(children.slice(index, close + 1)), { inline: true, links: !context.inLink, looks: vaultPage });
        mark(start, context.style);
        atom("html", text, preview?.shows ? preview.html : null, "", [start, end]);
        mark(end, context.style);
        index = close;
        continue;
      }
      // A page block (052-md-links: `[页面](其他.md)<!-- gallery:mention -->`, cards.mjs): the link and its comment one atom of the
      // page's (core.mjs newMention's markup, its icon empty), its source both.
      const mention = mentionAt(children, index, to, context);
      if (mention) {
        const [start, end] = [node.position.start.offset, children[index + 1].position.end.offset];
        mark(start, context.style);
        stats.atoms.mention = (stats.atoms.mention ?? 0) + 1;
        emit(mentionMarkup(node.url, mention));
        item("mention", [start, end]);
        mark(end, context.style);
        index++;
        continue;
      }
      phrasing(node, context);
    }
  };
  // The title of the page block the link at `index` of `children` and the comment right after it make (cards.mjs: an inline link
  // of words to an address a page block takes, `<!-- gallery:mention -->` touching its end), or null for none.
  const mentionAt = (children, index, to, context) => {
    const [link, note] = [children[index], children[index + 1]];
    if (index + 1 >= to || link.type !== "link" || note?.type !== "html" || !link.position || !note.position || context.inLink) return null;
    if (link.position.end.offset !== note.position.start.offset || cardNote(note.value) !== "mention" || !mentionTakes(link.url)) return null;
    const title = textOf(link).replace(/\s+/g, " ").trim();
    return title && title.length <= 300 ? title : null;
  };
  // Where words could go in at an element's edge: before it (its source's start) and after it (its end), at the
  // number of characters of the block's text so far, in the formats around it (`style`, as inline.mjs names them).
  const mark = (at, style) => block.marks.push({ index: block.from.length, items: block.items, md: at, style });
  // The atoms the dialect makes of a text node's words (`value`, its source mapped by `aligned`; `inLink`, they are a link's): its
  // wikilinks and embeds, and in a vault its footnotes' references to no footnote and its #tags, each { from, to } in the words,
  // { at, end } in the file, its match.
  const atomsOf = (value, aligned, inLink = false) => {
    const cut = [];
    if (wikilinks && aligned) {
      for (const found of value.matchAll(WIKILINK)) {
        if (noTarget(found[2])) continue;
        const [from, to] = [found.index, found.index + found[0].length];
        const [at, end] = [aligned.from[from], aligned.to[to - 1]];
        // Written as it reads (an escaped bracket is words; in a table a bar is written \|).
        if (md.slice(at, end).replaceAll("\\|", "|") === found[0]) cut.push({ from, to, at, end, found });
      }
    }
    // A vault's `[^nope]` (no footnote of that label: the parser left it words), shown as Obsidian's reading view shows it, its
    // label alone (1.13.7: `undefined[^nope]` reads "undefinednope"): a read-only atom of the label, its source as written; not one
    // within a wikilink, nor one written with an escape.
    if (vaultPage && aligned && value.includes("[^")) {
      for (const found of value.matchAll(FOOTNOTE_CALL)) {
        const [from, to] = [found.index, found.index + found[0].length];
        if (cut.some((piece) => piece.found && from < piece.to && to > piece.from)) continue;
        const [at, end] = [aligned.from[from], aligned.to[to - 1]];
        if (md.slice(at, end) === found[0]) cut.push({ from, to, at, end, found, note: found[1] });
      }
    }
    // A vault's #tag (S6 of the Obsidian alignment, obsidian-marks.mjs tagsOf): a read-only atom of its source, drawn as Obsidian's
    // pill (the kit's obsidian.css), the file as it was. Its `#` and name written as they read (no escape, no character
    // reference: `\#not` is words); none in a link's words, in a wikilink, or in a comment (`%%c #t%%`, Obsidian reads nothing of
    // one); a run of words begins after another atom the view cut from them (`[[l]]#t`).
    if (vaultPage && aligned && !inLink && value.includes("#")) {
      const starts = cut.map((piece) => piece.to);
      for (const { from, to } of tagsOf(value, starts)) {
        if (cut.some((piece) => from < piece.to && to > piece.from)) continue;
        const [at, end] = [aligned.from[from], aligned.to[to - 1]];
        if (at < 0 || end < 0 || md.slice(at, end) !== value.slice(from, to)) continue;
        comments ??= commentSpans(md, tree);
        if (!inSpans(comments, at)) cut.push({ from, to, at, end, tag: true });
      }
    }
    return cut;
  };
  let comments = null; // a vault's comments, [from, to) each (obsidian-marks.mjs commentSpans): found once, when a tag asks
  // Whether a heading's words are words alone, no atom of the dialect's among them (the big title is one: its words typed in).
  const atomless = (heading) => heading.children.every((child) => child.type === "text" && child.position && atomsOf(lines(child.value), alignText(md, child.position.start.offset, child.position.end.offset, lines(child.value))).length === 0);
  // A text node's words: in pieces where the dialect makes something else of a part of them (a wikilink, an embed, a
  // soft line break shown as one; in a vault a footnote's reference to no footnote, a #tag), each piece's characters mapped to
  // their own source.
  const words = (value, aligned, start, context) => {
    const cut = atomsOf(value, aligned, Boolean(context.inLink || context.title));
    if (breaks && !context.title) for (let index = value.indexOf("\n"); index >= 0; index = value.indexOf("\n", index + 1)) cut.push({ from: index, to: index + 1, at: aligned?.from[index], end: aligned?.to[index] });
    cut.sort((a, b) => a.from - b.from);
    const plain = (from, to) => {
      if (from >= to) return;
      const shown = value.slice(from, to).replaceAll("\n", " ");
      emit(escapeTyped(shown));
      chars(shown, aligned && { from: aligned.from.slice(from, to), to: aligned.to.slice(from, to) }, "text", start);
    };
    let done = 0;
    for (const piece of cut) {
      plain(done, piece.from);
      if (piece.at !== undefined) mark(piece.at, context.style);
      if (piece.tag) {
        const text = md.slice(piece.at, piece.end);
        atom("tag", text, escapeTyped(text), "", [piece.at, piece.end]);
      } else if (!piece.found) {
        emit("<br>");
        item("soft", piece.at === undefined ? null : [piece.at, piece.end]);
      } else if (piece.note !== undefined) {
        atom("footnote-undefined", md.slice(piece.at, piece.end), escapeTyped(piece.note), "", [piece.at, piece.end]);
      } else {
        const [whole, bang, inside] = piece.found;
        const parts = wikiParts(inside);
        const text = md.slice(piece.at, piece.end);
        const look = bang && PICTURE_FILE.test(parts.target) ? embedLook(inside, parts.target) : null;
        const shown = look ? picture(parts.target, look.alt, true, null, look.size) : null;
        if (shown) atom("embed", text, shown, "", [piece.at, piece.end]);
        else atom(bang ? "embed" : "wikilink", text, escapeTyped(wikiLabel(parts) || whole), ` data-md-href="${escapeAttribute(inside.split("|")[0].trim())}"`, [piece.at, piece.end]);
      }
      if (piece.end !== undefined) mark(piece.end, context.style);
      done = piece.to;
    }
    plain(done, value.length);
  };
  // A link's marks: what opens it and what closes it ([start, end) each), and how it is written (`form`: inline,
  // full, collapsed, shortcut, angle <…>, literal www./https://).
  const linkMarks = (node, start, end) => {
    const first = node.children[0]?.position?.start.offset;
    const last = node.children.at(-1)?.position?.end.offset;
    if (node.type === "link" && md[start] === "<" && md[end - 1] === ">") return { form: "angle", open: [start, start + 1], close: [end - 1, end] };
    if (node.type === "link" && first === start && last === end) return { form: "literal", open: [start, start], close: [end, end] };
    if (first === undefined || last === undefined) return null;
    return { form: node.type === "link" ? "inline" : node.referenceType, open: [start, first], close: [last, end] };
  };
  const phrasing = (node, context) => {
    const { start, end } = { start: node.position?.start.offset, end: node.position?.end.offset };
    const { style } = context;
    if (node.type === "text") {
      const value = lines(node.value);
      words(value, alignText(md, start, end, value, { escapes: !context.title }), start, context);
      return;
    }
    mark(start, style);
    const range = [start, end];
    switch (node.type) {
      case "inlineCode": {
        const value = lines(node.value);
        const shown = value.replaceAll("\n", " ");
        const aligned = alignInlineCode(md, start, end, value, { table: context.table });
        const [first, last] = aligned && value.length ? [aligned.from[0], aligned.to[value.length - 1]] : [start, start];
        const at = element("code", start, end, [start, first], [last, end], `${style}/code`);
        emit(`<code>${escapeTyped(shown)}</code>`);
        chars(shown, aligned, "inlineCode", start);
        endElement(at);
        break;
      }
      case "emphasis":
      case "strong":
      case "delete": {
        const tag = { emphasis: "em", strong: "strong", delete: "s" }[node.type];
        if (!holds(node)) {
          atom("format", source(node), null, "", range);
          break;
        }
        let marker = node.type === "emphasis" ? 1 : node.type === "strong" ? 2 : 0;
        if (node.type === "delete") while (md[start + marker] === "~") marker++;
        const at = element(tag, start, end, [start, start + marker], [end - marker, end], `${style}/${tag}`, { marker: md[start] });
        emit(`<${tag}>`);
        inline(node.children, { ...context, style: `${style}/${tag}` });
        emit(`</${tag}>`);
        endElement(at);
        break;
      }
      case "highlight": {
        // A vault's ==highlight== (parse.mjs, obsidian-marks.mjs): the kit's highlight of its colour (yellow: a plain one, and
        // 🟡's), its marks (the == either side, an emoji after the opening one) the element's, never words; its style "mark"
        // as a file's <mark> is, a colour's "mark-<colour>" (inline.mjs).
        if (!holds(node)) {
          atom("format", source(node), null, "", range);
          break;
        }
        const color = node.color ?? "yellow";
        const label = color === "yellow" ? "mark" : `mark-${color}`;
        const open = start + 2 + (node.color ? 2 : 0);
        const at = element("mark", start, end, [start, open], [end - 2, end], `${style}/${label}`, { color: node.color ?? null });
        emit(`<span class="doc-highlight-${color}">`);
        inline(node.children, { ...context, style: `${style}/${label}` });
        emit("</span>");
        endElement(at);
        break;
      }
      case "break":
        emit("<br>");
        item("break", [start, nextWords(end, context.containers ?? [])]);
        break;
      case "link":
      case "linkReference": {
        const url = node.type === "link" ? node.url : definitions.get(node.identifier)?.url;
        if (url !== undefined && !safeAddress(url)) {
          // A link of a scheme not let through (javascript:, data:…): its words, going nowhere.
          atom("unsafe", source(node), escapeTyped(textOf(node).replaceAll("\n", " ") || source(node)), "", range);
          break;
        }
        if (url === undefined || !holds(node)) {
          // No words: a badge (pictures in a link), shown as its pictures in the link; else its source.
          const pictures = node.children.filter((child) => !(child.type === "text" && !child.value.trim()));
          const shown = url !== undefined && pictures.length > 0 && pictures.every((child) => isPicture(child) || (child.type === "html" && voidTag(child.value) === "img"))
            ? pictures.map((child) => (isPicture(child) ? picture(addressOf(child), pictureLook(child).alt, false, null, pictureLook(child).size) : sanitizeHtml(child.value, { inline: true, links: false }).html)) : null;
          atom("link", source(node), shown && shown.every(Boolean) && !context.inLink ? `<a href="${escapeAttribute(url)}">${shown.join("")}</a>` : shown?.every(Boolean) ? shown.join("") : null, "", range);
          break;
        }
        const marks = linkMarks(node, start, end) ?? { form: "inline", open: [start, start], close: [end, end] };
        const at = element("a", start, end, marks.open, marks.close, `${style}/${linkLabel(url)}`, { url, form: marks.form, identifier: node.identifier ?? null, label: node.label ?? null });
        emit(`<a href="${escapeAttribute(url)}">`);
        inline(node.children, { ...context, style: `${style}/${linkLabel(url)}`, inLink: true });
        emit("</a>");
        endElement(at);
        break;
      }
      case "inlineMath": {
        // A formula: an atom of the editor's (blocks.mjs isAtom), written back as it is.
        stats.atoms.math = (stats.atoms.math ?? 0) + 1;
        // The marks its file has, where they are no `$…$`: one edited keeps them (math-text.mjs formulaSource).
        const { marks } = formulaMarks(source(node));
        emit(`<span class="doc-math-inline"${marks ? ` ${FORMULA_MARKS}="${escapeAttribute(marks)}"` : ""}>\\(${escapeText(node.value).replaceAll("\\)", "\\&#41;")}\\)</span>`);
        item("math", range);
        break;
      }
      case "image":
      case "imageReference": {
        // A picture amid words: the picture (a relative one through the folder's media route, as the page shows it). In a
        // table's cell a picture of the cell's (cellPictureOf: 052-md-table-cells), else a read-only atom of it.
        const url = addressOf(node);
        const look = pictureLook(node);
        const own = cellPictureOf(node, context);
        if (own) {
          emit(own);
          item("cell-picture", range);
          break;
        }
        atom("image", source(node), (url !== undefined && picture(url, look.alt, false, null, look.size)) || null, "", range);
        break;
      }
      case "html": {
        if (/^<!--/.test(node.value)) {
          atom("comment", source(node), null, "", range); // shown to no reader (the kit's markdown.css)
          break;
        }
        // A line break written <br>: a line break (in a table's cell the one Markdown has, 4 of the plan).
        if (/^<br\s*\/?>$/i.test(node.value.trim())) {
          emit("<br>");
          item("html-break", range);
          break;
        }
        // One void element (<img …>): its safe preview; any other tag alone its source. In a table's cell, an <img> of a cell's
        // picture's attributes alone a picture of the cell's (cellPictureOf: 052-md-table-cells).
        const own = cellPictureOf(node, context);
        if (own) {
          emit(own);
          item("cell-picture", range);
          break;
        }
        const preview = voidTag(node.value) ? sanitizeHtml(node.value, { inline: true, links: false }) : null;
        atom("html", source(node), preview?.html ? preview.html : null, "", range);
        break;
      }
      case "footnoteReference":
        // Its label (data-md-fn: the identifier, as its definition's data-md-footnote), which the page's script shows
        // as its number (footnote/page.mjs); the label as written where no script runs.
        atom("footnote", source(node), `<sup>${escapeText(node.label ?? node.identifier)}</sup>`, ` data-md-fn="${escapeAttribute(node.identifier)}"`, range);
        break;
      default:
        atom(node.type, source(node), null, "", range);
    }
    mark(end, style);
  };

  // ---------- blocks ----------
  // A read-only block: an HTML block its safe preview (when it shows anything: a closing tag alone shows nothing on
  // GitHub, and its source here), any other its source; either kept from the editor (contenteditable=false), the
  // block itself a unit.
  // Since stage P2e an HTML block's words are edited where they show: each text's words a span.doc-md-words in the
  // preview (sanitize.mjs `words`), a text part of the block (the editor's mdWords: plain words), written back into
  // the very range the text has in the file (put.mjs); the tags, attributes and pictures are no one's to change on the
  // page. Its words are the file's where the block's source is its value (no container's prefix between its lines). A
  // block that shows nothing (a closing tag alone) stays read only, its source shown; under the pointer the page says they cannot be changed in Gallery (editor/components/markdown/).
  // An HTML block past the sanitizer's bounds (nested too deep, too costly to read: sanitize.mjs, md-fix-html) shows a grey
  // line saying so (div.doc-md-limit, empty: the kit's stylesheet says it, in the page's language), nothing of its HTML and
  // no words; the block a unit as any read-only one, its source the file's (moved whole, as written). So is a block of the top
  // level nested past the bound of the file's syntax tree (parse.mjs, deep.mjs: a node "deep", data-md-kind="deep", its grey
  // line the kit's words for it: md-deep-limit).
  // A vault's comment between blocks (kind "comment": flow(), `vaultPage`) is a read-only block showing its source, which the
  // kit's obsidian.css draws faint on a vault's page (and hides elsewhere: an export, a file opened by itself), moved and deleted
  // whole as any read-only block.
  const raw = (node, containers = [], kind = node.type) => {
    const text = source(node);
    if (kind === "comment") {
      stats.raw.comment = (stats.raw.comment ?? 0) + 1;
      // (Its words as the comment writes them, a container's marks on its later lines not: a quote's `> `.)
      emit(`${unit("div", ` class="doc-md-raw" data-md-kind="comment" data-md="${shortHash(text)}"`, node, containers)}><pre contenteditable="false">${escapeText(node.value)}</pre></div>`);
      return;
    }
    // A picture written as HTML (pictures.mjs: one <img>, in a link or not, alone or in a <p> or <div> of an align alone,
    // its src, alt, title and width alone) is an image block as `![alt](src)` is, its width a share of the reading width
    // and its side the image's (md-blocks, 2026-12-13); in a container too (the block's value, its prefixes taken off), so
    // the same bytes are the same block wherever they stand.
    // A figure (052-md-image) is one with its caption, the image block's (its words the file's, plain).
    const pictured = node.type === "html" ? htmlPicture(node.value) : null;
    if (pictured) {
      const side = pictured.side === "center" ? "" : ` doc-image--${pictured.side}`;
      const sized = pictured.share === null ? "" : ` style="--doc-span: ${pictured.share}"`;
      const img = cropped(picture(pictured.src, pictured.alt, false, pictured.title), pictured.src);
      const linked = pictured.href !== null ? `<a href="${escapeAttribute(pictured.href)}"${pictured.linkTitle !== null ? ` title="${escapeAttribute(pictured.linkTitle)}"` : ""}>${img}</a>` : img;
      emit(`${unit("figure", ` class="doc-image${side}"${sized}`, node, containers)}>${linked}<figcaption>${pictured.caption ? escapeText(pictured.caption) : ""}</figcaption></figure>`);
      return;
    }
    stats.raw[node.type] = (stats.raw[node.type] ?? 0) + 1;
    // (In a vault, an HTML block that opens with a comment, `<!-- c --> after`, as Obsidian's live preview reads one: its comments
    // shown faint in its preview, its words edited as ever; and its HTML drawn as Obsidian draws it, as an inline element's is: S12.)
    const preview = node.type === "html" && !foldSource(node) ? sanitizeHtml(node.value, { words: text === node.value, comments: vaultPage && /^\s*<!--/.test(node.value), looks: vaultPage }) : null;
    const shown = preview?.limited || node.type === "deep" ? '<div class="doc-md-limit" contenteditable="false"></div>'
      : preview?.shows ? `<div class="doc-md-html" contenteditable="false">${preview.html}</div>` : `<pre contenteditable="false">${escapeText(text)}</pre>`;
    emit(`${unit("div", ` class="doc-md-raw" data-md-kind="${node.type}" data-md="${shortHash(text)}"`, node, containers)}>${shown}</div>`);
  };
  // A paragraph of one picture (or one picture in a link) alone: a picture block.
  const pictureOf = (paragraph) => {
    const kids = paragraph.children;
    if (kids.length !== 1) return null;
    const [only] = kids;
    const picture = (node) => node.type === "image" || node.type === "imageReference";
    if (picture(only)) return { image: only, link: null };
    if ((only.type === "link" || only.type === "linkReference") && only.children.length === 1 && picture(only.children[0])) return { image: only.children[0], link: only };
    return null;
  };
  // An embed of a picture alone in its paragraph (Obsidian's ![[图.png]], with the dialect's wikilinks): { target, alt, size }
  // (embedLook: `![[图.png|alt|200]]`).
  const embedOf = (paragraph) => {
    const [only] = paragraph.children;
    if (!wikilinks || paragraph.children.length !== 1 || only.type !== "text" || !only.position) return null;
    const found = /^!\[\[([^[\]\n]+?)\]\]$/.exec(only.value);
    if (!found || md.slice(only.position.start.offset, only.position.end.offset) !== only.value) return null;
    const { target } = wikiParts(found[1]);
    return PICTURE_FILE.test(target) ? { target, ...embedLook(found[1], target) } : null;
  };
  // The embeds' sides (S8: Obsidian has no words for one; Gallery's note says it, table-looks.mjs readPictureSides): each picture
  // block of an embed in the page's order (`embeds`, 1 the first), by its place and its target as written; how many embeds have
  // each target (a line whose place moved: sideFor), counted at the first that asks.
  let embeds = 0;
  let embedTargets = null;
  const targetsCounted = () => {
    if (embedTargets) return embedTargets;
    embedTargets = new Map();
    const walk = (node) => {
      if (node.type === "paragraph") {
        const found = embedOf(node);
        if (found && safeSrc(found.target)) embedTargets.set(found.target, (embedTargets.get(found.target) ?? 0) + 1);
        return;
      }
      for (const child of node.children ?? []) walk(child);
    };
    walk(tree);
    return embedTargets;
  };
  // The pictures' crops (052-md-image: the note's, table-looks.mjs readPictureCrops): each picture block in the page's order
  // (`images`, 1 the first: an embed, a Markdown picture, one written as HTML), by its place and its address as written; how
  // many picture blocks have each address (a line whose place moved: cropFor), counted at the first that asks. A crop the note
  // gives one is said on its <img> as the page's cropped picture says it (data-original, data-crop: 裁剪图片 starts from it).
  let imagesCounted = null;
  const sourcesCounted = () => {
    if (imagesCounted) return imagesCounted;
    imagesCounted = new Map();
    const count = (src) => {
      if (typeof src === "string" && safeSrc(src)) imagesCounted.set(src, (imagesCounted.get(src) ?? 0) + 1);
    };
    const walk = (node) => {
      if (node.type === "paragraph") {
        const found = embedOf(node);
        if (found) count(found.target);
        else {
          const shown = pictureOf(node);
          if (shown) count(addressOf(shown.image));
        }
        return;
      }
      if (node.type === "html") {
        count(htmlPicture(node.value)?.src);
        return;
      }
      for (const child of node.children ?? []) walk(child);
    };
    walk(tree);
    return imagesCounted;
  };
  function cropped(img, src) {
    images.push({ src });
    if (img === null || !pictureCrops) return img;
    const kept = cropFor(pictureCrops, images.length, src, sourcesCounted().get(src) ?? 0);
    if (!kept || !safeSrc(kept.original)) return img;
    return `${img.slice(0, -1)} data-original="${escapeAttribute(kept.original)}" data-crop="${kept.crop}">`;
  }
  // A file, a bookmark or an embed (052-md-links, cards.mjs): a paragraph of an inline link and `<!-- gallery:file -->` (bookmark,
  // embed) touching its end, nothing else; the card the components write of it, its address one the block takes (an embed's
  // the embed block's sandbox with it), or null for none (the paragraph stays one: its link, its comment a hidden atom).
  const cardOf = (paragraph) => {
    const kids = paragraph.children;
    if (kids.length !== 2) return null;
    const [link, note] = kids;
    if (link.type !== "link" || note.type !== "html" || !link.position || !note.position || link.position.end.offset !== note.position.start.offset) return null;
    const kind = cardNote(note.value);
    const words = textOf(link).replace(/\s+/g, " ").trim();
    if (kind === "file") return fileTakes(link.url, words) ? { kind, href: link.url, name: words } : null;
    if (kind === "bookmark") {
      const description = link.title === null || link.title === undefined ? null : link.title.replace(/\s+/g, " ").trim();
      return bookmarkTakes(link.url, words, description || null) ? { kind, href: link.url, title: words, description: description || null } : null;
    }
    if (kind === "embed") return embedTakes(link.url) ? { kind, src: link.url } : null;
    return null;
  };
  // Whether a paragraph's picture (pictureOf's) is drawn as a picture block: its address one the page shows, a link's too.
  const shownPicture = (pictured, src, href) => Boolean(pictured && src !== undefined && safeSrc(src) && (!pictured.link || (href !== undefined && safeAddress(href))));
  // Whether a paragraph is drawn as words (a p): none of a card, an embed or a picture (paragraph() below).
  const wordsAlone = (node) => {
    if (cardOf(node)) return false;
    const embedded = embedOf(node);
    if (embedded && safeSrc(embedded.target)) return false;
    const pictured = pictureOf(node);
    return !shownPicture(pictured, pictured && addressOf(pictured.image), pictured?.link && addressOf(pictured.link));
  };
  const paragraph = (node, containers) => {
    const card = cardOf(node);
    if (card) {
      stats.atoms.card = (stats.atoms.card ?? 0) + 1;
      const opened = unit("figure", "", node, containers);
      // (The unit's start tag the figure's, its class first: cardMarkup writes the figure.)
      emit(cardMarkup(card, opened.replace(/^<figure/, "")));
      return;
    }
    const embedded = embedOf(node);
    if (embedded && safeSrc(embedded.target)) {
      embeds++;
      const side = pictureSides ? sideFor(pictureSides, embeds, embedded.target, targetsCounted().get(embedded.target) ?? 0) : null;
      const sized = sizeStyle(embedded.size);
      emit(`${unit("figure", ` class="doc-image${side ? ` doc-image--${side}` : ""}"${sized ? ` style="${sized}"` : ""}`, node, containers)}>${cropped(picture(embedded.target, embedded.alt, true), embedded.target)}<figcaption></figcaption></figure>`);
      return;
    }
    const pictured = pictureOf(node);
    const src = pictured && addressOf(pictured.image);
    const href = pictured?.link && addressOf(pictured.link);
    if (shownPicture(pictured, src, href)) {
      const look = pictureLook(pictured.image);
      const img = cropped(picture(src, look.alt, false, titleOf(pictured.image)), src);
      const linkTitle = pictured.link ? titleOf(pictured.link) : null;
      const sized = sizeStyle(look.size);
      emit(`${unit("figure", ` class="doc-image"${sized ? ` style="${sized}"` : ""}`, node, containers)}>${href !== undefined && pictured.link ? `<a href="${escapeAttribute(href)}"${linkTitle !== null ? ` title="${escapeAttribute(linkTitle)}"` : ""}>${img}</a>` : img}<figcaption></figcaption></figure>`);
      return;
    }
    const ordinal = units.length;
    emit(`${unit("p", runLook ? ` class="${runLook}"` : "", node, containers)}>`);
    startBlock("text", ordinal, node);
    inline(node.children, { containers, table: false, style: "" });
    endBlock();
    emit("</p>");
  };
  const headingUnits = new Map(); // an mdast heading -> its unit's ordinal
  const heading = (node, containers) => {
    const ordinal = units.length;
    headingUnits.set(node, ordinal);
    emit(`${unit(`h${node.depth}`, runLook ? ` class="${runLook}"` : "", node, containers)}>`);
    startBlock("text", ordinal, node);
    inline(node.children, { containers, table: false, style: "" });
    endBlock();
    emit(`</h${node.depth}>`);
  };
  // A list item's content indentation: where its content starts past its marker (render's containers, align.mjs skipPrefix).
  const itemIndent = (item, containers) => {
    const start = item.position.start.offset;
    const line = lineStart(md, start);
    const marker = /^(?:[-+*]|\d{1,9}[.)])/.exec(md.slice(start, start + 11))?.[0] ?? "-";
    let spaces = 0;
    while (md[start + marker.length + spaces] === " ") spaces++;
    const blank = /^[ \t]*(?:\r\n|\n|\r|$)/.test(md.slice(start + marker.length, start + marker.length + 6));
    if (spaces < 1 || spaces > 4 || blank) spaces = 1;
    // The item's own offset from where its line's content starts (the containers around it take their prefixes first).
    const outer = skipPrefix(md, line, containers);
    return Math.max(0, start - outer) + marker.length + spaces;
  };
  // A task (GFM's `- [ ]`, `- [x]`) is an item of its own (li[data-md-task], data-checked ticked:
  // shared/components/markdown.mjs TASK), wherever it stands: a task is the item's, not its list's, in GFM, and the mark
  // goes where the item goes (a task moved into a list of plain items is a task there, as the file reads back). A bullet
  // list of tasks alone is also the editor's to-do list (ul.doc-todo); a task among plain items, or in a numbered list,
  // has its box drawn where its marker would be, as a to-do's (the kit's todo.css), ticked by a click as a to-do is. Its
  // box is no words of its item's: its words start past it, as a to-do's do. A vault's task of a status of Obsidian's (`- [/] x`,
  // `[?]`, `[-]`, `[>]`: the parse's, obsidian-tasks.mjs) is a done one as `[x]` is, drawn so (the alignment's F5; its box Gallery's,
  // F7); its character on the item (data-md-task-char: a click on its box takes it off with the tick, the click's undo puts both
  // back, list/page.mjs) and on its unit (`box`, which put.mjs reads the file's box by: source.mjs itemMarker): kept while it
  // stays ticked, a click writing ` ` in its place, one character, as Obsidian's does (F6), its undo the character again.
  const statusOf = (item) => {
    if (item.checked !== true) return null;
    const start = item.position.start.offset;
    const marker = /^(?:[-+*]|\d{1,9}[.)])/.exec(md.slice(start, start + 11))?.[0];
    if (!marker) return null;
    let at = start + marker.length;
    while (md[at] === " " || md[at] === "\t") at++;
    return customBox(md, at);
  };
  const list = (node, containers) => {
    const tasks = node.children.map((item) => item.checked);
    const todo = !node.ordered && tasks.length > 0 && tasks.every((checked) => checked === true || checked === false);
    const attributes = node.ordered ? (node.start !== null && node.start !== undefined && node.start !== 1 ? ` start="${node.start}"` : "") : todo ? ' class="doc-todo"' : "";
    const listOrdinal = units.length;
    emit(`${unit(node.ordered ? "ol" : "ul", attributes, node, containers)}>`);
    parents.push(listOrdinal);
    for (const item of node.children) {
      emit("\n");
      const indent = itemIndent(item, containers);
      const inside = [...containers, { type: "listItem", indent }];
      const ordinal = units.length;
      const task = item.checked === true || item.checked === false;
      const status = task ? statusOf(item) : null;
      emit(`${unit("li", `${task ? ` ${TASK}` : ""}${task && item.checked ? " data-checked" : ""}${status !== null ? ` ${TASK_STATUS}="${escapeAttribute(status)}"` : ""}`, item, containers)}>`);
      units[ordinal].indent = indent;
      units[ordinal].inside = inside;
      if (status !== null) units[ordinal].box = status;
      parents.push(ordinal);
      const [first, ...rest] = item.children;
      const text = first?.type === "paragraph" && !first.box ? first : null;
      startBlock("text", ordinal, text);
      if (text) inline(text.children, { containers: inside, table: false, style: "" });
      const blanks = text && rest.length > 0 ? /[ \t\r\n\f]*$/.exec(out.at(-1))[0].length : 0;
      if (blanks > 0) for (const list of [block.from, block.to, block.node, block.within]) list.length -= blanks; // (`甲 &#x20;` over a block: the page's words end before the blanks, blocks.mjs)
      endBlock();
      blocks.at(-1).end -= blanks;
      for (const child of wrapped(md, text ? rest : item.children)) flow(child, inside);
      parents.pop();
      emit("</li>");
    }
    parents.pop();
    emit(node.ordered ? "\n</ol>" : "\n</ul>");
  };
  // A code block: its fence's info string read as Gallery reads it (src/shared/code-fence.mjs, 0.5.2's notes 6.4): its language
  // the first word (none where that word is an attribute: ``` title="notes.txt"), its title title="…" or [a.js] (its words mapped
  // to the characters between its quotes or brackets, edited there), hidden by showtitle=false and by a fence of no title (doc-code--notitle: drawn
  // as a block of no title from the first paint, the kit's code.css, never a title row drawn and then hidden), its long lines
  // scrolled by wrap=false (doc-code--nowrap). Its title (.doc-code-title, empty where it has none) is always there, as a Gallery
  // document's: 显示标题 switches a class, one undo step, and put.mjs writes the info string's attributes.
  const code = (node, containers) => {
    const start = node.position.start.offset;
    let fence = start;
    while (md[fence] === " ") fence++;
    const fenced = md[fence] === "`" || md[fence] === "~";
    const opening = fenced ? openingFence(md, start) : null;
    const info = readFenceInfo(opening?.info ?? "");
    // (The parser's word, its escapes and references read, but for what is written right against the language: `js{1,3}` is js.)
    const language = info.language && node.lang ? (node.lang.startsWith(info.language) ? info.language : node.lang) : "";
    const lang = language ? ` data-language="${escapeAttribute(language)}"` : "";
    const shown = info.title !== null && info.showTitle;
    const looks = `${shown ? "" : " doc-code--notitle"}${info.wrap ? "" : " doc-code--nowrap"}`;
    const ordinal = units.length;
    emit(`${unit("div", ` class="doc-code${looks}"${lang}`, node, containers)}><div class="doc-code-title">`);
    const title = info.title ?? "";
    const titleAt = opening && info.ranges.title ? opening.infoStart + info.ranges.title.value[0] : (opening ? opening.infoEnd : start);
    startBlock("codeTitle", ordinal, { position: { start: { offset: titleAt }, end: { offset: titleAt + title.length } } });
    if (title) {
      emit(escapeText(title));
      const from = Array.from({ length: title.length }, (_, index) => titleAt + index); // a character of the view one of the source
      chars(title, { from, to: from.map((at) => at + 1) }, "codeTitle", titleAt);
    }
    endBlock();
    emit("</div><pre><code>");
    startBlock("code", ordinal, node);
    const value = lines(node.value);
    emit(escapeText(value));
    chars(value, alignCodeBlock(md, fence, node.position.end.offset, value, { fenced, containers }), "code", fence);
    endBlock();
    emit("</code></pre></div>");
  };
  const formula = (node, containers) => {
    const start = node.position.start.offset;
    let fence = start;
    while (md[fence] === " ") fence++;
    const ordinal = units.length;
    emit(`${unit("div", ' class="doc-math-block"', node, containers)}>`);
    startBlock("tex", ordinal, node);
    // Its TeX between \[ \] (the editor's form, components/math/ texText: a \] in it an entity).
    emit("\\[");
    chars("\\[", null);
    const value = lines(node.value);
    emit(escapeText(value).replaceAll("\\]", "\\&#93;"));
    chars(value, alignCodeBlock(md, fence, node.position.end.offset, value, { fenced: true, containers, from: formulaForm(md, fence, node.position.end.offset).from }), "math", fence);
    emit("\\]");
    chars("\\]", null);
    endBlock();
    emit("</div>");
  };
  // ---------- a cell's lists and pictures (052-md-table-cells) ----------
  // A list in a table's cell (单元格里的列表, the page's: editor/page/table/lists.mjs) as GitHub and Obsidian draw one there: the
  // file's inline HTML <ul> (<ol>), its items <li>…</li> of inline words, blank between them, closed by its </ul>, no attribute
  // on any of its tags, no list in an item, at the cell's top level (in no element of the file's that opens before it and closes
  // after it): the cell's list, its items' words the cell's words (a format, a link, a line break, a picture, an atom of the
  // file's among them), edited where they stand (words.mjs: a word changed in an item is written in its text alone, as any
  // other words are, 4.3 of the plan). Each of its tags an item of the block's (`cell-list`, atomAt): its source the tag and
  // the blanks beside it (an item's words start past the blanks after its <li> and end before those before its </li>, written
  // in its tags' sources), written back as it was where it stays (words.mjs), a new one as the page writes it. Any other shape
  // (an attribute, a nested list, words between items, a list in a format, one left open) is the file's own HTML, an atom of
  // its safe preview as before.
  const LIST_OPEN = /^<(ul|ol)\s*>$/i;
  const ITEM_OPEN = /^<li\s*>$/i;
  const LIST_TAGS = new Set(["ul", "ol", "li"]);
  const blankText = (node) => node?.type === "text" && !node.value.trim();
  const tagOf = (node) => (node?.type === "html" ? openingTag(node.value) ?? closingName(node.value) : null);
  // The list that starts at children[index] ({ tag, open: [start, end], items: [{ open, nodes, close }], close: [start, end],
  // end: the index of its </ul> }), or null. `enclosed[i]`: children[i] stands in an element of the file's that opens before it.
  const cellList = (children, closes, enclosed, index) => {
    const node = children[index];
    const found = node.type === "html" && node.position ? LIST_OPEN.exec(node.value) : null;
    if (!found || enclosed[index]) return null;
    const tag = found[1].toLowerCase();
    const end = closes[index];
    if (end <= index || !children[end].position || closingName(children[end].value) !== tag || !/^<\/(?:ul|ol)\s*>$/i.test(children[end].value)) return null;
    const items = [];
    for (let at = index + 1; at < end;) {
      if (blankText(children[at])) {
        at++;
        continue;
      }
      const li = children[at];
      const close = closes[at];
      if (li.type !== "html" || !li.position || !ITEM_OPEN.test(li.value) || close <= at || close >= end || !/^<\/li\s*>$/i.test(children[close].value)) return null;
      const nodes = children.slice(at + 1, close);
      // (No list's tag in an item, nothing of it unplaced, no element of the file's in it that closes past its </li>.)
      for (let inner = at + 1; inner < close; inner++) {
        if (!children[inner].position || LIST_TAGS.has(tagOf(children[inner])) || closes[inner] >= close) return null;
      }
      items.push({ open: li, nodes, close: children[close] });
      at = close + 1;
    }
    return items.length ? { tag, open: node, items, close: children[end], end } : null;
  };
  // A text node's words with the blanks at its start (`side` -1) or its end (1) taken off where the file writes them as such
  // (no character reference): { node (a copy of it, or itself), cut (how many) }.
  const trimmed = (node, side) => {
    if (node?.type !== "text" || !node.position) return { node, cut: 0 };
    const value = node.value;
    const blank = side < 0 ? /^[ \t]+/.exec(value)?.[0] ?? "" : /[ \t]+$/.exec(value)?.[0] ?? "";
    const [start, end] = [node.position.start.offset, node.position.end.offset];
    const written = side < 0 ? md.slice(start, start + blank.length) : md.slice(end - blank.length, end);
    if (!blank || written !== blank) return { node, cut: 0 };
    const position = side < 0 ? { start: { offset: start + blank.length }, end: { offset: end } } : { start: { offset: start }, end: { offset: end - blank.length } };
    const kept = side < 0 ? value.slice(blank.length) : value.slice(0, value.length - blank.length);
    return { node: kept ? { ...node, value: kept, position } : null, cut: blank.length };
  };
  // A cell's words: its lists (cellList) where they stand, the rest as inline() reads it.
  const cellWords = (children, context) => {
    const run = runOf(children);
    let lists = null;
    for (let index = 0; index < children.length; index++) {
      if (children[index].type !== "html" || !LIST_OPEN.test(children[index].value)) continue;
      if (!lists) {
        // What an element of the file's opens around: a count of the pairs open at each node.
        const depth = new Int32Array(children.length + 1);
        run.closes.forEach((close, open) => {
          if (close > open) {
            depth[open + 1]++;
            depth[close]--;
          }
        });
        for (let at = 1; at <= children.length; at++) depth[at] += depth[at - 1];
        lists = { enclosed: depth };
      }
      const list = cellList(children, run.closes, lists.enclosed, index);
      if (!list) continue;
      (lists.found ??= []).push(list);
      index = list.end;
    }
    if (!lists?.found) return inlineRun(run, 0, children.length, context);
    let from = 0;
    for (const list of lists.found) {
      const at = children.indexOf(list.open, from);
      inlineRun(run, from, at, context);
      cellListOut(list, context);
      from = list.end + 1;
    }
    inlineRun(run, from, children.length, context);
  };
  const cellListOut = (list, context) => {
    const { style } = context;
    const startOf = (node) => node.position.start.offset;
    const endOf = (node) => node.position.end.offset;
    mark(startOf(list.open), style);
    emit(`<${list.tag}>`);
    item("cell-list", [startOf(list.open), startOf(list.items[0].open)]);
    list.items.forEach((each, index) => {
      const next = list.items[index + 1]?.open ?? list.close;
      const nodes = [...each.nodes];
      const head = trimmed(nodes[0], -1);
      if (head.cut) nodes.splice(0, 1, ...(head.node ? [head.node] : []));
      const tail = trimmed(nodes.at(-1), 1);
      if (tail.cut) nodes.splice(nodes.length - 1, 1, ...(tail.node ? [tail.node] : []));
      const wordsStart = nodes.length ? startOf(nodes[0]) : endOf(each.open) + head.cut;
      const wordsEnd = nodes.length ? endOf(nodes.at(-1)) : wordsStart;
      emit("<li>");
      item("cell-list", [startOf(each.open), wordsStart]);
      inline(nodes, context);
      emit("</li>");
      item("cell-list", [wordsEnd, startOf(next)]);
    });
    emit(`</${list.tag}>`);
    item("cell-list", [startOf(list.close), endOf(list.close)]);
    mark(endOf(list.close), style);
  };
  // A picture in a table's cell (单元格里的图片, the page's: editor/page/table/pictures.mjs) as GitHub and Obsidian draw one there:
  // `![alt](src)` (an inline picture of no title; in a vault one of a width alone after its `|`, `![alt\|200](src)`, Obsidian's
  // size) or an <img> of its src, alt and width (1 to 9999) alone, in no link, its src a picture a Markdown document's cell may
  // name (shared/document-refs.mjs MARKDOWN_REFS: a path from the .md's folder; a web address stays an atom, as before): the
  // cell's picture, <img src alt [width]> as the page writes one, an item of the block's (`cell-picture`, atomAt) its source,
  // written back as it was where it stays (words.mjs). Null for any other (an atom, as before).
  const CELL_WIDTH = /^[1-9]\d{0,3}$/;
  const cellPictureOf = (node, context) => {
    if (!context.table || context.inLink || !node.position) return null;
    let src = null;
    let alt = "";
    let width = null;
    if (node.type === "image") {
      if (node.title !== null && node.title !== undefined) return null;
      const look = pictureLook(node);
      if (look.size && (look.size.height || !CELL_WIDTH.test(String(look.size.width)))) return null;
      if (callouts && String(node.alt ?? "").split("|").length > 2) return null;
      [src, alt, width] = [node.url, look.alt ?? "", look.size ? String(look.size.width) : null];
    } else if (node.type === "html" && voidTag(node.value) === "img") {
      const attrs = imgAttributes(node.value);
      if (!attrs || attrs.some((entry) => !["src", "alt", "width"].includes(entry.name)) || new Set(attrs.map((entry) => entry.name)).size !== attrs.length) return null;
      const value = (name) => attrs.find((entry) => entry.name === name)?.value;
      [src, alt, width] = [value("src") ?? null, value("alt") ?? "", value("width") ?? null];
      if (width !== null && !CELL_WIDTH.test(width)) return null;
    } else return null;
    if (typeof src !== "string" || !safeSrc(src) || !MARKDOWN_REFS.cellPicture(src)) return null;
    return `<img src="${escapeAttribute(src)}" alt="${escapeAttribute(alt)}"${width !== null ? ` width="${width}"` : ""}>`;
  };
  const table = (node, containers) => {
    const columns = node.align?.length ?? node.children[0]?.children.length ?? 0;
    const align = (index) => (node.align?.[index] ? `doc-align-${node.align[index]}` : null);
    const ordinal = units.length;
    // Its looks: the note's line of its place, while its header row is the one it names; else the one line naming its
    // header row where no other table has it (a table added or taken out before it elsewhere: table-looks.mjs looksFor).
    const head = headOf(md, node.children[0], columns);
    tables.push({ head });
    const own = looksFor(looks, tables.length, head, alike?.get(JSON.stringify(head)) ?? 0);
    // Its merged cells and its header row as the note says them (table-looks.mjs tableLayout): a slot a merged cell covers
    // no cell of the view's (an empty cell of the file's), its first row a body row where the header row is off.
    const layout = tableLayout(own, node.children.length, columns, (r, index) => (node.children[r]?.children[index]?.children?.length ?? 0) > 0, align);
    emit(`${unit("div", frameAttributes(own), node, containers)}><table class="doc-table">${layout.headerRow ? "<thead>" : "<tbody>"}<tr>`);
    const cell = (r, row, index) => {
      const at = row?.children[index];
      const shown = layout.cell(r, index);
      if (!shown) return;
      const { tag, attributes } = shown;
      emit(`<${tag}${attributes}>`);
      if (at) {
        startBlock("text", ordinal, at);
        block.cell = true;
        cellWords(at.children, { containers, table: true, style: "" });
        endBlock();
      }
      emit(`</${tag}>`);
    };
    const [first, ...rows] = node.children;
    for (let index = 0; index < columns; index++) cell(0, first, index);
    emit(layout.headerRow ? "</tr></thead><tbody>" : "</tr>");
    rows.forEach((row, r) => {
      emit("<tr>");
      for (let index = 0; index < columns; index++) cell(r + 1, row, index);
      emit("</tr>");
    });
    emit("</tbody></table></div>");
  };
  // A paragraph's first line apart from the rest (a quote's `[!TYPE]` line): { head (the nodes on its first line, the
  // first text node cut at its line ending), tail (the nodes after it), tailStart (where the words of its second line
  // start, past its prefix), stop (the first line's end, before its ending) }, or null when a node runs across the line
  // ending (an emphasis over two lines, say).
  const firstLine = (paragraph) => {
    const start = paragraph.position.start.offset;
    let stop = start;
    while (stop < md.length && md[stop] !== "\n" && md[stop] !== "\r") stop++;
    const head = [];
    const kids = paragraph.children;
    for (let index = 0; index < kids.length; index++) {
      const node = kids[index];
      if (!node.position) return null;
      const [from, to] = [node.position.start.offset, node.position.end.offset];
      if (to <= stop) {
        head.push(node);
        continue;
      }
      if (from > stop || (from === stop && node.type !== "text")) return { head, tail: kids.slice(index), tailStart: from, stop };
      if (node.type === "break") {
        const tail = kids.slice(index + 1);
        return { head, tail, tailStart: tail[0]?.position?.start.offset ?? null, stop };
      }
      if (node.type !== "text") return null;
      const value = lines(node.value);
      const cut = value.indexOf("\n");
      const aligned = cut < 0 ? null : alignText(md, from, to, value);
      if (!aligned) return null;
      head.push({ type: "text", value: value.slice(0, cut), position: { start: { offset: from }, end: { offset: aligned.from[cut] } } });
      const rest = value.slice(cut + 1);
      const tail = [...(rest ? [{ type: "text", value: rest, position: { start: { offset: aligned.to[cut] }, end: { offset: to } } }] : []), ...kids.slice(index + 1)];
      // (Where the first line's text ends at its line's end, the rest starts at the next node: past the next line's `>`,
      // as any block's start in a quote is. A picture or a format first under `[!NOTE]` was written over its `>`.)
      return { head, tail, tailStart: rest ? aligned.to[cut] : tail[0]?.position?.start.offset ?? aligned.to[cut], stop };
    }
    return { head, tail: [], tailStart: null, stop };
  };
  // What a quote's first line makes of it (2.4.1 of the plan): GitHub's alert (`[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`,
  // `[!WARNING]`, `[!CAUTION]`, any case, alone on the first line of a quote) and `[!callout]` (with nothing after it too, words
  // after it its first block's: 0.5.2's notes 6.2, as `[!highlight]` is read), Gallery's callout (提示块) of that type or of none
  // (kind "alert", type null for none); any other type's name, or one of these with a title or a fold sign (`[!info]`,
  // `[!WARNING] 标题`, `[!tip]-`, `[!注意]`: md-forms, 0.5.5, what Agents write that GitHub shows as words), a callout with a title
  // (kind "callout"), read as Obsidian reads one: its type, `+` or `-` after it to fold, its title the rest of the line. Each at
  // any depth, in a list or another quote too, where GitHub reads none. In an Obsidian vault (the dialect's `obsidian`) every
  // one of them is Obsidian's callout. Returns { kind
  // ("alert" | "callout" | "highlight"), type (lower case), written (the type's word as the file writes it), typeAt ([start, end) of
  // that word), meta (a callout's metadata after a `|`, as written, or null), fold, marker ([start, end) of `[!TYPE]`
  // and its fold sign), title ({ nodes, start, end }: a callout's), first (the rest of the first paragraph as a paragraph
  // of its own, or null), rest (the quote's other blocks), wordsAt (where the words on the mark's line start, a
  // highlight block's and a callout of no type's: null for none) }, or null: a plain quote.
  // A callout's first line is no line of its blocks (Obsidian 1.14.4): a `---` or `===` right under it, which Markdown
  // reads as the underline of a heading of that line (`> [!note] T` / `> ---`, a setext heading in the quote), is the
  // first line of its blocks, read as the first line of a document is: `---` a rule, a lone `-` an empty item of a list,
  // any other underline (`===`, `--`) a paragraph of its marks, the lines of a paragraph right under it (no blank line
  // between: Markdown's paragraph after the heading) its next lines, as Obsidian reads `===` / `more` (one paragraph);
  // and the lines between (a heading of more than the head's line) a heading of the same level, of those lines
  // (`swapped`: the heading the outline counts in its place, or null for none).
  const swapped = new Map();
  // The blocks after a mark's line that Markdown reads as a heading's words (`first`, the setext heading; `opening`, its other lines
  // as a paragraph, or null; `rest`, the quote's other blocks), as above: { opening, rest }.
  const underlined = (first, opening, rest, containers) => {
    if (opening) opening = { type: "heading", depth: first.depth, children: opening.children, position: opening.position };
    else {
      // The underline: its line's content past the quote's marks and the spaces and tabs before it (Markdown's
      // indentation of it: `>\t---` too), to the heading's end.
      let from = skipPrefix(md, lineStart(md, first.position.end.offset), [...containers, { type: "blockquote" }]);
      const to = first.position.end.offset;
      from += /^[ \t]*/.exec(md.slice(from, to))[0].length;
      const marks = md.slice(from, to);
      const shown = marks.trimEnd();
      const position = { start: { offset: from }, end: { offset: to } };
      const words = { start: { offset: from }, end: { offset: from + shown.length } };
      const next = rest[0];
      if (/^-{3,}$/.test(shown)) opening = { type: "thematicBreak", position };
      else if (shown === "-") {
        const item = { start: { offset: from }, end: { offset: from + 1 } };
        opening = { type: "list", ordered: false, start: null, spread: false, children: [{ type: "listItem", spread: false, checked: null, children: [], position: item }], position: item };
      } else if (next?.type === "paragraph" && next.position && /^[ \t]*(?:\r\n|\n|\r)[^\r\n]*$/.test(md.slice(to, next.position.start.offset))) {
        // The paragraph on the next line: one of the marks' line and its lines (the line ending between a soft break).
        const [lead, ...tail] = next.children;
        const joined = lead?.type === "text" && lead.position?.start.offset === next.position.start.offset
          ? [{ type: "text", value: `${shown}\n${lead.value}`, position: { start: { offset: from }, end: lead.position.end } }, ...tail]
          : [{ type: "text", value: `${shown}\n`, position: { start: { offset: from }, end: next.position.start } }, ...next.children];
        opening = { type: "paragraph", children: joined, position: { start: { offset: from }, end: next.position.end } };
        rest = rest.slice(1);
      } else opening = { type: "paragraph", children: [{ type: "text", value: shown, position: words }], position: words };
    }
    swapped.set(first, opening.type === "heading" ? opening : null);
    return { opening, rest };
  };
  const quoteHead = (node, containers) => {
    const [first, ...rest] = node.children;
    if (!first?.position) return null;
    const start = first.position.start.offset;
    const setext = first.type === "heading" && md.startsWith("[!", start);
    if (first.type !== "paragraph" && !setext) return null;
    const split = firstLine(first);
    if (!split || split.head[0]?.type !== "text" || split.head[0].position.start.offset !== start) return null;
    const line = md.slice(start, split.stop);
    const tailParagraph = () => (split.tail.length && split.tailStart !== null ? { type: "paragraph", children: split.tail, position: { start: { offset: split.tailStart }, end: first.position.end } } : null);
    // A callout with a title (`found`: CALLOUT_LINE's or TITLED_LINE's of the line).
    const titled = (found) => {
      if (!found || !lines(split.head[0].value).startsWith(found[0])) return null;
      let at = found[0].length;
      while (line[at] === " " || line[at] === "\t") at++;
      const own = lines(split.head[0].value).slice(at);
      const nodes = [...(own ? [{ type: "text", value: own, position: { start: { offset: start + at }, end: split.head[0].position.end } }] : []), ...split.head.slice(1)];
      const end = nodes.length ? nodes.at(-1).position.end.offset : start + found[0].length;
      const { type, word, typeAt, meta } = calloutType(found[1], start + 2);
      const held = setext ? underlined(first, tailParagraph(), rest, containers) : { opening: tailParagraph(), rest };
      return { kind: "callout", type, written: word, typeAt, meta, fold: found[2], marker: [start, start + found[0].length], title: { nodes, start: nodes.length ? start + at : end, end }, first: held.opening, rest: held.rest };
    };
    if (callouts) return titled(CALLOUT_LINE.exec(line));
    // A highlight block (md-highlight): `[!highlight]`, `|color` in its brackets, its emoji after them (one: oneEmoji), on the first
    // line of a quote at any depth, with nothing after it too (an empty one). Words after them on that line (`> [!highlight] 💡
    // 一行写完`, the one-line form an Obsidian callout's title is written in) begin its first block: the quote's first paragraph
    // from there (`onMark`, the unit put.mjs writes so: its words where they are, a block put before it or it turned another
    // kind on a line of its own). `[!highlight]x` is a plain quote, one with a fold sign a callout with a title (below).
    const lit = readHighlightLine(line, oneEmoji);
    if (lit) {
      if (setext) return null;
      const at = (range) => (range ? [start + range[0], start + range[1]] : null);
      const own = lines(split.head[0].value);
      let opening;
      if (lit.wordsAt === null) {
        if (split.head.length !== 1 || own.trimEnd() !== line.trimEnd()) return null;
        opening = tailParagraph();
      } else {
        // The paragraph's first text node holds the line's mark as written (no escape, no entity in it), the words after it its own.
        const text = first.children[0];
        if (own.length < lit.wordsAt || !lines(text.value).startsWith(line.slice(0, lit.wordsAt))) return null;
        const words = text.value.slice(lit.wordsAt);
        const from = start + lit.wordsAt;
        opening = { type: "paragraph", children: [...(words ? [{ type: "text", value: words, position: { start: { offset: from }, end: text.position.end } }] : []), ...first.children.slice(1)], position: { start: { offset: from }, end: first.position.end }, onMark: true };
      }
      return { kind: "highlight", type: "highlight", written: lit.word, typeAt: at(lit.typeAt), meta: lit.meta, metaAt: at(lit.metaAt), color: lit.color, icon: lit.icon, iconAt: at(lit.iconAt), wordsAt: lit.wordsAt === null ? null : start + lit.wordsAt, fold: "", marker: [start, start + lit.close], title: null, first: opening, rest };
    }
    // Gallery's callout of no type (0.5.2's notes 6.2): `[!callout]` on the first line of a quote at any depth, with nothing
    // after it too, words after it on that line its first block's (`onMark`, as a highlight block's).
    const boxed = readCalloutLine(line);
    if (boxed) {
      if (setext) return null;
      const own = lines(split.head[0].value);
      let opening;
      if (boxed.wordsAt === null) {
        if (split.head.length !== 1 || own.trimEnd() !== line.trimEnd()) return null;
        opening = tailParagraph();
      } else {
        const text = first.children[0];
        if (own.length < boxed.wordsAt || !lines(text.value).startsWith(line.slice(0, boxed.wordsAt))) return null;
        const words = text.value.slice(boxed.wordsAt);
        const from = start + boxed.wordsAt;
        opening = { type: "paragraph", children: [...(words ? [{ type: "text", value: words, position: { start: { offset: from }, end: text.position.end } }] : []), ...first.children.slice(1)], position: { start: { offset: from }, end: first.position.end }, onMark: true };
      }
      return { kind: "alert", type: null, written: boxed.word, typeAt: [start + boxed.typeAt[0], start + boxed.typeAt[1]], meta: null, fold: "", marker: [start, start + boxed.close], title: null, first: opening, rest, wordsAt: boxed.wordsAt === null ? null : start + boxed.wordsAt };
    }
    const found = ALERT_LINE.exec(line);
    if (before && (!found || containers.length)) return null; // (unitsBefore)
    if (!found) return titled(TITLED_LINE.exec(line));
    if (split.head.length !== 1 || lines(split.head[0].value).trimEnd() !== line.trimEnd()) return null;
    // Nothing after it: an empty callout of that type (0.5.2: github.com shows such a quote its words; Gallery reads it as the
    // callout it was, one emptied on the page written so and read back, as `[!callout]` and `[!highlight]` alone are).
    const held = setext ? underlined(first, tailParagraph(), rest, containers) : { opening: tailParagraph(), rest };
    return { kind: "alert", type: found[1].toLowerCase(), written: found[1], typeAt: [start + 2, start + 2 + found[1].length], meta: null, fold: "", marker: [start, start + line.trimEnd().length], title: null, first: held.opening, rest: held.rest, wordsAt: null };
  };
  // A quote: a box of blocks (any the page holds: paragraphs, lists, code, headings, formulas, tables, rules, quotes),
  // each line of it under the quote's `>` (written back with the mark the file uses: "> " or ">"). A GitHub alert and
  // `[!callout]` are Gallery's callout (提示块, 0.5.2): div.doc-callout, of the alert's type (data-callout: the kit draws its
  // line, icon and name as github.com does) or of none (its fill and line), its blocks in it, its first line kept as
  // written (the unit's marker, written, typeAt; wordsAt where words follow `[!callout]` on it); an Obsidian callout is a quote too, marked with its type (data-md-callout, data-md-fold its
  // sign: folded by `-`, data-md-folded on it, open by `+`, none: it does not fold), its title row the first thing in
  // it (div.doc-md-callout-title, no block: its label's words the callout's own text, the page edits them as the
  // callout's title) and its blocks straight in it after that row, the kit drawing it as Obsidian does (its fold
  // button the kit's: runtime/callout.js). No disclosure's shell (feedback of 2026-12-17: "到底是折叠块还是引用块？").
  // A callout's title row up to its words, and the words (`title`: { nodes, start, end }) with what closes it.
  const titleRow = (type) => `<div class="${CALLOUT_ROW}"><span class="${CALLOUT_LABEL}" data-md-default="${escapeAttribute(calloutName(type))}">`;
  const calloutTitle = (ordinal, title, containers) => {
    startBlock("text", ordinal, { position: { start: { offset: title.start }, end: { offset: title.end } } });
    block.callout = true;
    inline(title.nodes, { containers, table: false, style: "" });
    endBlock();
    emit("</span></div>");
  };
  const quote = (node, containers) => {
    const start = node.position.start.offset;
    const inside = [...containers, { type: "blockquote", mark: md[start + 1] === " " ? "> " : ">" }];
    const head = quoteHead(node, containers);
    const ordinal = units.length;
    const kids = head ? [...(head.first ? [head.first] : []), ...head.rest] : node.children;
    if (head?.kind === "callout") {
      const fold = head.fold ? ` data-md-fold="${head.fold}"` : "";
      const meta = head.meta === null ? "" : ` ${CALLOUT_META}="${escapeAttribute(head.meta)}"`;
      emit(`${unit("blockquote", ` ${CALLOUT}="${escapeAttribute(head.type)}"${meta}${fold}${head.fold === "-" ? ` ${CALLOUT_FOLDED}` : ""}`, node, containers)}>${titleRow(head.type)}`);
      Object.assign(units[ordinal], { inside, marker: head.marker, written: head.written, typeAt: head.typeAt, meta: head.meta, title: [head.title.start, head.title.end], ...(callouts ? {} : { older: head.first ? 0 : 1 }) }); // (rereadIds)
      parents.push(ordinal);
      calloutTitle(ordinal, head.title, inside);
      for (const child of wrapped(md, kids)) {
        emit("\n");
        flow(child, inside);
      }
      parents.pop();
      emit("\n</blockquote>");
      return;
    }
    if (head?.kind === "highlight") {
      emit(`${unit("div", ` class="doc-panel${head.color ? ` doc-highlight-${head.color}` : ""}"`, node, containers)}>`);
      Object.assign(units[ordinal], { inside, marker: head.marker, written: head.written, typeAt: head.typeAt, meta: head.meta, metaAt: head.metaAt, highlight: { color: head.color, icon: head.icon, iconAt: head.iconAt, wordsAt: head.wordsAt } });
      parents.push(ordinal);
      if (head.icon !== null) {
        // Its emoji: a unit of its own (the editor's icon, div.doc-icon), its source the emoji on the first line.
        emit("\n");
        emit(`${unit("div", ' class="doc-icon"', { type: "icon", position: { start: { offset: head.iconAt[0] }, end: { offset: head.iconAt[1] } } }, inside)}>${escapeText(head.icon)}</div>`);
      }
      for (const child of wrapped(md, kids)) {
        emit("\n");
        flow(child, inside);
      }
      parents.pop();
      emit("\n</div>");
      return;
    }
    if (head?.kind === "alert") {
      emit(`${unit("div", ` class="doc-callout"${head.type ? ` ${CALLOUT_KIND}="${head.type}"` : ""}`, node, containers)}>`);
      Object.assign(units[ordinal], { inside, marker: head.marker, written: head.written, typeAt: head.typeAt, wordsAt: head.wordsAt });
      parents.push(ordinal);
      for (const child of wrapped(md, kids)) {
        emit("\n");
        flow(child, inside);
      }
      parents.pop();
      emit("\n</div>");
      return;
    }
    emit(`${unit("blockquote", "", node, containers)}>`);
    Object.assign(units[ordinal], { inside });
    parents.push(ordinal);
    for (const child of wrapped(md, kids)) {
      emit("\n");
      flow(child, inside);
    }
    parents.pop();
    emit("\n</blockquote>");
  };
  // A footnote's definition (`[^1]: 文字`, the user's 2026-12-06: every footnote's words edited where they show): a box
  // of blocks (div.doc-md-footnote, its identifier in data-md-footnote, which the page's script numbers), its first
  // block's first line the definition's own (after `[^label]: `, never edited), its blocks' other lines under its
  // 4-space indent, each block what it is (paragraphs, a list, code…). One of no words holds an empty paragraph mapped
  // to where its words would go (after the label and the spaces after it), the caret's place.
  const footnote = (node, containers) => {
    const ordinal = units.length;
    const inside = [...containers, { type: "listItem", indent: 4 }];
    emit(`${unit("div", ` class="doc-md-footnote" data-md-footnote="${escapeAttribute(node.identifier)}"`, node, containers)}>`);
    units[ordinal].inside = inside;
    parents.push(ordinal);
    const kids = node.children ?? [];
    if (kids.length === 0) {
      const start = node.position.start.offset;
      const head = /^\[\^[^\]\r\n]*\]:[ \t]*/.exec(md.slice(start, node.position.end.offset));
      const at = start + (head ? head[0].length : node.position.end.offset - start);
      emit("\n");
      paragraph({ type: "paragraph", children: [], position: { start: { offset: at }, end: { offset: at } } }, inside);
    }
    for (const child of wrapped(md, kids)) {
      emit("\n");
      flow(child, inside);
    }
    parents.pop();
    emit("\n</div>");
  };
  // A container of Markdown wrapped in HTML (wraps.mjs: 0.5.2's notes 6.5): `<details><summary>标题</summary>`, its blocks,
  // `</details>`, in every spelling of it, a disclosure (折叠列表, details.doc-details) as a Gallery document's, open where the file's
  // `<details open>` is (where the reader starts: whether the reader has it open is the reader's, page/view-state.mjs). Its title the
  // summary's words (parse.mjs readTitle: a text block, HTML's inline tags and Markdown's marks in it the formats, links and atoms they
  // are in a paragraph, each character mapped to where it is in the file; none where it has no summary, its words then a summary put
  // in: put.mjs), its blocks in its content region, each under the prefixes the container stands in (it adds none of its own: its
  // blocks are of the box around it as Markdown reads them, a GitHub alert among them at the top level too; one whose body is written
  // four columns in, as HTML is, that indentation: folds.mjs). Its unit spans its two HTML blocks and all between (deleted whole,
  // moved whole); `wrap` on it what put.mjs writes by: its opening's and closing's ranges, its summary's words' and all its summary holds (`written`), where a summary goes, what its first block
  // goes after (`first`: its opening, or the layout tags that open its body),
  // its `open`.
  const laidOut = new Set(); // the folds' HTML blocks that show nothing (hidden)
  const fold = (node, containers) => {
    const ordinal = units.length;
    const { head } = node;
    const inside = node.indent ? [...containers, { type: "listItem", indent: node.indent }] : containers;
    const title = head.summary ? readTitle(md, head.summary.start, head.summary.end, { obsidian: callouts, quotes: containers.filter((each) => each.type === "blockquote").length }) : { nodes: [], start: head.at, end: head.at };
    // (A wrapper around all of the words, <span …>标题</span>: the words' edges inside it, so that words typed there stay in it.)
    for (;;) {
      const [first] = title.nodes;
      if (first?.type !== "html" || !wraps(first.value, "") || closingsOf(title.nodes)[0] !== title.nodes.length - 1) break;
      Object.assign(title, { start: first.position.end.offset, end: title.nodes.at(-1).position.start.offset, nodes: title.nodes.slice(1, -1) });
    }
    emit(`${unit("details", ` class="doc-details"${head.open ? " open" : ""}`, node, containers)}><summary><span class="doc-details-summary-label">`);
    Object.assign(units[ordinal], { inside, older: null, wrap: { tag: node.tag, open: [node.open.position.start.offset, node.last.position.end.offset], close: [node.close.position.start.offset, node.close.position.end.offset], summary: head.summary ? [title.start, title.end] : null, written: head.summary ? head.summary.written ?? [head.summary.start, head.summary.end] : null, at: head.at, opened: head.open } });
    parents.push(ordinal);
    startBlock("detailsTitle", ordinal, { position: { start: { offset: title.start }, end: { offset: title.end } } });
    inline(title.nodes, { containers, table: false, style: "", title: true });
    endBlock();
    emit('</span></summary><div class="doc-details-content">');
    const laid = layoutOf(node.children);
    for (const each of laid) laidOut.add(each);
    units[ordinal].wrap.first = layoutHead(md, node.children, laid)?.position.end.offset ?? node.last.position.end.offset;
    for (const child of wrapped(md, node.children)) {
      emit("\n");
      flow(child, inside);
    }
    parents.pop();
    emit(node.children.length ? "\n</div></details>" : "</div></details>");
  };
  // A container between two lines of colons (`::: tip 标题`, its blocks, `:::`: src/shared/markdown-forms.mjs): of `details` and `spoiler` a
  // disclosure, of any other name of the list a callout, each the very block the page makes of `<details>` and of `> [!TIP]` (the page
  // knows nothing of how the file writes it): one of GitHub's five with no title Gallery's callout, any other, and all of a vault's, a
  // callout with a title (its type the name in small letters). Its title is Markdown (its nodes the opening line's own), its blocks stand
  // in the box it does, with no prefix of its own. `wrap` on its unit what put.mjs writes by: its two lines (`open`, `close`), what its first
  // block goes after (`first`), its title's words (`summary`, null for none), and what its opening line says (`says`: folds.mjs settle).
  // One written by its indentation (`!!! note "标题"`, `??? note`: markLine) the same, its blocks under a prefix of those columns, as a footnote's; a fold of a
  // type its title's name while it has no words.
  const box = (node, containers) => {
    const { box: says } = node;
    const ordinal = units.length;
    const folds = foldsBox(says);
    const inside = says.form === "indent" ? [...containers, { type: "listItem", indent: says.indent }] : containers;
    const boxed = !folds && !callouts && says.title === null && isCalloutKind(says.name);
    const wrap = { tag: "box", open: [says.at, says.end], close: [node.close.position.start.offset, node.close.position.end.offset], first: says.end, summary: says.title, opened: folds && says.open, says: { ...says, close: undefined } };
    const title = { nodes: titleIn(md, node.open, says) ?? [], start: says.title?.[0] ?? says.titleAt, end: says.title?.[1] ?? says.titleAt };
    if (folds) emit(`${unit("details", ` class="doc-details"${says.open ? " open" : ""}`, node, containers)}><summary><span class="doc-details-summary-label"${says.form === "indent" && says.name ? ` data-md-default="${escapeAttribute(calloutName(says.name))}"` : ""}>`);
    else if (boxed) emit(`${unit("div", ` class="doc-callout" ${CALLOUT_KIND}="${says.name}"`, node, containers)}>`);
    else emit(`${unit("blockquote", ` ${CALLOUT}="${says.name}"`, node, containers)}>${titleRow(says.name)}`);
    Object.assign(units[ordinal], { inside, older: null, wrap });
    if (!folds) Object.assign(units[ordinal], { written: says.word, typeAt: says.nameAt });
    parents.push(ordinal);
    if (folds) {
      startBlock("detailsTitle", ordinal, { position: { start: { offset: title.start }, end: { offset: title.end } } });
      inline(title.nodes, { containers, table: false, style: "" });
      endBlock();
      emit('</span></summary><div class="doc-details-content">');
    } else if (!boxed) calloutTitle(ordinal, title, containers);
    for (const child of wrapped(md, node.children)) {
      emit("\n");
      flow(child, inside);
    }
    parents.pop();
    const end = folds ? "</div></details>" : boxed ? "</div>" : "</blockquote>";
    emit(folds && node.children.length === 0 ? end : `\n${end}`);
  };
  // A callout of Notion's export, `<aside>` … `</aside>` (wraps.mjs): a highlight block of no color, the emoji it opens with its icon, its
  // blocks a fold's; `highlight` as a `[!highlight]` one's, `wrap` as a fold's.
  const aside = (node, containers) => {
    const ordinal = units.length;
    const inside = node.indent ? [...containers, { type: "listItem", indent: node.indent }] : containers;
    const range = (each) => [each.position.start.offset, each.position.end.offset];
    const { icon, iconAt, wordsAt, kids } = iconOpening(md, node, inside);
    emit(`${unit("div", ' class="doc-panel"', node, containers)}>`);
    // (`older`: read as other blocks before 0.5.5, not said how many, for the ids kept of a file from then: ids.mjs.)
    Object.assign(units[ordinal], { inside, older: null, highlight: { color: null, icon, iconAt, wordsAt }, wrap: { tag: node.tag, open: range(node.open), close: range(node.close), summary: null, written: null, at: node.head.at, opened: false, first: iconAt?.[1] ?? node.open.position.end.offset } });
    parents.push(ordinal);
    if (icon !== null) emit(`\n${unit("div", ' class="doc-icon"', { type: "icon", position: { start: { offset: iconAt[0] }, end: { offset: iconAt[1] } } }, inside)}>${escapeText(icon)}</div>`);
    for (const child of wrapped(md, kids)) {
      emit("\n");
      flow(child, inside);
    }
    parents.pop();
    emit("\n</div>");
  };
  // A run of paragraphs and headings wrapped in `<div align="center">` (or `right`, `style="margin-left: 2em"` its indent, both;
  // wraps.mjs alignOf), a blank line, its blocks, a blank line, `</div>` (0.5.2's notes 6.5, 052-md-align): no container of the
  // page's, its blocks side by side in the box it stands in as any, each with the run's look (doc-align-center, doc-indent-1: a
  // paragraph's and a heading's, components/align.mjs), so that the page aligns and indents them as a Gallery document's. Its
  // alignment and indent are its blocks' (put.mjs writes the runs of the page's blocks of one look side by side: one block of
  // another look splits the run). One holding anything else (a list, a picture, a comment; nothing) is none: its two HTML blocks
  // read-only blocks of their own (in a fold nothing: `laidOut`), what is between them the page's blocks as ever.
  const aligned = (node, containers) => {
    const kids = node.children;
    if (kids.length === 0 || !kids.every((kid) => kid.type === "heading" || (kid.type === "paragraph" && wordsAlone(kid)))) {
      flow(node.open, containers);
      for (const child of wrapped(md, kids)) {
        emit("\n");
        flow(child, containers);
      }
      emit("\n");
      flow(node.close, containers);
      return;
    }
    const { head } = node;
    const members = [];
    runLook = [head.align === "left" ? "" : `doc-align-${head.align}`, head.indent ? `doc-indent-${head.indent}` : ""].filter(Boolean).join(" ");
    kids.forEach((kid, index) => {
      if (index) emit("\n");
      members.push(units.length);
      flow(kid, containers);
    });
    runLook = "";
    const range = (each) => [each.position.start.offset, each.position.end.offset];
    aligns.push({ open: range(node.open), close: range(node.close), align: head.align, indent: head.indent, members });
  };
  // The footnotes' area (section.doc-md-footnotes) at the page's end: the definitions at the top level of the file, in
  // their numbers' order (notes.mjs), each where the file writes it (put.mjs writes each in place: the area's order is
  // never a move). Its range spans its definitions; nothing writes it as one (put.mjs).
  const area = () => {
    if (notes.area.length === 0) return;
    const range = { start: { offset: Math.min(...notes.area.map((node) => node.position.start.offset)) }, end: { offset: Math.max(...notes.area.map((node) => node.position.end.offset)) } };
    const ordinal = units.length;
    emit(`${unit("section", ' class="doc-md-footnotes"', { type: "footnotes", position: range, children: notes.area }, [])}>`);
    parents.push(ordinal);
    for (const node of notes.area) {
      emit("\n");
      footnote(node, []);
    }
    parents.pop();
    emit("\n</section>\n");
  };
  // What GitHub shows nothing of between blocks: a link's definition, an HTML block of comments alone; in a fold, one of tags that only
  // lay its blocks out (`laidOut`: wraps.mjs layoutOf).
  const comment = (node) => node.type === "html" && /^\s*(?:<!--[\s\S]*?-->\s*)+$/.test(node.value);
  const hidden = (node) => node.type === "definition" || comment(node) || laidOut.has(node);
  // Gallery's own note of its tables' looks (table-looks.mjs: a comment of the top level opening `<!-- gallery` and a line end,
  // the one put.mjs writes, one of no table's look left in it too): hidden in a vault as well.
  const galleryNote = (node, containers) => containers.length === 0 && /^<!--[ \t]*gallery[ \t]*(?:\r\n|\n|\r)/.test(node.value);
  const flow = (node, containers) => {
    if (vaultPage && comment(node) && !galleryNote(node, containers)) return raw(node, containers, "comment");
    if (hidden(node)) {
      stats.hidden++;
      return;
    }
    switch (node.type) {
      case "paragraph": return paragraph(node, containers);
      case "heading": return heading(node, containers);
      case "thematicBreak":
        emit(`${unit("hr", "", node, containers)}>`);
        return;
      case "blockquote": return quote(node, containers);
      case "list": return list(node, containers);
      case "code": return code(node, containers);
      case "math": return formula(node, containers);
      case "table": return table(node, containers);
      case "footnoteDefinition": return containers.length ? footnote(node, containers) : undefined; // at the top level: the area's (area())
      case "wrap": return { div: aligned, aside, box, details: fold }[node.tag](node, containers);
      default: return raw(node, containers);
    }
  };

  // ---------- the page ----------
  let body = tree.children;
  const front = body[0]?.type === "yaml" || body[0]?.type === "toml" ? body[0] : null;
  if (front) body = body.slice(1);
  // Its model (the page's form, pageJson) rides along for the review, which marks the property table by it (stage P2f).
  const frontModel = front ? frontMatterModel(front.type, source(front), hashText(source(front))) : null;
  const frontMatter = front ? { type: front.type, start: front.position.start.offset, end: front.position.end.offset, title: frontMatterTitle(frontModel), bar: frontBar(front, source(front), frontModel), model: pageJson(frontModel) } : null;
  // The title: the front matter's, else a heading 1 of plain words that opens the document (shown as the title and not
  // again in the text; words alone: none holding a wikilink, nor in a vault a footnote's reference to no footnote, an atom
  // no words could be typed beside in the title), else the file's name. In a vault a comment the page shows (flow()) opens
  // the document as any block does: a heading 1 after it stays below it, where the file has it.
  const opening = body.find((node) => (!hidden(node) || (vaultPage && comment(node) && !galleryNote(node, []))) && node.type !== "footnoteDefinition");
  let title;
  let titleNode = null;
  if (frontMatter?.title) title = { text: frontMatter.title, source: "front-matter", start: frontMatter.start, end: frontMatter.end };
  else if (opening?.type === "heading" && opening.depth === 1 && opening.children.length > 0 && atomless(opening)) {
    titleNode = opening;
    title = { text: textOf(opening).replaceAll("\n", " "), source: "heading", start: opening.position.start.offset, end: opening.position.end.offset };
    body = body.filter((node) => node !== opening);
  } else title = { text: nameOf(name), source: "file", start: -1, end: -1 };

  emit(`<!doctype html>\n<html lang="${escapeAttribute(lang)}"><head><meta charset="utf-8"><title>${escapeText(title.text)}</title></head><body>\n`);
  // (A vault's page says so, wherever it is shown, an export too: its callouts are drawn as Obsidian draws them, a plain folder's
  // titled ones beside GitHub's alerts and like them: the kit's markdown.css.)
  emit(`<main class="doc-page" data-doc-id="${escapeAttribute(doc)}" data-md-page${callouts ? '="obsidian"' : ""}>\n<header class="doc-header"><h1 class="doc-title">`);
  startBlock("title", null, titleNode);
  if (titleNode) inline(titleNode.children, { containers: [], table: false, style: "" });
  else if (title.source === "front-matter") {
    emit(escapeTyped(title.text));
    chars(title.text, null);
  }
  // A title of the file's name (stage P2c, 2.3 of the plan) is no words of the page: its h1 is empty, the name said
  // in grey where the page is served (data-ge-untitled: src/server/folder-view.mjs), and words typed there are a
  // `# 标题` put first (put.mjs titleSplices).
  endBlock();
  emit("</h1>");
  if (front) emit(frontMatter.bar);
  emit("</header>\n");
  for (const node of wrapped(md, body)) {
    const before = length;
    flow(node, []);
    if (length > before) emit("\n");
  }
  area();
  emit("</main>\n</body></html>\n");

  const given = shadowIds({ doc, hash: parsed.hash, count: units.length, given: rereadIds(ids, units, { earlier, before: before ? null : () => unitsBefore(parsed, { name, dialect, page }) }) });
  units.forEach((each, ordinal) => (each.id = given[ordinal]));
  // Every heading of the document in order (one in a read-only block too: GitHub counts it), its anchor GitHub's.
  const found = [];
  const seek = (node) => {
    if (swapped.has(node)) {
      if (swapped.get(node)) found.push(swapped.get(node));
    } else if (node.type === "heading") found.push(node);
    else for (const child of node.children ?? []) seek(child);
  };
  for (const node of tree.children) if (node !== front) seek(node);
  const anchors = anchorsOf(found.map(headingText));
  const headings = found.map((node, index) => ({
    id: headingUnits.has(node) ? given[headingUnits.get(node)] : null,
    depth: node.depth,
    text: headingText(node),
    anchor: anchors[index],
    title: node === titleNode,
  }));
  stats.units = units.length;
  const text = out.join("").replace(PLACEHOLDERS, (_, ordinal) => given[parseInt(ordinal, 36)]);
  const made = {
    text,
    ids: given,
    units,
    blocks,
    title,
    frontMatter,
    headings,
    file: { bom: parsed.bom, eol: parsed.eol, finalNewline: parsed.finalNewline, hash: parsed.hash },
    md,
    stats,
    options: { doc, name, lang, dialect: { wikilinks, breaks, obsidian: callouts }, ...(vaultPage === callouts ? {} : { page: vaultPage }) },
    notes: notes.area.map((node) => node.identifier), // the area's definitions in its order (put.mjs lines the engine's up with it)
    tables, // each table's header row as the file writes it, in the page's order (put.mjs names the tables of its note by it)
    images, // each picture block's address as the file writes it, in the page's order (put.mjs names the pictures of its note by it)
    aligns, // each run of blocks the file wraps in `<div align>` (052-md-align), in the page's order (put.mjs writes by it)
  };
  // The parse it was made of (not enumerable: never sent, compared or copied with it), so that put.mjs, given this view of
  // the very text it writes into, reads that text's tree from here and does not parse it again, and a view of the same
  // text with other ids is rendered from it (editor/formats.mjs): the tree is only ever read (2026-12-12).
  Object.defineProperty(made, "parsed", { value: parsed, enumerable: false });
  return made;
}

// The units ({ type, start }) Gallery 0.5.4 and before read in a text (`parsed`; its folder's dialect): a container between two lines of colons the
// paragraphs its lines are, a callout with a title, and GitHub's own in another block, the quote it is in a folder that is no vault. For the
// ids it kept of them (ids.mjs rereadIds), and its formula blocks (`$$` alone above and below their TeX, or none below: to the file's end): asked for once, of a text that has such a block, as it is first read since. (A fold written so that it showed
// as its tags then is not told apart here: as many units they are not.)
function unitsBefore(parsed, { name, dialect, page }) {
  return renderView(parseMarkdown(parsed.md, { obsidian: parsed.obsidian, before: true }), { name, dialect, page, before: true }).units;
}
