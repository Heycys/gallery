// 复制为富文本 and Word of a whole document: its page read element by element, as src/transfer/markdown.mjs reportMarkdown
// reads it for Markdown, each block by the `rich` face of its kind's writer (src/editor/page/clipboard/own/writers.mjs), then
// made portable HTML (normalize.mjs) and readable text (plain.mjs). What this file knows is the page's, not a kind's:
//   title       the big title an h1, its emoji before it (the page's icon, an emoji's); in the Word dialect none, given back
//               (`title`, `icon`) for the Word title's style to say
//   properties  (a Gallery document's properties, a Markdown file's front matter) a table of two columns under it, each
//               property of the top level a row (its key, its value in a line of words), the title none
//   blocks      the header's under the title, then the page's in turn; a detail card (written apart) after them all, its
//               title a line in bold, its blocks (a link that opens one its words: normalize.mjs)
//   headings    each of the page's an id h-N (N its place among them), which a link within the page to it goes to (#h-N:
//               the Word dialect keeps it, a bookmark; the clipboard's says its words)
//   footnotes   each by its number as the page shows it (src/shared/footnote-numbers.mjs: the order the page refers to
//               them), its reference <sup><a href="#fn-N">N</a></sup>, the footnotes' area a list of them, each an id fn-N
//   pictures    left where they stand, each a picture to come (normalize.mjs refs); a chart card's or a drawing's picture
//               one too, "gallery-chart:N", refs[N] { kind: "chart", index (its place among the page's main
//               figure.doc-figure, as browser.mjs chartPictures takes them), title, charted, html and text (what stands
//               for it where no picture can be taken: the data its charts hold, its tables, a drawing's words) }
// One that is too much for a block of its own stands as a block of words (WRITERS.words.rich), as reportMarkdown does.

import { PAGE } from "../../editor/components/kit.mjs";
import { APART, tagKind, unitClipboard, writtenApart } from "../../editor/components/registry.mjs";
import { WRITERS, unitOpening, wordsIn } from "../../editor/page/clipboard/own/writers.mjs";
import { PROPERTIES_ATTRIBUTE, propertiesOf } from "../../formats/gallery-html/properties.mjs";
import { frontMatterOf } from "../../formats/markdown/properties.mjs";
import { currentCatalog } from "../../shared/component-catalog.mjs";
import { FOOTNOTE, FOOTNOTE_BOX } from "../../shared/components/footnote.mjs";
import { MARKDOWN_COMMENT, MARKDOWN_RAW } from "../../shared/components/markdown.mjs";
import { escapeMarkup, escapeText } from "../../shared/escape.mjs";
import { footnotesIn } from "../../shared/footnote-numbers.mjs";
import { isGroup, isTitle, shortOf, summaryOf } from "../../shared/front-matter.mjs";
import { BLOCK_LEVEL } from "../../shared/html-tree.mjs";
import { editorCore } from "../dom.mjs";
import { placeIn, shownRecords } from "../markdown.mjs";
import { htmlOf, normalized } from "./normalize.mjs";
import { plainOf } from "./plain.mjs";

// What stands in a box and is not written there: what shows no words, what is written apart, the header (written
// first), the page's title (the first line), a Markdown file's bar of properties (their table), its HTML comments (a vault's
// page shows them: written nowhere for other programs, MARKDOWN_COMMENT).
const NOT_WRITTEN = ["script", "style", "template", "noscript", APART, PAGE.header, `${PAGE.header} > h1`, ".doc-md-front", MARKDOWN_COMMENT].join(", ");
const FORMULA_SPAN = "span.doc-math-inline";
// Where each picture (or formula) of a block stands while the editor writes its text (a character no report writes).
const PICTURE = /\ue0b7(\d+)\ue0b8/g;
// Where a non-breaking space stands while the editor writes its text.
const HARD = "\ue0b9";
const text = (node) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
const EMOJI = /^\p{Extended_Pictographic}/u;

// `node` without what is written apart from the page's flow and a Markdown file's HTML comments: the node itself when it holds none.
function withoutApart(node) {
  if (!node.querySelector(`${APART}, ${MARKDOWN_COMMENT}`)) return node;
  const copy = node.cloneNode(true);
  for (const each of copy.querySelectorAll(`${APART}, ${MARKDOWN_COMMENT}`)) each.remove();
  return copy;
}

