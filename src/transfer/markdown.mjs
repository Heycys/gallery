import { parseFragment } from "parse5";
import { MD_CALLOUT, PAGE } from "../editor/components/kit.mjs";
import { APART, clipboardOf, tagKind, unitClipboard, writtenApart } from "../editor/components/registry.mjs";
import { WRITERS, heldToWords, unitOpening, wordsIn } from "../editor/page/clipboard/own/writers.mjs";
import { ownInline } from "../editor/page/own.mjs";
import { BLOCK_LEVEL } from "../editor/source/html.mjs";
import { PROPERTIES_ATTRIBUTE, propertiesOf } from "../formats/gallery-html/properties.mjs";
import { anchorsOf } from "../formats/markdown/anchors.mjs";
import { FOOTNOTE_REFERENCE, footnotesIn } from "../shared/footnote-numbers.mjs";
import { FOOTNOTE, FOOTNOTE_BOX } from "../shared/components/footnote.mjs";
import { MARKDOWN_ATOM, MARKDOWN_RAW } from "../shared/components/markdown.mjs";
import { htmlPictureLines } from "../formats/markdown/pictures.mjs";
import { ALIGN_CLOSE, alignHead, classLook } from "../formats/markdown/wraps.mjs";
import { destination } from "../formats/markdown/escape.mjs";
import { PICTURE_RATIO, sizeHint, sizeText, validCrop, writtenShare } from "../shared/markdown-picture.mjs";
import { editProperties, frontMatterOf } from "../formats/markdown/properties.mjs";
import { DROPPED } from "../formats/markdown/sanitize.mjs";
import { inkWords, inksOfClasses } from "../formats/markdown/ink.mjs";
import { HIGHLIGHT_EMOJI } from "../formats/markdown/obsidian-marks.mjs";
import { delimiterAligns, tableLooks, writeNote } from "../formats/markdown/table-looks.mjs";
import { escapeAttribute, escapeText } from "../shared/escape.mjs";
import { codeSpan, splitMarkedCode } from "../shared/code-runs.mjs";
import { currentCatalog } from "../shared/component-catalog.mjs";
import { cellText, readDatabase, readElement } from "../shared/database.mjs";
import { isTitle, nodesOf as frontNodesOf } from "../shared/front-matter.mjs";
import { READING_WIDTH, referencedFile } from "../shared/media.mjs";
import { mentionTakes, noteOf } from "../shared/markdown-cards.mjs";
import { displayText, getValue } from "../shared/grid/types.mjs";
import { editorCore } from "./dom.mjs";

// A database's records as its table view shows them (the kit's own reading of its values, a table's core:
// src/shared/grid/types.mjs): { header, rows }, every column of its JSON in its order, a formula's too (worked out from the
// record's other values, today's date as the export's), a number in its column's format (60%, ¥1,200.00), any
// other value its words as the file writes them (an option its name, a checked box ✓).
function shownRecords(element) {
  const { columns, rows } = readDatabase(readElement(element));
  const byId = Object.fromEntries(columns.map((column) => [column.id, column]));
  const shown = (row, column) => {
    const value = row.values[column.id];
    if (column.type === "formula") return displayText(getValue(row, column, byId), column);
    return column.type === "number" && typeof value === "number" ? displayText(value, column) : cellText(value, column);
  };
  return { header: columns.map((column) => column.name), rows: rows.map((row) => columns.map((column) => shown(row, column))) };
}

// A report as Markdown (with the clipboard's writers, own/writers.mjs, and the ways of a page
// export): its properties (the script in its head, src/formats/gallery-html/properties.mjs) the front
// matter, as written (`---` YAML, `+++` TOML), its `title:` the big title's words; "# <title>" (but where
// the title is the front matter's, or the file's name: titleWritten); then each block, an empty line
// between blocks (none between the items of one list); no empty paragraphs.
//   text        **bold** *italic* ~~strike~~ `code` $formula$ [text](link) (a link whose text is its
//               address: the address); colors and underlines dropped; a line break a new line; a
//               line that would read as a tag or a fence escaped (writers.mjs heldToWords); a link
//               to a heading of the page (#<its block id>) to its anchor as GitHub names it (#slug,
//               src/formats/markdown/anchors.mjs), one to another place of the page as it is, one
//               that opens a detail card its words; a footnote's reference [^label]; a piece of a
//               Markdown file's own source Gallery shows read only (span.doc-md-atom: a wikilink, a
//               comment, HTML it keeps as it was) that source (data-md-src)
//   headings    # … ###### by level
//   lists       "- ", "1. " (from the list's start), "- [ ]  " / "- [x]  ", a task among other items
//               (li[data-md-task]) "- [ ] " / "1. [x] "; what an item holds 4
//               spaces in, an empty line around blocks that are no list; an item of no words over
//               what it holds "&nbsp;" on its line, so that a viewer gives it its line above them as
//               the page does (writers.mjs lineOf); a flowchart (流程图) an ordered list, each
//               node's emoji and title (bold as written) its item's line, its content (what it
//               holds after its title) what its item holds
//   quote       "> " before each line, its blocks (each by its kind's writer) an empty "> " line apart; one marked
//               with GitHub's type (a Gallery document's of before 0.5.2) its "> [!NOTE]" line first
//   highlight   "> [!highlight] 💡" (its background "[!highlight|yellow]", its emoji where it has one), its blocks under it
//               as a quote's (md-highlight: a Markdown page's highlight block, Obsidian's callout of type highlight)
//   callout     of a type "> [!WARNING]" (in an Obsidian vault, `dialect.obsidian`, "> [!warning]"), of none
//               "> [!callout]" (0.5.2), its blocks under it
//   disclosure  <details><summary> and its title, an empty line, its blocks, an empty line, </details>;
//               an Obsidian callout (a quote of its type, copied by this writer) "> [!type]± title" (its
//               metadata "[!type|meta]"), its blocks under it
//   footnotes   their area each footnote's definition, by their numbers: "[^label]: " and its first
//               paragraph, its other blocks 4 spaces in
//   Markdown    a block of a Markdown file's source Gallery shows read only (div.doc-md-raw) that
//               source (data-md-src); a picture of an embed (![[图.png]]) the picture of its file (but in `full`: asEmbed)
//   code        ```language title="its title" … ```, its title in its fence's info string where it has
//               words (showtitle=false where its row is hidden, wrap=false: src/shared/code-fence.mjs); a
//               declared diff (.doc-diff) ```diff with its lines "+", "-", " "; formula block $$ … $$;
//               divider ---
//   table       | a | b |, the "| --- |" line after the first row (each column's alignment, its first
//               row's cell's: ":---", ":---:", "---:"); a merged cell's other slots empty;
//               a database its records' table, every column (a formula's worked out) and each value as
//               its table view shows it (`records`), then each record's body under its title in bold
//   chart card  its title in bold, the chart as an image (`chart`: its picture in the export, else
//               the data its JSON holds, records a table, anything else the JSON fenced), its caption
//   image       ![caption or name](file) and the caption again below; file [name](file);
//               bookmark [title](address), the page's description the line under it; embed [caption
//               or address](address or file); each caption a paragraph below
//   elsewhere   a picture in the text, a list item or a table's cell ![alt](file) where it stands (a
//               cell's in the Markdown table), a figure's on a line of its own before its caption, a
//               report's own widget's after its words (a link's icon none: the link is its text); a
//               link to a file of the report's folder [text](file)
//   columns, sections and a Sheet area's panels: their blocks in turn (a Sheet tab's emoji and name in
//   bold, a line before its panel's blocks); a report's own widget its text, one holding blocks of the
//   editor's those blocks in turn; an instance of a component package what its manifest's `markdown` says
//   detail card no block of the page's flow, opened from a link that is written as its text: after
//               all the blocks, every card something opens in the file's order, a disclosure of its
//               title (one nothing opens shows nowhere, and is left out); one that a list item or a
//               report's own widget holds is none of their words, and what it holds, where no blocks
//               are looked for, such a widget's words
//   what a box holds that no unit stands for  an element by the kind its tag gives it, else as a
//               whole block's words; words straight in it a paragraph (blocksIn)
// The files of the report's folder go into the export beside the page (`media`), linked relative,
// wherever the page names one. Each block is written by the writer of its `clipboard.kind`, the table
// the clipboard's copy uses too (clipboard/own/writers.mjs); what follows here is what is the page's:
// inline text with its pictures and files, blocks in turn and held under an item.
//
// `full` (转换为 › Markdown alone: src/transfer/convert/documents.mjs galleryMarkdown, whose file is to be read on in a
// Markdown page or Obsidian, as written as it can be; an export and a copy are for other programs, where tags in plain
// text would be in the way) writes besides: <sub>, <sup>, <u>, <kbd> as HTML, the kit's yellow highlight ==x== in a vault
// (`dialect.obsidian`) and <mark> elsewhere, an inline element of the document's own (src/editor/page/own.mjs) as HTML
// around its words (and an abbr, a cite… the page shows as its words, documents.mjs keptKeys; an anchor of no address,
// <a name>, an empty one too); a picture's title after its address, ![alt](src "title"); a whole block of the document's
// own HTML (and an element no unit stands for) as its source in the file (`sourceOf`), its empty lines left out, where
// nothing in it would come alive (no element sanitize.mjs drops, no on* attribute, no javascript:, vbscript: or data:
// address: liveHtml) and none of its text depends on an empty line (pre, textarea); a picture's width, side and title as
// the Markdown page writes them (pictures.mjs htmlPictureLines); the comments between blocks (each once: commentsBy); the
// tables' looks in the note at the end (table-looks.mjs); a paragraph's or a heading's alignment and indent (components/align.mjs)
// as a Markdown page writes them (052-md-align: src/formats/markdown/wraps.mjs), those of one look side by side in one
// `<div align="center" style="margin-left: 2em">`, an empty line, their Markdown, an empty line, `</div>` (`aligned` told of
// each, documents.mjs: its look is not lost); the page's description in the front matter's `description`. In
// a vault whose line breaks are not strict (`dialect.breaks`) the caller writes a <br> as a line break of its own
// (documents.mjs).

