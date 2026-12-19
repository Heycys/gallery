// 复制为富文本 of what is selected on a page: the blocks Ctrl+C describes (clipboard/own/describe.mjs), or the inline HTML of
// text selected in one block, written for other programs as the whole page is (page.mjs), made portable HTML and text the
// same way (normalize.mjs, plain.mjs). The page sends them; they are not trusted: a block of no type the page has, or
// one a writer cannot write, says nothing.
//   blocks   each by the `html` face of its kind's writer with `how.rich` on (writers.mjs: a to-do's box data-task, a formula
//            data-latex, a code block's title, a disclosure's title a line in bold…; Ctrl+C's own bytes never change), list
//            items copied on their own a list of their kind (rules.mjs groupItems)
//   copy     a block copied as itself (a chart card, a database, a row of columns, an instance of a component…): its
//            markup opened again in this thread's document and read element by element, as the whole page reads it (page.mjs
//            richWriter); its chart card's picture to come refs[N] { kind: "chart", at } where it says which of the page's
//            it is (`chart`: what the page knows it by), else what stands for it (its data, its words)
//   words    { type: "words", words: [string], pictures: [address] }: a whole block's words, as the page reads them
//            (writers.mjs wordsIn), one paragraph, then its pictures
//   html     text selected in one block: its inline HTML (no paragraph around it)
// A picture's address is the file's as the description has it (`served` gives the path itself): the server finds it.

import { BLOCK_TYPES, clipboardOf } from "../../editor/components/registry.mjs";
import { plainText } from "../../editor/page/clipboard/own/export.mjs";
import { groupItems } from "../../editor/page/clipboard/own/rules.mjs";
import { WRITERS } from "../../editor/page/clipboard/own/writers.mjs";
import { escapeMarkup, escapeText } from "../../shared/escape.mjs";
import { openReport } from "../dom.mjs";
import { finished, richWriter } from "./page.mjs";
import { htmlOf, normalized } from "./normalize.mjs";
import { plainOf } from "./plain.mjs";

// Where one copy's markup ends and the next one's begins in the document they are opened in together.
const BETWEEN = "data-rich-copy";
// A page of nothing, in language `lang`.
const BLANK = (lang) => `<!doctype html><html lang="${escapeMarkup(lang)}"><head><meta charset="utf-8"></head><body><main class="doc-page"></main></body></html>`;
// The most blocks one selection is read with (checkBlocks' own bound for a paste is lower).
const MOST = 2000;

// The copies among `blocks` (and the blocks they hold: a row of columns', a tab's), in order.
function copiesIn(blocks, out = []) {
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "copy" && typeof block.html === "string") out.push(block);
    for (const key of ["blocks", "lists"]) if (Array.isArray(block[key])) copiesIn(block[key], out);
    if (Array.isArray(block.tabs)) for (const tab of block.tabs) if (Array.isArray(tab?.blocks)) copiesIn(tab.blocks, out);
  }
  return out;
}

/**
 * Each copy's markup read as the whole page reads it: a Map copy → its HTML (a list of blocks joined). They are opened in
 * one document, a line apart, each copy's chart cards' pictures by what the copy says (`chart`).
 */
async function copiesRead(copies, { refs, lang }) {
  const read = new Map();
  if (copies.length === 0) {
    await openReport(BLANK(lang)); // a document of this thread's for the writers and normalize.mjs to make elements in
    return read;
  }
  const body = copies.map((copy, index) => `${index > 0 ? `<hr ${BETWEEN}="${index}">` : ""}${copy.html}`).join("");
  const { document } = await openReport(`<!doctype html><html lang="${escapeMarkup(lang)}"><head><meta charset="utf-8"></head><body><main class="doc-page">${body}</main></body></html>`);
  const main = document.querySelector("main");
  // Which copy each of the page's cards is of.
  const owner = new Map();
  let at = 0;
  for (const node of main.childNodes) {
    if (node.nodeType === 1 && node.hasAttribute(BETWEEN)) at = Number(node.getAttribute(BETWEEN));
    else if (node.nodeType === 1) for (const card of [...(node.matches("figure.doc-figure") ? [node] : []), ...node.querySelectorAll("figure.doc-figure")]) owner.set(card, copies[at]);
  }
  const chartOf = (card) => {
    const chart = owner.get(card)?.chart;
    return chart && typeof chart === "object" ? { ...chart } : null;
  };
  const writer = await richWriter(document, { refs, chartOf });
  let index = 0;
  let parts = [];
  for (const unit of writer.blocksIn(main)) {
    if (unit.hasAttribute?.(BETWEEN)) {
      read.set(copies[index], parts.join(""));
      index = Number(unit.getAttribute(BETWEEN));
      parts = [];
      continue;
    }
    parts.push(...writer.lines([unit]));
  }
  read.set(copies[index], parts.join(""));
  return read;
}

/**
 * What is selected (`blocks`, the descriptions; or `html`, text selected in one block) for other programs: { html, text, refs
 * } (page.mjs finished's). `lang`: the page's language; `dialect` as richPage's.
 */
export async function richDescribed({ blocks = null, html = null, lang = "", dialect = "clipboard" } = {}) {
  const refs = [];
  if (typeof html === "string") {
    await openReport(BLANK(lang));
    const { root } = normalized(html, { refs, dialect, lang });
    return { html: htmlOf(root), text: plainOf(root, { refs, lang }), refs };
  }
  const listed = groupItems((Array.isArray(blocks) ? blocks : []).slice(0, MOST).filter((block) => block && typeof block === "object" && typeof block.type === "string"));
  const copies = await copiesRead(copiesIn(listed), { refs, lang });

  const how = {
    rich: true,
    inline: (inner) => (typeof inner === "string" ? inner : ""),
    portable: (inner) => (typeof inner === "string" ? inner : ""),
    html: htmlBlock,
    block: htmlBlock,
    lines: (each) => each.map(htmlBlock),
    served: (route, path) => path,
    plain: (inner) => plainText(typeof inner === "string" ? inner : "").replace(/\s+/g, " ").trim(),
  };
  function htmlBlock(block) {
    if (!block || typeof block !== "object") return "";
    if (block.type === "copy") return copies.get(block) ?? (block.data ? htmlBlock(block.data) : "");
    if (block.type === "words") {
      const words = (Array.isArray(block.words) ? block.words : []).filter((each) => typeof each === "string" && each.trim());
      const pictures = (Array.isArray(block.pictures) ? block.pictures : []).filter((each) => typeof each === "string" && each.trim());
      return `${words.length ? `<p>${escapeText(words.join(" · "))}</p>` : ""}${pictures.map((src) => `<p><img src="${escapeMarkup(src)}" alt=""></p>`).join("")}`;
    }
    if (!BLOCK_TYPES[block.type]) return "";
    const clip = clipboardOf(block.type);
    const writer = WRITERS[clip.html ?? clip.kind];
    try {
      return writer?.html ? writer.html(block, how, clip) : "";
    } catch {
      return ""; // a description no writer reads: nothing
    }
  }
  return finished(listed.map(htmlBlock).join(""), { refs, dialect, lang });
}
