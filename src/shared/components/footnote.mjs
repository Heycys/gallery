// Footnotes (docs/folders.md "The page"; the user's 2026-12-06: 脚注统一放在文档的最后, every footnote's words edited
// where they show): a local folder's Markdown footnotes, as its view writes them (src/formats/markdown/render.mjs: never
// into a .md, which holds no HTML of Gallery's), and a Gallery document's, a block of the kit's in its file, of the same
// markup (docs/editor.md "Footnotes"; the user's 2026-12-14: 脚注注册为一个内置的组件块), its area the page's last block
// (before its detail cards, docs/components/footnote.md):
//
//   section.doc-md-footnotes                   the footnotes' area at the page's end: the definitions at the top level
//                                              of the .md, in their numbers' order (src/formats/markdown/notes.mjs), a
//                                              thin line above it, its words smaller and lighter (the kit's footnote.css)
//   div.doc-md-footnote[data-md-footnote]      a footnote's definition: a box of blocks (its first paragraph's first line
//                                              the definition's own, after `[^label]: `), its identifier in
//                                              data-md-footnote, which the page's script numbers and names in the
//                                              references (span.doc-md-atom[data-md-fn], markdown.mjs)
//
// Its number, the line "没有被引用" and its ↩ the page's script draws (a stylesheet of its own: none of it in the view or
// the file, which a renumbering never changes: src/editor/components/footnote/page.mjs), the server where no script of
// the editor's runs (src/render/footnotes.mjs), by one rule (src/shared/footnote-numbers.mjs).
export const FOOTNOTES = "doc-md-footnotes";
export const FOOTNOTE_BOX = "doc-md-footnote";
export const FOOTNOTE = "data-md-footnote";
/**
 * A footnote's label as the page makes one (a new footnote's, written by its component: src/editor/components/footnote/
 * file.mjs): a word of small letters, digits, - and _ (GitHub's labels take more; a new one is a number, one pasted with its
 * reference keeps its own where it is such a word).
 */
export const FOOTNOTE_LABEL = /^[\p{Ll}\p{Lo}\p{N}_-]{1,64}$/u;

export default {
  id: "footnote",
  category: "container",
  match: `.${FOOTNOTES}, .${FOOTNOTE_BOX}`,
  flow: `.${FOOTNOTE_BOX}`, // its blocks stand in it as in any flow (styles/flow.css), smaller there (footnote.css)
  classes: [FOOTNOTES, FOOTNOTE_BOX],
  attrs: {
    [FOOTNOTE]: "a footnote's identifier (its label as GitHub reads it: lower case) on its definition",
  },
};
