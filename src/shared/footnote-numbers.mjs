// The numbers of a page's footnotes (docs/folders.md "Footnotes on the page"; docs/editor.md "Footnotes"), by the rule
// GitHub and Wikipedia number them, src/formats/markdown/notes.mjs's on a Markdown file's tree: each footnote numbered by
// where it is first referred to (the body's references in the order of the page, then those in the footnotes numbered so
// far, in their numbers' order), one referred to again the same number; a reference to no footnote numbered by no one, and
// a footnote no one refers to after the numbered ones, numbered by no one (a dash). The numbers are in no file: the
// editor's page draws them by a sheet of its own (src/editor/components/footnote/page.mjs), and the server writes the
// same sheet into a page no script of the editor's runs on (an export, a PDF, 历史版本's and a read-only page:
// src/render/footnotes.mjs), so that both show the same. Nothing here needs the browser or Node: the page's DOM, a
// jsdom's or a list read off a parsed tree alike.

import { FOOTNOTE, FOOTNOTE_BOX } from "./components/footnote.mjs";
import { MARKDOWN_ATOM } from "./components/markdown.mjs";

/** A footnote's reference (the atom of its label, src/shared/components/markdown.mjs), as a selector. */
export const FOOTNOTE_REFERENCE = `.${MARKDOWN_ATOM}[data-md-kind="footnote"][data-md-fn]`;
const REF = FOOTNOTE_REFERENCE;
const VAULT = ':root[data-ge-obsidian="markdown"] ';
const NOTE = `.${FOOTNOTE_BOX}`;
const LABEL = FOOTNOTE;

/**
 * The numbers of footnotes `notes` (their identifiers in the order of the page: a repeated one's first counts) and the
 * references `references` (in the order of the page, each { id, within }: `within` the identifier of the footnote holding
 * it, null for one of the body): { numbers (identifier -> its number), order (the identifiers numbered, in their numbers'
 * order), rest (those numbered by no one, each once, in the order of the page), first (identifier -> the index in
 * `references` of the reference counted first for it) }.
 */
export function numbered({ notes, references }) {
  const known = new Set(notes);
  const numbers = new Map();
  const first = new Map();
  const order = [];
  const count = (index) => {
    const { id } = references[index];
    if (!known.has(id)) return;
    if (!first.has(id)) first.set(id, index);
    if (!numbers.has(id)) {
      numbers.set(id, order.length + 1);
      order.push(id);
    }
  };
  references.forEach((reference, index) => reference.within === null && count(index));
  for (let at = 0; at < order.length; at++) references.forEach((reference, index) => reference.within === order[at] && count(index));
  const rest = [...new Set(notes)].filter((id) => !numbers.has(id));
  return { numbers, order, rest, first };
}

/**
 * The footnotes of page root `root` (its main, or the document: a DOM's, the browser's or a jsdom's): { notes (identifier
 * -> its first footnote element), numbers, order, rest (numbered()'s), first (identifier -> the reference counted first for
 * it), references (every reference, in the order of the page) }.
 */
export function footnotesIn(root) {
  const notes = new Map();
  for (const note of root?.querySelectorAll?.(NOTE) ?? []) {
    const id = note.getAttribute(LABEL);
    if (id !== null && !notes.has(id)) notes.set(id, note);
  }
  const references = [...(root?.querySelectorAll?.(REF) ?? [])];
  const listed = references.map((ref) => ({ id: ref.getAttribute("data-md-fn"), within: ref.parentElement?.closest(NOTE)?.getAttribute(LABEL) ?? null }));
  const { numbers, order, rest, first } = numbered({ notes: [...notes.keys()], references: listed });
  return { notes, numbers, order, rest, first: new Map([...first].map(([id, index]) => [id, references[index]])), references };
}

/**
 * A value in a CSS string, its quote and backslash escaped (an identifier GitHub takes may hold either), a line break a
 * space (none ends a CSS string well) and "<" written \3C (the space after it ends the escape, no character of the value):
 * the server puts the sheet in a <style> (src/render/footnotes.mjs), which a label's "</style>" would end there, its
 * rules after it the page's words. Nothing else of a value ends a <style> or a string.
 */
export const cssQuoted = (value) => `"${String(value).replace(/["\\]/g, "\\$&").replace(/[\n\r\f]/g, " ").replace(/</g, "\\3C ")}"`;

/**
 * The sheet that draws the numbers (numbered()'s `numbers` and `rest`): each reference's number (its ::before; on an Obsidian
 * vault's Markdown page in brackets, [1]), each
 * footnote's number before it and its place in the area (a flex column: `order`), a dash before one numbered by no one
 * and `unreferred` after its last paragraph (none: nothing). `scope`: what each footnote's own rules are under (the
 * editor's page: `:root[data-ge-footnotes] `, which the kit's own rules of a page whose script numbers it are under too).
 */
export function numberRules({ numbers, rest }, { scope = "", unreferred = null } = {}) {
  const rules = [];
  for (const [id, number] of numbers) {
    const key = cssQuoted(id);
    rules.push(`${REF}[data-md-fn=${key}]::before{content:"${number}"}`);
    // An Obsidian vault's Markdown page (served so: its <html> data-ge-obsidian="markdown") draws the number in brackets, as
    // Obsidian's reading view does ([1]); the kit's footnote.css the label so where no number is.
    rules.push(`${VAULT}${REF}[data-md-fn=${key}]::before{content:"[${number}]"}`);
    rules.push(`${NOTE}[${LABEL}=${key}]{order:${number}}`);
    rules.push(`${scope}${NOTE}[${LABEL}=${key}]::before{content:"${number}."}`);
  }
  rest.forEach((id, index) => {
    const key = cssQuoted(id);
    rules.push(`${NOTE}[${LABEL}=${key}]{order:${100000 + index}}`);
    rules.push(`${scope}${NOTE}[${LABEL}=${key}]::before{content:"\\2013";cursor:default}`);
    if (unreferred) rules.push(`${scope}${NOTE}[${LABEL}=${key}]>p:last-child::after{content:${cssQuoted(unreferred)};margin-left:.6em;color:var(--doc-muted);font-size:12px;cursor:default;opacity:.8}`);
  });
  return rules;
}
