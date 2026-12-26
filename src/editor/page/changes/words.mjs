import { wordDiff } from "../word-diff.mjs";

// The words an Agent changed in a text block, as the page marks them (docs/editor.md "Agent's
// changes"): the word diff of the block's text in the baseline against its text on the page
// (word-diff.mjs: a phrase replaced is one run added and one taken out), as places in the page's text.
// 历史版本's view of a version marks what it changed of the one before it the same way (version.mjs).
//   A formula in the words (its TeX in its delimiters, as the file writes it and annotate/anchors.mjs
// readText reads a drawn one) is one word: compared whole, never by its TeX's pieces, so a formula changed
// is the whole formula added, and the marks of the words around it stay theirs (the feedback of 2026-12-04 on
// 0.4.1: green bits inside a formula, out of place, "直接作用于块即可"). A formula taken out shows nothing on the
// page, never its TeX (decided 2026-12-04: the source in red struck through stood out): its block's bar says it
// changed, and the page as it was before shows it drawn, in red. Two formulas are the same word when their TeX
// is, white space aside (the file's `\( x \)` and the drawing's `\(x\)`).

/**
 * How they look: the words added a CSS highlight (`ge-diff-add`, the 批注's look in green), the words taken
 * out an empty mark of the page's own drawing them in red struck through (gone-words.mjs goneMark); a
 * formula added a box over the whole of its drawing (formulaRanges: `.ge-diff-formula`, in the words' green), and
 * on the page as it was before one taken out the same in their red (`.ge-diff-formula-del`), never a highlight of
 * the pieces of text KaTeX lays out.
 */
export const WORDS_STYLE = `
  ::highlight(ge-diff-add) { background-color: var(--ge-diff-add); text-decoration: underline 2px var(--ge-diff-add-line); }
  .ge-diff-del { user-select: none; pointer-events: none; }
  .ge-diff-del::before { content: attr(data-ge-gone-words); border-radius: 3px; background: var(--ge-diff-del); color: var(--ge-diff-del-text); text-decoration: line-through; text-decoration-color: var(--ge-diff-del-text); -webkit-box-decoration-break: clone; box-decoration-break: clone; }
  .ge-diff-del[data-ge-gone-break]::before { content: "\\200B" attr(data-ge-gone-words); }
  .ge-diff-del[data-ge-gone-lead]::before { margin-left: .28em; }
  .ge-diff-del[data-ge-gone-tail]::after { content: " "; }
  .ge-diff-formula { background: var(--ge-diff-add); pointer-events: none; }
  .ge-diff-formula.ge-diff-formula-del { background: var(--ge-diff-del); }
  @media print { .ge-diff-formula { display: none; } }
`;

// A formula as the file writes it: \( … \) in a line, \[ … \] on its own.
const FORMULA = /\\\((?:[^\\]|\\(?!\)))*\\\)|\\\[(?:[^\\]|\\(?!\]))*\\\]/g;
// What makes two formulas the same word: their kind and TeX, white space aside.
const keyOf = (formula) => `${formula.slice(0, 2)}${formula.slice(2, -2).replace(/\s+/g, " ").trim()}`;

// `text` with each formula one character of its own (a character of the Private Use Area neither text holds, the same
// for formulas that are the same: `codes`, key -> character), and where each of its characters comes from in `text`.
function folded(text, codes, taken) {
  let out = "";
  const spans = [];
  let last = 0;
  const plain = (end) => {
    for (; last < end; last++) {
      out += text[last];
      spans.push([last, last + 1]);
    }
  };
  for (const match of text.matchAll(FORMULA)) {
    plain(match.index);
    const key = keyOf(match[0]);
    if (!codes.has(key)) {
      let code = 0xe000 + codes.size;
      while (taken.has(String.fromCharCode(code))) code++;
      codes.set(key, String.fromCharCode(code));
      taken.add(String.fromCharCode(code));
    }
    out += codes.get(key);
    spans.push([match.index, match.index + match[0].length]);
    last = match.index + match[0].length;
  }
  plain(text.length);
  return { out, spans };
}

/**
 * What `now` (the block's text on the page) has that `base` did not and where `base`'s words were
 * taken out of it: { ins: [[from, to]] (ranges of `now`), cuts: [{ at, text }] (a place in `now`,
 * what was taken out there; one where several runs meet) }. A formula is one word (the header's note).
 */
export function wordMarks(base, now) {
  const codes = new Map();
  const taken = new Set([...`${base}${now}`].filter((char) => char >= "" && char <= ""));
  const was = folded(base, codes, taken);
  const is = folded(now, codes, taken);
  // A formula taken out is no word to show: never its TeX on the page (the header's note); what is left of a run of words
  // taken out with one, its spaces as one, or nothing where only spaces are.
  const formulas = new Set(codes.values());
  const place = (at) => (at < is.spans.length ? is.spans[at][0] : now.length);
  const ins = [];
  const cuts = [];
  let at = 0;
  for (const { tag, text } of wordDiff(was.out, is.out)) {
    if (tag === "del") {
      const last = cuts.at(-1);
      if (last?.at === place(at)) last.text += text;
      else cuts.push({ at: place(at), text });
      continue;
    }
    if (tag === "ins") ins.push([place(at), is.spans[at + text.length - 1][1]]);
    at += text.length;
  }
  const shown = cuts.map(({ at: where, text }) => {
    if (![...text].some((char) => formulas.has(char))) return { at: where, text };
    const words = [...text].filter((char) => !formulas.has(char)).join("").replace(/\s{2,}/g, " ");
    return words.trim() ? { at: where, text: words } : null;
  });
  return { ins, cuts: shown.filter(Boolean) };
}

/**
 * The ranges of characters `ranges` ([[from, to]] of `read`'s text: annotate/anchors.mjs readText) cover, as the page
 * marks them: { ranges: the DOM ranges of their words (the highlight's: rangeOf's, a formula never in one), formulas: the
 * drawn formulas (`.katex`) they hold, each marked whole with a box (createFormulaBoxes) }. `rangeOf`: anchors.mjs's.
 */
export function formulaRanges(read, ranges, rangeOf) {
  const out = [];
  const formulas = [];
  const isFormula = (place) => Boolean(place?.element?.matches?.(".katex"));
  for (const [from, to] of ranges) {
    let start = from;
    const flush = (end) => {
      if (end > start) {
        const range = rangeOf(read, start, end);
        if (range) out.push(range);
      }
    };
    for (let index = from; index < to; index++) {
      const place = read.at[index];
      if (!isFormula(place)) continue;
      flush(index);
      if (!formulas.includes(place.element)) formulas.push(place.element);
      start = index + 1;
    }
    flush(to);
  }
  return { ranges: out, formulas };
}
