import { embedTakes } from "../../shared/markdown-cards.mjs";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { makePlace } from "../../core/documents/place.mjs";
import { frontOfGallery, propertyCount } from "../../formats/gallery-html/property-table.mjs";
import { foldedText, parseTree } from "../../formats/markdown/parse.mjs";
import { highlightMarks } from "../../formats/markdown/escape.mjs";
import { galleryTextOf } from "../folder-import.mjs";
import { fillReport, importMarkdown } from "../import.mjs";
import { VIEWS, markdownText, nodesOf, openForReading, viewOf, wholeReadings } from "../read-view.mjs";
import { KEPT_KEY, OWN_TEXT_BLOCK, descriptionOf, frontMatterLines, headerlessTableLines, htmlBlockLines, ownAttributes, ownParagraphLines, placeIn } from "../markdown.mjs";
import { CODE, MATH } from "../../editor/components/kit.mjs";
import { HIGHLIGHT_COLORS, MARKDOWN_ATOM, MARKDOWN_RAW } from "../../shared/components/markdown.mjs";
import { calloutKindOf } from "../../shared/components/callout.mjs";
import { iconValueOf, oneEmoji } from "../../shared/emoji/icon-value.mjs";
import { LOSS_KEYS } from "./losses.mjs";
import { isInkClass } from "../../editor/page/marks.mjs";
import { clipboardOf, isLead } from "../../editor/components/registry.mjs";
import { parse, parseFragment } from "parse5";
import { tableLooks } from "../../formats/markdown/table-looks.mjs";
import { inksOfClasses } from "../../formats/markdown/ink.mjs";
import { HIGHLIGHT_EMOJI } from "../../formats/markdown/obsidian-marks.mjs";
import { readFenceInfo } from "../../shared/code-fence.mjs";

// The converters that read a document as Gallery's page does (MF-18a; docs/folders.md "Converting"), run in the conversion
// worker (./index.mjs, ../worker.mjs's `convert`: they want jsdom and the editor's modules, as the import and the export do).
// Each gives { text, counts }: the converted file's text and what it could not carry, [key, n] pairs of ./losses.mjs.
//
//   A Gallery document as Markdown: what gallery read --format markdown writes of it (read-view.mjs markdownText, the
//     export's writer) as written as it can be (`full`, the folder's dialect: its own HTML, sup and sub, the tables' looks,
//     the pictures' widths, the comments, the description; src/transfer/markdown.mjs), one line break at its end, but for two
//     things this does to the page it writes first (galleryMarkdown): the words of what Markdown keeps escaped where Markdown
//     would read them as its syntax (`*`, `#`, a `1.` at a line's start, `<`… : markdownWords), and a <br> of a paragraph, a
//     list item or a quote a hard break (a backslash at its line's end, CommonMark's; in a vault whose line breaks are not
//     strict, a line break of its own). What it loses each kind's `lost` (as the command says after it), the blocks
//     Markdown has no way to write (MARKDOWN_KEEPS), the colors, a <br> where no hard break goes (a heading's, a table
//     cell's), a link to a place of the page that is no heading, and the page's own; and, read back as the Markdown page
//     reads it (parseTree), each block whose words are not found there (an inline code holding a backtick, say: misreadCount).
//   A Gallery document as plain text: what gallery read --format text writes (its first line the title, left out where the
//     title is the file's name: the name says it, and the way back, ./text.mjs, takes the title from it); every block but a
//     plain paragraph loses its form, every element in a text block but a <br> its formatting.
//   A Markdown file as a Gallery document: the import's reading of it (src/transfer/import.mjs importMarkdown, the folder
//     import's page, src/transfer/folder-import.mjs galleryTextOf: a new Native ID, no description); its pictures referred to
//     where they are (never copied: the import names its copies by their bytes, each named again by the file it was made of);
//     what the import leaves out its notes, what this reads of the Markdown's syntax tree (markdownInCounts: an indented
//     code block among them, which the import reads as a paragraph), and each piece of the Markdown's words not found in the
//     page it made (droppedCount).

// The kinds of block Markdown writes as they are (a page's icon is the page's: pageCounts); `column`, `tab` and `step` are parts
// of a block counted by itself.
// A disclosure (<details>) and the footnotes are written as they are too (an Obsidian callout is a quote), a highlight block
// (`> [!highlight] 💡`, md-highlight: its icon where it is an emoji, its background color; PANEL, its kind) and a callout
// (`> [!WARNING]`, `> [!callout]`, 0.5.2: its type; its color a look, lost; in a vault one of no type `callout-vault`; CALLOUT,
// its kind).
const PANEL = "highlight";
const CALLOUT = "callout";
const MARKDOWN_KEEPS = new Set(["paragraph", "heading", "list", "item", "table", "code", "quote", "rule", "image", "math", "section", "file", "icon", "column", "tab", "step", "details", "mdFootnotes", "mdFootnote", PANEL, CALLOUT]);
// The keys of ./losses.mjs a kind's `lost` names, by its first word.
const LOST_KEYS = { 网页书签: "bookmark", 分栏: "columns", 多维表格: "database", 详情卡片: "dialog", 嵌入: "embed", 图表: "chart", 图: "figure", 图片的宽度: "width", 自定义块: "installed", 小字: "note", 选项卡区块: "sheets", 合并单元格的表格: "merged", 整体块: "widget" };
// What a kind of no `lost` is said as, when Markdown has no way to write it (none but "other" now: a highlight block is written).
const OTHER_KEYS = {};
// The kinds of block a plain text keeps as a block of its own words, and what each other kind loses there.
const TEXT_KEYS = { heading: "headings", list: "lists", table: "tables", code: "codes", quote: "quotes", rule: "rules", image: "images" };
const TEXT_PARTS = new Set(["item", "column", "tab", "step", "section", "icon"]);

const isUnit = (node) => node.type === "unit";
const ancestors = function* (node) {
  for (let at = node.parent; at; at = at.parent) yield at;
};
// The kinds whose words Markdown writes as Markdown's, escaped so (asMarkdownWords) and looked for after (keptWords): those it
// keeps, and those whose definition's `read` says `quoted` (a callout, `> [!WARNING]`, `> [!callout]`, an Obsidian vault's
// `> [!warning]`: src/transfer/markdown.mjs, its blocks under it as a quote's, its color its loss alone; md-highlight's
// review: a first paragraph `===` under its mark made that line a heading's, `# x` a heading, `**星**` bold, none of it counted).
const wordsKept = (kind) => MARKDOWN_KEEPS.has(kind) || Boolean(VIEWS[kind]?.quoted);
// A block whose words Markdown writes as Markdown's, in none it does not.
const keptAll = (node) => isUnit(node) && wordsKept(node.kind) && [...ancestors(node)].every((each) => !isUnit(each) || wordsKept(each.kind));