const FORMULA = /^\s*\\\(([\s\S]*)\\\)\s*$/;
const INDENT = "    ";
// What stands in a box and is not written there: what shows no words, what is written apart, the
// header (written first), the page's title (the first line) and an Obsidian callout's title row (its `[!type]` line's).
const NOT_WRITTEN = ["script", "style", "template", "noscript", APART, PAGE.header, `${PAGE.header} > h1`, MD_CALLOUT.headAt].join(", ");
// The "<" of HTML the writer itself puts in a line (a tag, a piece of a file's source), while heldToWords holds a line's
// leading "<" to being words: a character no report writes.
const TAG = String.fromCharCode(0xe0b6);
const tagged = (html) => html.replaceAll("<", TAG);
// A footnote's reference, an atom of a Markdown file's own source.
const REFERENCE = FOOTNOTE_REFERENCE;
const SOURCE_ATOM = `.${MARKDOWN_ATOM}[data-md-src]`;
// The elements written as HTML in `full`, around their Markdown (the colors of words: inlineOf, ink.mjs).
const HTML_FORMATS = new Set(["sub", "sup", "u", "kbd"]);
const VOID = new Set(["br", "img", "wbr", "hr", "input"]);
// A <kbd> of no attribute the conversion keeps (documents.mjs keptKeys: the page would show it as inline code, natural.mjs),
// and an <abbr>, a <cite>… the page would show as its words, carry this while they are written, and are written without it.
export const KEPT_KEY = "data-gallery-kept";
// What a whole block's HTML holds that would come alive in a Markdown file's reader: an element the Markdown page's
// sanitizer drops (sanitize.mjs DROPPED), an on* attribute, an address of a scheme that runs (javascript:, vbscript:, data:).
const LIVE_SCHEME = /(?:^|[\s,])(?:javascript|vbscript|data|livescript):/i;
const ADDRESSES = new Set(["href", "src", "action", "formaction", "xlink:href", "poster", "background", "srcset", "data", "cite", "longdesc", "lowsrc", "dynsrc", "usemap", "ping", "manifest", "codebase", "archive", "classid", "profile", "icon"]);
const CONTROLS = new RegExp(`[${String.fromCharCode(0)}-${String.fromCharCode(32)}${String.fromCharCode(127)}]`, "g");
/** Whether element `element` (or what it holds) has anything a Markdown file's reader would run or load as code. */
export function liveHtml(element) {
  return [element, ...element.getElementsByTagName("*")].some((each) => DROPPED.has(each.localName)
    || [...each.attributes].some(({ name, value }) => /^on/i.test(name) || (ADDRESSES.has(name.toLowerCase()) && LIVE_SCHEME.test(value.replace(CONTROLS, "")))));
}
/**
 * The lines a whole block `element` is written as in `full` (its source `source`, as the file has it): its source, its empty
 * lines left out (an empty line ends an HTML block of Markdown), or null where it cannot stand so (liveHtml, or a pre, a
 * textarea, a listing in it, whose words may hold an empty line).
 */
export function htmlBlockLines(element, source) {
  if (typeof source !== "string" || !source.trim() || liveHtml(element)) return null;
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  if (lines.some((line) => !line.trim()) && element.querySelector("pre, textarea, listing")) return null;
  return lines.filter((line) => line.trim()).map((line, index) => (index === 0 ? line.trimStart() : line).replaceAll(` ${KEPT_KEY}=""`, ""));
}

// What src/transfer/convert/markdown-gallery.mjs writes between the blocks of the page it makes (each on a line of its own, four
// spaces in): two of a Markdown file's HTML block it writes as they stood.
const CONVERTED_GAP = "\n    ";
// What the page reading a document puts on its elements (the editor's marks), none of the file's.
const PAGE_MARK = /^(?:contenteditable|data-ge-|data-rs-)/;
// The inline elements a cell of a table written as HTML may hold (none of a class: a look of the kit's is no HTML of its own).
const PLAIN_INLINE = new Set(["strong", "b", "em", "i", "s", "del", "u", "code", "kbd", "sub", "sup", "a", "br", "abbr", "cite", "span"]);
/**
 * The attributes of element `element` (a page's) Markdown has no way to write: all but the editor's marks, Gallery's block id,
 * Gallery's marks of what a Markdown file wrote (data-md-…: a title's source, a callout's type, a task) and a class of Gallery's
 * own alone (doc-…: its looks, said as such). [{ name, value }].
 */
