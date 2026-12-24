// A code block (代码块): div.doc-code, its title (.doc-code-title: plain text on one line;
// empty, the kit shows 代码块) above its code (a pre holding one code element), highlighted by
// code.js: a basic block, its title and its code edited as plain text. The kit draws its header's
// fold arrow before the title and its language, copy and wrap buttons after it (generated); folded
// (doc-code--folded) it shows its header alone. Its long lines wrap; doc-code--nowrap scrolls
// them instead. doc-code--notitle hides its title row (its title kept: 显示标题 off, 0.5.2), its
// code then always shown. Its language is its own (data-language) or the one it looks like
// (自动识别: its title's file extension, else its code). Its lines are numbered from 1, or from data-line-start (an excerpt
// numbered as in its file: src/shared/code-lines.mjs), whose range of lines the kit shows beside its
// title (第 120–139 行, generated). A line that starts a structure has an arrow
// left of its number that folds it, the lines inside hidden (data-folded-lines).
// A visual block (可视化块, 0.5.2) is a code block of data-language="gallery" whose code is empty or starts with `<`: its
// code is HTML, CSS and SVG, which the kit draws (src/render/kit/visual.js), cleaned (src/shared/visual/safe.mjs), in a
// div.doc-visual after its pre (generated, data-doc-dev: no editor or export takes it, no other component starts in it). It shows
// that card or its code, one at a time (0.5.4), the button in its toolbar (.doc-code-source) going from one to the other in its
// place, the reader's alone (data-ge-view-visual on the page that edits, src/shared/code-view.mjs; data-doc-visual-look elsewhere,
// the kit's); one too large to draw shows its code, a line above it (.doc-visual-note, generated) saying so. A code block of
// HTML, SVG or XML that draws something has the same button, its code shown first.
export default {
  id: "code",
  category: "block",
  match: ".doc-code",
  assets: ["code"],
  uses: [/doc-code\b/],
  parts: {
    title: { at: ":scope > .doc-code-title", edit: "text", max: 1 },
    code: { at: ":scope > pre", edit: "text", max: 1 },
  },
  only: ["title", "code"],
  attrs: {
    "data-language": "its language (else the one it looks like: its title's file extension, else its code)",
    "data-line-numbers": "false: no line numbers; on a pre written without its block, the intake moves it onto the block",
    "data-line-start": "the number its first line shows (a whole number from 1; 1 without it): an excerpt numbered as in its file, kept by a copy; on a pre written without its block, the intake moves it onto the block (on a block's pre it does nothing: the checks say so)",
    "data-start": "on a pre written without its block (Prism's): the number its first line shows, which the intake writes as the block's data-line-start",
    "data-title": "on a pre written without its block: its title (a file's name), which the intake writes as the block's .doc-code-title",
    "data-wrap": "on a pre written without its block: false keeps its long lines each on one line, scrolled (a directory tree, a log), which the intake writes as the block's doc-code--nowrap; true wraps them, as the block does anyway",
    "data-folded-lines": "the lines whose structure it shows folded (their places in the block, from 1 whatever data-line-start numbers them, spaces between): a brace's content, a Python body, an element…; on a pre written without its block, the intake moves it onto the block",
  },
  classes: ["doc-code", "doc-code-title", "doc-code--folded", "doc-code--nowrap", "doc-code--notitle"],
  runtime: {
    generated: [".doc-code-fold", ".doc-code-range", ".doc-code-tools", ".doc-visual", ".doc-visual-note"],
    // The look the reader chose on a page that does not edit it (src/shared/code-view.mjs VISUAL_LOOK).
    attrs: { ".doc-code": ["data-doc-visual-look"] },
    // doc-code-more: the editor's "…" in its toolbar (0.5.2); doc-code-source: the switch between its card and its code
    // (data-doc-look the one a press shows); doc-visual*: what its card's frame and its line carry (data-doc-visual its number on
    // the page, the scope its styles are prefixed with); data-doc-code-measured: its bar's while its scrollbar is measured;
    // data-doc-hold: the box of nothing at the page's foot that holds the scroll where the page grew too short for it (code-bar.js).
    internal: ["doc-code-lines", "doc-code-line*", "doc-code-content", "doc-code-toolbar", "doc-code-language", "doc-code-separator", "doc-code-copy*", "doc-code-wrap*", "doc-code-more", "doc-code-source", "data-line-number", "doc-visual*", "data-doc-visual", "data-doc-visual-empty", "data-doc-look", "data-doc-code-measured", "data-doc-hold"],
  },
};
