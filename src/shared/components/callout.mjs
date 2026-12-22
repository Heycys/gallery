// A callout (提示块), a container of blocks set apart, of no type (the kit's fill and a line at its left: Gallery's own) or of
// one of GitHub's five (data-callout: note, tip, important, warning, caution; drawn as GitHub draws its alert: a line of the
// type's color, its icon and name first, no fill). One written the old way, words straight in it, holds them as one
// paragraph (the editor's natural HTML). A local folder's Markdown writes the five `> [!WARNING]` (at the top level, as GitHub
// reads them) and one of no type `> [!callout]` (Gallery's word, any depth: src/formats/markdown/render.mjs); the quote
// GitHub's alert was on a Gallery document before 0.5.2 (blockquote[data-md-alert]) is read as the callout of its type
// (src/editor/source/natural.mjs).
/** The attribute that gives a callout its type. */
export const CALLOUT_KIND = "data-callout";
/** A callout's types, GitHub's alerts' (in the order the block menu's 类型 lists them, after 无类型). */
export const CALLOUT_KINDS = ["note", "tip", "important", "warning", "caution"];
/** The word in a Markdown quote's brackets that makes it a callout of no type (`> [!callout]`), as Gallery writes it. */
export const CALLOUT_WORD = "callout";
/** Whether `value` is a callout's type. */
export const isCalloutKind = (value) => CALLOUT_KINDS.includes(value);
/** An element's callout type (a name of CALLOUT_KINDS), or null for one of none (or one written otherwise). */
export const calloutKindOf = (element) => {
  const value = element?.getAttribute?.(CALLOUT_KIND) ?? null;
  return isCalloutKind(value) ? value : null;
};
/**
 * Where GitHub reads no alert: a callout in a list item (a flowchart's node too), a quote (an Obsidian callout is one), another
 * callout or a highlight block, a footnote's definition. Anywhere else (the page itself, a Gallery document's section, column,
 * tab or disclosure, which Markdown writes at the top level) it does. A Markdown file (src/formats/markdown/degrade.mjs, a
 * page's view: not straight in main), the export and 转换为 (clipboard/own/writers.mjs, src/transfer/convert/documents.mjs
 * `callout-nested`) write one of a type there as one of none, `[!callout]`; its block menu's 类型 offers 无类型 alone there.
 */
export const CALLOUT_NESTED = "li, blockquote, .doc-callout, .doc-panel, .doc-md-footnote";
/** Whether a callout (an element) stands where GitHub reads no alert (CALLOUT_NESTED). */
export const calloutNested = (element) => Boolean(element?.parentElement?.closest?.(CALLOUT_NESTED));

export default {
  id: "callout",
  category: "container",
  match: ".doc-callout",
  flow: ".doc-callout",
  attrs: { [CALLOUT_KIND]: "the callout's type, one of GitHub's alerts' (note, tip, important, warning, caution); none: a callout of no type, Gallery's fill" },
  classes: ["doc-callout"],
};

/**
 * A quote's first line read as Gallery's callout of no type in plain Markdown (`[!callout]`, any case; src/formats/markdown/
 * render.mjs, at any depth, as `[!highlight]` is read): { word (as written), typeAt ([start, end) of it in the line), close
 * (past the `]`), wordsAt (where words after it on the line start, the callout's first block's: `> [!callout] 一行写完`; null
 * for none) }, or null: anything right after the `]` (`[!callout]x`, a fold sign, `[!callout|x]`) makes it none.
 */
export function readCalloutLine(line) {
  const found = /^\[!(callout)\]/i.exec(line);
  if (!found) return null;
  const close = found[0].length;
  const rest = line.slice(close).replace(/[\r\n]+$/, "");
  if (rest && !/^[ \t]/.test(rest)) return null;
  const first = rest.search(/\S/);
  return { word: found[1], typeAt: [2, 2 + found[1].length], close, wordsAt: first < 0 ? null : close + first };
}
