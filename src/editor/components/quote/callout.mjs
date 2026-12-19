import { capsFor } from "../registry.mjs";
import { CALLOUT, CALLOUT_FOLD, CALLOUT_HEAD, CALLOUT_LABEL, CALLOUT_LABEL_AT, CALLOUT_META, calloutName } from "../../../shared/components/markdown.mjs";

// An Obsidian callout made on the page (index.mjs `obsidianCallout`): a quote of its type, its title row first in it (no
// block: div.doc-md-callout-title), its label the callout's own words (a text block, `calloutTitle`), its blocks after that
// row. A new one is open while edited, whatever its fold sign (the file writes one of `-` folded: file.mjs). Plain
// DOM, as components/builders.mjs asks of a page module's `build` (page.mjs `build` makes one with it: it loads in the
// transfer worker and the unit tests too).

/** A new callout of `type` ("note" when none is said), its metadata and fold sign where given, its title empty, no block in it yet. */
export function newCallout(doc, type = "note", { meta, fold } = {}) {
  const quote = doc.createElement("blockquote");
  // No data-ge-pure: emptied of its blocks it stays, its title row its own (as the server finds it: source/units.mjs).
  for (const [name, value] of [["data-ge-new", ""], ["data-ge-type", "obsidianCallout"], ["data-ge-unit-kind", "quote"], ["data-ge-box", ""], ["data-ge-box-kind", "mdCallout"]]) quote.setAttribute(name, value);
  quote.setAttribute(CALLOUT, type);
  if (typeof meta === "string") quote.setAttribute(CALLOUT_META, meta);
  if (fold === "-" || fold === "+") quote.setAttribute(CALLOUT_FOLD, fold);
  const head = doc.createElement("div");
  head.className = CALLOUT_HEAD;
  const label = doc.createElement("span");
  label.className = CALLOUT_LABEL;
  label.setAttribute("data-md-default", calloutName(type));
  for (const [name, value] of [["contenteditable", "true"], ["data-ge-new", ""], ["data-ge-kind", "calloutTitle"], ["data-ge-caps", capsFor("calloutTitle")]]) label.setAttribute(name, value);
  head.append(label);
  quote.append(head);
  return quote;
}

/** A callout's label, its title's words (null for a quote that is none). */
export const labelOf = (quote) => quote.querySelector(CALLOUT_LABEL_AT);

/** Whether an element is an Obsidian callout (a quote marked with its type). */
export const isCallout = (node) => node?.localName === "blockquote" && node.hasAttribute(CALLOUT);
