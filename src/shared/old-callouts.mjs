import { attr, elementsOf } from "./html-tree.mjs";
import { escapeAttribute } from "./escape.mjs";
import { ALERT, CALLOUT, CALLOUT_FOLD, CALLOUT_FOLDED, CALLOUT_HEAD, CALLOUT_LABEL, CALLOUT_TYPE, calloutName } from "./components/markdown.mjs";
import { CALLOUT_KIND, CALLOUT_KINDS } from "./components/callout.mjs";

// An Obsidian callout as Gallery wrote one before 2026-12-17, in the weeks 0.5.0 was being made (never released): a
// disclosure's shell, details.doc-details marked with its type (data-md-callout, data-md-meta, data-md-fold), `open` unless its
// `-` folded it, its title in summary > span.doc-details-summary-label (data-md-default its type's name), its blocks in
// div.doc-details-content. A Gallery document converted from a vault's Markdown then, or whose quote was given an Obsidian type,
// holds it. Since the user's feedback of 2026-12-17 ("到底是折叠块还是引用块？") a callout is a quote of its type
// (src/shared/components/markdown.mjs, components/quote/file.mjs writes one): what its pages see of such a file is that callout
// (src/editor/source/natural.mjs makes it so in memory, silently, as an older detail card is made the kit's), the file
// changing where the reader's edit writes it, by the in-place write's ladder.
//
//   <details class="doc-details" data-md-callout="tip" data-md-fold="-" data-block-id="b1">
//     <summary><span class="doc-details-summary-label" data-md-default="Tip">标题</span></summary>
//     <div class="doc-details-content">…its blocks…</div>
//   </details>
// is seen as
//   <blockquote data-md-callout="tip" data-md-fold="-" data-block-id="b1" data-md-folded>
//     <div class="doc-md-callout-title"><span class="doc-md-callout-label" data-md-default="Tip">标题</span></div>
//     …its blocks…
//   </blockquote>
// Its other attributes as written; its classes gone (a block color the old shell took has no place on a callout, colored by
// its type); `open` gone, a callout that folds and was written without it data-md-folded (folded when its page opens, as a `-`
// one is); a label of no data-md-default given its type's name, a summary of words and no label one round its words.
// Pure, a parse tree's (parse5's, with its locations): the page's code may import it too.

const SHELL = "doc-details";
const LABEL = "doc-details-summary-label";
const CONTENT = "doc-details-content";

const classesOf = (node) => (attr(node, "class") ?? "").split(/\s+/).filter(Boolean);
const complete = (node) => Boolean(node?.sourceCodeLocation?.startTag && node.sourceCodeLocation.endTag);
// A start tag's attributes as `source` writes them, but `drop` (and `class`), each after a space.
const keptAttributes = (node, source, drop = []) => Object.entries(node.sourceCodeLocation.attrs ?? {})
  .filter(([name]) => name !== "class" && !drop.includes(name))
  .map(([, at]) => ` ${source.slice(at.startOffset, at.endOffset)}`).join("");

/**
 * Whether what a page of then sends or copies as a disclosure marked with an Obsidian type ({ callout, meta, fold } on a
 * `details` node or block) holds a callout's type, metadata and fold sign as a callout's own are checked (components/quote/).
 */
export const oldCalloutFields = (node) => typeof node.callout === "string" && CALLOUT_TYPE.test(node.callout)
  && (node.meta === undefined || (typeof node.meta === "string" && !/[\]\r\n]/.test(node.meta))) && [undefined, "-", "+"].includes(node.fold);

/** Whether an element (parse5's) is such a callout, whole: its start and end tags, a summary first in it with both. */
export function isOldCallout(node) {
  if (node?.tagName !== "details" || !classesOf(node).includes(SHELL) || attr(node, CALLOUT) === undefined || !complete(node)) return false;
  const first = elementsOf(node)[0];
  return first?.tagName === "summary" && complete(first);
}

/**
 * The splices of `source` (the text `node` was parsed from, with its locations) that make such a callout the one written now
 * (above): [{ start, end, text, opens?, closes? }], offsets of `source`, apart (`opens`, `closes`: where an element put round
 * text ends and began, src/editor/source/natural.mjs splice's), or null for an element that is none (isOldCallout). Its tags
 * alone: what it holds stays as written, a callout in it made one by its own splices.
 */
