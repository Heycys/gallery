// The data viewer's look (docs/folders.md "CSV and JSONL"): the page of a local folder's CSV or JSONL, drawn as a
// database of Gallery's is (render/kit/database/styles/database.css: its 34px rows on hairlines, its gray header with a
// kind's icon, its pill chips for a sort and a filter, a cell's field framed in blue), in the editor's tokens (look.mjs:
// light and dark through light-dark(), as the workbench's theme says), on the page's own background as a document's
// (--dv-page: the kit's --doc-bg, white and #181818; the reader's 2026-12-06 feedback: it was the cards' gray). Flat: no
// button has a line, a gray under the pointer; the one primary a pale blue.
// The table core's own (src/shared/grid/style.mjs: its menus and cards, a column's pages, a cell's editors and their pickers,
// pills, a date's month) under .dv-core, on what draws it (the cards' layer, a cell that holds a pill or an editor of it, a
// header's name typed): its short names (--text, --line, --blue…) and the kit's tokens it reads given on .dv from the editor's
// (--ge-*), as the database's page gives them from the kit's (render/kit/database/styles/database.css), light and dark alike;
// the core's own rules put in by grid-host.mjs as the table's parts load (a JSONL's records load none of them).

import { SCROLLBAR_STYLE, SCROLLBAR_THUMBS, railOverStyle } from "../../../shared/scrollbar/style.mjs";

export const ROW = 34; // a table's row (its hairline in it)
export const LINE = 32; // a record's line in the list
export const HEAD = 34; // the table's header

/** The page's background, the kit's --doc-bg (render/kit/styles/tokens.css): a document's page in light and dark. */
export const PAGE_BG = "light-dark(#ffffff, #181818)";

