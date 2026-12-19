import { FOOTNOTE, FOOTNOTE_BOX, FOOTNOTE_LABEL } from "../../../shared/components/footnote.mjs";

// 脚注 in the view's text (the server's, source/): a footnote made on the page (page.mjs: "/" 脚注, Ctrl+Alt+F) is
// written as the view writes one, <div class="doc-md-footnote" data-md-footnote="<label>">, its blocks inside it (its
// first an empty paragraph as it is made: written empty, the label alone, which the Markdown writer reads:
// src/formats/markdown/put.mjs); the area around the first one is the kit's plain markup (registry.mjs).

/** A footnote's label as the page makes one: a word of small letters, digits, - and _ (GitHub's labels take more; a new one is a number). */
export const LABEL = FOOTNOTE_LABEL;

export default {
  mdFootnote: {
    empty: true,
    check: (node) => typeof node.label === "string" && LABEL.test(node.label),
    write: (node, w) => w.block(`<div class="${FOOTNOTE_BOX}" ${FOOTNOTE}="${node.label}"${w.id}>`, w.children(w.inner), "</div>"),
  },
};