export const ownAttributes = (element) => [...element.attributes].filter(({ name, value }) => !PAGE_MARK.test(name) && name !== "data-block-id" && !name.startsWith("data-md-")
  && !(name === "class" && value.trim().split(/\s+/).every((one) => !one || one.startsWith("doc-"))));
// Whether `element` holds what Gallery alone writes (a class of the kit's, a footnote's reference, a piece of a Markdown file's
// source, a formula, a block of the editor's), which a block written as HTML would carry into the Markdown as no reader's.
const galleryMarked = (element) => Boolean(element.querySelector('[class*="doc-"], [data-md-fn], [data-md-src], [data-md-kind], [data-ge-unit]'));
/**
 * The lines a paragraph or a heading of the document's own HTML is written as in `full` (its source `source` as the page reads
 * it): a <p> or an <h1>…<h6> of an attribute Markdown has no way to write (a style, an align, an id, a title…: ownAttributes)
 * as its source (htmlBlockLines), as a whole block of the document's own is; null for any other (the big title too), or one
 * holding what Gallery alone writes (its words written, its look said lost: src/transfer/convert/documents.mjs
 * markdownLossCounts).
 */
export function ownParagraphLines(element, source) {
  if (!OWN_TEXT_BLOCK.test(element.localName) || element.closest("header") || ownAttributes(element).length === 0 || galleryMarked(element)) return null;
  return htmlBlockLines(element, source);
}
/** The text blocks ownParagraphLines writes as their HTML (by their tag). */
export const OWN_TEXT_BLOCK = /^(?:p|h[1-6])$/;
/**
 * The line a table is written as in `full` where Markdown's table cannot hold it: one whose first row is no header (a Markdown
 * table's first row is its header), of plain cells (words, a format or a link; no class, no merged cell, no block), as HTML on
 * one line, each cell's words as the page holds them; null for any other.
 */
export function headerlessTableLines(unit) {
  const table = unit.matches("table") ? unit : unit.querySelector(":scope > table");
  if (!table || table.querySelector("table, th, [colspan], [rowspan], caption, colgroup") || galleryMarked(table)) return null;
  const rows = [...table.querySelectorAll(":scope > tbody > tr, :scope > thead > tr, :scope > tr")];
  if (rows.length === 0) return null;
  const cells = rows.flatMap((row) => [...row.children]);
  const plain = (element) => [...element.getElementsByTagName("*")].every((each) => PLAIN_INLINE.has(each.localName) && ownAttributes(each).every(({ name }) => (each.localName === "a" ? name === "href" || name === "title" : name === "title" || name === "style")));
  if ([...rows, ...cells].some((each) => ownAttributes(each).length > 0 || each.hasAttribute("class") && each.getAttribute("class").trim()) || !cells.every(plain)) return null;
  const inner = (cell) => {
    const copy = cell.cloneNode(true);
    for (const each of [copy, ...copy.getElementsByTagName("*")]) for (const { name } of [...each.attributes]) if (PAGE_MARK.test(name) || name === "data-block-id") each.removeAttribute(name);
    return copy.innerHTML.replace(/\s*\n\s*/g, " ");
  };
  return [`<table>${rows.map((row) => `<tr>${[...row.children].map((cell) => `<td>${inner(cell)}</td>`).join("")}</tr>`).join("")}</table>`];
}

// Inline HTML (serializeInner's, its pictures kept) as Markdown; `media` as reportMarkdown's; `linkOf(href)` what a link
// within the page (#…) is written as (an address, or null: its words alone); `full`, `dialect`, `escape` as markdownWriter's.
function inlineOf(html, { media, fileOf, linkOf = () => null, full = false, dialect = null, escape = null }) {
  const template = globalThis.document.createElement("template");
  template.innerHTML = html ?? "";
  const startTag = (element) => tagged(`<${element.localName}${[...element.attributes].filter(({ name }) => !/^on/i.test(name) && name !== KEPT_KEY).map(({ name, value }) => ` ${name}="${escapeAttribute(value)}"`).join("")}>`);
  const linked = (link) => {
    const href = link.getAttribute("href") ?? "";
    return href.startsWith("#") ? linkOf(href) : href || null;
  };
  // `own`: in an element of the document's own, whose words the editor writes as the file has them (not as the page holds them).
  const walk = (node, own = false) => [...node.childNodes].map((child) => {
    if (child.nodeType === 3) return (own && escape ? escape(child.data) : child.data).replace(/ /g, " ");
    if (child.nodeType !== 1) return "";
    if (child.matches(REFERENCE)) return `[^${child.getAttribute("data-md-fn")}]`;
    // A piece of a Markdown file's source (a wikilink, a comment, HTML kept as it was): that source; a picture of an embed so
    // where the conversion writes it (asEmbed), else the picture of its file (below).
    if (child.matches(SOURCE_ATOM) || (child.localName === "img" && child.hasAttribute("data-md-src") && asEmbed({ full, dialect }))) return tagged(child.getAttribute("data-md-src"));
    if (child.matches(".doc-math-inline")) {
      const tex = FORMULA.exec(child.textContent)?.[1];
      return tex !== undefined ? (tex.trim() ? `$${tex.trim()}$` : "") : child.textContent;
    }
    // An inline element of the document's own (`full`): its tags as written, its words Markdown between them.
    if (full && ownInline(child.localName, [...child.attributes].map(({ name, value }) => ({ name, value })), Boolean(child.textContent.trim()))) {
      return VOID.has(child.localName) ? startTag(child) : `${startTag(child)}${walk(child, true)}${tagged(`</${child.localName}>`)}`;
    }
    // `full`: a page block a Markdown page takes as one (052-md-links: src/shared/markdown-cards.mjs), its link and the comment that
    // says so right after it, [其他页面](其他.html)<!-- gallery:mention -->; its target (a Native ID) none of the Markdown's.
    if (full && child.matches("a.doc-link-mention")) {
      const title = (child.querySelector(".doc-link-mention-title") ?? child).textContent.replace(/\s+/g, " ").trim();
      const href = child.getAttribute("href");
      if (title && mentionTakes(href)) return `[${bracketed(title)}](${destination(href)})${tagged(noteOf("mention"))}`;
    }
    // `full`: a picture or a link of an attribute Markdown has no way to write (a width, an align; a name, a target): its tags
    // as written, a link's words Markdown between them (the plan's B7, B11).
    if (full && (child.localName === "img" || (child.localName === "a" && child.hasAttribute("href"))) && unwrittenIn(child)) {
      return child.localName === "img" ? tagged(htmlTagOf(child)) : `${tagged(htmlTagOf(child))}${walk(child, own)}${tagged("</a>")}`;
    }
    if (child.localName === "img") {
      const src = child.getAttribute("src");
      return src ? `![${bracketed(child.getAttribute("alt") ?? "")}](${media(src, "image", fileName(src))}${full ? linkTitle(child.getAttribute("title")) : ""})` : "";
    }
    if (child.matches("a.doc-link-mention")) {
      const title = (child.querySelector(".doc-link-mention-title") ?? child).textContent.replace(/\s+/g, " ").trim();
      return child.getAttribute("href") ? `[${title || child.getAttribute("href")}](${child.getAttribute("href")})` : title;
    }
    // A list in a table's cell (单元格里的列表; 052-md-table-cells): as GitHub and Obsidian both draw one there, and as a Markdown
    // page writes one (src/formats/markdown/words.mjs), <ul><li>…</li></ul> (<ol>), each item's words Markdown between its tags.
    if (child.localName === "ul" || child.localName === "ol") {
      const items = [...child.children].filter((item) => item.localName === "li").map((item) => `${tagged("<li>")}${walk(item, own).trim()}${tagged("</li>")}`);
      return items.length ? `${tagged(`<${child.localName}>`)}${items.join("")}${tagged(`</${child.localName}>`)}` : "";
    }
    const inner = walk(child, own);
    if (child.localName === "br") return "\n";
    // An anchor of no address (<a name>, <a id>: a place others link to, empty or of words) as written in `full` (the plan's
    // B11); one of none, or elsewhere, its words.
    if (child.localName === "a" && !child.hasAttribute("href")) return full && child.attributes.length > 0 ? `${startTag(child)}${inner}${tagged("</a>")}` : inner;
    if (!inner.trim()) return inner;
    const [lead, body, tail] = [inner.match(/^\s*/)[0], inner.trim(), inner.match(/\s*$/)[0]];
    if (full && HTML_FORMATS.has(child.localName)) return `${lead}${tagged(`<${child.localName}>`)}${body}${tagged(`</${child.localName}>`)}${tail}`;
    // `full`: the colors of words, as a Markdown page writes them (052-md-marks: src/formats/markdown/ink.mjs): a text color
    // <span style="color: #…"> outside, a background <span style="background-color: #…"> inside it, the light value of the color;
    // a yellow background <mark> (in a vault ==…==, a background of Obsidian's colours ==🔴…==).
    const inks = full && child.localName === "span" && ownAttributes(child).length === 0 ? inksOfClasses((child.getAttribute("class") ?? "").split(/\s+/)) : null;
    if (inks) return `${lead}${inks.reduceRight((words, ink) => inkWords(words, ink, { obsidian: Boolean(dialect?.obsidian), emoji: HIGHLIGHT_EMOJI, tag: tagged }), body)}${tail}`;
    switch (child.localName) {
      case "strong": case "b": return `${lead}**${body}**${tail}`;
      case "em": case "i": return `${lead}*${body}*${tail}`;
      case "s": case "del": case "strike": return `${lead}~~${body}~~${tail}`;
      case "code": return `${lead}${codeSpan(body)}${tail}`; // a backtick in it fenced by more
      case "a": {
        const href = linked(child);
        if (!href) return inner; // a detail card's entry
        if (href.startsWith("#")) return `${lead}[${body}](${href})${tail}`; // a place of the page: a heading's anchor, else as written
        if (fileOf(href)) return `${lead}[${body}](${media(href, "file", child.getAttribute("download") || fileName(href))})${tail}`;
        return body === href ? `${lead}${href}${tail}` : `${lead}[${body}](${href})${tail}`;
      }
      default: return child.classList.contains("doc-tab") ? ` ${inner}` : inner; // small text's end part
    }
  }).join("");
  // Inline code with a mark on part of its words, or a link: a code of each run inside its marks (shared/code-runs.mjs). A
  // link is written as one where it goes somewhere (not a detail card's entry).
  return heldToWords(walk(splitMarkedCode(template.content, { links: (link) => Boolean(linked(link)) })).replace(/[ \t]+\n/g, "\n").trim()).replaceAll(TAG, "<");
}