// ---------- a Gallery document as Markdown: its words as words ----------
// What the words of these are written as they are (code and formulas: no escape is read there; what shows no words; a code
// block's title, its fence's title="…", read as it is written: src/shared/code-fence.mjs).
const LITERAL = `pre, code, ${CODE.match} > ${CODE.title.replace(/^:scope\s*>\s*/, "")}, kbd:not([${KEPT_KEY}]), samp, script, style, template, textarea, ${MATH.inline}, ${MATH.block}`;
// A disclosure's title, written as HTML in its <summary> (src/transfer/markdown.mjs), where Markdown reads no escape; and what
// is written as a Markdown file's own source (data-md-src), whatever its words.
const AS_HTML = `details > summary, .${MARKDOWN_ATOM}, .${MARKDOWN_RAW}`;
// The blocks whose <br> Markdown writes as a hard break (a backslash at its line's end); a heading's and a cell's it cannot.
const HARD_BREAKS = new Set(["paragraph", "item", "quote"]);
// Where a hard break goes while the page is written (a character no page writes): hardBreaks() makes it a backslash.
const BREAK = "";
// Where a cell's line break goes while the page is written (a cell of a Markdown table is one line): hardBreaks() makes it a
// <br>, which GitHub and Obsidian show in a cell.
const CELL_BREAK = String.fromCharCode(0xe0c1);
const WORDLIKE = /[\p{L}\p{N}]/u;

// Whether the # at `at` of words `all` is one of a run that would open a heading (white space alone before it on its line, white
// space or the line's end after it) or close one (white space before it, nothing but white space after it on its line): escaped
// so; any other (C#, an Obsidian #tag, {#id}, #1) Markdown reads as a word.
function headingMark(all, at) {
  let from = at;
  while (all[from - 1] === "#") from--;
  let to = at;
  while (all[to] === "#") to++;
  const before = all.slice(0, from);
  const after = all.slice(to);
  return (/(?:^|\n)[ \t]*$/.test(before) && /^(?:[ \t\n]|$)/.test(after)) || (/(?:^|[ \t])$/.test(before) && /^[ \t]*(?:\n|$)/.test(after));
}

/**
 * Words `data` (a text node's) as Markdown reads them as words: a backslash before each character that would open its syntax
 * (CommonMark's and GFM's, and the $ of a formula, as src/formats/markdown/parse.mjs reads a file): \ ` * [ ] < $ ~
 * anywhere, a # that would open or close a heading (headingMark), a _ but one inside a word (snake_case reads as words), a & that would start an entity, a == that could be a highlight's (escape.mjs highlightMarks), and at a line's start
 * (the node's own: a backslash too many mid-line is read as nothing) a > + = - and a number's . or ). A | is the table
 * writer's (it escapes it in a cell; a line of a paragraph makes no table alone). A ] that ends a line stays as it is but in a link's
 * words (`linked`): `\[x^2\]` alone on a line, and `\[` and `\]` on lines of their own, are a formula (math-block.mjs).
 */