export function oldCalloutSplices(node, source) {
  if (!isOldCallout(node)) return null;
  const type = attr(node, CALLOUT);
  const at = node.sourceCodeLocation;
  const summary = elementsOf(node)[0];
  const label = elementsOf(summary).find((child) => classesOf(child).includes(LABEL) && complete(child)) ?? null;
  const content = elementsOf(node).find((child) => child !== summary && child.tagName === "div" && classesOf(child).includes(CONTENT) && complete(child)) ?? null;
  const folded = attr(node, CALLOUT_FOLD) !== undefined && attr(node, "open") === undefined && attr(node, CALLOUT_FOLDED) === undefined ? ` ${CALLOUT_FOLDED}` : "";
  const named = ` data-md-default="${escapeAttribute(calloutName(type))}"`;
  const tag = (element) => element.sourceCodeLocation.startTag;
  const end = (element) => element.sourceCodeLocation.endTag;
  const splices = [
    { start: at.startTag.startOffset, end: at.startTag.endOffset, text: `<blockquote${keptAttributes(node, source, ["open"])}${folded}>` },
    { start: tag(summary).startOffset, end: tag(summary).endOffset, text: `<div class="${CALLOUT_HEAD}">` },
    { start: end(summary).startOffset, end: end(summary).endOffset, text: "</div>" },
    { start: at.endTag.startOffset, end: at.endTag.endOffset, text: "</blockquote>" },
  ];
  if (label) {
    const others = classesOf(label).filter((name) => name !== LABEL && name !== CALLOUT_LABEL);
    const names = [CALLOUT_LABEL, ...others].join(" ");
    splices.push({ start: tag(label).startOffset, end: tag(label).endOffset, text: `<span class="${escapeAttribute(names)}"${keptAttributes(label, source)}${attr(label, "data-md-default") === undefined ? named : ""}>` });
  } else {
    // A summary of words and no label: the label round them.
    splices.push({ start: tag(summary).endOffset, end: tag(summary).endOffset, text: `<span class="${CALLOUT_LABEL}"${named}>`, opens: end(summary).startOffset });
    splices.push({ start: end(summary).startOffset, end: end(summary).startOffset, text: "</span>", closes: tag(summary).endOffset });
  }
  if (content) {
    splices.push({ start: tag(content).startOffset, end: tag(content).endOffset, text: "" });
    splices.push({ start: end(content).startOffset, end: end(content).endOffset, text: "" });
  }
  return splices;
}

// GitHub's alert as a Gallery document held it before 0.5.2: a quote marked with its type (blockquote[data-md-alert], the block
// menu's 类型 of a quote then, or what an Agent wrote as the skill taught it), its blocks in it. Since 0.5.2's notes 6.2 (a quote
// has no type; 提示块 has GitHub's five) it is the callout of that type, div.doc-callout[data-callout] (src/shared/components/
// callout.mjs): seen so by the page (src/editor/source/natural.mjs, silently, as the older callout above), the file changing
// where the reader's edit writes it, by the in-place write's ladder.
//
//   <blockquote data-md-alert="warning" data-block-id="b1">…its blocks…</blockquote>
// is seen as
//   <div class="doc-callout" data-callout="warning" data-block-id="b1">…its blocks…</div>
// Its other attributes as written, a class of its after the kit's; a type that is none of the five left as it is (a quote).

/** Whether an element (parse5's) is such a quote, whole: its start and end tags, its type one of GitHub's five. */
export const isOldAlert = (node) => node?.tagName === "blockquote" && CALLOUT_KINDS.includes(attr(node, ALERT)) && complete(node);

/** The splices of `source` that make such a quote the callout of its type (above): [{ start, end, text }], or null for one that is none. */
export function oldAlertSplices(node, source) {
  if (!isOldAlert(node)) return null;
  const at = node.sourceCodeLocation;
  const names = ["doc-callout", ...classesOf(node).filter((name) => name !== "doc-callout")].join(" ");
  return [
    { start: at.startTag.startOffset, end: at.startTag.endOffset, text: `<div class="${escapeAttribute(names)}" ${CALLOUT_KIND}="${attr(node, ALERT)}"${keptAttributes(node, source, [ALERT, CALLOUT_KIND])}>` },
    { start: at.endTag.startOffset, end: at.endTag.endOffset, text: "</div>" },
  ];
}