/**
 * What writes a page of `document` (opened: dom.mjs openReport) for other programs, a part at a time: { lines(units) (a
 * list of blocks of HTML), blocksIn(box), how, noteNumber(label) }. `refs`: the pictures to come, which a chart card adds
 * to; `chartOf(card)`: what stands for a card's picture (its place among the page's cards by default; null: none, its data
 * and words stand there instead).
 */
export async function richWriter(document, { refs = [], chartOf = null } = {}) {
  const { UNIT, unitsOf, serializeInner, nestedBlocks, isHost } = await editorCore();
  const main = document.querySelector("main") ?? document.body;
  const cards = [...document.querySelectorAll("main figure.doc-figure")];

  // The page's headings (not the big title's, not a detail card's or a read-only block's), each an id of its place.
  let headings = null;
  const headingId = (element) => {
    if (!headings) {
      headings = new Map();
      [...document.querySelectorAll("main :is(h1, h2, h3, h4, h5, h6)[data-ge-unit]")]
        .filter((heading) => !heading.closest(`${APART}, .${MARKDOWN_RAW}`) && !heading.matches(PAGE.title))
        .forEach((heading, index) => headings.set(heading, `h-${index + 1}`));
    }
    return headings.get(element) ?? null;
  };
  // A link within the page (#<block id>): to a heading, #h-N; to any other place (a detail card's), none: its words.
  const linkOf = (href) => {
    let id = href.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // as written
    }
    const target = id ? placeIn(document, id) : null;
    return target && !target.closest(`dialog, ${APART}`) && headingId(target) ? `#${headingId(target)}` : null;
  };

  // The footnotes by their numbers, as the page shows them.
  const { numbers } = footnotesIn(main);
  const noteNumber = (label) => numbers.get(label) ?? null;
  const noteId = (label) => (numbers.has(label) ? `fn-${numbers.get(label)}` : null);
  function notes(area) {
    const { notes: first } = footnotesIn(main);
    const label = (element) => element.getAttribute(FOOTNOTE);
    const footnotes = [...area.children].filter((child) => child.matches(`.${FOOTNOTE_BOX}[${FOOTNOTE}]`));
    const numbered = footnotes.filter((element) => first.get(label(element)) === element && numbers.has(label(element))).sort((a, b) => numbers.get(label(a)) - numbers.get(label(b)));
    return [...numbered, ...footnotes.filter((element) => !numbered.includes(element))];
  }

  // Inline HTML (serializeInner's, its pictures kept): its links within the page as they go (linkOf); the rest normalize.mjs's.
  const inline = (html) => {
    if (!html || !html.includes("#")) return html ?? "";
    const template = document.createElement("template");
    template.innerHTML = html;
    for (const link of template.content.querySelectorAll('a[href^="#"]')) {
      const href = linkOf(link.getAttribute("href"));
      if (href) link.setAttribute("href", href);
      else link.removeAttribute("href");
    }
    const holder = document.createElement("div");
    holder.append(template.content);
    return holder.innerHTML;
  };
  // A text block's HTML as the editor writes it, its pictures and the formulas it holds as no whole of their own kept (as
  // markdown.mjs withPictures keeps them).
  const KEPT = `img, ${FORMULA_SPAN}:not([data-ge-atom])`;
  const keptMarkup = (element) => (element.localName === "img"
    ? `<img src="${escapeMarkup(element.getAttribute("src") ?? "")}" alt="${escapeMarkup(element.getAttribute("alt") ?? "")}">`
    : `<span class="doc-math-inline">${escapeText(element.textContent)}</span>`);
  // A non-breaking space the file writes is one (the editor writes it as a space: its own are the browser's).
  const withPictures = (host) => {
    const node = withoutApart(host);
    const kept = [...node.querySelectorAll(KEPT)];
    if (kept.length === 0 && !node.textContent.includes("\u00a0")) return serializeInner(node);
    const copy = node.cloneNode(true);
    const walker = document.createTreeWalker(copy, 4);
    for (let words = walker.nextNode(); words; words = walker.nextNode()) if (words.data.includes("\u00a0")) words.data = words.data.replaceAll("\u00a0", HARD);
    [...copy.querySelectorAll(KEPT)].forEach((element, index) => element.replaceWith(`\ue0b7${index}\ue0b8`));
    return serializeInner(copy).replace(PICTURE, (_, index) => keptMarkup(kept[index])).replaceAll(HARD, "&nbsp;");
  };
  const own = (host) => inline(withPictures(host));
  // The pictures a block holds (a figure's, a report's own widget's), each as it stands; `tables` false: but those in its
  // tables, which their cells hold. A link's icon is the link's.
  const picturesIn = (block, { tables = true } = {}) => {
    const node = withoutApart(block);
    return [...node.querySelectorAll("img[src]")]
      .filter((img) => !img.closest("a.doc-link-mention") && (tables || !node.contains(img.closest("table"))))
      .map((img) => keptMarkup(img));
  };

  // An element no unit stands for as one of the kind its tag gives it.
  const marked = (element) => {
    if (tagKind(element) && !element.matches(UNIT)) element.setAttribute("data-ge-unit-kind", tagKind(element));
    return element;
  };
  // What a box holds in turn (markdown.mjs blocksIn): its units, and what no unit stands for, words straight in it a paragraph.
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

  // Each block by the `rich` face of its kind's writer (one of none: its words); a heading with its id.
  function block(unit) {
    const clip = unitClipboard(unit);
    const writer = WRITERS[clip.kind];
    const written = writer?.rich ? writer.rich(unit, how, clip) : WRITERS.words.rich(unit, how, clip);
    const id = clip.kind === "heading" ? headingId(unit) : null;
    return id ? written.map((html, index) => (index === 0 ? html.replace(/^<h([1-6])/, `<h$1 id="${id}"`) : html)) : written;
  }
  const lines = (units) => units.flatMap((unit) => block(unit));
  // The units of a box, but `without` (a block of it written elsewhere: a detail card's heading); a box where none are
  // marked (a card a list item holds), the words it holds.
  function heldIn(box, without = null) {
    if (unitsOf(box).length === 0) return WRITERS.words.rich(box, how, { without });
    return lines(blocksIn(box).filter((each) => each !== without));
  }
  // A card's picture to come (chartOf, else its place among the page's cards): refs[N] holds what stands for it otherwise.
  function chart(card, fallback, { title = "", charted = false } = {}) {
    const at = chartOf ? chartOf(card) : cards.indexOf(card);
    if (at === null || at === undefined || at === -1) return null;
    const index = refs.push({ kind: "chart", ...(typeof at === "number" ? { index: at } : { at }), title, charted, fallback: fallback.join("") }) - 1;
    return [`<p><img src="gallery-chart:${index}" alt="${escapeMarkup(title)}"></p>`];
  }
  // What a card of no title is called (`charted`: a chart's, else a drawing's), in the page's language (markdown.mjs untitled).
  function untitled(card, charted) {
    const english = /^en(?:-|$)/i.test(card.ownerDocument.documentElement.getAttribute("lang") ?? "");
    return charted ? (english ? "Chart" : "图表") : english ? "Figure" : "图";
  }

  const how = {
    rich: true, full: false, isHost, nestedBlocks, serializeInner, inline, own, withPictures, picturesIn, lines, held: lines, heldIn, chart, untitled, notes, noteId,
    media: (src) => src,
    titled: () => "",
    // The words of a whole block, each run as HTML.
    wordsIn: (node, more, without) => wordsIn(withoutApart(node), more, without).map((words) => escapeText(words)),
    plain: text,
    unitsOf: blocksIn,
    words: (node) => WRITERS.words.rich(node, how, {}),
    packageOf: (id) => currentCatalog().packages.get(id),
    records: shownRecords,
    opening: (units, title) => unitOpening(units, title, how),
    writtenAs(type, node) {
      const clip = unitClipboard(node.matches?.(UNIT) ? node : marked(node));
      const writer = WRITERS[clip.kind]?.rich ? WRITERS[clip.kind] : WRITERS[type];
      return writer?.rich ? writer.rich(node, how, clip) : [];
    },
  };
  return { lines, blocksIn, how, noteNumber };
}

