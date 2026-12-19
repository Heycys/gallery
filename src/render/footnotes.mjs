import { FOOTNOTE, FOOTNOTE_BOX as NOTE_CLASS, FOOTNOTES as AREA_CLASS } from "../shared/components/footnote.mjs";
import { MARKDOWN_ATOM } from "../shared/components/markdown.mjs";
import { attr, hasClass, walk } from "../shared/html-tree.mjs";
import { escapeAttribute } from "../shared/escape.mjs";
import { numberRules, numbered } from "../shared/footnote-numbers.mjs";
import { parseReport, placeAll } from "./report-tree.mjs";

// A page's footnotes where no script of the editor's numbers them (docs/editor.md "Footnotes"; components/footnote/): an
// offline HTML file and a PDF (src/server/gallery-export.mjs), 历史版本's, 演示视图's and a read-only page of the folder
// runtime. The numbers are in no file (the file holds each footnote's label alone, the kit's footnote.css showing it where
// nothing numbers them), so the server writes into the page it makes what the editor's page draws (footnote/page.mjs), by
// the same rule (src/shared/footnote-numbers.mjs): a sheet of the numbers (each reference's, each footnote's before it and
// its place in the area, a dash and 没有被引用 for one no one refers to), each reference a link to its footnote (the
// browser's own jump, the kit's reveal.js where it runs) with its footnote's first paragraph's words under the pointer
// (`title`), and each footnote a link ↩ after its last paragraph back to the reference counted first for it. So a page
// that runs no script at all (another program's, a mail's preview, a PDF) shows the numbers and goes there and back. Nothing
// of it is words of a block (the ↩ is drawn by its ::after), so 历史版本's marks read each block's words as before. And the
// checks gallery check says of them (footnoteFixes).

const TITLE_LIMIT = 200;
const WORDS = {
  zh: { unreferred: "没有被引用", back: "回到正文" },
  en: { unreferred: "Not referenced", back: "Back to the text" },
};

const isReference = (node) => node.tagName === "span" && hasClass(node, MARKDOWN_ATOM) && attr(node, "data-md-kind") === "footnote" && attr(node, "data-md-fn") !== undefined;
const isNote = (node) => hasClass(node, NOTE_CLASS) && attr(node, FOOTNOTE) !== undefined;
const isArea = (node) => node.tagName === "section" && hasClass(node, AREA_CLASS);
const lineOf = (node) => node.sourceCodeLocation?.startLine;

// The page's main (its first, none a template holds), or null.
function mainOf(tree) {
  let main = null;
  walk(tree, (node) => {
    if (!main && node.tagName === "main") main = node;
  }, { inTemplates: false });
  return main;
}

/**
 * The footnotes of a parsed page (parse5's tree, render/report-tree.mjs parseReport): { main, references (each { node, id,
 * within }: in the order of the page, `within` the label of the footnote holding it, else null), notes (each { node, id }),
 * areas, numbered() of them }, or null for a page of no main.
 */
export function footnotesOfTree(tree) {
  const main = mainOf(tree);
  if (!main) return null;
  const references = [];
  const notes = [];
  const areas = [];
  const visit = (node, within) => {
    for (const child of node.childNodes ?? []) {
      if (!child.tagName || child.tagName === "template") continue;
      if (isReference(child)) references.push({ node: child, id: attr(child, "data-md-fn"), within });
      if (isArea(child)) areas.push(child);
      const note = isNote(child);
      if (note) notes.push({ node: child, id: attr(child, FOOTNOTE) });
      visit(child, note ? attr(child, FOOTNOTE) : within);
    }
  };
  visit(main, null);
  return { main, references, notes, areas, ...numbered({ notes: notes.map(({ id }) => id), references }) };
}

// An element's words, its white space one space (a footnote's first paragraph: the reference's title).
function wordsOf(node) {
  let text = "";
  const collect = (each) => {
    for (const child of each.childNodes ?? []) {
      if (child.nodeName === "#text") text += child.value;
      else if (child.tagName && child.tagName !== "template" && child.tagName !== "script" && child.tagName !== "style") collect(child);
    }
  };
  collect(node);
  const words = text.replace(/\s+/g, " ").trim();
  return words.length > TITLE_LIMIT ? `${words.slice(0, TITLE_LIMIT)}…` : words;
}

