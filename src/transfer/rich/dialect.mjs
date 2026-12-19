// 复制为富文本 and Word: portable HTML (normalize.mjs's) made the dialect one target reads, its last step in the conversion worker
// (job.mjs, with `dialected`); what is left is bytes, which the server's thread puts in (materialize.mjs). A few styles inline,
// no class (other programs read none; a public account's editor reads styles alone), the light theme's values:
//   tables      collapsed, a thin border on each cell, the header's cells on gray
//   code        a block on gray, its words as they are (white-space: pre-wrap), a monospace font; inline code the same font
//   quotes      a line on the left; a callout or a highlight block (a div that holds blocks) a line on the left on its fill (gray
//               where it has none of its own); Word's two framed blocks in a row (these, and code) an empty paragraph marked APART
//               between them, which docx.mjs makes a small one (Word draws paragraphs of the same borders in a row as one box)
//   divider     a thin line
//   to-dos      the clipboard's "☑ " or "☐ " before the words, Word's a box (<input type="checkbox">, docx/html's own); a list's
//               to-dos no items of it but paragraphs, the box where a bullet stands (a div indented 24 px): Word draws an item's
//               bullet whatever list-style-type says, of the list or of the item, in its import of HTML as in docx/html
//   tables      what follows one room above it (margin-top 8 px): Word keeps none of a table's margin, a picture under it touched it
//   footnotes   the clipboard's list of them under a line in bold, 注释 (Notes on an English page); Word's area marked
//               data-footnotes, which docx/html reads as notes (each a footnote of Word's, its reference the mark it is at)
//   formulas    the clipboard's each a picture to come, "gallery-formula:K" (a block's on a line of its own, centered),
//               formulas[K] { tex, display, html (KaTeX's markup, null where KaTeX does not read it), words ($…$, $$…$$: what stands
//               there where no picture is made) }; Word's left as they are (data-latex: Word's own formula is made of it), but
//               those Word's reading of TeX does not read (`readable`, the caller's: docx/math latexToMath's, rich/job.mjs), each
//               a picture to come as the clipboard's are
//   pictures    each picture to come (an image's, a chart's, a formula's) an <img> of exactly src and alt, in that order (what
//               materialize.mjs finds it by); an image's width and height as the file writes them kept on its ref (shown)
// A chart's stand-in (its ref's html) is made the dialect's too.

import { renderTex } from "../../editor/page/tex.mjs";
import { REF } from "./normalize.mjs";

/** Where a picture to come stands in the dialect's HTML (materialize.mjs): <img src="gallery-<kind>:<n>" alt="…">. */
export const MARKER = /<img src="gallery-(image|chart|formula):(\d+)" alt="([^"]*)">/g;
/** A chart's marker alone in its paragraph (its stand-in takes the paragraph's place). */
export const CHART_LINE = /<p><img src="gallery-chart:(\d+)" alt="[^"]*"><\/p>/g;

/** The light theme's grays a copy's styles are drawn in (src/shared/colors.mjs gray, RINGS). */
export const GRAYS = Object.freeze({ line: "#e0dfdd", rule: "#d4d3cf", fill: "#f7f6f3", code: "#f0efed" });
const MONO = "Consolas,Menlo,Monaco,monospace";
const STYLES = Object.freeze({
  table: `border-collapse:collapse;margin:8px 0`,
  cell: `border:1px solid ${GRAYS.line};padding:6px 10px`,
  head: `background-color:${GRAYS.code}`,
  pre: `background-color:${GRAYS.fill};padding:12px 16px;margin:8px 0;border-radius:4px;white-space:pre-wrap;font-family:${MONO};font-size:0.875em`,
  preCode: `font-family:${MONO}`,
  code: `font-family:${MONO};background-color:${GRAYS.code};padding:0 4px;border-radius:3px;font-size:0.875em`,
  quote: `margin:8px 0;padding:0 0 0 14px;border-left:3px solid ${GRAYS.rule}`,
  aside: `margin:8px 0;padding:10px 14px;border-left:3px solid ${GRAYS.rule}`,
  asideFill: `background-color:${GRAYS.fill}`,
  rule: `border:none;border-top:1px solid ${GRAYS.line};margin:16px 0`,
  tasks: "margin-left:24px",
  taskLine: "margin:0",
  afterTable: "margin-top:8px",
});
const HOLDS_BLOCKS = ":scope > :is(p, ul, ol, table, pre, blockquote, div, h1, h2, h3, h4, h5, h6, hr, section)";
// What a list's item holds that is a block of its own (the rest its words, a paragraph of them).
const BLOCK = /^(?:p|div|ul|ol|table|pre|blockquote|h[1-6]|hr|section|figure|dl|details)$/;