/**
 * The properties of `document` (a Gallery document's script in its head; a Markdown file's front matter, its bar's model)
 * as rows [key, value] for the table under the title: each property of the top level but the title, a value of rows
 * under it on one line, a box ☑ or ☐. None for a front matter the page shows only whole (locked).
 */
export function propertyRows(document) {
  let model = null;
  const script = document.head?.querySelector(`script[${PROPERTIES_ATTRIBUTE}]`);
  if (script) {
    const properties = propertiesOf(`<!DOCTYPE html><html><head>${script.outerHTML}</head><body></body></html>`);
    if (properties?.kind && typeof properties.inner === "string") {
      const fence = properties.kind === "toml" ? "+++" : "---";
      model = frontMatterOf(`${fence}\n${properties.inner.replace(/\r\n?/g, "\n")}${properties.inner ? "\n" : ""}${fence}\n`);
    }
  } else {
    try {
      model = JSON.parse(document.querySelector(".doc-md-front[data-md-model]")?.getAttribute("data-md-model") ?? "null");
    } catch {
      model = null;
    }
  }
  if (!model || model.locked) return [];
  return (model.rows ?? []).filter((row) => row.kind === "entry" && !isTitle(row))
    .map((row) => [String(row.key ?? ""), isGroup(row) ? summaryOf(row) : row.type === "bool" ? (row.on ? "☑" : "☐") : shortOf(row)]);
}