/**
 * Page `html` (a whole page, with its <head>) with its footnotes numbered as the editor's page numbers them (above); a page of
 * no footnote as it is. Its words (没有被引用, ↩'s label) in the page's own language (its <html lang>: Chinese for zh, else
 * English), as an exported file speaks its own.
 */
export function withFootnoteNumbers(html) {
  if (typeof html !== "string" || !html.includes(NOTE_CLASS)) return html;
  const tree = parseReport(html);
  const found = footnotesOfTree(tree);
  if (!found || found.notes.length === 0) return html;
  const { references, notes, numbers, rest, first } = found;
  let lang = "";
  walk(tree, (node) => {
    if (node.tagName === "html" && !lang) lang = attr(node, "lang") ?? "";
  }, { inTemplates: false });
  const words = /^zh\b/i.test(lang) ? WORDS.zh : WORDS.en;
  // The ids the page has: each made here one of none of them.
  const ids = new Set();
  walk(tree, (node) => {
    const id = attr(node, "id");
    if (id) ids.add(id);
  });
  const fresh = (wanted) => {
    let id = wanted;
    for (let more = 2; ids.has(id); more++) id = `${wanted}-${more}`;
    ids.add(id);
    return id;
  };
  // Each footnote's first element, its id (its own, else one made by its number), and the first paragraph's words.
  const firstNotes = new Map();
  for (const note of notes) if (!firstNotes.has(note.id)) firstNotes.set(note.id, note);
  const noteIds = new Map();
  let unnumbered = 0;
  for (const [id, { node }] of firstNotes) noteIds.set(id, attr(node, "id") || fresh(numbers.has(id) ? `doc-fn-${numbers.get(id)}` : `doc-fn-x${++unnumbered}`));
  const refIds = new Map([...first].map(([id, index]) => [id, attr(references[index].node, "id") || fresh(`doc-fnref-${numbers.get(id)}`)]));
  const titles = new Map([...firstNotes].map(([id, { node }]) => [id, wordsOf((node.childNodes ?? []).find((child) => child.tagName) ?? node)]));

  const splices = []; // { at, text }, the order kept for one place
  const insideLink = (node) => {
    for (let at = node.parentNode; at; at = at.parentNode) if (at.tagName === "a") return true;
    return false;
  };
  references.forEach(({ node, id }, index) => {
    if (!numbers.has(id)) return; // a reference to no footnote: its label, as the kit shows it
    const at = node.sourceCodeLocation;
    if (!at?.startTag) return;
    const own = first.get(id) === index && !attr(node, "id") ? ` id="${escapeAttribute(refIds.get(id))}"` : "";
    const title = titles.get(id) ? ` title="${escapeAttribute(titles.get(id))}"` : "";
    if (own || title) splices.push({ at: at.startTag.endOffset - 1, text: `${own}${title}` });
    if (insideLink(node)) return; // (no link in a link: its number and title alone)
    splices.push({ at: at.startOffset, text: `<a href="#${encodeURIComponent(noteIds.get(id))}" data-gallery-fn>` });
    splices.push({ at: at.endOffset, text: "</a>" });
  });
  for (const [id, { node }] of firstNotes) {
    const at = node.sourceCodeLocation;
    if (!at?.startTag) continue;
    if (!attr(node, "id")) splices.push({ at: at.startTag.endOffset - 1, text: ` id="${escapeAttribute(noteIds.get(id))}"` });
    if (!numbers.has(id)) continue;
    // ↩ after its last paragraph's words (as the editor's page draws it), else after its last block.
    const last = (node.childNodes ?? []).filter((child) => child.tagName).at(-1);
    const end = last?.tagName === "p" ? last.sourceCodeLocation?.endTag?.startOffset : at.endTag?.startOffset;
    if (end === undefined) continue;
    splices.push({ at: end, text: `<a href="#${encodeURIComponent(refIds.get(id))}" data-gallery-fn-back aria-label="${escapeAttribute(words.back)}"></a>` });
  }
  splices.sort((a, b) => a.at - b.at);
  let out = "";
  let cursor = 0;
  for (const { at, text } of splices) {
    out += html.slice(cursor, at) + text;
    cursor = at;
  }
  out += html.slice(cursor);
  const sheet = [
    ...numberRules({ numbers, rest }, { unreferred: words.unreferred }),
    "a[data-gallery-fn]{color:inherit;text-decoration:none}",
    `a[data-gallery-fn-back]{margin-left:.3em;color:var(--doc-link);text-decoration:none;user-select:none}`,
    `a[data-gallery-fn-back]::after{content:"\\21A9\\FE0E"}`,
    `@media print{a[data-gallery-fn-back]{display:none}}`,
  ].join("\n");
  try {
    return placeAll(out, [{ where: "head-end", text: `<style data-gallery-footnotes>\n${sheet}\n</style>` }]);
  } catch {
    return html; // a page whose end runs into its own markup: as it is (its labels shown)
  }
}