/** The mark of the Word dialect's empty paragraph that keeps two framed blocks apart (docx.mjs makes it a small one). */
export const APART = "data-apart";

// `element`'s style with `more` (declarations "name:value;…"), each of a property it has none of yet.
function styled(element, more) {
  const own = (element.getAttribute("style") ?? "").split(";").map((part) => part.trim()).filter(Boolean);
  const named = new Set(own.map((part) => part.slice(0, part.indexOf(":")).trim().toLowerCase()));
  const added = more.split(";").filter((part) => part && !named.has(part.slice(0, part.indexOf(":")).trim().toLowerCase()));
  if (added.length) element.setAttribute("style", [...own, ...added].join(";"));
}

/**
 * Portable HTML `html` (with its `refs`, the pictures to come: normalize.mjs) in `dialect` ("clipboard" or "word"); `lang` the page's
 * language: { html, formulas }. The refs' stand-ins (a chart's html) are made so too, in place; an image's ref gets `shown` ({ width,
 * height } as its <img> wrote them, numbers, where it did). `document`: the worker's (job.mjs opened one). `readable(tex, display)`:
 * whether Word reads a formula as its own (the Word dialect's; one it does not a picture to come), every one by default.
 */
export function dialected(html, refs = [], { dialect = "clipboard", lang = "", document = globalThis.document, readable = () => true } = {}) {
  const formulas = [];
  const made = (text) => {
    const template = document.createElement("template");
    template.innerHTML = text ?? "";
    restyled(template.content, { dialect, lang, document, refs, formulas, readable });
    const holder = document.createElement("div");
    holder.append(template.content);
    return holder.innerHTML;
  };
  const out = made(html);
  for (const ref of refs) if (ref?.kind === "chart" && typeof ref.html === "string") ref.html = made(ref.html);
  return { html: out, formulas };
}

