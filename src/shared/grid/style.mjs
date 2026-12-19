// The look of a table's core (src/shared/grid/: docs/render.md "A table's core"): its controls (buttons, fields, a
// segmented control, a box, a switch), its cards and menus, its values (pills, a date's color, an address, a bar, stars,
// a ring), its colors to pick, a column's pages (its kinds, a number's format, the options, a formula), a cell's editors
// and their pickers (options, a date's month), a row lifted as it is dragged, a name typed where it stands. Each part is a
// function of the scope its rules stand under (a selector: a database's drawing .doc-database-app), in the order a sheet
// that holds them all has them; render/kit-build.mjs puts each where database.css says (@grid-style <part> <scope>;), so that the
// database's own rules between them keep their places. A page that draws the core gives what these rules read, as a
// database's drawing does (database.css .doc-database-app): the short names --text, --text-2, --text-3, --line,
// --line-2, --bg, --bg-elev, --bg-soft, --hover, --press, --blue, --blue-soft, --blue-text, --red, --green, --orange,
// --sel-bg, --shadow-card, --db-mark and --db-ink, and the kit's tokens --doc-text, --doc-muted, --doc-accent,
// --doc-success, --doc-float-fill, --doc-hover-row, --doc-press, --doc-menu-icon, --doc-control-blue, --doc-switch-track,
// --doc-shadow-card, --doc-card-pad, --doc-radius-card, --doc-radius-control, --doc-radius-row, --doc-ease-out,
// --doc-ease-sheet, --doc-font, --gallery-accent, --gallery-accent-soft and --gallery-accent-ink (an option's swatch sets
// its own --db-ring and --db-ring-strong: ./colors.mjs).