/**
 * What gallery check says of a page's footnotes (`tree`: parseReport's), each a line for the Agent to act on, with how: a
 * reference to no footnote, a label two footnotes have, a footnote outside the area, and the area not the page's last block
 * (but for the detail cards, which stand after it: dialog/index.mjs).
 */
export function footnoteFixes(tree) {
  const found = footnotesOfTree(tree);
  if (!found || (found.references.length === 0 && found.notes.length === 0 && found.areas.length === 0)) return [];
  const { main, references, notes, areas } = found;
  const fixes = [];
  const labels = new Set(notes.map(({ id }) => id));
  const told = new Set();
  for (const { node, id } of references) {
    if (labels.has(id) || told.has(id)) continue;
    told.add(id);
    fixes.push(`line ${lineOf(node)}: the footnote reference [^${id}] names no footnote: write <div class="${NOTE_CLASS}" data-md-footnote="${id}"><p>…</p></div> in the footnotes' area (<section class="${AREA_CLASS}">, the page's last block), or take the reference out`);
  }
  const seen = new Map();
  for (const { node, id } of notes) {
    if (seen.has(id)) fixes.push(`line ${lineOf(node)}: a second footnote "${id}" (the first on line ${lineOf(seen.get(id))}): the page shows the first alone for its references; give this one a label of its own and refer to it by that ([^label]), or put its words in the first`);
    else seen.set(id, node);
  }
  const area = areas[0] ?? null;
  for (const { node, id } of notes) {
    let inArea = false;
    for (let at = node.parentNode; at; at = at.parentNode) if (isArea(at)) inArea = true;
    if (!inArea) fixes.push(`line ${lineOf(node)}: the footnote "${id}" stands outside the footnotes' area: move it into <section class="${AREA_CLASS}">${area ? ` (line ${lineOf(area)})` : ", the page's last block (before its detail cards alone)"}`);
  }
  for (const extra of areas.slice(1)) fixes.push(`line ${lineOf(extra)}: a second footnotes' area (the first on line ${lineOf(area)}): a page has one, its last block: move its footnotes into the first and take it out`);
  if (area) {
    if (area.parentNode !== main) fixes.push(`line ${lineOf(area)}: the footnotes' area stands inside <${area.parentNode.tagName}> (line ${lineOf(area.parentNode)}): put it straight in <main>, after every block (only the detail cards, <dialog>, after it)`);
    else {
      const after = (main.childNodes ?? []).slice(main.childNodes.indexOf(area) + 1).filter((child) => child.tagName && !["dialog", "script", "style", "template"].includes(child.tagName) && !isArea(child));
      if (after.length) fixes.push(`line ${lineOf(area)}: the footnotes' area is not the page's last block: <${after[0].tagName}> (line ${lineOf(after[0])})${after.length > 1 ? ` and ${after.length - 1} more` : ""} after it; move those before the area (only the detail cards, <dialog>, stand after it)`);
    }
  }
  return fixes;
}