export function markdownWords(data, { linked = false } = {}) {
  const lit = highlightMarks(String(data ?? ""));
  const words = String(data ?? "")
    .replace(/[\\`*[\]<$~=]/g, (mark, at) => (mark === "=" && !lit.has(at) ? mark : `\\${mark}`))
    .replace(/#/g, (mark, at, all) => (headingMark(all, at) ? "\\#" : mark))
    .replace(/_/g, (mark, at, all) => (WORDLIKE.test(all[at - 1] ?? "") && WORDLIKE.test(all[at + 1] ?? "") ? mark : "\\_"))
    .replace(/&(?=#?[A-Za-z0-9]+;)/g, "\\&")
    .replace(/(^|\n)([ \t]*)(?:([>+=-])|(\d{1,9})([.)]))/g, (all, lead, space, mark, digits, dot) => (mark ? `${lead}${space}\\${mark}` : `${lead}${space}${digits}\\${dot}`));
  return linked ? words : words.replace(/\\\](?=[ \t]*(?:\n|$))/g, "]");
}

// The unit a DOM node stands in (its closest), as nodesOf read it.
const unitAt = (byElement, element) => {
  for (let at = element; at; at = at.parentElement) if (byElement.has(at)) return byElement.get(at);
  return null;
};

/**
 * Whether <br> `br` is followed in `element` (its block's, its cell's) by words (a picture, a formula; an anchor of no address,
 * <a name>, written as its tags: markdown.mjs inlineOf): a <br> at a block's end shows nothing, and a backslash there would be
 * read as a character.
 */
function wordsAfter(br, element) {
  const range = br.ownerDocument.createRange();
  range.setStartAfter(br);
  range.setEnd(element, element.childNodes.length);
  const after = range.cloneContents();
  for (const each of after.querySelectorAll("[data-ge-unit]")) each.remove();
  return Boolean(after.textContent.trim() || after.querySelector(`img, ${MATH.inline}, a:not([href])[name], a:not([href])[id]`));
}

// The element or words beside `node` that are not white space alone (`step`: "previousSibling" or "nextSibling").
const besideOf = (node, step) => {
  let at = node[step];
  while (at && at.nodeType === 3 && !at.data.trim()) at = at[step];
  return at;
};
const isBreak = (node) => node?.nodeType === 1 && node.localName === "br";

/**
 * Whether <br> `br` (of unit `node`) is written as a hard break: one straight in a paragraph, a list item or a quote that
 * Markdown keeps, words after it. Not one in bold, a link… (the import reads no hard break inside them), nor one of two or
 * more in a row (an empty line, which Markdown has no way to write in a paragraph: the writer's two line breaks make two).
 */
const hardBreak = (br, node) => Boolean(node) && keptAll(node) && HARD_BREAKS.has(node.kind) && br.parentElement === node.el
  && !isBreak(besideOf(br, "previousSibling")) && !isBreak(besideOf(br, "nextSibling")) && wordsAfter(br, node.el);

/**
 * The page of `opened` (`model`: nodesOf's) made ready for the Markdown writer: each text node of what Markdown keeps
 * (keptAll) its words escaped (markdownWords), a BREAK before each <br> written as a hard break (hardBreak).
 */
function asMarkdownWords(opened, model, { breaks = false } = {}) {
  const byElement = new Map(model.all.filter(isUnit).map((node) => [node.el, node]));
  const main = opened.document.querySelector("main");
  if (!main) return;
  // A table written as HTML (markdown.mjs headerlessTableLines) its words as the page holds them; a cell's line break of any
  // other a CELL_BREAK (none at a cell's end, which shows nothing).
  const asHtml = new Set(model.all.filter((node) => isUnit(node) && node.kind === "table" && headerlessTableLines(node.el)).map((node) => node.el));
  for (const br of [...main.querySelectorAll("td br, th br")]) {
    const cell = br.closest("td, th");
    if (br.closest(LITERAL) || [...asHtml].some((table) => table.contains(br)) || !wordsAfter(br, cell)) continue;
    br.replaceWith(opened.document.createTextNode(CELL_BREAK));
  }
  // A vault whose line breaks are not strict (`breaks`) reads a line break as one: none written as a hard break.
  for (const br of breaks ? [] : [...main.getElementsByTagName("br")]) {
    const node = unitAt(byElement, br);
    if (hardBreak(br, node)) br.before(opened.document.createTextNode(BREAK));
  }
  const walker = opened.document.createTreeWalker(main, 4 /* NodeFilter.SHOW_TEXT */);
  const texts = [];
  for (let text = walker.nextNode(); text; text = walker.nextNode()) texts.push(text);
  for (const text of texts) {
    const parent = text.parentElement;
    if (!parent || parent.closest(LITERAL) || parent.closest(AS_HTML)) continue;
    const node = unitAt(byElement, parent);
    if (node && asHtml.has(node.el)) continue;
    // Words in no block (straight in the page: written as a paragraph) are Markdown's too.
    if (node ? !keptAll(node) : parent.closest("[data-ge-unit]")) continue;
    text.data = markdownWords(text.data, { linked: Boolean(parent.closest("a")) });
  }
}

/** Markdown with the BREAKs a page was written with: a backslash where words go on, on its next line; none at a block's end. */
export const hardBreaks = (markdown) => markdown.replace(new RegExp(`${BREAK}(?=\\n[ \\t>]*[^\\s>])`, "g"), "\\").replaceAll(BREAK, "").replaceAll(CELL_BREAK, "<br>");

const squeezed = (text) => text.replace(/\s+/g, "");
// Squeezed, and no * _ ~ either: the import reads emphasis where CommonMark reads its marks as words (**注意：**请, say).
const unmarked = (text) => text.replace(/[\s*_~]+/g, "");
// A formula's TeX alone (its delimiters off, \( \) or \[ \]), as Markdown holds it.
const texOf = (element) => element.textContent.trim().replace(/^\\[([]([\s\S]*)\\[)\]]$/, "$1");

/** The words of each block of `model` Markdown keeps (keptAll; its own, none of the blocks it holds): squeezed (no white space), in order. */
function keptWords(model) {
  const out = [];
  for (const node of model.all) {
    if (!keptAll(node) || node.kind === "icon") continue;
    const copy = node.el.cloneNode(true);
    for (const each of copy.querySelectorAll("[data-ge-unit], script, style, template")) each.remove();
    // A footnote's reference and a piece of a Markdown file's own source: written as their source, no words of the page's;
    // the words on each side of one looked for apart.
    for (const each of copy.querySelectorAll(`.${MARKDOWN_ATOM}`)) each.replaceWith(APART_WORDS);
    for (const math of copy.querySelectorAll(`${MATH.inline}, ${MATH.block}`)) math.replaceWith(texOf(math));
    if (copy.matches?.(`${MATH.inline}, ${MATH.block}`)) copy.textContent = texOf(copy);
    for (const words of squeezed(copy.textContent).replaceAll(BREAK, "").split(APART_WORDS)) if (words) out.push(words);
  }
  return out;
}
// What stands for a piece of source among a block's words (keptWords): a character no report writes.
const APART_WORDS = String.fromCharCode(0xe0b7);

// The nodes of a Markdown syntax tree that hold its words (its text, code and formulas: mdast's types).
const LEAVES = new Set(["text", "inlineCode", "code", "inlineMath", "math"]);
/** The words a Markdown syntax tree shows (its text, code and formulas), in order. */
const markdownLeaves = (tree, adjust = (node, value) => value) => {
  const out = [];
  for (const [node, up] of walk(tree)) if (LEAVES.has(node.type)) out.push(adjust(node, node.value ?? "", up));
  return out;
};

/** How many of `needles` (squeezed words) are not found in `haystack` (squeezed), each looked for after the last found, else anywhere. */
function notFound(needles, haystack) {
  let missing = 0;
  let from = 0;
  for (const needle of needles) {
    if (!needle) continue;
    let at = haystack.indexOf(needle, from);
    if (at < 0) at = haystack.indexOf(needle);
    if (at < 0) missing++;
    else if (at >= from) from = at + needle.length;
  }
  return missing;
}

// The words an HTML node of Markdown shows (a disclosure's <summary>, an inline tag's words beside it): its tags off, the
// entities the writer writes read.
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const htmlWords = (value) => value.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name) => (name[0] === "#"
  ? String.fromCodePoint(name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : Number(name.slice(1)))
  : ENTITIES[name.toLowerCase()] ?? all));

// The inline elements the page shows as their words alone (natural.mjs: an abbr, a cite, a dfn, a time, a bdi or a data with no
// attribute but a title, a datetime or a value; the Agent is to write what those say in the text), which a Markdown file's
// HTML keeps as it is (the plan's B11): kept so while the conversion writes it.
const WORDS_ALONE = new Set(["abbr", "cite", "dfn", "time", "bdi", "data"]);
const SAID_ALONE = new Set(["title", "datetime", "value"]);

/**
 * Gallery document `source` with each <kbd> of no attribute in its words marked (markdown.mjs KEPT_KEY), which the page
 * would show as inline code (natural.mjs) and the Markdown is to write as it is (<kbd>, the user's D17); one in code
 * (pre, code, kbd, samp) is code's. So too each element of WORDS_ALONE the page would show as its words (as it is: an
 * element of the document's own, src/editor/page/own.mjs), but in a disclosure's title, which is written as the page holds it.
 */
function keptKeys(source) {
  if (!/<(?:kbd|abbr|cite|dfn|time|bdi|data|span)[\s>]/i.test(source)) return source;
  const at = [];
  const walk = (node, inCode, inTitle) => {
    for (const child of node.childNodes ?? []) {
      const start = child.sourceCodeLocation?.startTag;
      const kept = child.tagName === "kbd" ? child.attrs.length === 0
        : child.tagName === "span" ? !inTitle && child.attrs.length === 1 && child.attrs[0].name === "style"
          : WORDS_ALONE.has(child.tagName) && !inTitle && child.attrs.every(({ name }) => SAID_ALONE.has(name));
      if (kept && !inCode && start) at.push(start.startOffset + 1 + child.tagName.length);
      walk(child.tagName === "template" ? child.content : child, inCode || ["pre", "code", "kbd", "samp", "svg", "math"].includes(child.tagName), inTitle || child.tagName === "summary");
    }
  };
  walk(parse(source, { sourceCodeLocationInfo: true }), false, false);
  let out = source;
  for (const offset of at.sort((a, b) => b - a)) out = `${out.slice(0, offset)} ${KEPT_KEY}=""${out.slice(offset)}`;
  return out;
}

// A vault's ==highlight== marks as the page reads them after the syntax tree: the == either side, the emoji of a colour of
// Obsidian's after the opening one (==🔴…==, since 052-md-marks a conversion's too: src/formats/markdown/ink.mjs inkWords); 🟡 none,
// the conversion keeps it among a yellow highlight's words (markdown-gallery.mjs readVault).
const VAULT_MARKS = new RegExp(`==(?:${Object.entries(HIGHLIGHT_EMOJI).filter(([name]) => name !== "yellow").map(([, emoji]) => emoji).join("|")})?`, "gu");

/**
 * How many blocks of words `expected` (keptWords') the Markdown `markdown` does not show, read as the Markdown page reads it;
 * `obsidian`, in a vault (whose ==highlight== the page reads after the syntax tree: its marks no words).
 */
export const misreadCount = (expected, markdown, { obsidian = false } = {}) => {
  const leaves = [];
  for (const [node] of walk(parseTree(foldedText(markdown)))) {
    // A code block's title its fence's title="…" (0.5.2's notes 6.4: src/shared/code-fence.mjs), before its code.
    if (node.type === "code") leaves.push(readFenceInfo(`${node.lang ?? ""} ${node.meta ?? ""}`).title ?? "");
    if (LEAVES.has(node.type)) leaves.push(node.value ?? "");
    else if (node.type === "highlight") leaves.push("=="); // (before an emoji of its colour, taken off with it: VAULT_MARKS)
    // (A disclosure's title holds a formula as `$…$`, which the page reads: writers.mjs summaryHtml.)
    else if (node.type === "html") leaves.push(htmlWords((node.value ?? "").replace(/^\s*<details[\s>][\s\S]*/i, (head) => head.replace(/\$(?=\S)([^$\n]*)(?<=\S)\$(?!\d)/g, "$1"))));
  }
  if (!obsidian) return notFound(expected, squeezed(leaves.join("")));
  return notFound(expected.map((words) => words.replace(VAULT_MARKS, "")), squeezed(leaves.join("")).replace(VAULT_MARKS, ""));
};

/**
 * A Gallery document as Markdown (galleryOut's): the export's writer on a page made ready for it (asMarkdownWords), its
 * title escaped too; what it loses markdownLossCounts', and the blocks whose words the Markdown does not show (misread).
 * `counted` false: the Markdown alone (counts []: the conversion's third check, roundtripCheck).
 */
async function galleryMarkdown(source, { place, targets, root, stem, dialect = null, counted = true }) {
  let counts = [];
  const linking = dialect && typeof dialect === "object" ? { obsidian: Boolean(dialect.obsidian), breaks: Boolean(dialect.breaks) } : null;
  // The page as wholeReadings writes its Markdown (its page blocks by the titles they show).
  const { drawPageChips, targetsOf } = await import("../../render/page-chips.mjs");
  const drawn = await openForReading(keptKeys(source), { drawn: (shown) => drawPageChips(shown, { targetOf: targetsOf(targets), mode: "words" }) });
  try {
    // The spaces the page put beside inline code and formulas (the kit's rule: core.mjs shownSpaces) out again: the file's words.
    const main = drawn.document.querySelector("main");
    if (main) {
      const spaces = [];
      for (const walker = drawn.document.createTreeWalker(main, 4); walker.nextNode();) if (drawn.core.shownSpaces.has(walker.currentNode)) spaces.push(walker.currentNode);
      for (const space of spaces) space.remove();
    }
    const model = nodesOf(drawn);
    const reading = viewOf(drawn, model, { folder: place.baseDir, place, workspace: root });
    const words = model.title ? reading.tools.words(model.title) : "";
    const title = words || stem;
    const expected = counted ? keptWords(model) : [];
    asMarkdownWords(drawn, model, { breaks: Boolean(linking?.breaks) });
    // Where each paragraph and heading written in a run's <div> stands in the text (its alignment and indent kept, 052-md-align).
    const wrapped = new Set();
    const aligned = (unit) => {
      const at = drawn.placeOf?.(unit);
      if (typeof at?.start === "number") wrapped.add(at.start);
    };
    const markdown = hardBreaks(await markdownText(drawn, { title: markdownWords(title), plainTitle: words, nodes: null, place, full: true, dialect: linking, stem, escape: markdownWords, aligned }));
    if (counted) {
      // (The same text read again: its elements stand where the drawn page's do.)
      const opened = await openForReading(keptKeys(source));
      try {
        counts = markdownLossCounts(opened, nodesOf(opened), { obsidian: Boolean(dialect?.obsidian), alignKept: (node) => wrapped.has(node.start) });
      } finally {
        opened.close();
      }
    }
    const misread = counted ? misreadCount(expected, markdown, { obsidian: Boolean(linking?.obsidian) }) : 0;
    if (misread) counts.push(["misread", misread]);
    return { text: `${markdown.trimEnd()}\n`, counts };
  } finally {
    drawn.close();
  }
}
// The elements a text block holds of its own (none of a block inside it).
const ownElements = (node) => [...node.el.getElementsByTagName("*")].filter((each) => each.closest("[data-ge-unit]") === node.el);
const looked = (node) => /(?:^|\s)doc-(?:text|highlight|align|indent)-/.test(node.el.getAttribute("class") ?? "");
// A look the Markdown does not keep: a color; an alignment or an indent but of a paragraph or a heading written in a run's <div>
// (`kept`: markdown.mjs markdownWriter's `aligned`, 052-md-align).
const lostLook = (node, kept) => (node.el.getAttribute("class") ?? "").split(/\s+/).some((name) => /^doc-(?:text|highlight)-/.test(name) || (/^doc-(?:align|indent)-/.test(name) && !kept(node)));
// A highlight block's looks the Markdown does not write: all but one background color (`[!highlight|yellow]`).
const panelLooked = (node) => {
  const looks = (node.el.getAttribute("class") ?? "").split(/\s+/).filter((name) => /^doc-(?:text|highlight|align|indent)-/.test(name));
  return looks.length > 1 || (looks.length === 1 && !HIGHLIGHT_COLORS.some((color) => looks[0] === `doc-highlight-${color}`));
};
// A highlight block's icon (its lead) the Markdown does not write: one that is no emoji (of the 图标 tab, a picture).
const panelIcon = (node) => node.parent?.kind === PANEL && isLead(PANEL, node.kind) && !oneEmoji(node.el.getAttribute("data-ge-icon") ?? iconValueOf(node.el.outerHTML));
const inked = (node) => ownElements(node).some((each) => each.localName === "u" || [...each.classList].some(isInkClass));
// The Markdown keeps (src/transfer/markdown.mjs `full`) an underline (<u>) and, since 052-md-marks, the colors of words (a span of
// the kit's classes alone, at most a text color and a background: <span style>, <mark>, ==…==): what it does not, a color
// on anything else.
const inkedLost = (node) => ownElements(node).some((each) => each.localName !== "u" && [...each.classList].some(isInkClass) && !(each.localName === "span" && ownAttributes(each).length === 0 && inksOfClasses([...each.classList])));

/**
 * What a Gallery page says of itself that neither Markdown nor plain text carries: its icon, description, properties, look, own
 * style and script. `description`, `properties` false: kept (the Markdown's front matter has them: src/transfer/markdown.mjs).
 */
function pageCounts(opened, model, add, { description = true, properties = true } = {}) {
  const head = (name) => opened.document.querySelector(`meta[name="${name}"]`)?.getAttribute("content")?.trim() ?? "";
  // The page's icon: one in no block (in its header, as the editor writes it; a callout's is the callout's).
  if (model.all.some((node) => node.kind === "icon" && ![...ancestors(node)].some(isUnit))) add("icon");
  if (description && head("description")) add("description");
  // Its properties (the script in its head, which nodesOf never counts as its code): the plain text does not write them, so each
  // one its property table shows is lost and said (a conversion said to be lossless takes the original to the trash unasked); a
  // title saying the big title is none (the big title is written). The Markdown writes them all, its front matter.
  if (properties) add("properties", propertyCount(opened.source, { title: model.title ? model.title.textContent : null }));
  if (head("gallery:look")) add("look");
  if (model.code.length + model.unseen.length) add("code", model.code.length + model.unseen.length);
}

/**
 * What the Markdown of a Gallery page (`model`: nodesOf's) does not keep: [key, n] pairs. Written as it can be (markdown.mjs
 * `full`): a whole block of the page's own HTML whose source can stand in Markdown (htmlBlockLines) is kept as it is, a
 * picture's width (written as HTML; with its caption, a figure: 052-md-image), sup and sub, an underline and the yellow highlight, the
 * description, a table's merged cells and its header row switched off (the note of its tables' looks, where the note can
 * say the table: `noted`), a paragraph's and a heading's alignment and indent where the writer put it in a run's <div>
 * (`alignKept(node)`: 052-md-align); a link to a place of the page that is no heading (nor a detail card, whose words it
 * keeps) is lost (`anchors`: it is written as it is, and nothing in the Markdown is called so).
 */
export function markdownLossCounts(opened, model, { obsidian = false, alignKept = () => false } = {}) {
  const counts = new Map();
  const add = (key, n = 1) => counts.set(key, (counts.get(key) ?? 0) + n);
  const sourceOf = (element) => {
    const at = opened.placeOf?.(element);
    return at && typeof at.start === "number" && typeof at.end === "number" ? opened.text.slice(at.start, at.end) : null;
  };
  const keptAsHtml = (node) => node.kind === "block" && !node.el.querySelector("[data-ge-unit]") && htmlBlockLines(node.el, sourceOf(node.el)) !== null;
  // (A picture of an embed with a caption, in a vault, written as Obsidian's embed of no width: its caption a paragraph after it.)
  const pictured = (node) => {
    const shown = node.kind === "image" ? clipboardOf(node.kind).written?.(node.el) ?? null : null;
    return Boolean(shown) && !(obsidian && shown.caption && shown.embed !== null);
  };
  // A table whose merged cells the Markdown's note of its tables says (src/transfer/markdown.mjs tableLooksOf: what a Markdown
  // page's table holds, table-looks.mjs; 052-md-table-merge): its covered slots written empty, the merge in the note.
  const noted = (node) => {
    const source = sourceOf(node.el);
    if (typeof source !== "string") return false;
    try {
      const wrap = parseFragment(source).childNodes.find((each) => each.tagName);
      return wrap?.tagName === "div" && tableLooks(wrap).ok;
    } catch {
      return false;
    }
  };
  // An embed the Markdown writes as a Markdown page's (052-md-links: [演示](演示.html)<!-- gallery:embed -->, writers.mjs cardLines):
  // an embed again, not its address alone (its size a look).
  const framed = (node) => embedTakes(node.el.querySelector(":scope > iframe.doc-embed-frame")?.getAttribute("src") ?? "");
  for (const node of model.all) {
    if (node.type === "loose") continue;
    const phrase = VIEWS[node.kind]?.lost?.(node);
    const named = phrase ? LOST_KEYS[phrase.split(" ")[0]] ?? "other" : null;
    // In an Obsidian vault a loss of its own words where the table has them (`<key>-vault`: a callout written Obsidian's, a
    // note, `> [!note]`; md-highlight's check).
    const key = obsidian && LOSS_KEYS.includes(`${named}-vault`) ? `${named}-vault` : named;
    if (phrase && !(key === "widget" && keptAsHtml(node)) && !(key === "width" && pictured(node)) && !(key === "merged" && noted(node)) && !(key === "embed" && framed(node))) add(key);
    else if (!phrase && isUnit(node) && !MARKDOWN_KEEPS.has(node.kind) && !VIEWS[node.kind]?.lost) add(OTHER_KEYS[node.kind] ?? "other");
    if (!isUnit(node)) continue;
    // A highlight block: its icon of no emoji; in an Obsidian vault the block itself, Obsidian's callout of type highlight there.
    if (panelIcon(node)) add("highlight-icon");
    if (obsidian && node.kind === PANEL) add("highlight-vault");
    // A callout of no type in a vault: Obsidian's of type callout, which Obsidian draws as a note, its title "Callout".
    if (obsidian && node.kind === CALLOUT && !calloutKindOf(node.el)) add("callout-vault");
    // A look of the kit's; a paragraph of an attribute Markdown cannot write, where it is not written as its own HTML.
    if ((node.kind === PANEL ? panelLooked(node) : lostLook(node, alignKept)) || (OWN_TEXT_BLOCK.test(node.el.localName) && !node.el.closest("header") && ownAttributes(node.el).length > 0 && !ownParagraphLines(node.el, sourceOf(node.el)))) add("looks");
    if (!node.el.hasAttribute("data-ge-block")) continue;
    if (inkedLost(node)) add("inked");
    const own = ownElements(node);
    // A <br> with words after it that is no hard break (a heading's, a block's Markdown does not keep): a soft break, one line
    // where Markdown is shown (a cell's: below).
    add("breaks", own.filter((each) => each.localName === "br" && !each.closest("td, th") && wordsAfter(each, node.el) && !hardBreak(each, node)).length);
  }
  add("anchors", placeLinks(opened.document));
  // The front matter as the Markdown writes it (src/transfer/markdown.mjs frontMatterLines): its title the big title's, the
  // description in its `description:`, but where it cannot take it (one it cannot read, a `description:` of a list or a map).
  const front = frontMatterLines(opened.document, { title: model.title ? model.title.textContent : "", description: descriptionOf(opened.document) });
  add("properties", unwrittenProperties(opened, front));
  if (!front.described) add("description");
  pageCounts(opened, model, add, { description: false, properties: false });
  return [...counts].filter(([, n]) => n > 0);
}

/**
 * How many of the page's properties its Markdown's front matter does not hold (src/transfer/markdown.mjs frontMatterLines writes
 * the first script's as it is written): one for each script after the first (Gallery reads the first alone), one for a script
 * it cannot write that holds words (a type of neither kind, a head cut short inside it), and one for a `title` saying other
 * words than the big title (written as the big title's: `written`, frontMatterLines', says).
 */
function unwrittenProperties(opened, written) {
  const front = frontOfGallery(opened.source);
  if (!front) return 0;
  const unwritten = front.source === null && (front.inner === null || front.inner.trim()) ? 1 : 0;
  return Math.max(0, front.count - 1) + unwritten + (written.retitled ? 1 : 0);
}

/**
 * How many links of the page's `document` go to a place of it that the Markdown has no name for: #<id> of no heading (a
 * heading's is written as its anchor), nor a detail card's (whose words are written), nor of nothing at all.
 */
function placeLinks(document) {
  let n = 0;
  for (const link of document.querySelectorAll('main a[href^="#"]')) {
    let id = link.getAttribute("href").slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // as written
    }
    const target = id ? placeIn(document, id) : null;
    if (target && !/^h[1-6]$/.test(target.localName) && !target.closest("dialog") && !link.closest(`dialog, .${MARKDOWN_RAW}, .${MARKDOWN_ATOM}`)) n++;
  }
  return n;
}

/** What the plain text of a Gallery page does not keep: [key, n] pairs. */
export function textLossCounts(opened, model) {
  const counts = new Map();
  const add = (key, n = 1) => counts.set(key, (counts.get(key) ?? 0) + n);
  for (const node of model.all) {
    if (!isUnit(node)) continue;
    const up = [...ancestors(node)];
    if (looked(node)) add("looks");
    if (node.kind === "paragraph" && VIEWS.paragraph?.lost?.(node)) add("note");
    else if (TEXT_KEYS[node.kind]) {
      // A list in a list is the one list's.
      if (!(node.kind === "list" && up.some((each) => each.kind === "list"))) add(TEXT_KEYS[node.kind]);
    } else if (node.kind !== "paragraph" && !TEXT_PARTS.has(node.kind) && !up.some((each) => isUnit(each) && !TEXT_KEYS[each.kind] && each.kind !== "paragraph" && !TEXT_PARTS.has(each.kind))) add("blocks");
    if (!node.el.hasAttribute("data-ge-block")) continue;
    const own = ownElements(node).filter((each) => each.localName !== "br");
    add("links", own.filter((each) => each.localName === "a" && each.hasAttribute("href")).length);
    // Each element of its words besides a link: a mark (bold, a color, code, a formula…); one inside a link is the link's.
    add("formats", own.filter((each) => each.localName !== "a" && !each.parentElement?.closest("a")).length);
  }
  pageCounts(opened, model, add);
  return [...counts].filter(([, n]) => n > 0);
}

/**
 * A Gallery document (its text `source`, the file at `place`: src/core/documents/place.mjs; `targets` what its page blocks
 * name, read-view.mjs readingTargets; `root` its folder's) as Markdown or plain text (`to`); `stem` the converted file's name
 * without its extension (a page with no title is called so; a plain text leaves out a title that is it); `dialect` the Markdown's
 * folder's (src/shared/folders.mjs dialectOf: a vault's), where known. Resolves to { text, counts }.
 */
export async function galleryOut(source, { to, place, targets, root, stem, dialect = null }) {
  if (to === "markdown") return galleryMarkdown(source, { place, targets, root, stem, dialect });
  const words = await wholeReadings(source, { place, targets, root, title: null, name: stem, text: true });
  const opened = await openForReading(source);
  let counts;
  let titled;
  try {
    const model = nodesOf(opened);
    counts = textLossCounts(opened, model);
    titled = model.title ? model.title.textContent.replace(/\s+/g, " ").trim() : "";
  } finally {
    opened.close();
  }
  let text = words.text ?? "";
  // Its first line the title (the header's words): none where the title is the file's name.
  if (titled && titled === stem && (text === stem || text.startsWith(`${stem}\n`))) text = text.slice(stem.length).replace(/^\n+/, "");
  return { text: text.trim() ? `${text.replace(/\s+$/, "")}\n` : "", counts };
}

const WEB = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;
const decoded = (href) => {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
};
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Each node of a Markdown syntax tree, in order, with its ancestors. */
function* walk(node, up = []) {
  yield [node, up];
  for (const child of node.children ?? []) yield* walk(child, [...up, node]);
}

// The tags an import keeps as Gallery has them (a line break, underline, sub and sup, struck words, a highlight, a key, a fold).
const KEPT_TAG = /^<\/?(?:br|u|sub|sup|s|del|strike|mark|kbd|b|strong|i|em|code|details|summary|p)\s*\/?>$/i;
// Obsidian's syntax and its highlight and comment, which the import reads as words: [[link]], ![[embed]], ==mark==, %%note%%, ^block-id.
const OBSIDIAN = /!?\[\[[^\]\n]+\]\]|==[^=\n]+==|%%[\s\S]*?%%|(?:^|\s)\^[A-Za-z0-9-]+$/gm;

/**
 * What a Gallery document made of Markdown `md` (by the import, its `notes`) does not keep, by the Markdown's syntax tree:
 * [key, n] pairs.
 */
export function markdownInCounts(md, notes = []) {
  const counts = new Map();
  const add = (key, n = 1) => counts.set(key, (counts.get(key) ?? 0) + n);
  const text = foldedText(md.replace(/^\uFEFF/, "")); // (a compact fold's blocks as the import reads them)
  const tree = parseTree(text);
  for (const [node, up] of walk(tree)) {
    // A code block of indented lines (no fence): the import reads it as a paragraph (its lines as words), or as what the line
    // above holds (a heading made the title: gone with it).
    if (node.type === "code" && !/^[ \t]*(?:```|~~~)/.test(text.slice(node.position?.start?.offset ?? 0, (node.position?.start?.offset ?? 0) + 80))) add("indented");
    else if (node.type === "yaml") add("front", [...node.value.matchAll(/^([A-Za-z_][\w-]*)[ \t]*:/gm)].filter((key) => key[1] !== "title").length);
    else if (node.type === "toml") add("front", [...node.value.matchAll(/^[ \t]*(?:\[[^\]\n]+\]|[A-Za-z_][\w-]*[ \t]*=)/gm)].length);
    else if (node.type === "html") {
      if (/^\s*<!--/.test(node.value)) add("comments");
      else {
        const tags = node.value.match(/<[^>]*>/g) ?? [];
        // A block of HTML the import keeps as written (its own words on what it leaves out are its notes, below); one inside a
        // paragraph is read as words, its tags but those Gallery has gone.
        const inline = up.some((each) => each.type === "paragraph" || each.type === "heading" || each.type === "tableCell");
        // (Each start tag once: its end tag is a node of its own.)
        if (inline && tags.some((tag) => !tag.startsWith("</") && !KEPT_TAG.test(tag))) add("html");
      }
    } else if (node.type === "table" && (node.align ?? []).some(Boolean)) add("align");
    else if (node.type === "blockquote" && up.some((each) => each.type === "blockquote")) add("nested");
    else if (node.type === "text") add("obsidian", (node.value.match(OBSIDIAN) ?? []).length);
    else if (node.type === "highlight") add("obsidian");
    else if (node.type === "link" && node.url.startsWith("#")) add("anchors");
  }
  for (const note of notes) {
    if (note.kind === "link" && note.name) add("file-links");
    else if (note.kind === "html") add("html");
    else if (note.kind === "math") add("math");
    else if (note.kind === "picture-missing") add("pictures");
    else if (note.kind === "title") add("title");
    else if (note.kind !== "link") add("notes");
  }
  return [...counts].filter(([, n]) => n > 0);
}