// The attributes Markdown writes of a picture (![alt](src "title")) and of a link ([words](href "title"); a file's name, download,
// is the page's).
const WRITTEN_ATTRIBUTES = { img: new Set(["src", "alt", "title"]), a: new Set(["href", "title", "download"]) };
/** The attributes of `element` (ownAttributes) a file's HTML is written with: no on* attribute (never written), no mark of ours. */
const keptAttributes = (element) => ownAttributes(element).filter(({ name }) => !/^on/i.test(name) && name !== KEPT_KEY);
/** Whether picture or link `element` has an attribute of its own (keptAttributes) Markdown has no way to write. */
const unwrittenIn = (element) => keptAttributes(element).some(({ name }) => !WRITTEN_ATTRIBUTES[element.localName].has(name));
/** `element`'s start tag as the file has it: its keptAttributes. */
const htmlTagOf = (element) => `<${element.localName}${keptAttributes(element).map(({ name, value }) => ` ${name}="${escapeAttribute(value)}"`).join("")}>`;

/**
 * Whether a picture of an Obsidian embed (img[data-md-src]: ![[图.png]]) is written as that source: in `full` alone (转换为 ›
 * Markdown, whose file is read on where it was; the plan's C2), and there not in a folder known to be no vault (`dialect`
 * { obsidian: false }), where no reader knows ![[ ]]. Elsewhere (an export, a copy, gallery read) the picture of its file, so
 * that an export carries the file and other programs show it.
 */
const asEmbed = ({ full, dialect }) => Boolean(full) && dialect?.obsidian !== false;
/** A picture's or a link's title (null: none) as Markdown writes it after the address: ` "title"`, its " and \ escaped, one line. */
const linkTitle = (title) => (typeof title === "string" ? ` "${title.replace(/\s*[\r\n]+\s*/g, " ").replace(/[\\"]/g, "\\$&")}"` : "");

// `node` without what is written apart from the page's flow: the node itself when it holds none.
function withoutApart(node) {
  if (!node.querySelector(APART)) return node;
  const copy = node.cloneNode(true);
  for (const each of copy.querySelectorAll(APART)) each.remove();
  return copy;
}

