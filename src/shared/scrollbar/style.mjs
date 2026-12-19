// The look of a scrollbar ./scrollbar.mjs draws, one copy for every page that draws one: the kit's (render/kit/styles/
// scrollbar.css says @scrollbar-style; and tokens.css @scrollbar-thumbs;, which render/kit-build.mjs makes these rules and
// grays), a data file's table and a workbook's sheet (src/editor/page/data-view/style.mjs, sheet-view/style.mjs put both in
// their page's style). How it is drawn (its thumb moved along the scroll's timeline, squeezed past an end): the kit's
// stylesheet says it. And the look of the system's own bar down the right of every view (PAGE_THUMB, pageScrollbar), the one
// scrollbar the Gallery document has, which every other view's main scroller has too.

/**
 * The shortest a thumb gets, in CSS pixels of its ink, whichever way it runs and whoever draws it: the rail along a data file's
 * and a workbook's bottom and a database's over the whole page (./rail.mjs), a document table's both ways (render/kit/tables/
 * scrollbars.js says it again: the kit's scripts import nothing of this file), the one drawn down their right where the system's
 * bars take no room (below, database.css: its box 6px longer, the 3px of clear border at either end). The system's own bar
 * (the page's: PAGE_THUMB) keeps the browser's least, as the Gallery document's does.
 */
export const THUMB_LEAST = 28;

/** The thumb's gray, and its darker one under the pointer or dragged: custom properties of a root, light and dark. */
export const SCROLLBAR_THUMBS = `  --doc-scrollbar-thumb: light-dark(rgb(44 44 43 / 24%), rgb(243 243 243 / 26%));
  --doc-scrollbar-thumb-active: light-dark(rgb(44 44 43 / 42%), rgb(243 243 243 / 44%));`;

/** The rules of a rail and its thumb (.doc-scrollbar, .doc-scrollbar-thumb); its owner's stylesheet places it and says when it shows under the pointer. */
export const SCROLLBAR_STYLE = `.doc-scrollbar {
  position: absolute;
  opacity: 0;
  transition: opacity 160ms ease;
}
.doc-scrollbar:is([data-active], [data-drag]) { opacity: 1; }
.doc-scrollbar--x { width: var(--doc-scrollbar-track, 0px); height: 12px; }
.doc-scrollbar--y { width: 12px; height: var(--doc-scrollbar-track, 0px); }
.doc-scrollbar-thumb {
  position: absolute;
  border-radius: 999px;
  background: var(--doc-scrollbar-thumb);
  transition: background-color 120ms ease;
}
.doc-scrollbar--x > .doc-scrollbar-thumb {
  bottom: 3px;
  left: 0;
  width: calc(var(--doc-scrollbar-thumb-size, 0px) - var(--doc-scrollbar-squeeze, 0px));
  height: 6px;
  translate: var(--doc-scrollbar-thumb-at, 0px) 0;
  transform: translateX(var(--doc-scrollbar-squeeze-shift, 0px));
}
.doc-scrollbar--y > .doc-scrollbar-thumb {
  top: 0;
  right: 3px; /* clear of the edge, where the page editor's handles of a table frame's edges are */
  width: 6px;
  height: calc(var(--doc-scrollbar-thumb-size, 0px) - var(--doc-scrollbar-squeeze, 0px));
  translate: 0 var(--doc-scrollbar-thumb-at, 0px);
  transform: translateY(var(--doc-scrollbar-squeeze-shift, 0px));
}
.doc-scrollbar:is(:hover, [data-drag]) > .doc-scrollbar-thumb { background: var(--doc-scrollbar-thumb-active); }

/* Moved by the scroll's timeline: from the track's start (no scroll) to its end (scrolled to the end), linearly, over
   the whole of the scroll range (a duration of 1ms where 'auto' is not known: on a timeline of progress it is the
   whole of it all the same). The timeline is the one of that name nearest the rail: its own scroller's. */
.doc-scrollbar[data-timeline] > .doc-scrollbar-thumb {
  animation-duration: 1ms;
  animation-duration: auto;
  animation-timing-function: linear;
  animation-fill-mode: both;
}
.doc-scrollbar--x[data-timeline] > .doc-scrollbar-thumb { animation-name: doc-scrollbar-along-x; animation-timeline: --doc-scrollbar-x; }
.doc-scrollbar--y[data-timeline] > .doc-scrollbar-thumb { animation-name: doc-scrollbar-along-y; animation-timeline: --doc-scrollbar-y; }
@keyframes doc-scrollbar-along-x { from { translate: 0 0; } to { translate: var(--doc-scrollbar-travel, 0px) 0; } }
@keyframes doc-scrollbar-along-y { from { translate: 0 0; } to { translate: 0 var(--doc-scrollbar-travel, 0px); } }

/* On paper nothing scrolls: no rails. */
@media print {
  .doc-scrollbar { display: none; }
}`;