/**
 * A Markdown file `file` (its text `md`) as a Gallery document, `scratch` a folder of the conversion's own (the import puts its
 * copies of the pictures there). Its pictures referred to where they are: each copy the import made (`files`, named by its
 * bytes) found again among the pictures the Markdown refers to by the same bytes, its references the original's path from the
 * file's folder (where the converted file is); one not found (none should be) left to copy beside it (`copies`: [{ from,
 * name }], into assets/). Resolves to { text, counts, copies }.
 */
export async function markdownToGallery(file, md, { scratch }) {
  // Its pictures where they are (the document stays beside the Markdown file): not held to its folder as an import's are.
  const page = await importMarkdown(file, scratch, { bounded: false });
  let text = await galleryTextOf(page, { describedAs: () => "", fill: (payload) => fillReport(payload) });
  const folder = path.dirname(file);
  // The pictures the Markdown refers to by a path of the disk (an image, a definition an image reference names, an <img> of HTML).
  const tree = parseTree(foldedText(md.replace(/^\uFEFF/, "")));
  const hrefs = new Set();
  for (const [node] of walk(tree)) {
    if ((node.type === "image" || node.type === "definition") && typeof node.url === "string") hrefs.add(node.url);
    if (node.type === "html") for (const match of node.value.matchAll(/<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) hrefs.add(match[1] ?? match[2] ?? match[3]);
  }
  const originals = new Map(); // sha256 -> the path from the file's folder
  for (const href of hrefs) {
    if (!href || WEB.test(href)) continue;
    const target = path.resolve(folder, `./${decoded(href.split("#")[0].split("?")[0])}`);
    const bytes = await fs.readFile(target).catch(() => null);
    if (bytes) originals.set(sha(bytes), path.relative(folder, target).split(path.sep).join("/"));
  }
  const copies = [];
  for (const { from, name } of page.files ?? []) {
    const bytes = await fs.readFile(from).catch(() => null);
    const original = bytes && originals.get(sha(bytes));
    if (!original) {
      copies.push({ from, name });
      continue;
    }
    const written = encodeURI(original).replace(/'/g, "%27");
    text = text.replace(new RegExp(`(["'(=\\s])assets/${escapeRegExp(name)}(?=["')\\s?#])`, "g"), (_, lead) => `${lead}${written}`);
  }
  const counts = markdownInCounts(md, page.notes ?? []);
  // A # heading the front matter's title left out is said by the import's note (title): none of the words dropped.
  const titled = (page.notes ?? []).some((note) => note.kind === "title");
  const dropped = await droppedCount(tree, text, { skip: titled ? tree.children.find((node) => node.type === "heading" && node.depth === 1) : null });
  if (dropped) counts.push(["dropped", dropped]);
  return { text, counts, copies };
}

/**
 * How many pieces of the words a Markdown syntax tree shows (its text, code and formulas) the Gallery document `html` made of it
 * does not hold (white space aside, in order where it can): what the import dropped saying nothing. A heading's {#id} and a
 * quote's [!NOTE] (GitHub's alert, a callout in the page) are the import's to read, no words, and so are the * _ ~ of
 * emphasis CommonMark reads as words where the import does not (unmarked); `skip`: a node whose words are said otherwise (a
 * heading the front matter's title replaced).
 */
export async function droppedCount(tree, html, { skip = null } = {}) {
  const needles = markdownLeaves(tree, (node, value, up) => {
    if (skip && up.includes(skip)) return "";
    let words = value;
    const parent = up.at(-1);
    if (parent?.type === "heading" && parent.children.at(-1) === node) words = words.replace(/\s*\{#[^}\s]*\}\s*$/, "");
    const quote = up.at(-2);
    if (quote?.type === "blockquote" && quote.children[0] === parent && parent?.children[0] === node) words = words.replace(/^\s*\[![A-Za-z]+\][+-]?/, "");
    return unmarked(words);
  });
  const opened = await openForReading(html);
  try {
    return notFound(needles, unmarked(opened.document.querySelector("main")?.textContent ?? ""));
  } finally {
    opened.close();
  }
}

// The conversion's third check (T5's L6a; docs/folders.md "Converting"): a Markdown file converted into a Gallery document, that
// written back as 转换为 › Markdown writes it, the two read as the conversion reads Markdown (./markdown-roundtrip.mjs). What it
// takes, measured: two and a half to five times the conversion's own time, at every size (writing back opens the page as the
// editor does), so not on every file: on one of up to ROUNDTRIP_LIMIT bytes whose conversion took up to ROUNDTRIP_TIME ms (the
// check then some ten seconds at most, well within the worker's time, ./index.mjs convertLimitOf, of twenty seconds and
// more: past it the conversion would go the import's way). GALLERY_ROUNDTRIP_LIMIT (bytes) and GALLERY_ROUNDTRIP_TIME (ms):
// the tests'.
export const ROUNDTRIP_LIMIT = 256 * 1024;
export const ROUNDTRIP_TIME = 2000;
const fixedOr = (name, fallback) => {
  const fixed = Number(process.env[name]);
  return process.env[name] && Number.isFinite(fixed) && fixed >= 0 ? fixed : fallback;
};
export const roundtripLimit = () => fixedOr("GALLERY_ROUNDTRIP_LIMIT", ROUNDTRIP_LIMIT);
export const roundtripTime = () => fixedOr("GALLERY_ROUNDTRIP_TIME", ROUNDTRIP_TIME);
// The file id of the Gallery document the third check writes back (none of the folder's: it is in no folder).
const ROUNDTRIP_FILE = "roundtrip-check";

/**
 * Markdown `md` (the file `file`, its name without its extension `stem`, of the folder at `root` of `dialect`) and the Gallery
 * document `text` it was converted into, written back as 转换为 › Markdown writes it (beside the file): { written, diffs }, `diffs`
 * where the two read otherwise (markdown-roundtrip.mjs roundtripDiffs), none where they read the same.
 */
export async function roundtripCheck(md, text, { file = null, stem = "", root = null, dialect = {} } = {}) {
  const dir = file ? path.dirname(file) : root ?? process.cwd();
  const html = path.join(dir, `${stem || "untitled"}.html`);
  const place = makePlace({ fileId: ROUNDTRIP_FILE, folderId: null, sourcePath: html, baseDir: dir, resourceRoot: root ?? dir, locationRevision: "convert" });
  const { text: written } = await galleryMarkdown(text, { place, targets: {}, root: root ?? dir, stem, dialect, counted: false });
  const { roundtripDiffs } = await import("./markdown-roundtrip.mjs");
  return { written, diffs: roundtripDiffs(md, written, { name: file ? path.basename(file) : `${stem}.md`, dialect }) };
}

/**
 * The conversion worker's job (../worker.mjs `convert`): `from` "gallery-html" into Markdown (`dialect` the folder's) or plain text (galleryOut), or
 * "markdown" into a Gallery document (./markdown-gallery.mjs markdownGallery, on the Markdown page's view, `dialect` the folder's
 * and `wikiTargets` the pictures its embeds name; `legacy`: the import's way, markdownToGallery, what a file past the view's time
 * is converted by), or a data or configuration file into its group's other (MF-18b: ./data.mjs, ./workbook.mjs, ./config.mjs; `kept`
 * what Gallery keeps of a CSV's columns). Resolves to { text, counts, copies? }, { bytes, counts } (a workbook) or { unreadable }.
 */
export async function convertInWorker({ from, to, source, file, stem, place, targets, root, scratch, dialect, wikiTargets = {}, kept = null, legacy = false }) {
  // MF-18b: a CSV and a JSONL into each other, a CSV into a workbook, a JSON and a YAML into each other (nothing here reads a page).
  if (from === "csv" && to === "xlsx") return (await import("./workbook.mjs")).csvToWorkbook(source, { name: file ? path.basename(file) : "", stem, dialect, table: kept });
  if (from === "csv" && to === "jsonl") return (await import("./data.mjs")).csvToJsonl(source, { name: file ? path.basename(file) : "", dialect });
  if (from === "jsonl" && to === "csv") return (await import("./data.mjs")).jsonlToCsv(source);
  if (from === "json" && to === "yaml") return (await import("./config.mjs")).jsonToYaml(source);
  if (from === "yaml" && to === "json") return (await import("./config.mjs")).yamlToJson(source);
  if (from === "gallery-html" && (to === "markdown" || to === "text")) return galleryOut(source, { to, place, targets, root, stem, dialect });
  if (from === "markdown" && to === "gallery-html") {
    if (legacy) return markdownToGallery(file, source, { scratch });
    const started = performance.now();
    const { text, counts, copies, checks } = await (await import("./markdown-gallery.mjs")).markdownGallery(source, { name: file ? path.basename(file) : `${stem ?? ""}.md`, dialect: dialect ?? {}, wikiTargets: wikiTargets ?? {} });
    // The third check (roundtripCheck), on a file up to its limits (null: not made): each place where the Markdown written back
    // reads otherwise said as the second check's (结构有出入); one it could not write back at all, one.
    let roundtrip = null;
    if (Buffer.byteLength(source, "utf8") <= roundtripLimit() && performance.now() - started <= roundtripTime()) {
      try {
        roundtrip = (await roundtripCheck(source, text, { file, stem, root, dialect: dialect ?? {} })).diffs.length;
      } catch {
        roundtrip = 1;
      }
    }
    return { text, counts: roundtrip ? [...counts, ["structure", roundtrip]] : counts, copies, checks: { ...checks, roundtrip } };
  }
  throw new Error(`no conversion from ${from} to ${to} in the worker`);
}