function restyled(root, { dialect, lang, document, refs, formulas, readable }) {
  const word = dialect === "word";
  const english = /^en(?:-|$)/i.test(lang);

  // To-dos: the clipboard's box a character before the words, Word's its own box.
  const tasks = new Set();
  for (const item of root.querySelectorAll("li[data-task]")) {
    tasks.add(item);
    const done = item.getAttribute("data-task") === "done";
    item.removeAttribute("data-task");
    const first = item.firstElementChild && item.firstChild === item.firstElementChild && /^(?:p|h[1-6])$/.test(item.firstElementChild.localName) ? item.firstElementChild : item;
    if (word) {
      const box = document.createElement("input");
      box.setAttribute("type", "checkbox");
      if (done) box.setAttribute("checked", "");
      first.prepend(box, " ");
    } else first.prepend(done ? "☑ " : "☐ ");
  }
  // …and no bullet: each run of a list's to-dos its paragraphs, the list's other items lists of their own (as many, in their order).
  const boxes = new Set();
  for (const list of [...root.querySelectorAll("ul")]) {
    const items = [...list.children];
    if (!items.some((item) => tasks.has(item))) continue;
    const runs = [];
    for (const item of items) {
      const task = tasks.has(item);
      if (runs.at(-1)?.task === task) runs.at(-1).items.push(item);
      else runs.push({ task, items: [item] });
    }
    list.replaceWith(...runs.map(({ task, items: run }) => {
      if (!task) {
        const rest = list.cloneNode(false);
        rest.append(...run);
        return rest;
      }
      const box = document.createElement("div");
      box.setAttribute("style", STYLES.tasks);
      boxes.add(box);
      for (const item of run) box.append(...blocksOf(item, document, word ? "" : STYLES.taskLine));
      return box;
    }));
  }

  // Formulas: the clipboard's a picture to come each (its words where none is made), Word's as they are but those it does not read.
  for (const formula of [...root.querySelectorAll("[data-latex]")]) {
    const tex = formula.getAttribute("data-latex") ?? "";
    const display = formula.localName === "div";
    if (word && readable(tex, display)) continue;
    const drawn = tex ? renderTex(tex, display) : { html: "" };
    const index = formulas.push({ tex, display, html: drawn.html || null, words: display ? `$$${tex}$$` : `$${tex}$` }) - 1;
    const picture = marker(document, `gallery-formula:${index}`, tex);
    if (display) {
      const line = document.createElement("p");
      line.setAttribute("style", "text-align:center");
      line.append(picture);
      formula.replaceWith(line);
    } else formula.replaceWith(picture);
  }

  // Each picture to come an <img> of src and alt alone, its width and height (an image's) kept on its ref.
  for (const img of [...root.querySelectorAll("img")]) {
    const src = img.getAttribute("src") ?? "";
    const [, kind, at] = REF.exec(src) ?? [];
    if (!kind) continue;
    const ref = refs[Number(at)];
    if (kind === "image" && ref) {
      const shown = {};
      for (const side of ["width", "height"]) if (/^\d{1,5}$/.test(img.getAttribute(side) ?? "")) shown[side] = Number(img.getAttribute(side));
      if (Object.keys(shown).length) ref.shown = shown;
    }
    img.replaceWith(marker(document, src, img.getAttribute("alt") ?? ""));
  }

  // The looks a few styles say.
  for (const table of root.querySelectorAll("table")) styled(table, STYLES.table);
  for (const cell of root.querySelectorAll("th, td")) {
    styled(cell, STYLES.cell);
    if (cell.localName === "th") styled(cell, STYLES.head);
  }
  for (const pre of root.querySelectorAll("pre")) {
    styled(pre, STYLES.pre);
    for (const code of pre.querySelectorAll("code")) styled(code, STYLES.preCode);
  }
  for (const code of root.querySelectorAll("code")) if (!code.closest("pre")) styled(code, STYLES.code);
  for (const quote of root.querySelectorAll("blockquote")) styled(quote, STYLES.quote);
  const framed = new Set([...root.querySelectorAll("blockquote, pre")]);
  for (const aside of root.querySelectorAll("div:not([data-latex])")) {
    if (boxes.has(aside) || !aside.querySelector(HOLDS_BLOCKS)) continue;
    styled(aside, STYLES.aside);
    styled(aside, STYLES.asideFill);
    framed.add(aside);
  }
  for (const rule of root.querySelectorAll("hr")) styled(rule, STYLES.rule);
  for (const table of root.querySelectorAll("table")) {
    const next = table.nextElementSibling;
    if (next && !/^(?:table|h[1-6])$/.test(next.localName)) styled(next, STYLES.afterTable);
  }
  // Word's framed blocks in a row kept apart (in a table's cell none: docx.mjs finds the page's own blocks alone).
  if (word) {
    for (const block of framed) {
      if (!framed.has(block.nextElementSibling) || block.closest("td, th")) continue;
      const between = document.createElement("p");
      between.setAttribute(APART, "");
      block.after(between);
    }
  }

  // The footnotes: the clipboard's under a line of their own (no link goes to them there); Word's its notes.
  if (word) {
    for (const notes of root.querySelectorAll("section")) if (notes.querySelector(":scope > ol")) notes.setAttribute("data-footnotes", "");
  } else {
    for (const notes of root.querySelectorAll("section")) {
      if (!notes.querySelector(":scope > ol")) continue;
      const label = document.createElement("p");
      const strong = document.createElement("strong");
      strong.textContent = english ? "Notes" : "注释";
      label.append(strong);
      notes.prepend(label);
      styled(notes, `margin-top:16px;padding-top:8px;border-top:1px solid ${GRAYS.line};font-size:0.875em`);
    }
  }
}

// What a list's `item` holds as blocks: its blocks as they are, its words between them each a paragraph of them (`style` on each
// paragraph of it that has none: the clipboard's to-dos none of the room a paragraph has, as a list's items have none).
function blocksOf(item, document, style) {
  const blocks = [];
  let line = null;
  for (const node of [...item.childNodes]) {
    if (node.nodeType === 1 && BLOCK.test(node.localName)) {
      line = null;
      blocks.push(node);
    } else if (line) line.append(node);
    else if (node.nodeType !== 3 || node.textContent.trim()) {
      line = document.createElement("p");
      line.append(node);
      blocks.push(line);
    }
  }
  if (style) for (const block of blocks) if (block.localName === "p" && !block.hasAttribute("style")) block.setAttribute("style", style);
  return blocks;
}

// A picture to come: <img src alt>, nothing else (MARKER).
function marker(document, src, alt) {
  const img = document.createElement("img");
  img.setAttribute("src", src);
  img.setAttribute("alt", alt);
  return img;
}
