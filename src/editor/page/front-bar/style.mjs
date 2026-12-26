// The property table's look on a page that edits it (docs/folders.md "The properties"; the design approved 2026-12-05,
// properties-spec.md 第四节, its front-bar-editor sheet): a light two-column table (key, value) with no lines. Each cell
// is its own small editor: a gray fill under the pointer, a step deeper while the caret is in it. A row's grip stands
// left of it under the pointer (Gallery's six dots), its menu the editor's card. Under the last row "+" and "−" in the key
// column and 收起 in the value column, its words where the values' are (the only way to fold it with the mouse; Esc with the
// keys); nothing at the top right. With no property, 添加属性 beside 添加图标 (.doc-md-first). The kit's part (the folded
// line, the tags, the box) is markdown.css. No :has() (this page edits).

import { Z } from "../../../shared/layers.mjs";

export const STYLE = `
.doc-md-table { display: grid; grid-template-columns: fit-content(12em) minmax(0, 1fr); column-gap: 20px; }
.doc-md-row { position: relative; display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; }
.doc-md-cell { box-sizing: border-box; min-width: 0; min-height: 28px; margin-left: -6px; padding: 4px 6px; border-radius: 6px; }
.doc-md-cell[data-col="value"] { color: var(--doc-text); white-space: pre-wrap; overflow-wrap: anywhere; }
.doc-md-cell:not([data-readonly], [data-col="note"], [data-type="group"]) { cursor: text; }
.doc-md-cell:not([data-readonly], [data-col="note"], [data-type="group"]):hover { background: var(--doc-hover); }
.doc-md-cell:not([data-readonly], [data-col="note"], [data-type="group"]):focus-within { background: var(--doc-hover-row); }
.doc-md-cell[data-col="value"][data-readonly] { color: var(--doc-muted); cursor: default; }
.doc-md-cell[data-col="note"] { grid-column: 1 / -1; color: var(--gallery-faint); white-space: pre-wrap; cursor: default; }

/* Nesting: one step per level, only in the key column (the values stay in one column at every depth): 16px for the
   first three levels, 8px past them, six at most. A list's step shows each item's number on its first row. */
.doc-md-cell[data-col="key"] { position: relative; min-width: calc(4.5em + 12px); margin-left: calc(var(--lead, 0px) - 6px); color: var(--doc-muted); overflow-wrap: anywhere; }
.doc-md-cell[data-col="key"]:focus-within { color: var(--doc-text); }
.doc-md-lead { position: absolute; top: 4px; left: calc(6px - var(--lead, 0px)); display: flex; height: 20px; pointer-events: none; }
.doc-md-step { flex: none; width: 16px; color: var(--gallery-faint); font-size: 12px; line-height: 20px; font-variant-numeric: tabular-nums; }
.doc-md-step[data-narrow] { width: 8px; }

/* A key with rows under it: folded, a muted line of what it holds (a click opens it); opened, 收起 under the pointer. */
.doc-md-cell[data-type="group"] { display: flex; align-items: center; gap: 6px; padding-block: 0; }
.doc-md-sum { flex: 0 1 auto; min-width: 0; height: 28px; margin: 0 -6px; padding: 0 6px; border: 0; border-radius: 6px; background: transparent; color: var(--doc-muted); font: inherit; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
.doc-md-sum:hover { background: var(--doc-hover); }
.doc-md-unfold { flex: none; height: 22px; margin: 0 -6px; padding: 0 6px; border: 0; border-radius: 6px; background: transparent; color: var(--gallery-faint); font: 13px/22px var(--doc-font); cursor: pointer; opacity: 0; }
.doc-md-row:hover .doc-md-unfold, .doc-md-unfold:focus-visible { opacity: 1; }
.doc-md-unfold:hover { background: var(--doc-hover); color: var(--doc-muted); }
/* What the table shows but cannot change: an anchor (its rows read only), a reference, a type mark. */
.doc-md-chip { display: inline-flex; flex: none; align-items: center; height: 18px; margin-right: 6px; padding: 0 6px; border-radius: 4px; background: var(--doc-hover); color: var(--doc-muted); font-size: 12px; line-height: 18px; vertical-align: 1px; white-space: nowrap; }
.doc-md-cell[data-type="group"] > .doc-md-chip { margin-right: 0; }
button.doc-md-check:disabled { opacity: .5; cursor: default; }
.doc-md-text { display: block; min-height: 20px; outline: none; }
.doc-md-text:empty::before { content: attr(data-placeholder); color: var(--gallery-faint); pointer-events: none; }
.doc-md-cell[data-type="empty"] > .doc-md-text:empty:not(:focus)::before { content: "\\2014"; }
.doc-md-row[data-invalid] > .doc-md-cell[data-col="key"] { color: var(--doc-danger); }
.doc-md-row[data-invalid] > .doc-md-cell[data-col="key"] > .doc-md-text:empty::before { color: var(--doc-danger); }

/* A list: its tags, an × on each while the caret is in the cell, and the place to type a new one after them. */
.doc-md-cell[data-type="list"] { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.doc-md-tag-x { display: none; place-items: center; flex: none; width: 16px; height: 16px; margin: 0 -4px 0 2px; padding: 0; border: 0; border-radius: 3px; background: transparent; color: var(--doc-muted); cursor: pointer; }
.doc-md-cell:focus-within .doc-md-tag-x { display: grid; }
.doc-md-tag-x:hover { color: var(--doc-text); background: var(--doc-press); }
.doc-md-tag-x svg { display: block; width: 10px; height: 10px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; }
.doc-md-tag-input { flex: 1 0 3em; min-width: 3em; min-height: 20px; outline: none; white-space: nowrap; }
.doc-md-cell[data-type="list"]:not(:focus-within) > .doc-md-tag-input:first-child:empty::before { content: "\\2014"; color: var(--gallery-faint); }

/* true / false: the checkbox, pressed in place. */
.doc-md-cell[data-type="bool"] { display: flex; align-items: center; cursor: default; }
button.doc-md-check { margin: 0; padding: 0; cursor: pointer; }
button.doc-md-check:not([data-on]) { background: transparent; }
button.doc-md-check:not([data-on]):not(:disabled):hover { border-color: var(--doc-check-line-hover, var(--doc-check-line)); }

/* The grip: 18x24, the block handle's six dots, in a 22px strip that reaches the row. */
.doc-md-grip { position: absolute; left: -28px; top: 2px; display: none; width: 22px; height: 24px; margin: 0; padding: 0 4px 0 0; border: 0; background: transparent; color: var(--gallery-faint); cursor: pointer; }
.doc-md-grip > i { display: grid; place-items: center; width: 18px; height: 24px; border-radius: 6px; }
.doc-md-grip svg { display: block; width: 10px; height: 16px; fill: currentColor; }
.doc-md-row:hover > .doc-md-grip, .doc-md-grip[aria-expanded="true"] { display: block; }
.doc-md-grip:hover > i, .doc-md-grip[aria-expanded="true"] > i { background: var(--doc-hover); }

/* Under the last row (md-page-top, 2026-12-13): a row of the table's own grid, "+" and "−" in the key column (16px marks
   in 24 by 28, the first one's mark where the keys' words start, as 添加属性's was), 收起 in the value column, its words
   where the values' are (the cells' 6px each side); quiet, no fill until the pointer is on them. */
.doc-md-foot { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; }
.doc-md-keys { display: flex; align-items: center; gap: 2px; margin-left: -6px; }
:is(.doc-md-add, .doc-md-less, .doc-md-fold) { display: flex; align-items: center; justify-content: center; height: 28px; margin: 0; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--gallery-faint); font: inherit; cursor: pointer; }
:is(.doc-md-add, .doc-md-less) { flex: none; width: 24px; }
.doc-md-fold { justify-self: start; margin-left: -6px; padding: 0 6px; }
:is(.doc-md-add, .doc-md-less, .doc-md-fold):not([aria-disabled="true"]):hover { background: var(--doc-hover); color: var(--doc-muted); }
:is(.doc-md-add, .doc-md-less, .doc-md-fold):not([aria-disabled="true"]):active { background: var(--doc-press); }
.doc-md-less[aria-disabled="true"] { opacity: .5; cursor: default; }
:is(.doc-md-add, .doc-md-less) svg { display: block; width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.3; stroke-linecap: round; }
.doc-md-locked { grid-column: 1 / -1; padding: 4px 6px; margin-left: -6px; color: var(--gallery-faint); }
:is(.doc-md-fold, .doc-md-add, .doc-md-less, .doc-md-grip, button.doc-md-check, .doc-md-sum, .doc-md-unfold, .doc-md-first):focus-visible { outline: 2px solid var(--doc-accent); outline-offset: 1px; }

/* No property (a file with none, or a front matter with nothing but the title: the bar hidden, data-md-empty): 添加属性
   beside 添加图标 while the pointer is in the header, on the page's icon's right when there is one; drawn as 添加图标 is
   (components/icon/page.mjs .ge-add-icon: 28 high, 8 each side, 14px, the third text color, fading in), placed by
   front-bar/index.mjs. A bar the reader is adding the first property to shows (no data-md-empty while it is made). */
.doc-md-first { position: fixed; left: 0; top: 0; z-index: ${Z.affordance}; display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 8px; border-radius: 6px;
  color: var(--ge-tx3); font: 14px/1 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  white-space: nowrap; cursor: pointer; user-select: none; opacity: 0; visibility: hidden; pointer-events: none; transition: opacity .1s ease-in; }
.doc-md-first svg { display: block; flex: none; width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.3; stroke-linecap: round; stroke-linejoin: round; }
.doc-md-first[data-shown] { opacity: 1; visibility: visible; pointer-events: auto; }
.doc-md-first:hover { background: var(--ge-hover); }

@container (max-width: 480px) {
  .doc-md-table { grid-template-columns: fit-content(8em) minmax(0, 1fr); column-gap: 14px; }
  .doc-md-cell[data-col="key"] { min-width: 0; }
}
@media (hover: none) {
  .doc-md-grip { display: block; }
}

/* Under review (stage P2f): what someone else changed, marked as the page's blocks are (changes/: the same colours). A row
   added on the blocks' green fill; every row marked, and every ghost, a 2px bar in the margin 10 to 8px left of the
   table's edge, where a block's stands (green; red beside a ghost); words added the green of words added (under a 2px
   green line), words taken out red struck through where they were (drawn by CSS: no characters of the cell's); a row
   taken out a ghost on the red fill, its words struck through, nothing to press; a list's tags the same; a box changed
   its cell green. Folded, each property marked so on the line (a ghost for one taken out), "+N" green (or red) when one
   it stands for is, and the bar's own bar in the margin. */
.doc-md-row:is([data-diff], [data-gone]) { border-radius: 6px; }
.doc-md-row[data-diff="added"] { background: var(--ge-diff-add-fill); }
.doc-md-row:is([data-diff], [data-gone])::before { content: ""; position: absolute; left: -10px; top: 3px; bottom: 3px; width: 2px; border-radius: 1px; background: var(--ge-diff-add-line); pointer-events: none; }
.doc-md-row[data-gone] { background: var(--ge-diff-del-fill); color: var(--ge-diff-del-text); pointer-events: none; user-select: none; }
.doc-md-row[data-gone]::before { background: var(--ge-diff-del-line); }
.doc-md-row[data-gone] > .doc-md-cell { color: inherit; }
.doc-md-gone-words { text-decoration: line-through; text-decoration-color: var(--ge-diff-del-text); }
.doc-md-ins { border-radius: 3px; background: var(--ge-diff-add); text-decoration: underline 2px var(--ge-diff-add-line); text-decoration-skip-ink: none; }
.doc-md-del { user-select: none; pointer-events: none; }
.doc-md-del::before { content: attr(data-gone); border-radius: 3px; background: var(--ge-diff-del); color: var(--ge-diff-del-text); text-decoration: line-through; text-decoration-color: var(--ge-diff-del-text); }
.doc-md-del[data-break]::before { content: "\\200B" attr(data-gone); }
.doc-md-tag[data-diff="added"] { background: var(--ge-diff-add); text-decoration: underline 2px var(--ge-diff-add-line); text-decoration-skip-ink: none; }
.doc-md-tag[data-gone] { background: var(--ge-diff-del); color: var(--ge-diff-del-text); text-decoration: line-through; pointer-events: none; user-select: none; }
.doc-md-cell[data-diff="changed"] { background: var(--ge-diff-add); }
.doc-md-front[data-diff]:not([data-open])::before { content: ""; position: absolute; left: -2px; top: 5px; bottom: 5px; width: 2px; border-radius: 1px; background: var(--ge-diff-add-line); pointer-events: none; }
.doc-md-front[data-diff="gone"]:not([data-open])::before { background: var(--ge-diff-del-line); }
.doc-md-pair:is([data-diff="added"], [data-diff="changed"], [data-diff="inner"]) > .doc-md-v, .doc-md-pair[data-diff="added"] > .doc-md-k { border-radius: 3px; background: var(--ge-diff-add); text-decoration: underline 2px var(--ge-diff-add-line); text-decoration-skip-ink: none; }
.doc-md-pair[data-gone] { color: var(--ge-diff-del-text); text-decoration: line-through; text-decoration-color: var(--ge-diff-del-text); }
.doc-md-pair[data-gone] > .doc-md-v { color: inherit; }
.doc-md-more[data-diff="changed"] { color: var(--ge-diff-add-text); text-decoration: underline 2px var(--ge-diff-add-line); }
.doc-md-more[data-diff="gone"] { color: var(--ge-diff-del-text); }
@media print { .doc-md-row[data-gone], .doc-md-pair[data-gone], .doc-md-tag[data-gone], .doc-md-del { display: none; } .doc-md-row[data-diff], .doc-md-ins, .doc-md-cell[data-diff] { background: none; text-decoration: none; } .doc-md-row::before, .doc-md-front::before { display: none; } }
`;