/** The page's icon, where it is an emoji ("" for none, or a picture's). */
export function pageEmoji(document) {
  const icon = text(document.querySelector(`${PAGE.header} > .doc-icon`));
  return EMOJI.test(icon) ? icon : "";
}

/**
 * Report `document` (opened: dom.mjs openReport) for other programs: { html (portable HTML, normalize.mjs), text (plain.mjs),
 * refs (the pictures to come), title, icon }. `dialect`: "clipboard" (the title an h1 at the top) or "word" (none: `title`);
 * `title`: what the big title is called where the page shows none.
 */
export async function richPage(document, { dialect = "clipboard", title: given = "" } = {}) {
  const refs = [];
  const writer = await richWriter(document, { refs });
  const title = text(document.querySelector(PAGE.title)) || given || "";
  const icon = pageEmoji(document);
  const parts = [];
  if (dialect !== "word" && title) parts.push(`<h1>${escapeText(icon ? `${icon} ${title}` : title)}</h1>`);
  const rows = propertyRows(document);
  if (rows.length) parts.push(`<table data-rich-props><tbody>${rows.map(([key, value]) => `<tr><th>${escapeText(key)}</th><td>${escapeText(value)}</td></tr>`).join("")}</tbody></table>`);
  const header = document.querySelector(PAGE.header);
  if (header) parts.push(...writer.lines(writer.blocksIn(header)));
  const main = document.querySelector("main");
  parts.push(...writer.lines(main ? writer.blocksIn(main) : []));
  for (const { element, clipboard } of writtenApart(document)) parts.push(...(WRITERS[clipboard.kind].rich?.(element, writer.how, clipboard) ?? []));
  const lang = document.documentElement.getAttribute("lang") ?? "";
  return { ...finished(parts.join(""), { document, refs, dialect, lang, noteNumber: writer.noteNumber }), title, icon };
}

/**
 * What the writers wrote (`html`) made portable HTML and text, and what stands for each chart card where no picture of it can
 * be taken made so too (its ref's `html` and `text`): { html, text, refs }.
 */
export function finished(html, { document = globalThis.document, refs = [], dialect = "clipboard", lang = "", noteNumber = () => null } = {}) {
  const { root } = normalized(html, { document, refs, dialect, lang, noteNumber });
  for (const ref of refs) {
    if (ref.kind !== "chart" || typeof ref.fallback !== "string") continue;
    const { root: instead } = normalized(ref.fallback, { document, refs, dialect, lang, noteNumber });
    delete ref.fallback;
    ref.text = plainOf(instead, { refs, lang });
    ref.html = htmlOf(instead);
  }
  return { text: plainOf(root, { refs, lang }), html: htmlOf(root), refs };
}
