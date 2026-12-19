import { escapeText } from "../../../shared/escape.mjs";
import { FOOTNOTE_REFERENCE, footnotesIn } from "../../../shared/footnote-numbers.mjs";
import { unitsOf } from "../../page/core.mjs";
import { accepts } from "../registry.mjs";
import { describe } from "../../page/clipboard/own/describe.mjs";
import { checkBlocks } from "../../page/clipboard/own/blocks.mjs"; // (blocks.mjs imports describe.mjs, which imports it: used when called, never at load)
import { groupItems, kindOfBlock } from "../../page/clipboard/own/rules.mjs";

// The footnotes a copy's words refer to, carried with them (docs/editor.md "Footnotes in a Gallery document"; the plan's D12:
// 脚注内容跟着过去，标签被占了换号): the clipboard's own data says them beside what it copied (`footnotes`: [{ label, blocks }],
// each footnote's blocks described as a copy of blocks describes them), so that a paste into another document (a Gallery
// document or a Markdown page) brings each footnote its references there name (page.mjs `pasteNotes`: under its label where
// that is free, else a number, the references made anew). The clipboard (page/clipboard/index.mjs) asks the page object for
// them (`copiedNotes`, `carriedNotes`), naming no footnote of its own. A footnote referred to from another footnote's words
// is not carried: a reference goes into no footnote (its words there its label). Other programs get none of it (writers.mjs).

/** At most this many footnotes in one copy. */
const LIMIT = 100;

/**
 * The labels of the footnote references in what a copy describes (`value`: its inline HTML, of one block or of blocks at
 * any depth: a table's cells, a caption), in order, each once.
 */
export function referredIn(value, found = new Set()) {
  if (typeof value === "string") {
    if (!value.includes("data-md-fn")) return found;
    const template = globalThis.document.createElement("template");
    template.innerHTML = value;
    for (const reference of template.content.querySelectorAll(FOOTNOTE_REFERENCE)) found.add(reference.getAttribute("data-md-fn"));
  } else if (Array.isArray(value)) value.forEach((each) => referredIn(each, found));
  else if (value && typeof value === "object") Object.values(value).forEach((each) => referredIn(each, found));
  return found;
}

/**
 * The footnotes of the page `labels` name (each its first footnote of that label, as the page numbers them), each
 * { label, blocks }: its blocks described as a copy of blocks describes them, one the page cannot make (an Agent's own
 * widget) its words, its first block a paragraph. A label of no footnote here carries none.
 */
export function footnotesOf(doc, labels) {
  const { notes } = footnotesIn(doc.querySelector("main"));
  const out = [];
  for (const label of labels) {
    const note = notes.get(label);
    if (!note || out.length >= LIMIT) continue;
    const blocks = unitsOf(note).map((unit) => {
      const block = describe(unit);
      return block && !copied(block) ? block : wordsOf(unit);
    }).filter(Boolean);
    out.push({ label, blocks: firstLine(blocks) });
  }
  return out;
}

/** What a copy (`own`: { html } or { blocks }) carries of the footnotes it refers to: `footnotes`, none where it refers to none. */
export function footnotesCopied(doc, own) {
  const labels = referredIn(own?.blocks ?? own?.html ?? "");
  return labels.size > 0 ? footnotesOf(doc, labels) : [];
}

/**
 * The footnotes the clipboard's own data carries (`value`: its JSON, not trusted), checked as its blocks are (checkBlocks,
 * list items alone grouped in their lists, each a block a footnote takes), each its first block a paragraph: [{ label, blocks }]. One that fails is left out (its
 * references then pasted as words, as an old copy's); [] for none.
 */
export function carriedNotes(value) {
  const list = value?.footnotes;
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const note of list.slice(0, LIMIT)) {
    const label = note?.label;
    if (typeof label !== "string" || label.length === 0 || label.length > 64 || seen.has(label)) continue;
    const checked = Array.isArray(note.blocks) && note.blocks.length === 0 ? [] : checkBlocks(note.blocks);
    const blocks = checked ? groupItems(checked) : null;
    if (!blocks || blocks.some(copied) || !blocks.every((block) => accepts("mdFootnote", kindOfBlock(block)))) continue;
    seen.add(label);
    out.push({ label, blocks: firstLine(blocks) });
  }
  return out;
}

/** Blocks of a footnote with a paragraph first (an empty one before any other first block, or for none). */
export const firstLine = (blocks) => (blocks[0]?.type === "paragraph" ? blocks : [{ type: "paragraph", html: "" }, ...blocks]);

// Whether a described block is, or holds, a copy of a block of its page (`copy`: own/blocks.mjs), which another document's
// paste cannot make: such a footnote's block is carried as its words.
const copied = (value) => Boolean(value && typeof value === "object" && (value.type === "copy" || Object.values(value).some((each) => (Array.isArray(each) ? each.some(copied) : each && typeof each === "object" && copied(each)))));

// A block of a footnote the page cannot make: its words as a paragraph (as a selection across blocks copies one), or null.
function wordsOf(unit) {
  const copy = unit.cloneNode(true);
  copy.querySelectorAll('[aria-hidden="true"], [data-doc-dev]').forEach((node) => node.remove());
  const words = copy.textContent.replace(/\s+/g, " ").trim();
  return words ? { type: "paragraph", html: escapeText(words) } : null;
}
