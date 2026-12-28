// The look of an Excel workbook's page (docs/folders.md "Excel workbooks"; index.mjs): a sheet's cells on a grid of hairlines from
// the top bar down (as a CSV's table), its column letters and row numbers on a band of gray (lit where the selection is), the
// frozen pane's edges one line of the CSV's frozen edge (1 px, a step darker than the grid's, no shadow), the line after hidden rows
// and columns the same, a range a pale blue (its address at its bottom-right corner), the cell the keys are at framed in
// the data viewer's blue, the find's hits pale yellow (the one gone to darker: the editor's find's), the workbook's sheets as tabs
// along the bottom (Excel's place for them) after the button of them all, the find in the workbench's top bar (find.mjs), the
// cell's card (cellcard.mjs) under a cell, Gallery's small floating card, a cell being edited a field over it in the same blue frame
// (field.mjs), the sentence at a cell a card's too, 表格设置's card the table core's (.sv-core); in
// the editor's tokens (look.mjs: light and dark through light-dark(), as the workbench's theme says), on a document's background
// (the data viewer's PAGE_BG). Flat: no button has a line, a gray under the pointer; the tab shown a darker gray.

import { SCROLLBAR_STYLE, SCROLLBAR_THUMBS, railOverStyle } from "../../../shared/scrollbar/style.mjs";

/** A row's height, a line's of a cell's words (13px at 1.4, the page's), the column letters' band, the row numbers' least width, the tabs' bar (px). */
export const ROW = 26;
export const LINE = 18.2;
export const HEAD = 26;
export const NUM_LEAST = 44;
export const FOOT = 36;

const PAGE_BG = "light-dark(#ffffff, #181818)";

