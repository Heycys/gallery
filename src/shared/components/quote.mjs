// A quote: a basic block. On a local folder's Markdown page in an Obsidian vault (and a Gallery document's quote given one
// of Obsidian's types) it may be an Obsidian callout (markdown.mjs: blockquote[data-md-callout]): a quote of its type, its
// title row first in it (`head`, no block of its own), the callout's own words its label (`title`), the kit's fold button
// in that row where the callout folds (runtime/callout.js: generated, an export of the view takes it off again).
export default {
  id: "quote",
  category: "block",
  match: "blockquote",
  parts: {
    head: { at: ":scope > .doc-md-callout-title", edit: "none", optional: true, max: 1 },
    title: { at: ":scope > .doc-md-callout-title > .doc-md-callout-label", edit: "text", optional: true, max: 1 },
  },
  classes: ["doc-md-callout-title", "doc-md-callout-label"],
  runtime: {
    generated: [".doc-md-callout-fold"],
  },
};