export const STYLE = `
  .dv-body { font: 14px/1.5 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", Arial, sans-serif;
    -webkit-font-smoothing: antialiased; }
  .dv { --pad: 48px; --dv-page: ${PAGE_BG}; --dv-blue-soft: var(--ge-btn-primary); --dv-blue-text: var(--ge-btn-primary-text);
    --dv-num: light-dark(#1a69bd, #7ab8ff); --dv-key: var(--ge-tx2); --dv-bad: light-dark(#c4403c, #ff9a90); --dv-bad-fill: light-dark(rgb(235 87 87 / 8%), rgb(255 104 92 / 13%));
    --dv-row-hover: light-dark(rgb(33 27 23 / 2.5%), rgb(255 255 255 / 3%));
    --dv-ring: light-dark(#2678d8, #72adf0); /* a framed cell's and its field's blue: the database's (kit tokens.css --doc-accent) */
    --text: var(--ge-tx); --text-2: var(--ge-tx2); --text-3: var(--ge-tx3); --line: var(--ge-line); --line-2: var(--ge-line-strong);
    --bg: var(--dv-page); --bg-elev: var(--ge-bg); --bg-soft: light-dark(#f8f8f7, #1f1f1f); --hover: var(--ge-hover); --press: var(--ge-press);
    --blue: var(--dv-ring); --blue-text: var(--dv-blue-text); --blue-soft: var(--dv-blue-soft); --red: var(--ge-red);
    --green: light-dark(#448361, #6cbf8f); --orange: light-dark(#d9730d, #ffa344);
    --sel-bg: light-dark(rgb(38 120 216 / 22%), rgb(114 173 240 / 30%));
    --dv-sel: light-dark(rgb(38 120 216 / 8%), rgb(114 173 240 / 12%)); /* a range's cells: the database's --sel */
    --shadow-card: 0 0 0 1px light-dark(rgb(15 15 15 / 6%), rgb(255 255 255 / 7%)), 0 2px 4px light-dark(rgb(15 15 15 / 5%), transparent);
    --doc-text: var(--ge-tx); --doc-muted: var(--ge-tx2); --doc-accent: var(--dv-ring); --doc-success: light-dark(#448361, #6cbf8f);
    --doc-float-fill: var(--ge-bg); --doc-hover-row: var(--ge-hover-row); --doc-hover: var(--ge-hover); --doc-press: var(--ge-press); --doc-menu-icon: var(--ge-ico);
    --doc-control-blue: var(--ge-control-blue); --doc-switch-track: var(--ge-switch-track); --doc-shadow-card: var(--ge-shadow-card);
    --doc-card-pad: var(--ge-card-pad); --doc-radius-card: var(--ge-r-card); --doc-radius-control: var(--ge-r-ctl); --doc-radius-row: var(--ge-r-row);
    --doc-ease-out: cubic-bezier(.23, 1, .32, 1); --doc-ease-sheet: cubic-bezier(.32, .72, 0, 1);
    --doc-font: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", Arial, sans-serif;
    --gallery-accent: light-dark(#4084cf, #508fd6); --gallery-accent-soft: var(--ge-btn-primary); --gallery-accent-ink: var(--ge-btn-primary-text);
    --db-fill: var(--ge-hover); --db-mark: light-dark(rgb(55 53 47 / 9%), rgb(255 255 255 / 10%)); --db-ink: var(--ge-tx2);
    display: flex; flex-direction: column; height: 100%; box-sizing: border-box; color: var(--ge-tx); background: var(--dv-page); }
  .dv *, .dv-card * { box-sizing: border-box; }
  @media (max-width: 640px) { .dv { --pad: 16px; } }
  .dv-body-area { position: relative; flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
  /* A line over the table (B4, held.mjs noteLine): the table held read only (a pale blue band, as a read-only document's line),
     records that do not read (a pale red one); its button no border, told by its fill. */
  .dv-line { flex: none; display: flex; align-items: center; gap: 10px; margin: 8px var(--pad) 0 calc(var(--num, 44px) + 4px); padding: 6px 6px 6px 12px; border-radius: 8px; font-size: 13px; line-height: 20px; }
  .dv-line-info { background: light-dark(#eef4fb, #1e2834); color: var(--ge-tx); }
  .dv-line-bad { background: var(--dv-bad-fill); color: var(--ge-tx); }
  .dv-line-words { flex: 1 1 auto; min-width: 0; }
  .dv-line-act { flex: none; height: 28px; padding: 0 10px; border: 0; border-radius: 6px; font: inherit; font-weight: 500; cursor: pointer; }
  .dv-line-info .dv-line-act { background: light-dark(#dbe8f8, #27384c); color: light-dark(#2c6ab0, #8db9ec); }
  .dv-line-info .dv-line-act:hover { background: light-dark(#cddff4, #2e4259); }
  .dv-line-bad .dv-line-act { background: light-dark(rgb(235 87 87 / 12%), rgb(255 104 92 / 18%)); color: var(--dv-bad); }
  .dv-line-bad .dv-line-act:hover { background: light-dark(rgb(235 87 87 / 18%), rgb(255 104 92 / 25%)); }
  .dv-line-act:focus-visible { outline: 2px solid var(--dv-ring); outline-offset: 1px; }
  @media print { .dv-line { display: none; } }

  /* The chips of a sort, the filters and the search, over the table while there are any; what they leave at the right. */
  .dv-chips-row { flex: none; display: flex; align-items: center; gap: 8px; min-height: 40px; padding: 6px var(--pad) 6px calc(var(--num, 44px) + 4px); border-bottom: 1px solid var(--ge-line); min-width: 0; }
  .dv-chips-row[hidden] { display: none; }
  .dv-chips { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 6px; overflow-x: auto; overscroll-behavior: none; scrollbar-width: none; padding: 2px 0; }
  .dv-chips::-webkit-scrollbar { display: none; }
  .dv-chip { flex: none; display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 8px 0 7px; border: 0; border-radius: 13px; background: var(--dv-blue-soft); color: var(--dv-blue-text);
    font: inherit; font-size: 13.5px; white-space: nowrap; cursor: pointer; max-width: 320px; }
  .dv-chip:hover, .dv-chip[aria-expanded="true"] { background: var(--ge-btn-primary-hover); }
  .dv-chip-text { overflow: hidden; text-overflow: ellipsis; }
  .dv-chip-text b { font-weight: 600; }
  .dv-chip svg { width: 14px; height: 14px; flex: none; }
  .dv-chip:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ge-focus); }
  .dv-count { flex: none; color: var(--ge-tx2); font-size: 13px; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .dv-tool { display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 8px; border: 0; border-radius: var(--ge-r-ctl); background: transparent; color: var(--ge-tx2);
    font: inherit; font-size: 13.5px; white-space: nowrap; cursor: pointer; }
  .dv-tool:hover, .dv-tool[aria-expanded="true"] { background: var(--ge-hover); color: var(--ge-tx); }
  .dv-tool:active { background: var(--ge-press); }
  .dv-tool:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ge-focus); }
  .dv-tool.icon { width: 28px; padding: 0; justify-content: center; }
  .dv-tool svg { width: 16px; height: 16px; flex: none; }
  .dv-search { display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 8px; border-radius: var(--ge-r-ctl); background: var(--ge-field); }
  .dv-search svg { width: 15px; height: 15px; color: var(--ge-tx3); flex: none; }
  .dv-search input { flex: 1 1 auto; min-width: 0; width: 220px; border: 0; outline: 0; background: transparent; color: var(--ge-tx); font: inherit; font-size: 14px; padding: 0; }
  .dv-search input::placeholder { color: var(--ge-tx3); }
  .dv-search input::-webkit-search-cancel-button { display: none; }
  .dv-card.dv-search-card { min-width: 260px; padding: 6px; }

  /* The rows: one scroller, its stage standing still (sticky) while a spacer as tall as the rows scrolls under it, the rows
     drawn in it where the scroll says (a window of them). Past MAX_PX the spacer is shorter than the rows (scroller.mjs). */
  .dv-scroll-clip { flex: 1 1 auto; min-height: 0; }
  .dv-scroll { position: relative; overflow: auto; outline: none; }
  /* No bounce past either end, down or across (the user's 2026-12-17: 表格类的都不能出现这种橡皮筋过度滚动), and the
     sideways scrollbar the kit's own drawn one (src/shared/scrollbar/: a database's and a document's table's, its thumb's
     grays theirs), its track from the right of the row numbers and the frozen columns to the view's right edge (the user's: 滚动区域也是排除了固定列的); the
     system's down the right the Gallery document's (the user's 2026-12-18 item 87), its sideways one out of sight under
     .dv-scroll-clip (src/shared/scrollbar/sideways.mjs). */
  .dv {
${SCROLLBAR_THUMBS} }
${railOverStyle(".dv-scroll", ".dv-scroll-clip")}
${SCROLLBAR_STYLE}
  .dv-stage { position: sticky; top: 0; overflow: clip; z-index: 1; }
  .dv-spacer { pointer-events: none; }
  .dv-head-row { position: absolute; top: 0; left: 0; z-index: 3; display: flex; width: var(--dv-w, auto); height: ${HEAD}px; background: var(--dv-page); }
  .dv-row { position: absolute; left: 0; display: flex; width: var(--dv-w, auto); height: ${ROW}px; }
  .dv-row:hover > .dv-cell, .dv-row:hover > .dv-num { background-color: var(--dv-row-hover); }
  .dv-num { position: sticky; left: 0; z-index: 3; flex: none; display: flex; align-items: center; justify-content: flex-end; padding: 0 10px 0 4px; background: var(--dv-page);
    color: var(--ge-tx3); font-size: 12px; font-variant-numeric: tabular-nums; user-select: none; border-bottom: 1px solid var(--ge-line); }
  .dv-row:hover > .dv-num { background-image: linear-gradient(var(--dv-row-hover), var(--dv-row-hover)); background-color: var(--dv-page); }
  .dv-head-row > .dv-num { border-bottom: 1px solid var(--ge-line); }
  /* A row's handle on its number while the pointer is over the row (grid-control.mjs, the database's .row-handle): its six
     dots (dragged: the row moved; pressed: its menu) and its ⋯ (its menu: 创建副本, 删除). A record's ⋯ alone. */
  .dv-row-grip { position: absolute; right: 26px; top: 50%; transform: translateY(-50%); display: none; place-items: center; width: 18px; height: 24px; padding: 0; border: 0; border-radius: var(--ge-r-small);
    background: transparent; color: var(--ge-ico2); cursor: grab; }
  .dv-row-grip svg { display: block; width: 14px; height: 14px; }
  .dv-row-grip:hover { background: var(--ge-hover); color: var(--ge-ico); }
  .dv-row:hover .dv-row-grip { display: grid; }
  .dv-row-more { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); display: none; place-items: center; width: 22px; height: 22px; padding: 0; border: 0; border-radius: var(--ge-r-small);
    background: transparent; color: var(--ge-ico2); cursor: pointer; }
  .dv-row-more svg { width: 16px; height: 16px; }
  .dv-row-more:hover, .dv-row-more[aria-expanded="true"] { background: var(--ge-hover); color: var(--ge-ico); }
  .dv-row:hover .dv-row-more, .dv-rec-line:hover .dv-row-more, .dv-row-more[aria-expanded="true"] { display: grid; }
  .dv-row:hover .dv-num-words, .dv-rec-line:hover .dv-num-words, .dv-num:has(.dv-row-more[aria-expanded="true"]) .dv-num-words { visibility: hidden; }
  .dv-cell, .dv-th { flex: none; display: flex; align-items: center; min-width: 0; padding: 0 8px; border-right: 1px solid var(--ge-line); border-bottom: 1px solid var(--ge-line);
    overflow: hidden; white-space: nowrap; }
  .dv-row > .dv-cell:first-of-type, .dv-head-row > .dv-th:first-of-type { border-left: 1px solid var(--ge-line); }
  .dv-cell { position: relative; cursor: text; }
  /* Only the columns in view are drawn (index.mjs: the band): each cell and header cell at its column's place (left), the
     row as wide as all the columns (--dv-w). The frozen ones (固定到这一列) stand in the row's flow right of the row numbers,
     sticky at their places as the table scrolls across under them, on the page's own background, the last one's edge a
     darker line. */
  .dv-row > .dv-cell, .dv-head-row > .dv-th { position: absolute; top: 0; bottom: 0; }
  .dv-row > .dv-cell.dv-frozen, .dv-head-row > .dv-th.dv-frozen { position: sticky; top: auto; bottom: auto; z-index: 2; background-color: var(--dv-page); }
  .dv-row:hover > .dv-cell.dv-frozen { background-color: var(--dv-page); background-image: linear-gradient(var(--dv-row-hover), var(--dv-row-hover)); }
  .dv-head-row > .dv-th.dv-frozen:hover, .dv-head-row > .dv-th.dv-frozen[aria-expanded="true"] { background-color: var(--dv-page); background-image: linear-gradient(var(--ge-hover), var(--ge-hover)); }
  .dv-frozen-edge { border-right-color: var(--ge-line-strong); }
  .dv-head-row > .dv-th-add { position: absolute; top: 0; }
  .dv-cell > span { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .dv-cell.right, .dv-cell.al-right { justify-content: flex-end; font-variant-numeric: tabular-nums; }
  .dv-cell.al-center { justify-content: center; font-variant-numeric: tabular-nums; }
  .dv-cell .dv-nl { color: var(--ge-tx3); }
  .dv-cell[data-active], .dv-cell[data-cursor] { box-shadow: inset 0 0 0 2px var(--dv-ring); }
  /* The selection (the table core's: select.mjs cellClass): a range of several or a row picked lit, the cell the keys are at
     framed; a frozen cell's light over the page's own background (it stands over the cells scrolling under it). */
  .dv-row > .dv-cell.in-sel, .dv-row:hover > .dv-cell.in-sel { background-color: var(--dv-sel); }
  .dv-row > .dv-cell.dv-frozen.in-sel, .dv-row:hover > .dv-cell.dv-frozen.in-sel { background-image: none; background-color: color-mix(in srgb, var(--dv-ring) 8%, var(--dv-page)); }
  /* A row or a column dragged (the core's drag.mjs): its own cells faded where it was, its copy under the pointer, where it
     lands a blue line; the + between two rows (left of them) and two columns (on the header): a dot, its + and its line as
     the pointer comes to it (the core's insert.mjs, the database's look). */
  .dv-head-row > .dv-th.moving > *, .dv-row.moving > .dv-cell > *, .dv-row > .dv-cell.moving-col > * { opacity: .3; }
  .dv-row.drop-before::before, .dv-row.drop-after::after { content: ""; position: absolute; left: var(--num, 44px); right: 0; height: 2px; background: var(--dv-ring); z-index: 7; pointer-events: none; }
  .dv-row.drop-before::before { top: -1px; }
  .dv-row.drop-after::after { bottom: -1px; }
  .dv-body-area > .col-drop { position: absolute; width: 2px; margin-left: -1px; background: var(--dv-ring); z-index: 7; pointer-events: none; border-radius: 1px; }
  .dv-body-area > .edge-plus { position: absolute; z-index: 9; width: 18px; height: 18px; display: grid; place-items: center; cursor: pointer; }
  .dv-body-area > .edge-plus > i { display: grid; place-items: center; width: 6px; height: 6px; border-radius: 50%; background: var(--ge-ico2); color: #fff;
    transition: width .12s ease, height .12s ease, background-color .12s ease; }
  .dv-body-area > .edge-plus > i svg { display: none; }
  .dv-body-area > .edge-plus.hot > i, .dv-body-area > .edge-plus:hover > i { width: 18px; height: 18px; background: var(--dv-ring); box-shadow: 0 0 0 2px var(--dv-page); }
  .dv-body-area > .edge-plus.hot > i svg, .dv-body-area > .edge-plus:hover > i svg { display: block; }
  .dv-body-area > .edge-line { position: absolute; z-index: 8; background: var(--dv-ring); border-radius: 1px; pointer-events: none; }
  .dv-dragging .dv-row-grip, .dv-dragging .dv-row-more { visibility: hidden; }
  .dv-dragging .dv-row:hover .dv-num-words, .dv-dragging .dv-rec-line:hover .dv-num-words { visibility: visible; }
  .dv-cell.editing { overflow: visible; z-index: 1; }
  .dv-cell.editing > :not(.dv-editor):not(.dv-edit-host) { visibility: hidden; }
  /* A status's or a date's editor (the core's: cell-kinds.mjs) over the cell, as its field stands. */
  .dv-edit-host { position: absolute; inset: 0; z-index: 2; }
  .dv-dup { flex: none; margin-left: 6px; padding: 0 5px; border-radius: 4px; background: var(--ge-hover); color: var(--ge-tx2); font-size: 11.5px; line-height: 18px; }
  .dv-th { position: relative; gap: 6px; color: var(--ge-tx2); font-size: 13.5px; cursor: pointer; user-select: none; }
  .dv-th:hover, .dv-th[aria-expanded="true"] { background: var(--ge-hover); }
  .dv-th svg.kind { width: 16px; height: 16px; flex: none; color: var(--ge-tx3); }
  .dv-th-name { overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 1 1 auto; }
  /* A column's header (column-head.mjs, the database's: database.css .th-type, .th-sort-btn): its kind's icon (pressed: its
     kinds), its name (pressed: typed where it stands, the menu under it), its sort's arrow while the pointer is over it or a
     sort is by it (pressed: 升序, 降序, none). A column centered or at the right (al-center, al-right: a number's and a date's
     center unless the column says) has its icon and name there too, as a database's header (the user's of 2026-12-17), its
     name typed where it stands no wider than its words; while its sort's button shows, the room for it kept at its right (the
     spacers below, the database's). */
  .dv-th { --dv-th-solid: var(--dv-page); }
  .dv-th:hover, .dv-th[aria-expanded="true"], .dv-th.head-edit { --dv-th-solid: color-mix(in srgb, var(--ge-tx) 4%, var(--dv-page)); background: var(--dv-th-solid); }
  .dv-head-row > .dv-th.dv-frozen:hover, .dv-head-row > .dv-th.dv-frozen[aria-expanded="true"] { background-image: none; background-color: var(--dv-th-solid); }
  .dv-th .th-type { flex: none; display: grid; place-items: center; width: 22px; height: 22px; margin: 0 -3px 0 -4px; border-radius: 4px; color: var(--ge-tx3); }
  .dv-th .th-type svg { display: block; width: 15px; height: 15px; }
  .dv-th .th-type:not(.fixed):hover { background: var(--ge-hover); color: var(--ge-tx2); }
  .dv-th .th-type.fixed { cursor: default; }
  .dv-th .th-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .dv-th:not(.al-center):not(.al-right) .th-input-wrap { flex: 1 1 auto; }
  .dv-th.al-center { justify-content: center; }
  .dv-th.al-right { justify-content: flex-end; }
  .dv-th:is(.al-center, .al-right) .th-name { flex: 0 1 auto; }
  /* Centered or at the right, its icon and name stand between two spacers (::before, ::after, the 6px gap beside each given
     back), as the database's (database.css): at rest each takes half the room left, or the one before them all of it. While its
     sort's button shows (the pointer over the header, or sorted) the spacer at its right is 33px at least: with the 8px padding,
     nothing of the icon and name under the button or the 14px it fades in over (40.5px from the line, the review of 2026-12-17:
     a centered 金额 94px wide cut to 金, a 日期 at the right gone under the arrow). A centered one moves left only as far as it
     must, one at the right comes to stand left of the button; its name typed where it stands keeps that room (head-edit: the
     pointer moving off to the menu moves nothing); sorted at the left, its padding at the right is that room. */
  .dv-th:is(.al-center, .al-right)::before, .dv-th:is(.al-center, .al-right)::after { content: ""; flex: 1 1 0; min-width: 0; }
  .dv-th:is(.al-center, .al-right)::before { margin-right: -6px; }
  .dv-th:is(.al-center, .al-right)::after { margin-left: -6px; }
  .dv-th.al-right::after { flex: 0 0 0; }
  .dv-th:is(.al-center, .al-right):is(:hover, .sorted, .head-edit)::after { min-width: 33px; }
  .dv-th.sorted:not(.al-center):not(.al-right) { padding-right: 41px; }
  .dv-th.head-edit { cursor: text; }
  /* Its arrow as far from the cell's right line as the kind's icon from its left one (4.5px: the database's), no fill of its
     own under the pointer or pressed, the 22px it is pressed in the same; the name's end under it covered by ::before (the
     header's solid color, fading in over 14px before the button). */
  .dv-th .th-sort-btn { position: absolute; right: 4.5px; top: 50%; transform: translateY(-50%); z-index: 2; display: none; place-items: center; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 5px;
    background: none; color: var(--ge-tx3); cursor: pointer; }
  .dv-th .th-sort-btn::before { content: ""; position: absolute; right: 0; top: 0; bottom: 0; z-index: -1; width: calc(100% + 14px); background: linear-gradient(to right, transparent, var(--dv-th-solid) 14px); pointer-events: none; }
  .dv-th:hover .th-sort-btn, .dv-th .th-sort-btn.on { display: grid; }
  .dv-th.head-edit .th-sort-btn:not(.on) { display: none; }
  .dv-th .th-sort-btn:hover { color: var(--ge-tx2); }
  .dv-th .th-sort-btn.on, .dv-th .th-sort-btn.on:hover { color: var(--dv-ring); }
  .dv-th .th-sort-btn svg { display: block; }
  .dv-th .th-sort-btn:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ge-focus); }
  .dv-grip { position: absolute; top: 0; right: 0; width: 6px; height: 100%; cursor: col-resize; z-index: 2; }
  /* A scrolling column's grip under the frozen header cells (their layer, 2), never over them: a press there is theirs. */
  .dv-head-row > .dv-th:not(.dv-frozen) > .dv-grip { z-index: 1; }
  .dv-grip:hover, .dv-grip.on { background: var(--ge-guide-hot); }
  /* The header's +: a column named (a CSV's header a cell longer, a JSONL's key). */
  .dv-th-add { flex: none; display: grid; place-items: center; width: 40px; height: ${HEAD}px; padding: 0; border: 0; border-bottom: 1px solid var(--ge-line); background: transparent; color: var(--ge-ico2); cursor: pointer; }
  .dv-th-add svg { width: 16px; height: 16px; }
  .dv-th-add[hidden] { display: none; }
  .dv-th-add:hover, .dv-th-add[aria-expanded="true"] { background: var(--ge-hover); color: var(--ge-ico); }
  .dv-wait { display: block; width: 60%; height: 8px; border-radius: 4px; background: var(--ge-hover); }
  .dv-row.wait .dv-cell:nth-of-type(2n) .dv-wait { width: 40%; }
  /* A field asked for on a row not read yet (index.mjs pendingOpen): the words typed meanwhile where its words will be, and
     a quiet 等待中 with a turning ring at its right, until the row comes and the field opens with them. With words, as wide
     as they and the mark are (its column's width at least, 360 px at most), over the gray bars beside it, as a field grows. */
  .dv-cell.dv-waiting { gap: 6px; }
  .dv-cell.dv-waiting.dv-grown { max-width: 360px; z-index: 1; background-color: var(--dv-page); white-space: nowrap; }
  .dv-cell.dv-waiting > .dv-typed { flex: 0 1 auto; color: var(--ge-tx); }
  .dv-wait-mark { flex: none; display: inline-flex; align-items: center; gap: 4px; margin-left: auto; color: var(--ge-tx3); font-size: 12px; }
  .dv-wait-mark > .dv-spin { width: 10px; height: 10px; border-width: 1.5px; }

  /* A cell's field, where its words show (the database's table cell, database.css .cell-editor.table: framed in blue, the
     words not moved: its first line where the cell's words stand, 14px/21px centred in the row; longer than the cell they
     wrap and the field grows down over the rows below). A line's field (monospace) stays a line, its words scrolled. */
  .dv-editor { position: absolute; top: 0; left: 0; right: 0; z-index: 2; width: 100%; min-height: 100%; margin: 0; padding: ${(ROW - 1 - 21) / 2}px 8px; border: 0; outline: 0;
    resize: none; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--dv-page); color: var(--ge-tx); font: inherit; line-height: 21px;
    box-shadow: inset 0 0 0 2px var(--dv-ring); }
  .dv-editor.right { text-align: right; font-variant-numeric: tabular-nums; }
  .dv-editor.center { text-align: center; font-variant-numeric: tabular-nums; }
  /* The table's own field (index.mjs placeCatch, shared/type-catch.mjs): unseen over the framed cell, the focus resting on
     it; as an input method composes there, drawn as the cell's field is. */
  .dv-type-catch { position: absolute; left: 0; top: 0; z-index: 3; box-sizing: border-box; width: 0; min-height: 0; margin: 0; padding: ${(ROW - 1 - 21) / 2}px 8px; border: 0; outline: 0;
    resize: none; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; background: var(--dv-page); color: var(--ge-tx); font: inherit; line-height: 21px;
    box-shadow: inset 0 0 0 2px var(--dv-ring); opacity: 0; pointer-events: none; caret-color: transparent; }
  .dv-type-catch.right { text-align: right; font-variant-numeric: tabular-nums; }
  .dv-type-catch.center { text-align: center; font-variant-numeric: tabular-nums; }
  .dv-type-catch.is-shown.is-composing { opacity: 1; caret-color: auto; }
  .dv-editor.mono { height: 100%; padding-top: 0; padding-bottom: 0; white-space: pre; overflow-wrap: normal;
    font: 12.5px/${LINE - 1}px ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace; padding-left: calc(var(--num) + 26px); }
  .dv-whole .dv-editor.mono { padding-left: 8px; line-height: ${ROW - 1}px; }
  .dv-line-edit { cursor: text; }
  .dv-line-edit.editing, .dv-rec-line.editing { position: relative; }
  /* A cell by its column's kind (cell-kinds.mjs, the database's: an option a pill, a date as a reader reads it, an address
     a link with its open button over the cell's right end while the pointer is over it; words that read as nothing of the
     kind gray, as written). */
  .dv-cell > .dv-kind { display: flex; flex: 1 1 auto; align-items: center; min-width: 0; overflow: hidden; }
  .dv-cell.al-center > .dv-kind { justify-content: center; }
  .dv-cell.al-right > .dv-kind { justify-content: flex-end; }
  .dv-cell .v-dirty { color: var(--ge-tx3); }
  .dv-cell .v-url { color: var(--ge-tx2); text-decoration: underline; text-decoration-color: var(--ge-line-strong); text-underline-offset: 3px; }
  .dv-url-open { position: absolute; right: 6px; top: 50%; z-index: 1; transform: translateY(-50%); display: none; place-items: center; width: 22px; height: 22px; border-radius: var(--ge-r-small);
    background: var(--ge-bg); box-shadow: var(--ge-shadow-card); color: var(--ge-ico); }
  .dv-url-open svg { display: block; width: 14px; height: 14px; }
  .dv-url-open:hover { color: var(--ge-tx); }
  .dv-cell:hover > .dv-url-open { display: grid; }
  .dv-cell.editing > .dv-url-open { display: none; }
  /* The calculation row (calc-foot.mjs): stands at the view's bottom over the rows (or under the last row, a short table),
     a cell under each column, what it works out (its kind's word gray, the value) or a gray 计算 (pressed: its kinds). */
  .dv-calc-row { position: absolute; left: 0; top: 0; z-index: 3; display: flex; width: var(--dv-w, auto); height: ${ROW}px; background: var(--dv-page); border-top: 1px solid var(--ge-line); }
  .dv-calc-row > .dv-num { border-bottom: 0; }
  .dv-calc-cell { position: absolute; top: 0; bottom: 0; display: flex; align-items: center; justify-content: flex-end; gap: 6px; min-width: 0; padding: 0 8px; overflow: hidden; white-space: nowrap;
    color: var(--ge-tx); font-size: 13px; font-variant-numeric: tabular-nums; cursor: pointer; user-select: none; }
  .dv-calc-cell.dv-frozen { position: sticky; z-index: 2; background-color: var(--dv-page); }
  .dv-calc-cell:hover, .dv-calc-cell[aria-expanded="true"] { background-color: color-mix(in srgb, var(--ge-tx) 4%, var(--dv-page)); }
  .dv-calc-cell.al-center { justify-content: center; }
  .dv-calc-cell.al-left { justify-content: flex-start; }
  .dv-calc-cell .calc-k { flex: 0 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; font-size: 12px; color: var(--ge-tx3); }
  .dv-calc-cell .num { flex: 0 0 auto; }
  /* Too narrow for its kind's word and the value (calc-foot.mjs fit): the word gives way whole, never cut to a character. */
  .dv-calc-cell.dv-calc-tight .calc-k { display: none; }
  .dv-calc-cell .calc-ph { display: inline-flex; align-items: center; gap: 2px; color: var(--ge-tx3); font-size: 12px; opacity: 0; transition: opacity .12s; }
  .dv-calc-row:hover .calc-ph, .dv-calc-cell[aria-expanded="true"] .calc-ph, .dv-calc-cell:focus-visible .calc-ph { opacity: 1; }
  .dv-calc-cell .calc-ph svg { display: block; }
  .dv-calc-cell.stale .num, .dv-calc-cell.pending .num { color: var(--ge-tx3); }
  .dv-calc-cell .calc-go { color: var(--dv-blue-text); font-size: 12px; }
  /* 新建一行: under the last row. */
  .dv-new { position: absolute; left: 0; top: 0; display: flex; align-items: center; gap: 6px; border: 0; border-bottom: 1px solid var(--ge-line); background: transparent; color: var(--ge-tx3);
    font: inherit; font-size: 14px; cursor: pointer; text-align: left; }
  .dv-new svg { width: 16px; height: 16px; flex: none; }
  .dv-new:hover { background: var(--dv-row-hover); color: var(--ge-tx2); }
  .dv[data-format] .dv-stage:has(.dv-rec) .dv-new { right: 0; }

  /* A row that is no row of its own: a bad line, an empty one, one too long (its words as they are). */
  .dv-whole { flex: none; display: flex; align-items: center; gap: 8px; min-width: 0; padding: 0 8px; border-bottom: 1px solid var(--ge-line); overflow: hidden; white-space: nowrap; position: relative; }
  .dv-badge { flex: none; display: inline-flex; align-items: center; height: 20px; padding: 0 6px; border-radius: 5px; font-size: 12px; font-weight: 500; background: var(--dv-bad-fill); color: var(--dv-bad); }
  .dv-badge.quiet { background: var(--ge-hover); color: var(--ge-tx2); }
  .dv-raw { min-width: 0; overflow: hidden; text-overflow: ellipsis; font: 12.5px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace; color: var(--ge-tx); }
  .dv-raw mark { background: var(--dv-bad-fill); color: var(--dv-bad); border-radius: 2px; box-shadow: 0 2px 0 var(--dv-bad); }
  .dv-blank { color: var(--ge-tx3); font-size: 13px; }

  /* A JSONL's records: a line each (its number, an arrow, its value on one line), opened into its tree under it. */
  .dv-rec { position: absolute; left: 0; right: 0; min-height: ${LINE}px; border-bottom: 1px solid var(--ge-line); }
  .dv-rec-line { display: flex; align-items: center; height: ${LINE - 1}px; padding-right: var(--pad); cursor: pointer; }
  .dv-rec-line:hover { background: var(--dv-row-hover); }
  .dv-rec .dv-num { position: relative; border-bottom: 0; background: transparent; align-self: stretch; }
  .dv-caret { flex: none; display: grid; place-items: center; width: 22px; height: 22px; margin-right: 4px; border: 0; border-radius: var(--ge-r-small); background: transparent; color: var(--ge-tx3); cursor: pointer; padding: 0; }
  .dv-caret:hover { background: var(--ge-hover); color: var(--ge-tx2); }
  .dv-caret svg { width: 14px; height: 14px; transition: transform 120ms ease-out; }
  .dv-rec[data-open] > .dv-rec-line .dv-caret svg, .dv-node[data-open] > .dv-node-line .dv-caret svg { transform: rotate(90deg); }
  .dv-preview { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 13px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace; }
  .dv-k { color: var(--dv-key); }
  .dv-v-n, .dv-v-b, .dv-v-z { color: var(--dv-num); }
  .dv-v-s { color: var(--ge-tx); }
  .dv-v-x { color: var(--ge-tx3); }
  .dv-p { color: var(--ge-tx3); }
  .dv-tree { padding: 2px var(--pad) 10px 0; font: 13px/22px ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace; cursor: auto; }
  .dv-node-line { display: flex; align-items: flex-start; min-height: 22px; }
  .dv-node-line > .dv-caret { width: 18px; height: 22px; margin-right: 2px; }
  .dv-node-line > .dv-gap { flex: none; width: 20px; }
  .dv-node-words { min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
  .dv-kids { padding-left: 20px; }
  .dv-node:not([data-open]) > .dv-kids { display: none; }
  /* A value or a key of the tree, edited where it shows: a gray under the pointer; pressed, its words themselves are the
     field (not a pixel moved: no line, round box, ring or fill of its own, the caret and the selection the only marks). */
  .dv-edit { border-radius: 4px; cursor: text; }
  .dv-edit:hover { background: var(--ge-hover); }
  .dv-edit.dv-editing, .dv-edit.dv-editing:hover { background: transparent; border-radius: 0; }
  .dv-value-field { outline: 0; caret-color: var(--ge-tx); }
  .dv-tag { display: inline-block; margin-left: 8px; padding: 0 5px; border-radius: 4px; background: light-dark(rgb(217 115 13 / 12%), rgb(255 163 68 / 18%)); color: light-dark(#b25e09, #ffb35c);
    font: 11.5px/18px ui-sans-serif, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; vertical-align: 1px; }

  /* What is still being read (the index, a sort or a filter), and new lines come to a log that the reader is not at the end of. */
  .dv-status { position: absolute; left: 50%; bottom: 16px; z-index: 5; transform: translateX(-50%); display: none; align-items: center; gap: 8px; height: 32px; padding: 0 12px;
    border: 0; border-radius: 16px; background: var(--ge-bg); box-shadow: var(--ge-shadow-bar); color: var(--ge-tx2); font: inherit; font-size: 13px; white-space: nowrap; }
  .dv-status.on { display: inline-flex; }
  .dv-status.action { cursor: pointer; color: var(--dv-blue-text); }
  .dv-status.action:hover { background: light-dark(#f4f8fd, #26303b); }
  .dv-spin { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--ge-line-strong); border-top-color: var(--ge-tx2); animation: dv-spin 0.8s linear infinite; }
  @keyframes dv-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .dv-spin { animation: none; } .dv-caret svg { transition: none; } }
  .dv-empty { position: absolute; left: var(--pad); top: 24px; color: var(--ge-tx3); font-size: 14px; }
  /* A rewrite of the whole file (structure.mjs: a column put in, moved or taken out, a key or an option renamed): a bar over
     the table, how far it has gone; meanwhile the + and the header's + grayed (no other change of the structure taken). */
  .dv-rewrite { flex: none; display: flex; align-items: center; gap: 10px; height: 34px; padding: 0 var(--pad) 0 calc(var(--num, 44px) + 4px); border-bottom: 1px solid var(--ge-line);
    color: var(--ge-tx2); font-size: 13px; white-space: nowrap; }
  .dv-rewrite[hidden] { display: none; }
  .dv-rewrite-words { flex: none; font-variant-numeric: tabular-nums; }
  .dv-rewrite-track { flex: 0 1 240px; height: 4px; border-radius: 2px; background: var(--ge-hover); overflow: hidden; }
  .dv-rewrite-fill { display: block; height: 100%; width: 0; border-radius: 2px; background: var(--dv-ring); transition: width .2s ease; }
  .dv-rewriting .dv-th-add, .dv-rewriting .dv-body-area > .edge-plus { opacity: .4; pointer-events: none; }
  /* Two options made one (structure.mjs): asked on a card under the column's header. */
  .dv-merge-words { padding: 2px 10px 8px; color: var(--ge-tx2); font-size: 13px; line-height: 1.5; white-space: normal; }
  /* A row or a column dragged: its copy under the pointer (the core's drag.mjs makeGhost, in the cards' layer). */
  .dv-layer > .tghost { position: fixed; z-index: 1500; pointer-events: none; opacity: .72; background: var(--dv-page); border-radius: 2px;
    box-shadow: 0 0 0 1px rgb(15 15 15 / 5%), 0 3px 6px rgb(15 15 15 / 10%), 0 9px 24px rgb(15 15 15 / 20%); }
  .dv-layer > .tghost > .tghost-cells { position: absolute; inset: 0; overflow: hidden; border-radius: 2px; }
  .dv-pending .dv-row, .dv-pending .dv-rec { opacity: 0.55; }

  /* The cards (a filter's, a cell's whole value): Gallery's floating card (look.mjs: --ge-r-card, --ge-shadow-card). */
  .dv-card { position: fixed; z-index: 30; min-width: 240px; max-width: min(520px, calc(100vw - 16px)); padding: 10px; border-radius: var(--ge-r-card); background: var(--ge-bg); color: var(--ge-tx);
    box-shadow: var(--ge-shadow-card); font: 14px/1.5 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", Arial, sans-serif; }
  .dv-card-row { display: flex; align-items: center; gap: 4px; }
  .dv-card-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ge-tx2); font-size: 12.5px; font-weight: 500; padding: 0 2px; }
  .dv-pick { display: inline-flex; align-items: center; gap: 2px; height: 28px; padding: 0 6px 0 8px; border: 0; border-radius: var(--ge-r-ctl); background: transparent; color: var(--ge-tx); font: inherit; font-size: 13.5px; cursor: pointer; white-space: nowrap; max-width: 180px; }
  .dv-pick:hover, .dv-pick[aria-expanded="true"] { background: var(--ge-hover); }
  .dv-pick > span { overflow: hidden; text-overflow: ellipsis; }
  .dv-pick svg { width: 14px; height: 14px; color: var(--ge-tx3); flex: none; }
  .dv-field { display: block; width: 100%; height: 32px; margin-top: 8px; padding: 0 10px; border: 0; border-radius: var(--ge-r-ctl); outline: 0; background: var(--ge-field);
    color: var(--ge-tx); font: inherit; font-size: 14px; box-shadow: inset 0 0 0 1px var(--ge-line); }
  .dv-field:focus { box-shadow: inset 0 0 0 1px var(--ge-focus), 0 0 0 3px var(--ge-halo); }
  .dv-card-foot { display: flex; justify-content: flex-start; margin-top: 8px; }
  .dv-remove { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 8px; border: 0; border-radius: var(--ge-r-ctl); background: transparent; color: var(--ge-tx2); font: inherit; font-size: 13.5px; cursor: pointer; }
  .dv-remove:hover { background: var(--ge-danger-tint); color: var(--ge-btn-danger-text); }
  .dv-remove svg { width: 16px; height: 16px; }
  /* A cell's card: as wide as what it holds (its longest line), 220px at least, 480px at most (then its words wrap); open,
     it grows as the reader types and never narrows (cards.mjs: drawn again from its words the next time it opens). */
  .dv-peek { box-sizing: border-box; width: max-content; min-width: 220px; max-width: min(480px, calc(100vw - 16px)); max-height: min(460px, calc(100vh - 40px)); overflow: auto; overscroll-behavior: contain; }
  .dv-peek .dv-tree { padding: 4px 2px 2px; }
  .dv-copy { margin-left: auto; }
  /* A card's words (a cell's longer than the cell or of more than a line): the card's own text, editable where it shows,
     under the title and in line with it (no line, round box, ring or fill: the caret and the selection the only marks),
     as high as they are; none yet: a grey 输入内容. */
  .dv-area { display: block; min-height: 1.55em; margin: 6px 0 0; padding: 0 2px; outline: 0; overflow-y: auto; color: var(--ge-tx); caret-color: var(--ge-tx); font-size: 14px; line-height: 1.55;
    white-space: pre-wrap; overflow-wrap: anywhere; cursor: text; }
  .dv-area[data-blank]::before { content: attr(data-placeholder); position: absolute; color: var(--ge-tx3); pointer-events: none; }
  /* A cell's line breaks the field cannot keep (a lone CR, several kinds mixed), said under its words. */
  .dv-area-note { margin: 6px 0 0; padding: 0 2px; color: var(--ge-tx3); font-size: 12px; line-height: 1.5; }

  /* 展开阅读 (long-text.mjs): a long string's and a dialogue's button, at the end of its line in a tree and at the cell's right edge
     in a table, there while the pointer is over the line or the cell (and on a card's value, always). */
  .dv-read { flex: none; display: inline-grid; place-items: center; align-self: flex-start; width: 22px; height: 22px; margin-left: 6px; padding: 0; border: 0; border-radius: var(--ge-r-small);
    background: transparent; color: var(--ge-ico2); cursor: pointer; opacity: 0; }
  .dv-read svg { width: 14px; height: 14px; }
  .dv-read:hover { background: var(--ge-hover); color: var(--ge-ico); }
  .dv-read:active { background: var(--ge-press); }
  .dv-node-line:hover > .dv-read, .dv-node-words:hover > .dv-read, .dv-cell:hover > .dv-read, .dv-read:focus-visible, .dv-card .dv-read { opacity: 1; }
  .dv-read:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ge-focus); }
  .dv-cell > .dv-read { position: absolute; right: 4px; top: 50%; z-index: 1; margin: 0; transform: translateY(-50%); align-self: auto; background-color: var(--dv-page); }
  .dv-cell > .dv-read:hover { background-image: linear-gradient(var(--ge-hover), var(--ge-hover)); }
  .dv-tool.dv-read-open { margin-left: 2px; }

  /* 表格设置 (table-settings.mjs): the core's card, its rows' facts at their right, a column's line on 属性 (its kind's icon,
     its name, its eye). */
  .dv-core .dv-set-col { display: flex; align-items: center; gap: 8px; width: calc(100% - 2 * var(--doc-card-pad)); margin: 0 var(--doc-card-pad); min-height: 28px; padding: 0 4px 0 7px; border-radius: var(--doc-radius-row); }
  .dv-core .dv-set-col:hover { background: var(--doc-hover-row); }
  .dv-core .dv-set-col .prop-ic { flex: none; }
  .dv-core .dv-set-col .dv-set-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dv-core .dv-set-col.off .dv-set-name { color: var(--text-3); }
  .dv-core .dv-set-type { flex: none; height: 24px; padding: 0 6px; border-radius: 6px; color: var(--text-3); font-size: 12px; }
  .dv-core .dv-set-type:hover:not(:disabled) { background: var(--hover); color: var(--text-2); }
  .dv-core .dv-set-type:disabled { opacity: 1; }
  .dv-core .dv-filter-date { padding: 0; }
  .dv-pick .pill { margin: -2px 0; }
  /* The layer the core's cards are in (their look .dv-core's: they stand in the top layer, placed by the core). */
  .dv-layer { position: absolute; top: 0; left: 0; width: 0; height: 0; }
  /* A filter's value of a date's or a status's column: a button showing it (pressed: the core's month, its options). */
  .dv-filter-value { margin-top: 6px; }
  .dv-filter-value > .dv-field { margin-top: 0; }
  .dv-value-pick { width: 100%; max-width: none; justify-content: space-between; min-height: 30px; }
  .dv-pick-words { display: flex; align-items: center; min-width: 0; overflow: hidden; }
  .dv-pick-none { color: var(--ge-tx3); }
  .dv-kind { max-width: 100%; }

  /* The reading panel: a card in the middle of the page over a dimmed page (the page's own, not the workbench's), its head (what it
     reads, a switch of three or four buttons, 复制原文, 修改, a cross), its words scrolled, a line of notes at its foot. */
  .dv-reader-back { position: fixed; inset: 0; z-index: 40; display: flex; align-items: center; justify-content: center; padding: 24px; background: light-dark(rgb(15 15 15 / 18%), rgb(0 0 0 / 46%)); }
  .dv-reader, .dv-reader * { box-sizing: border-box; }
  .dv-reader { display: flex; flex-direction: column; width: min(880px, 100%); max-height: 100%; height: min(760px, 100%); border-radius: var(--ge-r-card); background: var(--ge-bg); color: var(--ge-tx); box-shadow: var(--ge-shadow-card); outline: 0; overflow: hidden;
    font: 14px/1.5 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", Arial, sans-serif; }
  .dv-reader-head { flex: none; display: flex; align-items: center; gap: 6px; padding: 10px 10px 10px 18px; border-bottom: 1px solid var(--ge-line); }
  .dv-reader-titles { flex: 1 1 auto; min-width: 0; display: flex; align-items: baseline; gap: 10px; }
  .dv-reader-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .dv-reader-sub { flex: none; color: var(--ge-tx3); font-size: 12.5px; font-variant-numeric: tabular-nums; }
  .dv-seg { flex: none; display: inline-flex; gap: 2px; padding: 2px; border-radius: var(--ge-r-ctl); background: var(--ge-field); }
  .dv-seg-b { height: 24px; padding: 0 10px; border: 0; border-radius: var(--ge-r-small); background: transparent; color: var(--ge-tx2); font: inherit; font-size: 13px; white-space: nowrap; cursor: pointer; }
  .dv-seg-b:hover { background: var(--ge-hover); color: var(--ge-tx); }
  .dv-seg-b[aria-pressed="true"] { background: var(--ge-press); color: var(--ge-tx); font-weight: 500; }
  .dv-seg-b:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--ge-focus); }
  .dv-tool[data-copied] { color: var(--ge-btn-primary-text); }
  .dv-reader-body { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 16px 22px 20px; scrollbar-width: thin; scrollbar-color: var(--ge-line-strong) transparent; }
  .dv-read-text, .dv-read-code { margin: 0; }
  .dv-read-text { white-space: pre-wrap; overflow-wrap: anywhere; font: 14.5px/1.7 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", Arial, sans-serif; }
  .dv-read-code { white-space: pre; tab-size: 4; font: 12.5px/1.6 ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace; }
  .dv-reader-notes:empty { display: none; }
  .dv-reader-note { padding: 7px 22px; border-top: 1px solid var(--ge-line); color: var(--ge-tx2); font-size: 12.5px; }
  .dv-reader-note.warn { color: light-dark(#b25e09, #ffb35c); }
  .dv-msg > .dv-reader-note { padding: 4px 12px 0; border-top: 0; }

  /* Markdown, drawn from the page's own elements (long-text.mjs adopt). */
  .dv-read-md { font: 14.5px/1.7 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", Arial, sans-serif; overflow-wrap: anywhere; }
  .dv-read-md.loading { opacity: 0.55; }
  .dv-read-md > :first-child { margin-top: 0; }
  .dv-read-md > :last-child { margin-bottom: 0; }
  .dv-read-md p, .dv-read-md ul, .dv-read-md ol, .dv-read-md blockquote, .dv-read-md pre, .dv-read-md table { margin: 0 0 12px; }
  .dv-read-md h1, .dv-read-md h2, .dv-read-md h3, .dv-read-md h4, .dv-read-md h5, .dv-read-md h6 { margin: 20px 0 8px; font-weight: 600; line-height: 1.35; }
  .dv-read-md h1 { font-size: 1.55em; } .dv-read-md h2 { font-size: 1.32em; } .dv-read-md h3 { font-size: 1.15em; } .dv-read-md h4, .dv-read-md h5, .dv-read-md h6 { font-size: 1em; }
  .dv-read-md ul, .dv-read-md ol { padding-left: 1.7em; }
  .dv-read-md li > p, .dv-read-md li > ul, .dv-read-md li > ol { margin: 0; }
  .dv-read-md blockquote { padding: 0 0 0 14px; border-left: 3px solid var(--ge-line-strong); color: var(--ge-tx2); }
  .dv-read-md code { padding: 1px 5px; border-radius: 4px; background: var(--ge-field); font: 0.88em ui-monospace, SFMono-Regular, Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace; }
  .dv-read-md pre { padding: 10px 12px; border-radius: var(--ge-r-ctl); background: var(--ge-field); overflow-x: auto; }
  .dv-read-md pre code { padding: 0; background: transparent; font-size: 12.5px; line-height: 1.6; white-space: pre; }
  .dv-read-md table { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; }
  .dv-read-md th, .dv-read-md td { padding: 5px 10px; border: 1px solid var(--ge-line-strong); text-align: left; }
  .dv-read-md th { background: var(--ge-field); font-weight: 600; }
  .dv-read-md img { max-width: 100%; height: auto; border-radius: 4px; }
  .dv-read-md a { color: var(--ge-btn-primary-text); text-decoration: underline; text-underline-offset: 2px; }
  .dv-read-md hr { height: 0; margin: 16px 0; border: 0; border-top: 1px solid var(--ge-line-strong); }

  /* A dialogue: each message its role over its words (the user's on a soft ground), the words as the switch says. */
  .dv-msg { margin: 0 0 16px; }
  .dv-msg:last-child { margin-bottom: 0; }
  .dv-msg-head { display: flex; align-items: center; gap: 4px; min-height: 26px; padding: 0 12px; }
  .dv-msg-role { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ge-tx3); font-size: 12px; font-weight: 600; letter-spacing: 0.02em; }
  .dv-msg-copy { width: 24px; height: 24px; opacity: 0; }
  .dv-msg:hover .dv-msg-copy, .dv-msg-copy:focus-visible { opacity: 1; }
  .dv-msg-body { padding: 8px 12px; border-radius: 10px; }
  .dv-msg[data-role="user"] .dv-msg-body { background: var(--ge-field); }
  .dv-msg[data-role="system"] .dv-msg-body { color: var(--ge-tx2); }
  .dv-msg[data-role="tool"] .dv-msg-body { color: var(--ge-tx2); }
  .dv-msg-empty { color: var(--ge-tx3); }
  @media (max-width: 640px) { .dv-reader-back { padding: 8px; } .dv-reader-head { flex-wrap: wrap; } }
`;