export const STYLE = `
  .sv { --sv-page: ${PAGE_BG}; --sv-band: light-dark(#f7f7f5, #202020); --sv-grid: light-dark(rgb(55 53 47 / 9%), rgb(255 255 255 / 8%));
    --sv-bad: light-dark(#c4403c, #ff9a90); --sv-num: var(--ge-tx3);
    --sv-ring: light-dark(#2678d8, #72adf0); --sv-sel: light-dark(rgb(38 120 216 / 8%), rgb(114 173 240 / 12%));
    --sv-head-on: light-dark(rgb(38 120 216 / 10%), rgb(114 173 240 / 16%));
    /* The frozen pane's edge and the line after hidden rows and columns: a CSV's frozen edge (../data-view/style.mjs .dv-frozen-edge,
       the editor's --ge-line-strong), a step darker than the grid's lines (the user's 2026-12-17 item 29: it was 28% and over the
       grid's own line, 9% under it, and thick to the eye). */
    --sv-freeze: var(--ge-line-strong);
    --sv-hit: light-dark(rgba(255, 203, 0, .26), rgba(255, 196, 0, .2)); --sv-hit-now: light-dark(rgba(255, 203, 0, .55), rgba(255, 196, 0, .42)); --sv-hit-ring: light-dark(#c98f00, #e0b13a);
    position: fixed; inset: 0; display: flex; flex-direction: column; box-sizing: border-box; color: var(--ge-tx); background: var(--sv-page);
    font: 13px/1.4 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", Arial, sans-serif;
    -webkit-font-smoothing: antialiased; }
  .sv *, .sv-trouble * { box-sizing: border-box; }

  /* The grid: one scroller both ways, its stage standing still (sticky) while a spacer as tall and as wide as the sheet scrolls
     under it (../data-view/scroller.mjs), the cells in view drawn in it where the scroll says. */
  .sv-main { position: relative; flex: 1 1 auto; min-height: 0; display: flex; }
  .sv-scroll-clip { flex: 1 1 auto; min-width: 0; }
  .sv-scroll { position: relative; overflow: auto; outline: none; }
  /* No bounce past either end, down or across (the user's 2026-12-17: 表格类的都不能出现这种橡皮筋过度滚动), and the
     sideways scrollbar the kit's own drawn one (src/shared/scrollbar/: a database's and a document's table's, its thumb's
     grays theirs), its track from the right of the row numbers and the frozen pane to the view's right edge (the user's: 滚动区域也是排除了固定列的); the
     system's down the right the Gallery document's (the user's 2026-12-18 item 87), its sideways one out of sight under
     .sv-scroll-clip (src/shared/scrollbar/sideways.mjs). */
  .sv {
${SCROLLBAR_THUMBS} }
${railOverStyle(".sv-scroll", ".sv-scroll-clip")}
${SCROLLBAR_STYLE}
  .sv-stage.dv-stage { position: sticky; top: 0; left: 0; overflow: clip; z-index: 1; }
  .sv-spacer.dv-spacer { pointer-events: none; }
  /* Eight panes, each its part of the view clipped (the letters and numbers, the cells; twice each where the file freezes rows or
     columns), a layer in each holding what it draws (moved across by the scroll in the panes of the columns that scroll). */
  .sv-pane { position: absolute; overflow: hidden; }
  .sv-pane[hidden] { display: none; }
  .sv-layer { position: absolute; left: 0; top: 0; width: 0; height: 0; }
  .sv-p-hf, .sv-p-hs, .sv-p-nf, .sv-p-ns { z-index: 2; background: var(--sv-band); }
  /* The frozen pane's edge: a border, as a data file's frozen column's (.dv-frozen-edge), so it is whole device pixels as the grid's
     lines are (one at 1.25x and 1.5x, two at 2x; a 1px box's fill came out two at 1.25x, twice a CSV's). */
  .sv-freeze { position: absolute; z-index: 3; pointer-events: none; }
  .sv-freeze[hidden] { display: none; }
  .sv-freeze-v { width: 0; border-left: 1px solid var(--sv-freeze); }
  .sv-freeze-h { height: 0; border-top: 1px solid var(--sv-freeze); }
  /* Under the edges' line the frozen cells' own line there left out (grid.mjs edged): one line, never the edge's over the grid's. */
  .sv-cell.edge-r, .sv-col.edge-r { border-right-color: transparent; }
  .sv-cell.edge-b, .sv-rownum.edge-b { border-bottom-color: transparent; }
  .sv-cell, .sv-col, .sv-rownum, .sv-corner { position: absolute; display: flex; align-items: center; overflow: hidden; white-space: pre; height: ${ROW}px;
    border-right: 1px solid var(--sv-grid); border-bottom: 1px solid var(--sv-grid); }
  .sv-cell { cursor: cell; }
  /* An empty cell the view's right or bottom edge cuts (grid.mjs sv-out): drawn, never selected, so no cell's pointer over it. */
  .sv-cell.sv-out { cursor: default; }
  /* A merged area: one cell over those it covers (its words where its file aligns them, across and down). */
  .sv-cell.sv-merge { z-index: 1; }
  /* Down (grid.mjs cellNode: a merged area, a cell of more lines than a row holds): the lines that fit whole with a row's own
     room from its top and bottom, at the top, the middle or the bottom as the file says (Excel's default the bottom; its padding
     that room, set there); one line in one row stays in the middle as every row's. */
  .sv-cell { line-height: ${LINE}px; }
  .sv-cell.v-top { align-items: flex-start; }
  .sv-cell.v-bottom { align-items: flex-end; }
  /* What a cell stands on in its file (colours.mjs): under the find's hits and the cells, whose lines go on over it. */
  .sv-ground { position: absolute; pointer-events: none; }
  .sv-hit { position: absolute; background: var(--sv-hit); pointer-events: none; }
  .sv-hit.now { background: var(--sv-hit-now); }
  /* (On a ground, a yellow one above all, a frame: the words keep what they were made to read on.) */
  .sv-hit.over { background: none; box-shadow: inset 0 0 0 2px var(--sv-hit-ring); }
  .sv-hit.over.now { box-shadow: inset 0 0 0 5px var(--sv-hit-ring); }
  .sv-sel { position: absolute; z-index: 2; background: var(--sv-sel); pointer-events: none; }
  .sv-sel.over { border: 1px solid var(--sv-ring); } /* (its pale blue alone is lost on a ground) */
  .sv-cursor { position: absolute; z-index: 3; border: 2px solid var(--sv-ring); pointer-events: none; }
  :is(.sv-cursor, .sv-sel).open-top { border-top: 0; }
  :is(.sv-cursor, .sv-sel).open-bottom { border-bottom: 0; }
  :is(.sv-cursor, .sv-sel).open-left { border-left: 0; }
  :is(.sv-cursor, .sv-sel).open-right { border-right: 0; }
  .sv-cell { padding: 0 6px; font-variant-numeric: tabular-nums; }
  .sv-cell > span { overflow: hidden; text-overflow: clip; min-width: 0; }
  .sv-cell.tight { padding: 0 2px; }
  .sv-ruler { position: absolute; top: 0; left: 0; visibility: hidden; pointer-events: none; white-space: pre; font-variant-numeric: tabular-nums; }
  .sv-ruler.b { font-weight: 600; }
  .sv-cell.al-right { justify-content: flex-end; }
  .sv-cell.al-center { justify-content: center; }
  .sv-cell.al-fill, .sv-cell.al-justify, .sv-cell.al-distributed { justify-content: flex-start; }
  .sv-cell.b { font-weight: 600; }
  .sv-cell.i { font-style: italic; }
  .sv-cell.y-error { color: var(--sv-bad); }
  .sv-cell.s-uncalculated, .sv-cell.s-missing, .sv-cell.s-unread, .sv-cell.s-typing { color: var(--ge-tx3); }
  .sv-cell.s-uncalculated { font-style: italic; }
  .sv-col, .sv-rownum, .sv-corner { z-index: 2; justify-content: center; background: var(--sv-band); color: var(--sv-num); font-size: 11.5px; font-variant-numeric: tabular-nums; user-select: none; cursor: default; }
  .sv-col { top: 0; height: ${HEAD}px; }
  /* The edge a column's width is drawn by (widths.mjs), as a data file's (.dv-grip); its cursor everywhere while one is drawn. */
  .sv-grip { position: absolute; top: 0; right: 0; width: 6px; height: 100%; cursor: col-resize; }
  .sv-grip:hover, .sv-grip.on { background: var(--ge-guide-hot); }
  .sv.sv-sizing, .sv.sv-sizing * { cursor: col-resize; }
  .sv-sizing .sv-grip:not(.on):hover { background: none; }
  .sv-rownum { left: 0; justify-content: flex-end; padding-right: 8px; }
  .sv-corner { z-index: 3; top: 0; left: 0; height: ${HEAD}px; }
  .sv-numend { position: absolute; left: 0; top: 0; bottom: 0; background: var(--sv-band); border-right: 1px solid var(--sv-grid); }
  .sv-col.on, .sv-rownum.on { background-image: linear-gradient(var(--sv-head-on), var(--sv-head-on)); color: var(--ge-tx); }
  /* Where hidden rows or columns are (the numbers and letters skip, as Excel shows them): the line at their place the frozen edge's,
     1 px over the line before it (grid.mjs: the number a pixel up, the letter a pixel left), its tip how many are hidden. It was a
     bar of 2 px under the grid's line (inset), the bold line under some numbers the user saw (item 29). */
  .sv-col.after-hidden { border-left: 1px solid var(--sv-freeze); }
  .sv-rownum.after-hidden { border-top: 1px solid var(--sv-freeze); }

  /* A cell being edited (field.mjs): its field over it, its words where the cell's are (the same padding, the frame inside it), a pane's
     part of the view its bounds; the mirror measures them on one line. */
  .sv-field-layer { position: absolute; z-index: 4; overflow: hidden; pointer-events: none; }
  .sv-field-layer[hidden] { display: none; }
  .sv-field, .sv-type-catch, .sv-field-mirror { box-sizing: border-box; margin: 0; padding: ${(ROW - 1 - LINE) / 2}px 6px; border: 0; font: inherit; line-height: ${LINE}px; font-variant-numeric: tabular-nums; }
  .sv-field { position: absolute; resize: none; outline: 0; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; scrollbar-width: thin; background: var(--sv-under, var(--sv-page)); color: var(--sv-ink, var(--ge-tx)); caret-color: var(--sv-ink, var(--ge-tx));
    box-shadow: inset 0 0 0 2px var(--sv-ring); pointer-events: auto; }
  .sv-field::placeholder { color: inherit; opacity: 1; }
  .sv-field.b, .sv-field-mirror.b, .sv-field-ink.b { font-weight: 600; }
  .sv-field.i, .sv-field-mirror.i, .sv-field-ink.i { font-style: italic; }
  .sv-field-mirror { position: absolute; left: 0; top: 0; width: max-content; white-space: pre; visibility: hidden; }
  /* The sheet's own field (src/shared/type-catch.mjs): unseen on the cell the keys are at; drawn there as an input method composes in it. */
  .sv-type-catch { position: absolute; left: 0; top: 0; z-index: 3; width: 0; min-height: 0; resize: none; outline: 0; overflow: hidden; white-space: pre; background: var(--sv-under, var(--sv-page)); color: var(--sv-ink, var(--ge-tx));
    box-shadow: inset 0 0 0 2px var(--sv-ring); opacity: 0; pointer-events: none; caret-color: transparent; }
  .sv-type-catch.is-shown.is-composing { opacity: 1; caret-color: auto; }
  /* Why something is not done, at the cell (field.mjs createSaid): one or two lines, a card's look. */
  .sv-say { position: fixed; z-index: 7; width: max-content; max-width: min(360px, calc(100vw - 16px)); padding: 6px 10px; border-radius: var(--ge-r-card); background: var(--ge-bg); color: var(--ge-tx);
    box-shadow: var(--ge-shadow-card); font-size: 13px; line-height: 20px; pointer-events: none; }
  .sv-say[hidden] { display: none; }

  /* What shows instead of a sheet's cells (a chart sheet, an empty sheet, one still being read in order). */
  .sv-empty { position: absolute; z-index: 4; left: 0; right: 0; top: 30%; display: flex; justify-content: center; padding: 0 24px; color: var(--ge-tx2); font-size: 14px; text-align: center; pointer-events: none; }
  .sv-empty[hidden] { display: none; }

  /* The cell's card (cellcard.mjs): Gallery's small floating card (a hover card's: look.mjs --ge-r-card, --ge-shadow-card), as
     wide as its words up to 420px (then they wrap); a formula's in the code font, the result the file keeps under it where the
     cell cuts it, a note in the third gray. Under the cell, never over it (placed by its script, in the window). Come by itself, a look alone: the
     pointer's presses go to the cells under it; held (F2, a double click), its words selectable and its own scroll. */
  .sv-card { position: fixed; z-index: 6; box-sizing: border-box; width: max-content; min-width: 0; max-width: min(420px, calc(100vw - 16px)); max-height: min(40vh, 360px);
    overflow: auto; overscroll-behavior: contain; padding: 6px 10px; border-radius: var(--ge-r-card); background: var(--ge-bg); color: var(--ge-tx); box-shadow: var(--ge-shadow-card);
    font-size: 13px; line-height: 20px; pointer-events: none; user-select: none; }
  .sv-card.held { pointer-events: auto; user-select: text; cursor: auto; }
  .sv-card[hidden] { display: none; }
  .sv-card-value { white-space: pre-wrap; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
  .sv-card-value.formula { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
  .sv-card-result { margin-top: 2px; color: var(--ge-tx2); white-space: pre-wrap; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
  .sv-card-note { margin-top: 2px; color: var(--ge-tx3); font-size: 12px; line-height: 18px; }
  .sv-card-result[hidden], .sv-card-note[hidden] { display: none; }
  /* A range's address under its last cell (what the cell bar's box said of it, B2:D5; cellcard.mjs placeChip): a small chip of the
     card's, 20px high, its shadow a tight one (a card's 40px glow spread over the cells and the scrollbar around so small a chip). */
  .sv-range { position: fixed; z-index: 6; height: 20px; padding: 0 6px; border-radius: var(--ge-r-ctl); background: var(--ge-bg); color: var(--ge-tx2);
    box-shadow: 0 0 0 1px var(--ge-outline), 0 1px 3px light-dark(rgb(0 0 0 / 10%), rgb(0 0 0 / 40%));
    font-size: 12px; line-height: 20px; white-space: nowrap; font-variant-numeric: tabular-nums; pointer-events: none; user-select: none; }
  .sv-range[hidden] { display: none; }
  .sv:has(.sv-say:not([hidden])) .sv-range { visibility: hidden; } /* (a sentence at the cells takes its place for the while) */
  /* 表格设置's card (settings.mjs): the table core's (src/shared/grid/style.mjs, scoped to .sv-core) on a CSV's tokens
     (../data-view/style.mjs .dv: the same names for the editor's). Its note of why some are gray (窗口太矮…) stands at the card's
     bottom while its rows scroll (a short window cut it off: the visual check of 2026-12-17), on the card's fill, over the card's
     own padding there. */
  .sv-core .sv-settings .sv-tight { position: sticky; bottom: calc(-1 * var(--doc-card-pad)); margin-bottom: calc(-1 * var(--doc-card-pad)); padding-bottom: calc(7px + var(--doc-card-pad)); background: var(--doc-float-fill); }
  .sv-core { position: absolute; width: 0; height: 0; overflow: visible;
    --text: var(--ge-tx); --text-2: var(--ge-tx2); --text-3: var(--ge-tx3); --line: var(--ge-line); --line-2: var(--ge-line-strong);
    --bg: var(--sv-page); --bg-elev: var(--ge-bg); --bg-soft: light-dark(#f8f8f7, #1f1f1f); --hover: var(--ge-hover); --press: var(--ge-press);
    --blue: var(--sv-ring); --blue-text: var(--ge-btn-primary-text); --blue-soft: var(--ge-btn-primary); --red: var(--ge-red);
    --green: light-dark(#448361, #6cbf8f); --orange: light-dark(#d9730d, #ffa344);
    --sel-bg: light-dark(rgb(38 120 216 / 22%), rgb(114 173 240 / 30%));
    --shadow-card: 0 0 0 1px light-dark(rgb(15 15 15 / 6%), rgb(255 255 255 / 7%)), 0 2px 4px light-dark(rgb(15 15 15 / 5%), transparent);
    --doc-text: var(--ge-tx); --doc-muted: var(--ge-tx2); --doc-accent: var(--sv-ring); --doc-success: light-dark(#448361, #6cbf8f);
    --doc-float-fill: var(--ge-bg); --doc-hover-row: var(--ge-hover-row); --doc-hover: var(--ge-hover); --doc-press: var(--ge-press); --doc-menu-icon: var(--ge-ico);
    --doc-control-blue: var(--ge-control-blue); --doc-switch-track: var(--ge-switch-track); --doc-shadow-card: var(--ge-shadow-card);
    --doc-card-pad: var(--ge-card-pad); --doc-radius-card: var(--ge-r-card); --doc-radius-control: var(--ge-r-ctl); --doc-radius-row: var(--ge-r-row);
    --doc-ease-out: cubic-bezier(.23, 1, .32, 1); --doc-ease-sheet: cubic-bezier(.32, .72, 0, 1);
    --doc-font: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", Arial, sans-serif;
    --gallery-accent: light-dark(#4084cf, #508fd6); --gallery-accent-soft: var(--ge-btn-primary); --gallery-accent-ink: var(--ge-btn-primary-text);
    --db-fill: var(--ge-hover); --db-mark: light-dark(rgb(55 53 47 / 9%), rgb(255 255 255 / 10%)); --db-ink: var(--ge-tx2); }

  /* The sheets' tabs along the bottom (the hidden ones not there) after the button of them all, their own scroll (their ends
     fading where more are past them); the sheet's facts at the right. */
  /* The cards (../data-view/conflicts.mjs) stand over the foot: the sheets' tabs stay in reach, for a card may be another sheet's. */
  .dv-conflicts.ge-conflicts { bottom: ${FOOT + 12}px; }
  .sv-foot { flex: none; display: flex; align-items: center; gap: 12px; height: ${FOOT}px; padding: 0 12px 0 6px; border-top: 1px solid var(--ge-line); background: var(--sv-page); }
  .sv-tabbar { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 4px; }
  .sv-all, .sv-add { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0; border: 0; border-radius: var(--ge-r-ctl); box-shadow: none;
    background: transparent; color: var(--ge-ico2); cursor: pointer; }
  .sv-all[hidden], .sv-add[hidden] { display: none; }
  .sv-all svg, .sv-add svg { width: 16px; height: 16px; }
  .sv-all:hover, .sv-add:hover, .sv-all[aria-expanded="true"] { background: var(--ge-hover); }
  .sv-all:active, .sv-add:active { background: var(--ge-press); }
  .sv-tabs { flex: 0 1 auto; min-width: 0; display: flex; align-items: center; gap: 2px; overflow-x: auto; overscroll-behavior: none; scrollbar-width: none; }
  .sv-tabs::-webkit-scrollbar { display: none; }
  .sv-tabbar.more-after .sv-tabs { mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent); }
  .sv-tabbar.more-before .sv-tabs { mask-image: linear-gradient(to right, transparent, #000 28px); }
  .sv-tabbar.more-before.more-after .sv-tabs { mask-image: linear-gradient(to right, transparent, #000 28px, #000 calc(100% - 28px), transparent); }
  .sv-tab { flex: none; display: inline-flex; align-items: center; height: 26px; max-width: 220px; padding: 0 10px; border: 0; border-radius: var(--ge-r-ctl); box-shadow: none;
    background: transparent; color: var(--ge-tx2); font: inherit; font-size: 13px; white-space: nowrap; cursor: pointer; }
  .sv-tab > span { overflow: hidden; text-overflow: ellipsis; }
  .sv-tab:hover { background: var(--ge-hover); color: var(--ge-tx); }
  .sv-tab:active { background: var(--ge-press); }
  .sv-tab[aria-selected="true"] { background: var(--ge-press); color: var(--ge-tx); font-weight: 500; }
  .sv-tab:focus-visible, .sv-add:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ge-focus); }
  /* The tab of a sheet more, or of one renamed (newtab.mjs): being named, a field as wide as its words (written unseen behind it) and no frame, as a name in the
     sidebar is typed over (2 px under it, or its words stand a pixel lower than the other tabs'); on its way to the file, a gray name. */
  .sv-naming, .sv-naming:hover, .sv-naming:active { display: inline-grid; max-width: 320px; background: var(--ge-hover); color: var(--ge-tx); cursor: text; }
  .sv-naming::after { content: attr(data-words); grid-area: 1 / 1; visibility: hidden; white-space: pre; overflow: hidden; min-width: 24px; }
  .sv-naming > input { grid-area: 1 / 1; box-sizing: border-box; width: 0; min-width: 100%; height: 26px; margin: 0; padding: 0 0 2px; border: 0; border-radius: 0; outline: none; box-shadow: none; background: transparent; color: inherit; font: inherit; }
  .sv-naming.shown, .sv-naming.shown:hover, .sv-naming.shown:active { background: var(--ge-press); font-weight: 500; }
  .sv-coming, .sv-coming:hover, .sv-coming:active { background: transparent; color: var(--ge-tx3); cursor: default; }
  /* The formulas left without a result: said in the facts' gray, a press goes to the first. */
  .sv-note { flex: none; height: 26px; margin: 0 -4px 0 0; padding: 0 8px; border: 0; border-radius: var(--ge-r-ctl); box-shadow: none; background: transparent; color: var(--ge-tx2); font: inherit; font-size: 12.5px;
    white-space: nowrap; font-variant-numeric: tabular-nums; cursor: pointer; }
  .sv-note[hidden] { display: none; }
  .sv-note:hover, .sv-note:focus-visible { background: var(--ge-hover); color: var(--ge-tx); outline: none; }
  .sv-note:active { background: var(--ge-press); }
  .sv-status { flex: none; color: var(--ge-tx2); font-size: 12.5px; white-space: nowrap; font-variant-numeric: tabular-nums; }

  /* A workbook that does not open: the info page's look (the workbench's file-info.css): its icon, the sentence, the path, the
     three things to do with the file. */
  .sv-trouble { position: fixed; inset: 0; overflow: auto; display: flex; justify-content: center; padding: max(40px, 14vh) 24px 48px; background: ${PAGE_BG}; color: var(--ge-tx);
    font: 14px/1.6 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", Arial, sans-serif; }
  .sv-trouble-body { width: 100%; max-width: 560px; display: flex; flex-direction: column; align-items: flex-start; }
  .sv-trouble-icon { display: inline-flex; color: var(--ge-ico2); margin-bottom: 14px; }
  .sv-trouble-icon svg { width: 44px; height: 44px; }
  .sv-trouble-said { margin: 0; font-size: 18px; line-height: 1.5; font-weight: 600; }
  .sv-trouble-path { margin: 10px 0 0; color: var(--ge-tx2); font-size: 13px; overflow-wrap: anywhere; user-select: text; }
  .sv-trouble-actions { display: flex; flex-wrap: wrap; gap: 6px; margin: 24px 0 0 -8px; }
  .sv-trouble-actions .ge-btn { height: 32px; padding: 0 10px; gap: 6px; }
  .sv-trouble-actions svg { width: 16px; height: 16px; color: var(--ge-ico); }
`;