/**
 * The thumb of the page's scrollbar, light and dark: the system's own bar (its width, its round ends, its arrows, its darker
 * thumb under the pointer: the browser's), its thumb this gray on no track. The Gallery document's (render/kit/styles/base.css:
 * tokens.css says --doc-code-scrollbar: @page-thumb;, which render/kit-build.mjs makes this), and every other view's main
 * scroller with it (the user's 2026-12-18 item 87: 除了gallery文档的右侧滚动条是正常的好看的，但是其他格式的右侧的滚动条怎么还是原来的那个
 * 丑的，这个要对齐一下): a text file's and a source's page (src/server/folder-text.mjs, folder-web.mjs, snapshot-page.mjs), a data
 * file's table and a workbook's sheet (railOverStyle below), a database's full page (database.css), the PDF reader (its
 * reader.css, @page-thumb too), a plain page that says nothing of its own (src/server/web-scrollbar-frame.mjs: the light one
 * or the dark one by the page's own background, PAGE_THUMB_LIGHT, PAGE_THUMB_DARK). A light-dark() of the color scheme the
 * scroller is in.
 */
export const PAGE_THUMB_LIGHT = "#d3d1cb";
export const PAGE_THUMB_DARK = "rgb(255 255 255 / 20%)";
export const PAGE_THUMB = `light-dark(${PAGE_THUMB_LIGHT}, ${PAGE_THUMB_DARK})`;

/** The rule that gives what `selector` selects the page's scrollbar (PAGE_THUMB, on no track, the system's width). */
export const pageScrollbar = (selector) => `${selector} { scrollbar-color: ${PAGE_THUMB} transparent; scrollbar-width: auto; }`;

/**
 * The rules of a scroller that has the page's scrollbar down its right and the drawn one along its bottom (./rail.mjs over: a
 * data file's table and a workbook's sheet, `scroller` its selector, `clip` that of the element round it that holds it alone):
 * no bounce past either end, its timeline named for the rail's thumb, the layer the rail lies in (at the view's bottom, in the
 * band the page keeps out of what it draws while the rail stands: ./rail.mjs onShow), shown under the pointer or as it scrolls.
 * Down the right the system's own bar of the page's look (pageScrollbar: what the Gallery document has, until 2026-12-18 a 12px
 * one of a 6px thumb drawn by ::-webkit-scrollbar rules); its sideways one there too (Chrome hides no bar of one axis alone
 * but by ::-webkit-scrollbar rules, which draw both), kept out of sight under the element round it (./sideways.mjs: the
 * scroller as much taller as that bar is thick, the element round it clipping it off; the view what it was, to the pixel).
 * Where the system's bars lie over what scrolls and take no room (macOS's, ./sideways.mjs "overlay") the bar down the right is
 * the one the rules draw (12px, a 6px round thumb of the rail's gray, no track, no buttons, its ink never shorter than
 * THUMB_LEAST) and none across. Where the browser has no ::-webkit-scrollbar (Firefox) both are its own, of the page's look,
 * and no rail is drawn.
 */
export function railOverStyle(scroller, clip) {
  return `
  ${clip} { display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); overflow: clip; }
  ${scroller} { overscroll-behavior: none; scroll-timeline: --doc-scrollbar-x x; scrollbar-width: auto; scrollbar-color: ${PAGE_THUMB} transparent; }
  ${scroller}[data-sideways="under"] { overflow-x: scroll; margin-bottom: calc(-1 * var(--doc-sideways-bar, 0px)); }
  ${scroller}[data-sideways="overlay"] { scrollbar-color: auto; }
  ${scroller}[data-sideways="overlay"]::-webkit-scrollbar { width: 12px; height: 0; background: transparent; }
  ${scroller}[data-sideways="overlay"]::-webkit-scrollbar-track, ${scroller}[data-sideways="overlay"]::-webkit-scrollbar-corner { background: transparent; }
  ${scroller}[data-sideways="overlay"]::-webkit-scrollbar-button { display: none; }
  ${scroller}[data-sideways="overlay"]::-webkit-scrollbar-thumb { border: 3px solid transparent; border-radius: 999px; background: var(--doc-scrollbar-thumb) padding-box; }
  ${scroller}[data-sideways="overlay"]::-webkit-scrollbar-thumb:vertical { min-height: ${THUMB_LEAST + 6}px; }
  ${scroller}[data-sideways="overlay"]::-webkit-scrollbar-thumb:hover { background-color: var(--doc-scrollbar-thumb-active); }
  ${scroller} > .scroll-rail-layer { position: sticky; top: 0; left: 0; z-index: 4; width: 100%; height: 0; pointer-events: none; }
  ${scroller} > .scroll-rail-layer > .scroll-rail { position: absolute; left: 0; width: 100%; height: 12px; }
  ${scroller} > .scroll-rail-layer > .scroll-rail[hidden] { display: none; }
  ${scroller} > .scroll-rail-layer .doc-scrollbar { top: 0; }
  ${scroller}:hover > .scroll-rail-layer .doc-scrollbar { opacity: 1; pointer-events: auto; }
  ${scroller} > .scroll-rail-layer .doc-scrollbar:is([data-active], [data-drag]) { pointer-events: auto; }
  @supports not selector(::-webkit-scrollbar) {
    ${scroller} > .scroll-rail-layer { display: none; }
  }
  @media print { ${scroller} > .scroll-rail-layer { display: none; } }`;
}