const text = (node) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
// The name a file is linked by: the last part of its address.
const fileName = (src) => src.replace(/[?#].*$/, "").split("/").pop();
// Text inside a picture's [ ], its brackets (and backslashes) escaped, so that an alt closes nothing.
const bracketed = (said) => said.replace(/[\\[\]]/g, "\\$&");
// An inline formula of the kit's.
const FORMULA_SPAN = "span.doc-math-inline";
// Where each picture (or formula: withPictures) of a block stands while the editor writes its text (<n>: a
// character no report writes).
const PICTURE = /(\d+)/g;

/**
 * Report `document` (opened: dom.mjs openReport) as Markdown, its title `title` (as written: `plainTitle` its words, the
 * properties' `title:` is written with; by default the big title's as the page shows them, its h1's words, never `title`
 * itself, which gallery read and gallery export take of the file's HTML, entities and all). media(src, kind,
 * name): the link from the page's file to a file of the report's folder put in the export (kind
 * "image" or "file", `name` what it is called), or the address itself for a web page; chart(card):
 * the link to the picture of a chart card, or null. fileOf(href): the file of the document's folder a link names, or null
 * (its place's rule: src/core/resources.mjs fileReference; the old layout's, shared/media.mjs referencedFile, for a
 * caller with no place, gallery read's part of a page until 3d). `stem`: the name of the document's file without its
 * extension (titleWritten), where it is known; `full`, `dialect`, `sourceOf`, `escape` and `aligned` as markdownWriter's.
 */
export async function reportMarkdown(document, { title, plainTitle = null, media = (src) => src, chart = () => null, fileOf = referencedFile, stem = null, full = false, dialect = null, sourceOf = null, gapOf = null, escape = null, aligned = null }) {
  const big = bigTitleOf(document);
  const words = plainTitle ?? (big ? text(big) : title) ?? "";
  const description = full ? descriptionOf(document) : "";
  const front = frontMatterLines(document, { title: words, description });
  const titled = titleWritten(document, { title: words, titled: front.titled, stem, dialect });
  const { lines, blocksIn, how, ending } = await markdownWriter(document, { media, chart, fileOf, full, dialect, sourceOf, gapOf, escape, aligned, titleHeading: titled ? title || "Untitled" : null });
  const header = document.querySelector(".doc-header");
  const headerLines = header ? lines(blocksIn(header)) : [];
  const main = document.querySelector("main");
  const body = lines(main ? blocksIn(main) : []);
  const apart = writtenApart(document).flatMap(({ element, clipboard }) => ["", ...WRITERS[clipboard.kind].exported(element, how, clipboard)]);
  const parts = [front.lines, titled ? [`# ${title || "Untitled"}`] : [], headerLines, body].filter((part) => part.length > 0);
  const note = ending();
  return [...parts.flatMap((part, index) => [...(index > 0 ? [""] : []), ...part]), ...apart, ...(note ? ["", ...note] : [])].join("\n");
}

/** The big title's element (the header's h1), or null. */
const bigTitleOf = (document) => document.querySelector(PAGE.title);

/** The page's description (its head's meta), the words `full` writes in the front matter's `description:`. */
export const descriptionOf = (document) => document.querySelector('head meta[name="description"]')?.getAttribute("content")?.trim() ?? "";

/**
 * The front matter `document`'s properties are written as (the script in its head: src/formats/gallery-html/properties.mjs),
 * as written (`---` YAML, `+++` TOML), but its `title:` (one of words at the top level) the big title's words `title` where
 * it says other (the big title is the document's title: docs/folders.md "Properties"), and `description` (`full`'s, the
 * page's description) its `description:`, one added at its end where it has none, a front matter made of it where the
 * document has none. What front-matter-write.mjs refuses to write (a front matter it cannot read: locked) stays as it is.
 * { lines, titled (whether it has a title), retitled (whether its title said other words, now the big title's: lost),
 * described (whether it says `description`, none given: true) }.
 */
export function frontMatterLines(document, { title = "", description = "" } = {}) {
  const script = document.head?.querySelector(`script[${PROPERTIES_ATTRIBUTE}]`);
  const properties = script ? propertiesOf(`<!DOCTYPE html><html><head>${script.outerHTML}</head><body></body></html>`) : null;
  const fence = properties?.kind === "toml" ? "+++" : "---";
  let file = properties?.kind && typeof properties.inner === "string" ? `${fence}\n${properties.inner.replace(/\r\n?/g, "\n")}${properties.inner ? "\n" : ""}${fence}\n` : "";
  const rowOf = (key) => {
    const model = file ? frontMatterOf(file) : null;
    if (!model || model.locked) return { model, row: null };
    return { model, row: [...frontNodesOf(model)].find((node) => node.kind === "entry" && node.level === 0 && node.key === key && (key !== "title" || isTitle(node))) ?? null };
  };
  const edited = (op) => {
    const result = editProperties(file, op);
    if (!result.refused) file = result.file;
  };
  const { model, row: titleRow } = rowOf("title");
  const squeezed = (words) => String(words ?? "").replace(/\s+/g, " ").trim();
  const retitled = Boolean(titleRow && squeezed(title) && squeezed(titleRow.text) !== squeezed(title));
  if (retitled) edited({ op: "text", at: [titleRow.line, titleRow.col], text: title, hash: model.hash });
  // A `description:` of words at the top level saying `description`.
  const says = (row) => row?.kind === "entry" && (row.type === "text" || row.type === "empty") && squeezed(row.text) === squeezed(description);
  if (description) {
    const { model: now, row } = rowOf("description");
    if (row ? !says(row) : !now?.locked) {
      edited(row ? { op: "text", at: [row.line, row.col], text: description, hash: now.hash } : { op: "insert", where: "end", key: "description", value: description, hash: now?.hash ?? "" });
    }
  }
  // Whether it holds the description now: not where front-matter-write.mjs refused (a front matter it cannot read, a
  // `description:` of a list or a map), which the conversion says is lost (src/transfer/convert/documents.mjs).
  const described = !description || says(rowOf("description").row);
  return { lines: file ? file.replace(/\n$/, "").split("\n") : [], titled: Boolean(titleRow), retitled, described };
}

/** The element of `document` a link #`id` goes to: a block of that id (data-block-id: Gallery's), else that of that id. */
export function placeIn(document, id) {
  for (const element of document.querySelectorAll("[data-block-id]")) if (element.getAttribute("data-block-id") === id) return element;
  return document.getElementById(id);
}

/**
 * Whether the big title is written as "# title" (the user's D16, 2026-12-14): by where it came from, where a Markdown file
 * converted made it (h1's data-md-title): its front matter's (none: the front matter says it, unless the front matter has
 * no title now), its heading's (written), its file's name (none while it is still the file's name, `stem`); one of no mark
 * (a document Gallery made, or its mark gone): none where the properties have a title (`titled`) or, in a vault
 * (`dialect.obsidian`), where it is the file's name (Obsidian shows that above the page), else written. `title`: its words.
 */
export function titleWritten(document, { title = "", titled = false, stem = null, dialect = null } = {}) {
  const mark = bigTitleOf(document)?.getAttribute("data-md-title");
  // An empty title shows as the file's name (gallery read and 转换为 call it so).
  const isStem = typeof stem === "string" && stem !== "" && (title.trim() === stem || title.trim() === "");
  if (mark === "front-matter") return !titled;
  if (mark === "heading") return true;
  if (mark === "file") return !isStem;
  if (titled) return false;
  return !(dialect?.obsidian && isStem);
}

/**
 * What writes report `document` (opened: dom.mjs openReport) as Markdown, a part of it at a time (`media`
 * and `chart` as reportMarkdown's): { lines(units), block(unit), blocksIn(box), how, ending() }, a unit's or a
 * box's blocks as reportMarkdown writes them in the page (gallery read writes a part of a page so); ending(), the lines
 * after all of them (`full`: the note of the tables' looks written, or null). `full`: as written as Markdown can be (the
 * conversion's, above); `dialect`: the folder's the Markdown is written for (dialectOf: { obsidian, breaks }), where
 * known; `sourceOf(element)`: an element's source as the file has it (read-view.mjs openForReading's text and placeOf),
 * for `full`; `titleHeading`: the big title's words where it is written as a heading (a heading's anchor counts it);
 * `escape(words)`: the words of an element of the document's own (`full`) as Markdown is to read them as words (the
 * conversion's: the page's other words it has escaped already, documents.mjs asMarkdownWords); `aligned(unit)`, told of each
 * paragraph and heading `full` writes in a run's `<div>` (its alignment and indent kept: documents.mjs markdownLossCounts).
 */
export async function markdownWriter(document, { media = (src) => src, chart = () => null, fileOf = referencedFile, full = false, dialect = null, sourceOf = null, gapOf = null, titleHeading = null, escape = null, aligned = null } = {}) {
  const { UNIT, unitsOf, serializeInner, nestedBlocks, isHost } = await editorCore();
  const inline = (html) => inlineOf(html, { media, fileOf, linkOf, full, dialect, escape });

  // A link within the page (#<block id>): to a heading, its anchor as GitHub names it (anchors.mjs: the headings of the
  // Markdown in turn, the big title first where it is written, a repeated one counted); to a detail card, its words
  // alone (the card is written after the page's blocks); to any other place, as it is written.
  let anchors = null;
  const anchorOf = (id) => {
    if (!anchors) {
      const headings = [...document.querySelectorAll("main :is(h1, h2, h3, h4, h5, h6)[data-ge-unit]")].filter((heading) => !heading.closest(`${APART}, .${MARKDOWN_RAW}`) && !heading.matches(PAGE.title));
      const slugs = anchorsOf([...(titleHeading !== null ? [titleHeading] : []), ...headings.map(text)]);
      anchors = new Map();
      headings.forEach((heading, index) => {
        for (const name of [heading.getAttribute("data-block-id"), heading.id]) if (name && !anchors.has(name)) anchors.set(name, slugs[index + (titleHeading !== null ? 1 : 0)]);
      });
    }
    return anchors.get(id) ?? null;
  };
  function linkOf(href) {
    let id = href.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // as written
    }
    if (!id) return null;
    const anchor = anchorOf(id);
    if (anchor !== null) return `#${anchor}`;
    const target = placeIn(document, id);
    return target?.closest(`dialog, ${APART}`) ? null : href;
  }

  // The footnotes of an area, in their numbers' order (src/shared/footnote-numbers.mjs, the rule the page numbers them by:
  // by where each is first referred to in the page, those its footnotes refer to after), those numbered by no one (none
  // refers to it, a label's second) last, in the order of the page.
  function notes(area) {
    const { notes: first, numbers } = footnotesIn(document.querySelector("main") ?? document);
    const label = (element) => element.getAttribute(FOOTNOTE);
    const footnotes = [...area.children].filter((child) => child.matches(`.${FOOTNOTE_BOX}[${FOOTNOTE}]`));
    const numbered = footnotes.filter((element) => first.get(label(element)) === element && numbers.has(label(element))).sort((a, b) => numbers.get(label(a)) - numbers.get(label(b)));
    return [...numbered, ...footnotes.filter((element) => !numbered.includes(element))];
  }

  // `full`: the tables' looks (table-looks.mjs), each table written by its place among the Markdown's tables and its
  // header row as written, put in the note at the end.
  const looks = [];
  let tables = 0;
  function tableLooksOf(unit, written) {
    tables++;
    const source = sourceOf?.(unit);
    if (!full || typeof source !== "string") return;
    let wrap = null;
    try {
      wrap = parseFragment(source).childNodes.find((node) => node.tagName);
    } catch {
      return;
    }
    const found = wrap?.tagName === "div" ? tableLooks(wrap) : null;
    if (!found?.ok || !found.looks) return;
    const cellsOf = (line) => (line ?? "").replace(/^\s*\|/, "").replace(/\|\s*$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim());
    const head = cellsOf(written[0]);
    // A table of a merged cell: its delimiter row says each column's alignment as the Markdown page reads and writes it
    // (table-looks.mjs delimiterAligns), against which the note says its cells' own.
    const aligns = found.looks.merged ? delimiterAligns(wrap) : null;
    if (aligns && cellsOf(written[1]).length === aligns.length) written[1] = `| ${aligns.map((align) => ({ left: ":---", center: ":---:", right: "---:" })[align] ?? "---").join(" | ")} |`;
    looks.push({ table: tables, head, looks: found.looks });
  }
  // `full`: a cropped picture's line of the note (052-md-image, table-looks.mjs: its place among the picture blocks, its address
  // as written, the picture it was cropped from, carried along as any picture, and the box kept), as the Markdown page writes it.
  const crops = [];
  let pictureBlocks = 0;
  function noteCrop({ src, original, crop, embed }, kind) {
    pictureBlocks++;
    if (full && original && validCrop(crop) && embed === null) crops.push({ image: pictureBlocks, src: media(src, kind, fileName(src)), original: media(original, kind, fileName(original)), crop });
  }
  const ending = () => {
    const note = full ? writeNote(looks, "\n", [], [], crops) : null;
    return note ? note.split("\n") : null;
  };

  // `full`: a picture's width, side and title, as the Markdown page writes them (pictures.mjs), where `![alt](src)` cannot
  // say them; its caption (`caption`, its words: 052-md-image, the user's 转换时图注可变成独立段落) a figure's, as the page
  // writes one (`<figure>`, its picture, `<figcaption>`), the caption going with the picture (block()'s).
  function pictureLines(unit, caption = "") {
    const img = unit.querySelector(":scope > img, :scope > a > img");
    if (!img) return null;
    const src = img.getAttribute("src");
    const kinds = [...unit.classList];
    const side = kinds.includes("doc-image--left") ? "left" : kinds.includes("doc-image--right") ? "right" : "center";
    const share = /(?:^|;)\s*--doc-span\s*:\s*([^;]+)/.exec(unit.getAttribute("style") ?? "")?.[1].trim() ?? null;
    const link = img.parentElement.localName === "a" ? img.parentElement : null;
    const title = img.getAttribute("title");
    if (!src || (side === "center" && share === null && title === null && !link && !caption)) return null;
    // In an Obsidian vault (`dialect.obsidian`: 转换为 › Markdown in one), a centred picture of a width in Obsidian's words, as the
    // vault's page writes it (formats/markdown/blocks.mjs vaultLabel, S8 of the Obsidian alignment): `![alt|200](src)`, a shape
    // of its height `|200x100`, words that are their size alone (`![200x100](src)`); an alt with a `|` or a line break the HTML.
    // Its width the share as the file holds one (writtenShare: none for one that is no number, a whole reading width at most:
    // `|712`, as the page writes it, blocks.mjs sizeOf); one of none as the HTML says it (S8's check).
    // Not one whose figure carries an align (`<figure class="doc-image" align="center">`): the document's own HTML it was made of
    // (natural.mjs makes a figure of a <p> or a <div> of one picture, its attributes kept; no image block of Gallery's has one),
    // as the conversion keeps each element of a Markdown file's HTML block of several as the file wrote it (markdown-gallery.mjs,
    // the README's `<p align="center"><img width="250"></p>` right above an `<h1 align="center">`): its HTML, as the vault's page
    // keeps the HTML the file had (blocks.mjs `was`). Obsidian shows that align and has no words of its own for one, and written
    // in its words the picture would leave the HTML block it stood in (`together`): read back a picture of its own, the third
    // check's 结构有出入 (md-roundtrip, 2026-12-18).
    const alt = img.getAttribute("alt") ?? "";
    const address = media(src, "image", fileName(src));
    const written = share === null ? null : writtenShare(share);
    if (dialect?.obsidian === true && side === "center" && written !== null && !link && !caption && !/[|\r\n]/.test(alt) && !unit.hasAttribute("align")) {
      const shape = new RegExp(`(?:^|;)\\s*${PICTURE_RATIO}\\s*:\\s*(\\d{1,5})\\s*/\\s*(\\d{1,5})`).exec(unit.getAttribute("style") ?? "");
      const width = Math.max(1, Math.round(Math.min(1, Number(written)) * READING_WIDTH));
      const size = shape && Number(shape[1]) === width ? { width, height: Number(shape[2]) } : { width, height: null };
      const own = sizeHint(alt);
      const words = alt.replace(/[[\]\\]/g, (ch) => `\\${ch}`);
      const label = own && own.width === size.width && own.height === size.height ? words : `${words}|${sizeText(size)}`;
      return Object.assign([`![${label}](${destination(address)}${linkTitle(title)})`], { markdown: true }); // (Markdown's own: no HTML block of the file's, `together`)
    }
    return htmlPictureLines({ src: address, alt, title, share, side, href: link?.getAttribute("href") ?? null, linkTitle: link?.getAttribute("title") ?? null, caption });
  }
  // A text block's or a cell's HTML as the editor writes it (serializeInner), its pictures kept: the
  // editor writes none (a block holding one is read-only), and in the Markdown they are content; so are
  // the formulas of a block the page does not edit (one holding a picture, or a page block of a document
  // not there), which the editor holds as no whole of their own (no data-ge-atom) and writes as words; and an anchor of no
  // address and no words (<a id="top"></a>, a place others link to), which it writes as nothing (`full` writes it: inlineOf).
  const KEPT = `img, ${FORMULA_SPAN}:not([data-ge-atom]), a:not([href])`;
  // (A picture's attributes besides: `full`'s, those of its own Markdown has no way to write, its width, its align… inlineOf.)
  const KEPT_PICTURE = new Set(["src", "alt", "title", "data-md-src"]);
  // (A cell's picture the page shows is kept from being dragged out, draggable="false": the page's, never the file's, as its
  // data-ge-src says: components/table/ showPictures, 052-md-table-cells.)
  const pageDraggable = (element, name) => name === "draggable" && element.hasAttribute("data-ge-src");
  const keptIn = (node) => [...node.querySelectorAll(KEPT)].filter((element) => element.localName !== "a" || (!element.textContent.trim() && element.children.length === 0));
  const attributesOf = (element, names) => names.map((name) => (element.hasAttribute(name) ? ` ${name}="${escapeAttribute(element.getAttribute(name))}"` : "")).join("");
  const keptMarkup = (element) => (element.localName === "img"
    ? `<img src="${escapeAttribute(element.getAttribute("src") ?? "")}" alt="${escapeAttribute(element.getAttribute("alt") ?? "")}"${attributesOf(element, ["title", "data-md-src", ...(full ? keptAttributes(element).map(({ name }) => name).filter((name) => !KEPT_PICTURE.has(name) && !pageDraggable(element, name)) : [])])}>`
    : element.localName === "a" ? `<a${attributesOf(element, [...element.attributes].map(({ name }) => name).filter((name) => !name.startsWith("data-ge-")))}></a>`
      : `<span class="doc-math-inline">${escapeText(element.textContent)}</span>`);
  const withPictures = (host) => {
    const node = withoutApart(host);
    const kept = keptIn(node);
    if (kept.length === 0) return serializeInner(node);
    const copy = node.cloneNode(true);
    keptIn(copy).forEach((element, index) => element.replaceWith(`${index}`));
    return serializeInner(copy).replace(PICTURE, (_, index) => keptMarkup(kept[index]));
  };
  const own = (host) => inline(withPictures(host));
  // The pictures a block holds (a figure's, a report's own widget's), each a line; `tables` false:
  // but those in its tables, which their cells hold. A link's icon (a link shown with its icon) is
  // the link's, which its text writes.
  const picturesIn = (block, { tables = true } = {}) => {
    const node = withoutApart(block);
    return [...node.querySelectorAll("img[src]")]
      .filter((img) => !img.closest("a.doc-link-mention") && (tables || !node.contains(img.closest("table"))))
      .map((img) => inline(img.outerHTML));
  };

  // An element no unit stands for as one of the kind its tag gives it (the job's own document).
  const marked = (element) => {
    if (tagKind(element) && !element.matches(UNIT)) element.setAttribute("data-ge-unit-kind", tagKind(element));
    return element;
  };
  /**
   * What a box holds in turn, so that all a page shows is written: its units, and among them what no
   * unit stands for, an element the editor makes no block of (a <p> whose end tag is left out, a
   * <dialog> of the file's own), words straight in it and inline elements, those in a row a paragraph.
   */
  function blocksIn(box) {
    const blocks = [];
    let words = null;
    for (const node of box.childNodes) {
      const element = node.nodeType === 1;
      if (element ? node.matches(NOT_WRITTEN) : node.nodeType !== 3) continue;
      if (element && (node.matches(UNIT) || BLOCK_LEVEL.has(node.localName))) {
        blocks.push(marked(node));
        words = null;
      } else if (element || words || node.data.trim()) {
        if (!words) blocks.push(words = marked(document.createElement("p")));
        words.append(node.cloneNode(true));
      }
    }
    return blocks;
  }

  const isList = (unit) => WRITERS[unitClipboard(unit).kind].list;
  // `full`: the comments a block owns, each as it is, a block of its own: those before it among its box's nodes, back to the
  // block before it (`step` "previousSibling"); after it (`step` "nextSibling"), those up to the box's end, where no block
  // follows it (one that follows owns them, written with it). Words of none and what is not written stand between them.
  // Each is so written once, however its box's blocks are written (all together, or one at a time: a quote's, a footnote's).
  const commentsBy = (unit, step) => {
    const found = [];
    if (!full) return found;
    for (let at = unit[step]; at; at = at[step]) {
      if (at.nodeType === 8) found.push(`<!--${at.data}-->`.split("\n"));
      else if ((at.nodeType === 1 && !at.matches(NOT_WRITTEN)) || (at.nodeType === 3 && at.data.trim())) {
        if (step === "nextSibling") return [];
        break;
      }
    }
    return step === "previousSibling" ? found.reverse() : found;
  };
  const indented = (out) => out.map((line) => (line ? `${INDENT}${line}` : line));

  // `full`: whether blocks `a` and `b`, one after the other, each written as its HTML (writtenAs), stood in one HTML block of
  // the file's (no empty line between them, gapOf; not the line the conversion puts between the blocks it writes,
  // CONVERTED_GAP: a Markdown file's HTML block of several elements is written as it was, src/transfer/convert/markdown-gallery.mjs):
  // written so again, no empty line between them, so that a Markdown reader reads one HTML block as the file had it.
  const together = (a, b) => {
    if (!full || !gapOf || !writtenAs.has(a) || !writtenAs.has(b)) return false;
    const gap = gapOf(a, b);
    return typeof gap === "string" && gap !== CONVERTED_GAP && /^[ \t]*(?:\n[ \t]*)?$/.test(gap);
  };
  // `full`: whether `unit`, written in a run's <div> (block), joins the run `previous` is the last of (the same look, nothing
  // between them): its lines (`written`) go into that <div>, the run's closing lines (an empty line, </div>) taken off `out` first.
  const joins = (previous, unit) => previous !== null && alignedAs.has(previous) && alignedAs.get(previous) === alignedAs.get(unit);
  // Blocks in turn, an empty line between (none between two lists' items: lists side by side read as one; none between two of
  // one HTML block, `together`; those of one look in one run's <div>, `joins`); `full`, the comments among them too.
  function lines(units) {
    const out = [];
    let previous = null;
    const comment = (lines) => {
      if (out.length) out.push("");
      out.push(...lines);
      previous = null;
    };
    for (const unit of units) {
      const before = commentsBy(unit, "previousSibling");
      for (const each of before) comment(each);
      const written = block(unit);
      if (written.length === 0) continue;
      if (joins(previous, unit)) {
        out.splice(-2, 2);
        out.push(...written.slice(1));
        previous = unit;
        continue;
      }
      if (previous !== null && !(isList(previous) && isList(unit)) && !(before.length === 0 && together(previous, unit))) out.push("");
      else if (previous === null && out.length) out.push("");
      out.push(...written);
      previous = unit;
    }
    if (units.length) for (const each of commentsBy(units.at(-1), "nextSibling")) comment(each);
    return out;
  }
  // Blocks under an item or a toggle: 4 spaces in, an empty line before (and after) those that are no
  // list (a flowchart is one: a node's flowchart, cards in a card, is its item's nested list); `full`, the comments among
  // them too, each as a block that is no list.
  function held(units) {
    const out = [];
    let previous = null;
    const put = (written, list) => {
      if (!list && out.length > 0 && out.at(-1) !== "") out.push("");
      if (!list && out.length === 0) out.push("");
      out.push(...indented(written));
      if (!list) out.push("");
    };
    for (const unit of units) {
      const before = commentsBy(unit, "previousSibling");
      for (const each of before) put(each, false), (previous = null);
      const written = block(unit);
      if (written.length === 0) continue;
      // (One of the run before it: into its <div>, the empty line after the run, its empty line and </div> taken off first.)
      if (joins(previous, unit)) out.splice(-3, 3), out.push(...indented(written.slice(1)), "");
      else put(written, isList(unit));
      previous = unit;
    }
    if (units.length) for (const each of commentsBy(units.at(-1), "nextSibling")) put(each, false);
    while (out.at(-1) === "") out.pop();
    return out;
  }
  // The units of a box, so, but `without` (a block of it written elsewhere: a detail card's heading,
  // its disclosure's title); a box where none are marked (a card a list item holds), the words it holds.
  function heldIn(box, without = null) {
    const units = unitsOf(box);
    const words = units.length > 0 ? [] : WRITERS.words.exported(box, how, { without });
    return words.length > 0 ? ["", ...indented(words)] : held(blocksIn(box).filter((block) => block !== without));
  }

  // Each block by the writer of its kind (writers.mjs); `full`, a whole block of the document's own HTML holding no block of
  // the editor's (and an element no unit stands for) its source (htmlBlockLines), a picture its HTML where it says what `![alt](src)`
  // cannot, and a table's looks noted. A picture of a Markdown file's own source (an embed) its source where asEmbed says so.
  function block(unit) {
    const clip = unitClipboard(unit);
    // (An image block's picture, its caption and its crop: its clipboard's `written`, the image component's.)
    const shown = clip.written?.(unit) ?? null;
    if (shown) noteCrop(shown, clip.kind);
    const embed = shown && asEmbed({ full, dialect }) ? shown.embed : null;
    if (shown && !shown.caption) {
      if (embed !== null) return embed.split("\n");
      const picture = full ? pictureLines(unit) : null;
      if (picture) return picture.markdown ? [...picture] : (writtenAs.set(unit, "picture"), picture);
    }
    // `full`: a picture with its caption a figure (052-md-image), but an embed's (Obsidian's has no words for one: its caption a
    // paragraph after it, as before).
    if (full && shown?.caption && embed === null) {
      const picture = pictureLines(unit, shown.caption);
      if (picture) return writtenAs.set(unit, "picture"), picture;
    }
    // (One holding blocks of the editor's writes them, as Markdown: flatten.)
    if (full && sourceOf && clip.kind !== "source" && !unit.querySelector("[data-ge-unit]") && (unit.getAttribute("data-ge-unit-kind") === "block" || (!unit.matches(UNIT) && !tagKind(unit)))) {
      const source = htmlBlockLines(unit, sourceOf(unit));
      if (source) return writtenAs.set(unit, "source"), source;
    }
    // `full`: a paragraph or a heading of the document's own HTML (<p style>, <h1 align>) its source; a table whose first row is
    // no header its HTML; a line break straight in the page (no block's) a <br> of its own.
    const textual = clip.kind === "paragraph" || clip.kind === "heading"; // (and a run's <div> below)
    if (full && sourceOf && textual) {
      const source = ownParagraphLines(unit, sourceOf(unit));
      if (source) return writtenAs.set(unit, "source"), source;
    }
    if (full && !unit.isConnected && unit.localName === "p" && unit.firstChild && [...unit.childNodes].every((node) => node.localName === "br" || (node.nodeType === 3 && !node.data.trim()))) return ["<br>"];
    if (full && clip.kind === "table") {
      const html = headerlessTableLines(unit);
      if (html) return html;
    }
    const written = WRITERS[clip.kind].exported(unit, how, clip);
    if (clip.kind === "table") tableLooksOf(unit, written);
    // `full`: a paragraph or a heading of an alignment or an indent, and words (a run's <div> holds those alone: render.mjs
    // `aligned`), in a run's <div>; lines() and held() join those of one look side by side.
    const look = full && textual && OWN_TEXT_BLOCK.test(unit.localName) && written.length > 0 && text(unit).trim() ? classLook(unit.getAttribute("class")) : null;
    if (look) {
      alignedAs.set(unit, `${look.align}:${look.indent}`);
      aligned?.(unit);
      return [alignHead(look.align, look.indent), "", ...written, "", ALIGN_CLOSE];
    }
    return written;
  }

  // `full`: how each block written as HTML was (`source`: as the file has it; `picture`: pictureLines'), for lines() to join those
  // of one HTML block (together).
  const writtenAs = new WeakMap();
  // `full`: the look (align:indent) of each paragraph and heading written in a run's <div>, for lines() and held() to join a run.
  const alignedAs = new WeakMap();

  // What a card of no title is called (`charted`: a chart's, else a drawing's): in the page's language
  // (its lang), not the reader's: Chart or Figure in an English page, 图表 or 图 in any other.
  function untitled(card, charted) {
    const english = /^en(?:-|$)/i.test(card.ownerDocument.documentElement.getAttribute("lang") ?? "");
    return charted ? (english ? "Chart" : "图表") : english ? "Figure" : "图";
  }

  // What the writers and the components' `read` call back.
  const how = {
    isHost, nestedBlocks, serializeInner, media, chart, inline, own, withPictures, picturesIn, lines, held, heldIn, untitled, notes, full,
    // Whether the Markdown is an Obsidian vault's (a callout written as its callout, `[!note]`).
    vault: Boolean(dialect?.obsidian),
    // A picture's title after its address (` "title"`), in `full` alone (the conversion's: the plan's B7).
    titled: (title) => (full ? linkTitle(title) : ""),
    wordsIn: (block, more, without) => wordsIn(withoutApart(block), more, without),
    plain: text,
    unitsOf: blocksIn,
    words: (node) => WRITERS.words.exported(node, how),
    packageOf: (id) => currentCatalog().packages.get(id),
    records: shownRecords,
    opening: (units, title) => unitOpening(units, title, how),
    writtenAs(type, node) {
      const clip = clipboardOf(type);
      return WRITERS[clip.kind].exported(node, how, clip);
    },
  };

  return { lines, block, blocksIn, how, ending };
}

/** A database's records as its table view shows them (shownRecords): 复制为富文本 and Word write its table so too (rich/page.mjs). */
export { shownRecords };