const PARTS = {
  "base": (s) => `${s} button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
${s} button:disabled { cursor: default; opacity: .35; }
${s} input, ${s} textarea { font: inherit; color: inherit; }
${s} .num { font-variant-numeric: tabular-nums; }
${s} .muted { color: var(--text-2); }
${s} .sm { font-size: 12px; }
${s} .grow { flex: 1; min-width: 0; }
${s} .row { display: flex; align-items: center; }
${s} .gap { gap: 8px; }
${s} .row-end { display: flex; justify-content: flex-end; }
${s} .ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
${s} .ic { flex-shrink: 0; display: block; }
${s} [hidden] { display: none !important; }`,
  "controls": (s) => `/* Keys moving into something that a scrolling box clips: its ring drawn inside it, never cut off. */
${s} :focus-visible { outline: 2px solid var(--blue); outline-offset: -2px; }
${s} :is(input, textarea):focus-visible { outline: none; }
${s} .icon-btn { width: 28px; height: 28px; border-radius: var(--doc-radius-control); display: inline-grid; place-items: center; color: var(--doc-menu-icon); flex-shrink: 0; }
${s} .icon-btn:hover:not(:disabled), ${s} .icon-btn.active { background: var(--hover); }
${s} .icon-btn:active:not(:disabled) { background: var(--press); }
${s} .icon-btn.accent { color: var(--blue); }
${s} .icon-btn.sm { width: 24px; height: 24px; }
${s} .icon-btn.xs { width: 20px; height: 20px; border-radius: 4px; }
${s} .icon-btn.round { border-radius: 50%; background: var(--hover); }
${s} .icon-btn.dim { color: var(--text-3); }
${s} .btn { height: 28px; display: inline-flex; align-items: center; gap: 6px; padding: 0 10px; border-radius: var(--doc-radius-control); font-size: 14px; white-space: nowrap; background: var(--hover); }
${s} .btn:hover:not(:disabled) { background: var(--press); }
${s} .btn.ghost { background: transparent; color: var(--text-2); }
${s} .btn.ghost:hover:not(:disabled) { background: var(--hover); }
${s} .btn.ghost.active { background: var(--hover); color: var(--text); }
${s} .btn.sm { height: 26px; font-size: 13px; padding: 0 8px; }
${s} .btn.primary { background: var(--gallery-accent-soft); color: var(--gallery-accent-ink); font-weight: 500; }
${s} .btn.primary:hover:not(:disabled) { background: color-mix(in srgb, var(--gallery-accent) 18%, var(--bg-elev)); }
${s} .link-btn { color: var(--text-2); font-size: 13px; display: inline-flex; align-items: center; gap: 4px; padding: 2px 4px; border-radius: 4px; }
${s} .link-btn:hover { color: var(--text); background: var(--hover); }
${s} .link-btn.sm { font-size: 12px; color: var(--blue-text); }
${s} .chip-btn { height: 24px; display: inline-flex; align-items: center; gap: 4px; padding: 0 8px; border-radius: 12px; font-size: 12.5px; color: var(--text-2); background: var(--doc-hover-row); white-space: nowrap; }
${s} .chip-btn:hover { background: var(--doc-press); color: var(--text); }
${s} .chip-btn.on { background: var(--blue-soft); color: var(--blue-text); box-shadow: none; }
${s} .chip-btn.ghost { background: transparent; }
${s} .chip-btn.ghost:hover { background: var(--doc-hover-row); }
${s} .text-input { width: 100%; height: 28px; border: 0; border-radius: var(--doc-radius-control); padding: 0 8px; outline: 0; background: var(--bg-elev); box-shadow: inset 0 0 0 1px var(--line-2); }
${s} .text-input:focus { box-shadow: inset 0 0 0 1px var(--blue); }
${s} .text-input.sm { height: 26px; font-size: 13px; margin-bottom: 4px; }
${s} .input-error { color: var(--red); font-size: 12px; padding: 2px 10px 6px; }
${s} .seg { display: inline-flex; padding: 2px; border-radius: var(--doc-radius-control); background: var(--hover); gap: 2px; }
${s} .seg button { height: 24px; padding: 0 10px; border-radius: 6px; font-size: 13px; color: var(--text-2); white-space: nowrap; }
${s} .seg button.on { background: var(--bg-elev); color: var(--text); box-shadow: 0 0 0 1px var(--line), 0 1px 2px light-dark(rgb(0 0 0 / 6%), rgb(0 0 0 / 30%)); }
${s} .seg.sm button { height: 22px; padding: 0 8px; font-size: 12.5px; }
${s} .popover { position: fixed; z-index: 1000; box-sizing: border-box; background: var(--doc-float-fill); color: var(--doc-text); border-radius: var(--doc-radius-card); box-shadow: var(--doc-shadow-card); padding: var(--doc-card-pad) 0; max-width: 250px; max-height: min(80vh, 640px, var(--pop-room, 100vh)); overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; scrollbar-width: thin; font: 14px/1.2 var(--doc-font); transform-origin: top left; animation: db-pop-in 140ms var(--doc-ease-out); }
/* As in the workbench menu, keep the open card on its layer when the animation ends.
   Repainting on the page would round its icons to different pixels at fractional screen scales. */
${s} .popover { will-change: transform; }
/* No card wider than every menu's 250px (./menu.mjs MENU_WIDTH; the user's 2026-11-30, again: a new card kept coming out wide), but the few that say so: a formula's editor, a date's filter (isWide). */
${s} .popover.wide { max-width: none; }
@keyframes db-pop-in { from { opacity: 0; scale: .96; } }
/* In the top layer (a popover): its own box styles taken off. */
${s} .popover[popover] { inset: auto; margin: 0; border: 0; color: var(--doc-text); background: var(--doc-float-fill); padding: var(--doc-card-pad) 0; overflow-x: hidden; overflow-y: auto; }
${s} .popover.picker.below[popover] { padding-top: 2px; }`,
  "menus": (s) => `@media (prefers-reduced-motion: reduce) { ${s} .popover { animation-name: db-fade-in; } }
${s} .menu-item { width: calc(100% - 2 * var(--doc-card-pad)); margin: 0 var(--doc-card-pad); min-height: 28px; display: flex; align-items: center; gap: 8px; padding: 0 9px 0 7px; border-radius: var(--doc-radius-row); text-align: left; color: var(--doc-text); }
${s} .menu-item:hover:not(.static):not(.disabled), ${s} .menu-item.active { background: var(--doc-hover-row); }
${s} .menu-item.static { cursor: default; }
${s} .menu-item:active:not(.static):not(.disabled) { background: var(--doc-press); }
${s} .menu-item.danger:hover { color: var(--red); background: color-mix(in srgb, var(--red) 10%, transparent); }
${s} .menu-item.danger:hover .menu-icon { color: var(--red); }
${s} .menu-item.disabled { opacity: .4; cursor: default; }
${s} .menu-icon { width: 20px; height: 20px; display: grid; place-items: center; color: var(--doc-menu-icon); flex-shrink: 0; }
${s} .menu-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: flex; flex-direction: column; }
${s} .menu-desc { font-size: 12px; color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
${s} .menu-right { color: var(--text-3); font-size: 12px; white-space: nowrap; max-width: 120px; overflow: hidden; text-overflow: ellipsis; }
${s} .menu-check { color: var(--doc-text); display: grid; place-items: center; width: 16px; height: 16px; flex: none; }
${s} .menu-chev { color: var(--text-3); display: grid; place-items: center; width: 16px; height: 16px; flex: none; }
${s} .menu-sep { height: 1px; background: var(--line); margin: 5px calc(var(--doc-card-pad) + 9px); }
${s} .menu-label-row { display: flex; align-items: center; justify-content: space-between; padding: 8px calc(var(--doc-card-pad) + 9px) 4px; font-size: 12px; font-weight: 500; line-height: 14px; color: var(--doc-muted); }
${s} .menu-pad { padding: 5px var(--doc-card-pad); }
${s} .menu-pad.stack { display: flex; flex-direction: column; gap: 6px; padding: 4px 12px 8px; }
${s} .menu-pad.stack .menu-label-row { padding: 6px 0 0; }
/* A number's format inside a formula's editor (which has its own padding, its headings theirs). */
${s} .fmt-stack { display: flex; flex-direction: column; gap: 6px; }
${s} .menu-search { padding: 5px var(--doc-card-pad); }
${s} .menu-search input { width: 100%; height: 28px; border: 0; outline: 0; border-radius: var(--doc-radius-control); padding: 0 8px; background: var(--bg-elev); box-shadow: inset 0 0 0 1px var(--line-2); }
${s} .menu-scroll { max-height: 320px; overflow-y: auto; }
/* Fourteen rows: a database's columns listed (to filter or sort by, to show or hide, to edit). */
${s} .menu-scroll.tall { max-height: 400px; }
${s} .menu-empty { padding: 7px calc(var(--doc-card-pad) + 9px); color: var(--doc-muted); font-size: 14px; }
${s} .page-head { display: flex; align-items: center; gap: 6px; height: 36px; padding: 0 calc(var(--doc-card-pad) + 4px) 0 calc(var(--doc-card-pad) + 9px); }
${s} .page-head .icon-btn.sm:first-child { margin-left: -5px; }
${s} .page-title { flex: 1; min-width: 0; font-weight: 600; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
${s} .name-input { display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 8px; border-radius: var(--doc-radius-control); background: var(--bg-elev); box-shadow: inset 0 0 0 1px var(--line-2); }
${s} .name-input:focus-within { box-shadow: inset 0 0 0 1px var(--blue); }
${s} .name-input input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; height: 100%; }
${s} .prop-ic { color: var(--text-2); }
${s} .pill { background: var(--db-mark); color: var(--text); display: inline-flex; align-items: center; height: 20px; padding: 0 6px; border-radius: 3px; font-size: 13px; line-height: 20px; white-space: nowrap; max-width: 100%; flex-shrink: 0; }
${s} .pill-text { overflow: hidden; text-overflow: ellipsis; }
${s} .pill.dashed { background: transparent !important; box-shadow: inset 0 0 0 1px var(--line-2); color: var(--text-2); border-style: dashed; }
${s} .pill-x { margin-left: 2px; margin-right: -3px; width: 16px; height: 16px; border-radius: 3px; display: grid; place-items: center; opacity: .55; }
${s} .pill-x:hover { opacity: 1; background: var(--press); }
${s} .pills { display: inline-flex; gap: 4px; flex-wrap: nowrap; overflow: hidden; }
${s} .dot { background: var(--db-ink); width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
/* Colors to pick (an option's) as Gallery's color pickers draw theirs (the block menu's 颜色: block-menu/colors.mjs):
   swatches five to a line, each in its color's ring (./colors.mjs), two pixels under the pointer, the strong ring around
   the one chosen. */
${s} .color-grid { display: grid; grid-template-columns: repeat(5, 30px); gap: 4px; padding: 0 calc(var(--doc-card-pad) + 6px) 4px; }
${s} .color-cell { display: block; width: 30px; height: 30px; padding: 2px; border-radius: var(--doc-radius-control); }
${s} .color-cell > span { display: block; width: 26px; height: 26px; border-radius: 6px; background: var(--db-mark); box-shadow: inset 0 0 0 1px var(--db-ring); }
${s} .color-cell:hover > span { box-shadow: inset 0 0 0 2px var(--db-ring); }
${s} .color-cell[aria-current="true"] > span { box-shadow: inset 0 0 0 2px var(--db-ring-strong); }
${s} .cbox { display: inline-grid; place-items: center; border-radius: 3px; box-shadow: inset 0 0 0 1.5px var(--line-2); color: #fff; flex-shrink: 0; vertical-align: middle; }
${s} .cbox.on { background: var(--doc-control-blue); box-shadow: none; }
${s} .v-title { font-weight: 500; }
${s} .v-empty { color: var(--text-3); }
${s} .v-error { color: var(--red); }
${s} .v-dirty { color: var(--text-3); overflow: hidden; text-overflow: ellipsis; }
${s} .v-date.late { color: var(--red); }
${s} .v-date.soon { color: var(--orange); }
${s} .v-url { color: var(--text-2); text-decoration: underline; text-decoration-color: var(--line-2); text-underline-offset: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
${s} .v-url:hover { color: var(--text); }
${s} .stars { display: inline-flex; align-items: center; gap: 2px; color: light-dark(#e2a33a, #e8b552); white-space: nowrap; vertical-align: middle; }
${s} .stars svg { display: block; flex-shrink: 0; }
${s} .stars svg:not(.on) { color: var(--line-2); }
${s} .bar { display: inline-flex; align-items: center; gap: 8px; width: 100%; }
${s} .bar-track { flex: 1; height: 4px; border-radius: 2px; background: var(--hover); overflow: hidden; min-width: 30px; }
${s} .bar-fill { display: block; height: 100%; background: var(--doc-accent); border-radius: 2px; }
${s} .bar-fill.full { background: var(--doc-success); }
${s} .bar-label { font-size: 12.5px; color: var(--text-2); min-width: 34px; text-align: right; }`,
  "grip": (s) => `${s} .grip { color: var(--text-3); cursor: grab; display: grid; place-items: center; width: 18px; height: 24px; flex-shrink: 0; border-radius: 4px; }
${s} .grip:hover { background: var(--hover); }`,
  "switch": (s) => `${s} .switch { position: relative; display: block; flex: none; width: 30px; height: 18px; border-radius: 9px; background: var(--doc-switch-track); transition: background-color 160ms var(--doc-ease-sheet); }
${s} .switch > span { position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 7px; background: #ffffff; transition: left 160ms var(--doc-ease-sheet), width 160ms var(--doc-ease-sheet); }
${s} .check-item[aria-checked="true"] .switch { background: var(--doc-control-blue); }
${s} .check-item[aria-checked="true"] .switch > span { left: 14px; }
${s} .check-item:active .switch > span { width: 17px; }
${s} .check-item[aria-checked="true"]:active .switch > span { left: 11px; }`,
  "column-pages": (s) => `${s} .type-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 2px; padding: 2px 6px 6px; }
${s} .type-btn { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 7px; border-radius: var(--doc-radius-row); text-align: left; }
${s} .type-btn:hover { background: var(--doc-hover-row); }
${s} .type-btn .prop-ic { color: var(--text-2); }
${s} .fmt-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
${s} .fmt-btn { display: flex; justify-content: space-between; align-items: center; gap: 6px; height: 28px; padding: 0 8px; border-radius: var(--doc-radius-control); background: var(--hover); font-size: 13px; }
${s} .fmt-btn:hover { background: var(--press); }
${s} .fmt-btn.on { background: var(--gallery-accent-soft); color: var(--gallery-accent-ink); }
${s} .opt-editor { padding-bottom: 2px; }
${s} .opt-row { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 7px 0 4px; margin: 0 var(--doc-card-pad); border-radius: var(--doc-radius-row); cursor: pointer; }
${s} .opt-row:hover { background: var(--doc-hover-row); }
${s} .tag-done { font-size: 11px; color: var(--green); border: 1px solid currentColor; border-radius: 3px; padding: 0 3px; line-height: 15px; }
${s} .formula { padding: 0 12px 8px; display: flex; flex-direction: column; gap: 6px; }
${s} .formula .menu-label-row { padding: 6px 0 0; }
${s} .formula-input { width: 100%; min-height: 64px; resize: vertical; border: 0; outline: 0; border-radius: 6px; padding: 8px; background: var(--bg-soft); box-shadow: inset 0 0 0 1px var(--line-2); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; line-height: 1.5; }
${s} .formula-input:focus { box-shadow: inset 0 0 0 1px var(--blue); }
${s} .formula-status { font-size: 12px; color: var(--green); }
${s} .formula-status.bad { color: var(--red); }
${s} .formula-preview { border-radius: 6px; background: var(--bg-soft); padding: 4px 8px; }
${s} .fp-row { display: flex; justify-content: space-between; gap: 12px; font-size: 12.5px; padding: 2px 0; color: var(--text-2); }
${s} .fp-row .num { color: var(--text); }
${s} .formula-chips { display: flex; flex-wrap: wrap; gap: 4px; }
${s} .formula-funcs { max-height: 150px; overflow-y: auto; display: flex; flex-direction: column; }
${s} .fn-row { display: flex; align-items: baseline; gap: 10px; padding: 4px 7px; border-radius: var(--doc-radius-row); text-align: left; }
${s} .fn-row:hover { background: var(--doc-hover-row); }
${s} .fn-row code { font-size: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: nowrap; }
${s} .formula-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 4px; }
${s} .cell-editor { position: absolute; z-index: 6; }
${s} .cell-editor.table { top: 0; left: 0; right: 0; min-height: 100%; background: var(--bg); box-shadow: inset 0 0 0 2px var(--blue); }
${s} .cell-editor.peek { position: relative; flex: 1; min-width: 0; margin: -7px -8px; }
${s} .cell-editor-input { display: block; width: 100%; border: 0; outline: 0; resize: none; background: transparent; padding: 7px 8px; line-height: 20px; min-height: 34px; overflow: hidden; font: inherit; color: inherit; }
${s} .cell-editor.table .cell-editor-input { min-height: 33px; }
${s} .cell-editor-input.num { font-variant-numeric: tabular-nums; }
${s} .cell-editor.table.al-center .cell-editor-input { text-align: center; }
${s} .cell-editor.table.al-right .cell-editor-input { text-align: right; }
${s} .cell-editor.opt .cell-editor-pills { display: flex; flex-wrap: wrap; align-items: center; column-gap: 0; row-gap: 4px; min-height: 34px; padding: 7px 6px; overflow: visible; cursor: text; }
${s} .cell-editor.table.opt .cell-editor-pills { min-height: 33px; }
${s} .cell-editor.opt .cell-editor-pills { user-select: none; }
${s} .tok { display: inline-flex; flex-shrink: 0; max-width: 100%; padding: 1px 2px; margin: -1px 0; }
${s} .tok.on { background: var(--sel-bg); }
${s} .tok-q { position: relative; display: inline-block; flex: 0 0 auto; width: 0; height: 20px; }
${s} .tok-q.has-q { width: auto; margin: 0 2px; }
${s} .tok-q-mirror { display: inline-block; height: 20px; visibility: hidden; white-space: pre; }
${s} .has-range .cell-editor-q { caret-color: transparent; }
${s} .cell-editor-q { position: absolute; top: 0; left: -1px; width: calc(100% + 3px); height: 20px; min-width: 3px; border: 0; outline: 0; background: transparent; padding: 0 0 0 1px; font: inherit; color: inherit; }
${s} .cell-editor.date .cell-editor-input { white-space: nowrap; }
${s} .cell-editor-input.bad { color: var(--red); }
${s} .popover.picker.below { padding-top: 2px; }
${s} .date-cal { padding: 0 8px 6px; }
${s} .picker.below .date-bad { padding: 8px 12px 0; }`,
  "pickers": (s) => `${s} .cell-editor-hint { position: absolute; left: 0; top: 100%; margin-top: 4px; font-size: 12px; color: var(--text-2); background: var(--bg-elev); padding: 2px 6px; border-radius: 4px; box-shadow: var(--shadow-card); white-space: nowrap; }
${s} .picker { padding-top: 0; }
${s} .picker-input { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-height: 34px; padding: 6px 8px; background: var(--bg-soft); border-bottom: 1px solid var(--line); }
${s} .picker-input input { flex: 1; min-width: 60px; border: 0; outline: 0; background: transparent; height: 22px; }
${s} .picker-hint { font-size: 12px; color: var(--doc-muted); padding: 8px calc(var(--doc-card-pad) + 9px) 4px; }
${s} .picker-list { padding: 2px 0; max-height: 280px; overflow-y: auto; }
${s} .picker-row { width: calc(100% - 2 * var(--doc-card-pad)); margin: 0 var(--doc-card-pad); display: flex; align-items: center; gap: 8px; min-height: 28px; padding: 0 7px; border-radius: var(--doc-radius-row); }
${s} .picker-row.hi { background: var(--doc-hover-row); }
${s} .picker-check { margin-left: auto; color: var(--text-2); }
${s} .picker-empty { padding: 7px calc(var(--doc-card-pad) + 9px); color: var(--doc-muted); font-size: 14px; }
${s} .date-panel { padding: 6px 8px 4px; }
${s} .date-input { position: relative; display: flex; align-items: center; height: 30px; border-radius: 6px; background: var(--bg-soft); box-shadow: inset 0 0 0 1px var(--line-2); }
${s} .date-input:focus-within { box-shadow: inset 0 0 0 1px var(--blue); }
${s} .date-input.bad { box-shadow: inset 0 0 0 1px var(--red); }
${s} .date-input input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; padding: 0 8px; height: 100%; }
${s} .date-input-hint { font-size: 12px; color: var(--text-2); padding-right: 8px; white-space: nowrap; }
${s} .date-bad { color: var(--red); font-size: 12px; padding: 4px 2px 0; }
${s} .date-quick { display: flex; flex-wrap: wrap; gap: 4px; padding: 8px 0 4px; }
${s} .cal-mini-head { display: flex; align-items: center; gap: 2px; padding: 4px 2px; font-weight: 500; font-size: 13px; }
${s} .cal-mini-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 1px; }
${s} .cal-mini-wd { text-align: center; font-size: 11px; color: var(--text-3); padding: 2px 0; }
${s} .cal-mini-day { height: 30px; border-radius: 6px; font-size: 13px; font-variant-numeric: tabular-nums; }
${s} .cal-mini-day:hover { background: var(--hover); }
${s} .cal-mini-day.out { color: var(--text-3); }
${s} .cal-mini-day.today { color: var(--blue); font-weight: 600; }
${s} .cal-mini-day.on { background: var(--blue); color: #fff; }`,
  "lift": (s) => `${s} .reorder-lift { position: relative; z-index: 30; background: var(--bg-elev) !important; box-shadow: 0 0 0 1px var(--line-2), 0 2px 6px rgba(15, 15, 15, .14); cursor: grabbing; }`,
  "align": (s) => `${s} .align-row .seg { margin-left: auto; }
${s} .align-row .seg button { padding: 0 6px; display: grid; place-items: center; }`,
  "name-wrap": (s) => `${s} .th-input-wrap { display: block; flex: 0 1 auto; min-width: 0; max-width: 100%; overflow: hidden; }`,
  "name-field": (s) => `${s} .th-input { display: block; min-width: 1px; outline: 0; white-space: pre; color: var(--text); cursor: text; -webkit-user-select: text; user-select: text; }
${s} .th-input:empty::before { content: attr(aria-placeholder); color: var(--text-3); }
${s} .th-input.bad { color: var(--red); }`,
  "cell-tags": (s) => `${s} .cell-tags { display: inline-flex; flex: 1 1 auto; min-width: 0; gap: 4px; overflow: hidden; justify-content: inherit;
  -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 10px), transparent calc(100% - 2px)); mask-image: linear-gradient(to right, #000 calc(100% - 10px), transparent calc(100% - 2px)); }
${s} .cell-tags > .pill { max-width: none; }`,
  "ring": (s) => `${s} .ring { display: inline-flex; align-items: center; gap: 4px; }
${s} .ring svg { display: block; flex: none; }
${s} .ring-track { stroke: var(--line); }
${s} .ring-fill { stroke: var(--doc-accent); }
${s} .ring.full .ring-fill { stroke: var(--doc-success); }`,
};

/** The parts of the core's look, in their order. */
export const GRID_STYLE_PARTS = Object.keys(PARTS);

/** The CSS of the core's look under `scope` (a selector): every part in its order, or the part `name` alone. */
export function gridStyle(scope, name) {
  if (name === undefined) return GRID_STYLE_PARTS.map((each) => PARTS[each](scope)).join("\n");
  const part = PARTS[name];
  if (!part) throw new Error(`src/shared/grid/style.mjs: no part "${name}"`);
  return part(scope);
}
