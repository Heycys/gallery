import { Z } from "../../../shared/layers.mjs";
import { UI_ICONS } from "../../../shared/ui-icons.mjs";
import { CODE_ICON, FORMULA_ICON, NOTE_ICON } from "../../components/icons.mjs";
import { FROM_SELECTION, TYPE_INFO } from "../../components/registry.mjs";
import { HIGHLIGHTS, TEXT_COLORS, UNDERLINE_COLORS } from "../marks.mjs";
import { besideText } from "../placement.mjs";
import { hideTooltip, shortcut, tooltip } from "../tooltip.mjs";
import { describeEffects } from "./brush.mjs";
import { RINGS, colorName, recentColors } from "./colors.mjs";
import { typeGrid } from "../type-grid.mjs";
import { allows, pageProfile } from "../profile.mjs";
import { addStyle, appear, button, element, fadeIn, fadeOut, mount, still } from "../ui.mjs";
import { ORDERS, barRows, defaultOrder, keepOrder, merged, readOrder, sameOrder, shownOrder } from "./order.mjs";
import { EASE, SLIDE } from "../lift.mjs";
import { createReorder } from "./reorder.mjs";
import { onPreferences } from "../../../shared/preferences.mjs";
import { t } from "../../../shared/i18n/index.mjs";

// The bar over selected text: a small card below and right of the selection, rows of four places on top (two; one while the
// reader keeps three buttons or fewer on it, the card as tall as that) and, below a line, the block's type with what it can be
// turned into (the blocks' type across blocks, "多个类型" for a mix). The last place of the last row is always "更多" (three
// dots), its list beside the bar level with it; the places before it hold the buttons the reader keeps on the bar (seven at
// most, one at least), the list the others (order.mjs: the reader drags them from one to the other and among themselves,
// reorder.mjs; the user's 2026-12-16).
// A Gallery document's bar by default (the user's 2026-12-16, 代码 and 公式 back on the bar by his 2026-12-18): the format brush
// (应用格式, the clear-format T with a check where that one has its cross), the color "A", bold, underline; clearing the format,
// inline code, a formula, 更多; its list 复制为富文本 (what is selected on the clipboard as other programs paste it:
// clipboard/rich.mjs; Ctrl+Shift+C), a link, 批注, strikethrough, italic, a footnote and a detail card the selected text makes
// (FROM_SELECTION, by their rank). On a page whose profile has neither colors nor underline (a Markdown document's:
// profile.mjs) the brush, bold, italic, strikethrough; clearing the format, inline code, a formula, 更多; its list a link and 批注.
// Each button names itself in a tooltip, with its shortcut, nothing more; the brush's says what it remembers (brush.mjs), and a
// click puts that on the selected text. A button that cannot act on this selection is drawn off where it stands (its place
// stays); in 更多 a block's row, 复制为富文本's and 批注's are left out instead, a link's and a formula's drawn off. A page that never
// has one (no 批注 and no 复制为富文本 on a page of its own in a frame) has no place for it: the first rows of 更多 stand in the places
// of those the bar would have (order.mjs shownOrder). The "A" shows the selection's text color and background; a click opens
// the colors below it (最近使用, 文本颜色, 背景颜色, five swatches to a line, the selection's own colors ringed). The underline button's
// line shows the selection's underline, its color and weight (the icon's own line when there is none); a click opens the line
// below it: no line or its colors on one line, its weights on the next. Either in 更多: its row opens its panel where 更多's list
// stands. A second click closes either; so do Esc and a press elsewhere. "更多" opens its list beside the bar (right of it, left
// where there is no room: never over the bar's rows or its type row), resting on it or with a click, a second click closing it
// (one right after resting opened it keeps it: RESTED_CLICK), blue while the selection has what its list holds; below its rows
// a footer with a drag hint and, for a custom order, a reset icon. Resting on the type row opens
// what the block can be turned into beside the bar, a click as on 更多. The bar shows the selection's state and reports commands;
// the editor applies them (index.mjs). Swatches use the kit's own classes, so they match the text in either theme (a
// background's, a span, shows the words' fill; the cell bar draws its own as a block's: table/cell-bar.mjs). The icons are
// drawn here (20px, thin lines). The bar fades in (no fade out); its panels fade in and out quickly and keep inside the window.

const TURN_DELAY = 100; // resting on the type row this long opens what the block can be turned into
const MORE_DELAY = 150; // resting on "更多" this long opens its list
// A click this soon after resting opened "更多" or the type row's panel is the press that meant to open it: it keeps it open (the
// next closes it); one later, or on a panel a click opened, closes it (the user's of 2026-12-16: a second press closes what the
// first opened).
const RESTED_CLICK = 600;
const LINE_COLORS = { none: t("无"), default: t("红色（默认）"), orange: t("橙色"), blue: t("蓝色"), purple: t("紫色"), plain: t("文字色") };
const LINE_WEIGHTS = { thin: [t("细"), 1], default: [t("中（默认）"), 2], thick: [t("粗"), 3] }; // name, px, in the panel's order
// The underline button's line, by the selection's underline weight (in the icon's units).
const LINE_STROKE = { thin: 1.25, default: 2, thick: 2.75 };
const LEAVE = 300; // a panel opened by resting closes this long after the pointer leaves it and what opened it
const APPEAR = 120; // the bar fades in this quickly; it goes at once
// Its panels come as every card does, out of their corner nearest what opened them, and fade out (ui.mjs appear, fadeOut: 90ms).
const PANEL_OUT = 90;
const svg = (body) => `<svg viewBox="0 0 20 20" aria-hidden="true">${body}</svg>`;
const ICONS = {
  // Drawn here, 20 units with thin lines. 应用格式 is the clear-format T with a check where that
  // one has its cross.
  brush: svg('<path d="M3.5 4.5h9M8 4.5v11M6.75 15.5h2.5"/><path d="m12.1 12.6 2.05 2.05 3.6-4.6"/>'),
  bold: svg('<path class="ge-heavy" d="M6.25 4.25h4.85a2.9 2.9 0 0 1 0 5.8H6.25zM6.25 10.05h5.6a3 3 0 0 1 0 6H6.25z"/>'),
  italic: svg('<path d="M8.5 4.75h5M6.5 15.25h5M11.25 4.75l-2.5 10.5"/>'), // the owner's pick of 2026-11-17 (a slanted stem between two short bars)
  underline: svg('<path d="M6 3.75v6.25a4 4 0 0 0 8 0V3.75M4.75 3.75h2.5M12.75 3.75h2.5"/><path class="ge-line-mark" d="M3.75 16.75h12.5"/>'),
  clear: svg('<path d="M3.5 4.5h9M8 4.5v11M6.75 15.5h2.5"/><path d="m12.5 10.25 4.75 4.75M17.25 10.25 12.5 15"/>'),
  link: svg('<g transform="rotate(45 10 10)"><path d="M7 8.5V6a3 3 0 0 1 6 0v2.5M7 11.5V14a3 3 0 0 0 6 0v-2.5M10 7.5v5"/></g>'),
  code: CODE_ICON,
  formula: FORMULA_ICON,
  strike: svg('<path d="M13.4 6.6c-.5-1.2-1.7-1.9-3.3-1.9-1.9 0-3.3 1-3.3 2.5 0 1.3.9 2 2.4 2.5M6.5 13.2c.5 1.3 1.8 2.1 3.6 2.1 2 0 3.4-1 3.4-2.6 0-.7-.3-1.3-.8-1.7M3.75 10h12.5"/>'), // the owner's pick of 2026-11-17 (an S with a line across its middle)
  // 高亮 (a vault's ==…==): the workbench's highlighter (components/icons.ts marker), its nib on the line it draws.
  highlight: svg('<path d="m11.25 3.5 4.75 4.75-6.5 6.5H7.25l-1.5-1.5V11z"/><path d="m9.25 5.5 4.75 4.75"/><path d="M3.75 16.5h12.5"/>'),
  more: svg('<circle cx="4.75" cy="10" r="1.3" fill="currentColor" stroke="none"/><circle cx="10" cy="10" r="1.3" fill="currentColor" stroke="none"/><circle cx="15.25" cy="10" r="1.3" fill="currentColor" stroke="none"/>'),
  chevron: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6.25 4 4 4-4 4"/></svg>',
  none: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 12.5 12.5 3.5"/></svg>',
  copy: svg(UI_ICONS.copy.body), // the block menu's 复制 (menu.mjs ICONS.copy)
  reset: svg('<path d="M4.75 6.75A6 6 0 1 1 4 10.5"/><path d="M4.5 3.5v3.5H8"/>'), // the block menu's 恢复默认大小 (menu.mjs ICONS.reset)
};

const STYLE = `
  .ge-format {
    position: fixed; left: 0; top: 0; z-index: ${Z.panel}; color: var(--ge-tx); font: 14px/1.2 ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; user-select: none;
  }
  /* With one of its menus open (the colors, the line, 更多, the types beside it) the bar stands on the menus' layer: over a notice, as every other menu does. */
  .ge-format:has(> :is(.ge-colors, .ge-more, .ge-format-sub):not([hidden])) { z-index: ${Z.menu}; }
  /* A database over the whole page (整页打开: the kit's database/full.js) stands over the page's text: no bar of it over the database (one in a record's details is in them, ui.mjs layer). */
  :root.doc-database-full body > .ge-format { display: none; }
  .ge-format[hidden], .ge-format-sub[hidden], .ge-format-turn[hidden], .ge-format-sep[hidden], .ge-format-row[hidden], .ge-tool[hidden], .ge-more-item[hidden] { display: none; }
  /* The bar sits on the text (look.mjs: a bar, its lighter shadow, 6px round its tools); its panels are cards (a menu's look). */
  .ge-format-box, .ge-format-sub { border-radius: var(--ge-r-card); background: var(--ge-bg); }
  .ge-format-box { display: flex; flex-direction: column; padding: 6px; overflow: hidden; box-shadow: var(--ge-shadow-bar); }
  .ge-format-sub { box-shadow: var(--ge-shadow-card); }
  /* Its panels (更多's list, the colors, the line, the types beside it) keep a compositing layer of their own all the while they
     show, not just for the 140ms of their growth (ui.mjs appear): with the layer dropped as the growth ended, the panel was drawn
     again on the page's and its icons and words landed on other device pixels, a pixel or two down at 125%, one up at 150% (the
     user's 2026-12-18: 更多's icons 突然往下偏移一两个像素点), as the workbench's menus did once (components.css .menu). */
  .ge-format-sub, .ge-colors, .ge-more { will-change: transform; }
  .ge-format-row { display: flex; gap: 4px; height: 28px; } /* its buttons 4px apart, as its rows are */
  .ge-format-row + .ge-format-row { margin-top: 4px; }
  /* The text's bar: its rows four places wide whatever they hold, 更多 always the last place of the last (order.mjs). */
  .ge-format:not(.ge-cell-bar) .ge-format-row { width: calc(4 * 32px + 3 * 4px); }
  .ge-format:not(.ge-cell-bar) .ge-format-row > .ge-tool[data-tool="more"] { margin-left: auto; }
  .ge-tool { display: flex; align-items: center; justify-content: center; flex: none; width: 32px; height: 28px; padding: 6px; border: 0; border-radius: var(--ge-r-ctl); background: transparent; color: var(--ge-ico); cursor: pointer; }
  .ge-tool:hover:not(:disabled, [aria-disabled="true"]), .ge-tool[aria-expanded="true"] { background: var(--ge-hover); }
  .ge-tool:active:not(:disabled, [aria-disabled="true"]) { background: var(--ge-press); }
  /* A format the selection has: its glyph in the accent, no tint behind it. */
  .ge-tool[aria-pressed="true"] { color: var(--ge-accent); }
  .ge-tool:is(:disabled, [aria-disabled="true"]) { opacity: .4; cursor: default; }
  /* Every glyph of the bar and of its panels one weight (the owner's 2026-11-17: one card, one size and weight): its icons 20px, its › 16px, every line 1.25px; bold's B alone drawn heavier, as what it stands for. */
  .ge-tool svg, .ge-format-turn svg { display: block; width: 20px; height: 20px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.25; stroke-linecap: round; stroke-linejoin: round; }
  .ge-tool svg .ge-heavy { stroke-width: 1.7; }
  .ge-ink-sample { display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 6px; box-shadow: inset 0 0 0 1px var(--ge-ring, var(--ge-edge)); font-size: 12px; font-weight: 500; line-height: 1; }
  .ge-format-sep { height: 1px; margin: 4px 6px; background: var(--ge-line); }
  .ge-format-turn { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px 0 6px; border: 0; border-radius: var(--ge-r-ctl); background: transparent; color: var(--ge-tx); font: inherit; text-align: left; cursor: pointer; }
  .ge-format-turn:hover, .ge-format-turn[aria-expanded="true"] { background: var(--ge-hover); }
  .ge-format-turn:active { background: var(--ge-press); }
  .ge-format-turn > .ge-format-icon { display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; color: var(--ge-ico); }
  .ge-format-turn > span:nth-child(2) { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ge-format-turn > svg:last-child { width: 16px; height: 16px; color: var(--ge-ico2); }
  /* A panel beside the bar: the types a block can be turned into. */
  .ge-format-sub { position: absolute; top: 0; left: calc(100% + 4px); padding: var(--ge-card-pad); }
  .ge-format-sub[data-side="left"] { left: auto; right: calc(100% + 4px); }
  .ge-format-sub .ge-types { --ge-types-columns: 5; padding: 0; }
  /* The colors, below the "A". */
  .ge-colors { position: absolute; z-index: 1; width: 190px; overflow: hidden; border-radius: var(--ge-r-card); background: var(--ge-bg); box-shadow: var(--ge-shadow-card); }
  .ge-colors[hidden] { display: none; }
  .ge-colors-section { padding: 4px; }
  .ge-colors-title { margin: 6px 0 8px; padding: 0 8px; overflow: hidden; color: var(--ge-tx2); font-size: 12px; font-weight: 500; line-height: 1.2; white-space: nowrap; text-overflow: ellipsis; }
  .ge-colors-grid { display: grid; grid-template-columns: repeat(5, 30px); gap: 4px; padding: 0 8px; }
  .ge-colors-section:last-child .ge-colors-grid { padding-bottom: 8px; }
  .ge-swatch { display: block; width: 30px; height: 30px; padding: 2px; border: 0; border-radius: var(--ge-r-ctl); background: transparent; color: inherit; font: inherit; cursor: pointer; }
  .ge-swatch > span { display: flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 6px; font-size: 16px; font-weight: 500; line-height: 1; box-shadow: inset 0 0 0 1px var(--ge-ring); }
  .ge-swatch:hover > span { box-shadow: inset 0 0 0 2px var(--ge-ring); }
  .ge-swatch[aria-pressed="true"] > span { box-shadow: inset 0 0 0 2px var(--ge-ring-strong); }
  /* The underline's line: its colors, then its weights, below its button. */
  .ge-line { width: auto; }
  .ge-line .ge-colors-grid { grid-template-columns: repeat(6, 30px); }
  .ge-line .ge-colors-section:last-child .ge-colors-grid { grid-template-columns: repeat(3, 30px); }
  /* The list of "更多", below it. */
  .ge-more { position: absolute; z-index: 1; box-sizing: border-box; min-width: 180px; padding: var(--ge-card-pad); border-radius: var(--ge-r-card); background: var(--ge-bg); box-shadow: var(--ge-shadow-card); }
  .ge-more { max-height: calc(100vh - 16px); overflow: hidden auto; overscroll-behavior: contain; }
  .ge-more[hidden] { display: none; }
  /* Its rows a menu's (menu.mjs .ge-pop-row): flush, 9px round, the row gray under the pointer. */
  .ge-more-item { display: flex; align-items: center; gap: 8px; width: 100%; height: 28px; padding: 0 9px 0 7px; border: 0; border-radius: var(--ge-r-row); background: transparent; color: var(--ge-tx); font: inherit; text-align: left; white-space: nowrap; cursor: pointer; }
  .ge-more-item:hover:not(:disabled, [aria-disabled="true"]) { background: var(--ge-hover-row); }
  .ge-more-item:active:not(:disabled, [aria-disabled="true"]) { background: var(--ge-press); }
  /* A row that takes something away (a table's 删除所在行): a menu's danger row, pale red behind red words under the pointer. */
  .ge-more-item[data-danger]:hover:not(:disabled) { background: var(--ge-danger-tint); }
  .ge-more-item[data-danger]:hover:not(:disabled), .ge-more-item[data-danger]:hover:not(:disabled) :is(svg, small) { color: var(--ge-btn-danger-text); }
  .ge-more-item[data-danger]:active:not(:disabled) { background: var(--ge-btn-danger); }
  .ge-more-item:is(:disabled, [aria-disabled="true"]) { opacity: .4; cursor: default; }
  /* The color's row shows the "A" as its icon; the underline's row its line, never blue (as its button). */
  .ge-more-item > .ge-ink-sample { flex: none; }
  .ge-more-item[data-tool="underline"][aria-pressed="true"] svg { color: var(--ge-ico); }
  /* A button dragged (reorder.mjs): its copy blue as the button is. */
  .ge-format-ghost[data-pressed]:not([data-ghost-of="underline"]) svg { color: var(--ge-accent); }
  .ge-more-item svg { display: block; width: 20px; height: 20px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.25; stroke-linecap: round; stroke-linejoin: round; color: var(--ge-ico); }
  .ge-more-item[aria-pressed="true"] svg { color: var(--ge-accent); }
  .ge-more-item > span { flex: 1; }
  .ge-more-item > small { margin-left: 16px; color: var(--ge-tx3); font-size: 12px; } /* a shortcut, the menu card's hint gray */
  /* The footer keeps its height while the reset button comes and goes, including during a drag. */
  .ge-more-hint { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 24px; padding: 2px 3px 0 9px; color: var(--ge-tx3); font-size: 12px; line-height: 1.6; white-space: nowrap; cursor: default; }
  .ge-more-reset { width: 24px; height: 24px; padding: 3px; color: inherit; }
  .ge-more-reset svg { width: 18px; height: 18px; }
  .ge-more-reset:hover, .ge-more-reset:focus-visible { color: var(--ge-tx); }
  /* No weight of their own: the kit's color classes on the same sample win. */
  :where(.ge-swatch > .ge-line-color) { color: inherit; text-decoration: underline 1.5px var(--doc-underline, #cf5148); text-underline-offset: 3px; }
  .ge-swatch > .ge-line-weight > i { display: block; width: 16px; border-radius: 1px; background: var(--ge-ico); }
  /* The underline button's line: the selection's underline color (--ge-line-ink, set from the kit's
     own), the icon's own color when it has none. */
  :is(.ge-tool, .ge-more-item) .ge-line-mark { stroke: var(--ge-line-ink, currentColor); }
  .ge-swatch > .ge-line-none { text-decoration: none; }
  /* Its line shows the selection's underline; it never turns blue for it. */
  .ge-tool[data-tool="underline"][aria-pressed="true"] { color: var(--ge-ico); }
  ${Object.entries(RINGS).map(([name, [light, dark, strong, strongDark]]) => `.ge-format [data-ring="${name}"] { --ge-ring: light-dark(${light}, ${dark}); --ge-ring-strong: light-dark(${strong}, ${strongDark}); }`).join("\n  ")}
`;

/** The bar's look (its card, buttons, "A", colors and list), which a table's cell bar shares (table/cells.mjs). */
export function formatLook() {
  addStyle(STYLE);
}

/** The bar's icons another bar of its look uses. */
export const FORMAT_ICONS = { bold: ICONS.bold, clear: ICONS.clear, more: ICONS.more, chevron: ICONS.chevron };

/**
 * A swatch of the colors: `family` "text" or "highlight", `value` a color
 * name or null (the default); a click runs pick(family, value).
 */
export function colorSwatch(family, value, pick) {
  const name = colorName(family, value);
  const node = button(null, () => pick(family, value), { class: "ge-swatch", "aria-label": name, "data-family": family, "data-value": value ?? "", "data-ring": value ?? "default" });
  node.append(element("span", { class: value ? `doc-${family}-${value}` : "", text: family === "text" ? "A" : "" }));
  tooltip(node, name);
  return node;
}

/** A section of the colors: its title over its swatches, five to a line. */
export const colorSection = (title, swatches) => element("div", { class: "ge-colors-section" },
  element("div", { class: "ge-colors-title", text: title }), element("div", { class: "ge-colors-grid" }, ...swatches));

/** A button of a bar's row: its name in a tooltip (`label` may be a function), its shortcut below it (the cells' bar uses it too). */
export function tool(name, label, content, action, keys = null) {
  const node = button(null, action, { class: "ge-tool", "data-tool": name, "aria-label": typeof label === "function" ? "" : label });
  if (typeof content === "string") node.innerHTML = content;
  else node.append(content);
  tooltip(node, label, keys);
  return node;
}

/** A row of a list ("更多"): an icon, its name and its shortcut (the cells' bar uses it too); `name` is the tool it stands for, if any. */
export function listItem(name, label, icon, action, keys = null) {
  const node = button(null, action, { class: "ge-more-item", role: "menuitem", ...(name ? { "data-tool": name } : {}), "aria-label": label });
  node.innerHTML = icon;
  node.append(element("span", { text: label }), ...(keys ? [element("small", { text: keys })] : []));
  return node;
}

/**
 * A panel of a bar standing below one of the bar's controls (`left`: its left edge in the bar, the
 * control's by default), kept inside the window: moved left when it would leave it on the right, put
 * above the control when there is no room below. The format bar's panels and the cell bar's.
 */
export function belowControl(panel, control, left = control.offsetLeft) {
  panel.style.left = `${left}px`;
  panel.style.top = `${control.offsetTop + control.offsetHeight + 4}px`;
  const rect = panel.getBoundingClientRect();
  if (rect.right > innerWidth - 8) panel.style.left = `${left - (rect.right - innerWidth + 8)}px`;
  if (rect.bottom > innerHeight - 8) panel.style.top = `${control.offsetTop - 4 - panel.offsetHeight}px`;
}

/**
 * `run(command, value)`: "bold", "italic", "strike", "code", "clear", "link", "formula" or a type
 * that says `fromSelection`; "brush" (the format brush); "text" / "highlight" with a color name (null removes it);
 * "underline" with false (no underline); "underlineColor" / "underlineWeight" with a value of that
 * facet; "turn" with the type the block is turned into; "annotate" (批注); "rich" (复制为富文本).
 * `has(id)`: whether the page has the button `id` at all (a page of its own in a frame has no 批注 and no 复制为富文本);
 * `say`: the status line.
 */
export function createFormatBar(run, { has = () => true, say = () => {} } = {}) {
  formatLook();

  // The page's kind of bar (order.mjs): a Markdown page's, where the page has a profile (since 052-md-marks it has colors and an
  // underline too, in its 更多: the bar the user's of 2026-12-16 and 12-18 as it was).
  const kind = pageProfile() ? "markdown" : "gallery";
  const samples = []; // the "A"s: the color's button and its row
  const sample = () => {
    const node = element("span", { class: "ge-ink-sample", text: "A" });
    samples.push(node);
    return node;
  };
  // Every button there may be, by its id (its data-tool): its name, icon and shortcut; `mark`, the format it shows pressed;
  // `panel`, the panel it opens; `off(state)`, drawn off for the selection; `gone(state)`, drawn off on the bar and left out of 更多.
  const SPECS = {
    brush: { label: t("应用格式"), icon: ICONS.brush, keys: "mod+shift+h", hint: () => `${describeEffects() || t("先给文字设置格式，这里会记住")}\n${shortcut("mod+shift+h")}` },
    color: { label: t("文字颜色"), panel: "color" },
    bold: { label: t("加粗"), icon: ICONS.bold, keys: "mod+b", mark: "bold" },
    // (Its line's color and weight where the page has them, `underlineLooks`: a Markdown page's underline is on or off, <u>.)
    underline: { label: t("下划线"), icon: ICONS.underline, keys: "mod+u", mark: "underline", ...(allows("underlineLooks") ? { panel: "line" } : {}) },
    clear: { label: t("清除格式"), icon: ICONS.clear, keys: "mod+alt+\\" },
    link: { label: t("链接"), icon: ICONS.link, keys: "mod+k", mark: "link", off: (state) => !state.links },
    annotate: { label: t("批注"), icon: NOTE_ICON, keys: "mod+alt+m", gone: (state) => !state.annotates },
    rich: { label: t("复制为富文本"), icon: ICONS.copy, keys: "mod+shift+c", gone: (state) => !state.richCopy },
    code: { label: t("代码"), icon: ICONS.code, keys: "mod+e", mark: "code" },
    formula: { label: t("公式"), icon: ICONS.formula, keys: "mod+shift+e", off: (state) => !state.formula },
    strike: { label: t("删除线"), icon: ICONS.strike, keys: "mod+shift+x", mark: "strike" },
    highlight: { label: t("高亮"), icon: ICONS.highlight, mark: "highlight" }, // (a vault's: on and off, yellow; a colour's kept as it is)
    italic: { label: t("斜体"), icon: ICONS.italic, keys: "mod+i", mark: "italic" },
  };
  for (const { type, label, icon, keys } of FROM_SELECTION) SPECS[type] = { label, icon, keys, gone: (state) => !(state.fromSelection ?? []).includes(type) }; // the blocks selected text makes

  // Each button the page has twice: on the bar and as a row of 更多; one of the two is in place.
  const nodes = {};
  for (const id of [...ORDERS[kind].bar, ...ORDERS[kind].more]) {
    if (!has(id) || !SPECS[id]) continue;
    const spec = SPECS[id];
    const keys = spec.keys ? shortcut(spec.keys) : null;
    const tile = tool(id, spec.label, spec.icon ?? sample(), act(id, "tile"), spec.hint ?? keys);
    const row = listItem(id, spec.label, spec.icon ?? "", act(id, "row"), keys);
    if (!spec.icon) row.prepend(sample());
    if (spec.panel) tile.setAttribute("aria-expanded", "false");
    nodes[id] = { tile, row };
  }
  const hasNode = (id) => Object.hasOwn(nodes, id);

  // A button's click, or its row's: off, nothing; a panel's, it opens below the button (below 更多 from its row) or closes.
  function act(id, from) {
    return () => {
      const { tile, row } = nodes[id];
      if ((from === "tile" ? tile : row).getAttribute("aria-disabled") === "true") return;
      const panel = SPECS[id].panel;
      if (!panel) return run(id);
      const trigger = from === "tile" ? tile : moreTool;
      if (current === panel && PANELS[panel].trigger === trigger) return closeSub();
      (panel === "color" ? openColors : openLine)(trigger);
    };
  }

  const moreTool = tool("more", t("更多"), ICONS.more, () => pressed("more"));
  moreTool.setAttribute("aria-expanded", "false");
  const turnIcon = element("span", { class: "ge-format-icon" });
  const turnLabel = element("span");
  const turn = element("button", { type: "button", class: "ge-format-turn", "aria-label": t("转换为"), "aria-expanded": "false" }, turnIcon, turnLabel);
  turn.insertAdjacentHTML("beforeend", ICONS.chevron);
  turn.addEventListener("mousedown", (event) => event.preventDefault()); // keep the selection
  turn.addEventListener("click", () => pressed("turn"));
  const separator = element("div", { class: "ge-format-sep", role: "separator" });

  // ---------- the colors ----------

  const colors = element("div", { class: "ge-colors", role: "dialog", "aria-label": t("文本颜色"), hidden: "" });
  const line = element("div", { class: "ge-colors ge-line", role: "dialog", "aria-label": t("下划线"), hidden: "" });
  let selected = { text: null, highlight: null }; // the selection's colors, ringed in the panel

  const swatch = (family, value) => colorSwatch(family, value, run);
  const section = colorSection;

  function markColors() {
    for (const node of colors.querySelectorAll(".ge-swatch[data-mark]")) {
      node.setAttribute("aria-pressed", String((selected[node.dataset.family] ?? "") === node.dataset.value));
    }
  }

  // ---------- the rows, "更多", the order ----------

  const rows = [element("div", { class: "ge-format-row" }), element("div", { class: "ge-format-row" })];
  const list = element("div", { class: "ge-more", role: "menu", "aria-label": t("更多"), hidden: "" });
  const resetLine = element("div", { class: "ge-format-sep", role: "separator" });
  const label = t("恢复默认顺序");
  const reset = button(null, () => {
    hideTooltip();
    order = defaultOrder(kind);
    keepOrder(kind, order);
    relay(true);
  }, { class: "ge-tool ge-more-reset", role: "menuitem", "aria-label": label });
  reset.innerHTML = ICONS.reset;
  tooltip(reset, label);
  const hint = element("div", { class: "ge-more-hint" }, element("span", { text: t("拖拽可自定义位置") }), reset);
  hint.addEventListener("mousedown", (event) => event.preventDefault());
  let order = readOrder(kind); // every button of the kind, as the reader keeps them
  let shown = shownOrder(order, hasNode); // those the page has (shown.lent: rows of 更多 in the places of those it has not)
  let lastState = null; // the selection's, as show() was last given it
  let lastAt = null; // where show() was last told the selection ends
  let heldRows = 0; // while a button is dragged: the most rows the bar has had meanwhile (it loses none until the drag is over)

  // The bar's rows and 更多's list as `arranged` says (`place` { id, part }: the one dragged, drawn as the empty place it
  // would land in); one row of four for three buttons or fewer, else two, 更多 the last place of the last (barRows; while a
  // button is dragged the bar gains a row it needs but loses none, so the places stand still under the pointer); below its rows a
  // line and a hint. The reset icon is available only for a custom order outside a drag.
  function lay(arranged, place = null) {
    const tiles = arranged.bar.map((id) => nodes[id].tile);
    const need = barRows(tiles.length);
    heldRows = place ? Math.max(heldRows, need) : 0;
    const two = (place ? heldRows : need) === 2;
    rows[0].replaceChildren(...(two ? tiles.slice(0, 4) : [...tiles, moreTool]));
    rows[1].replaceChildren(...(two ? [...tiles.slice(4), moreTool] : []));
    rows[1].hidden = !two;
    reset.hidden = Boolean(place) || sameOrder(order, defaultOrder(kind));
    list.replaceChildren(...arranged.more.map((id) => nodes[id].row), resetLine, hint);
    for (const [id, { tile, row }] of Object.entries(nodes)) {
      tile.toggleAttribute("data-ge-place", place?.id === id && place.part === "bar");
      row.toggleAttribute("data-ge-place", place?.id === id && place.part === "more");
    }
    if (lastState) refresh(lastState);
  }
  // The kept order laid out again (a drag over, another page changed it, 恢复默认顺序), the list where 更多 is; `animate`: each
  // button slides to its place and the card grows or shrinks to its rows (reshape).
  function relay(animate = false) {
    shown = shownOrder(order, hasNode);
    if (animate && !node.hidden) reshape(() => lay(shown));
    else {
      lay(shown);
      if (lastAt && !node.hidden) standBy(lastAt);
    }
    if (current === "more") placeMore();
  }
  lay(shown);
  // The buttons and rows in place now (not 更多, not 恢复默认顺序).
  const placed = () => [...rows[0].children, ...rows[1].children, ...list.children].filter((each) => each !== moreTool && each.dataset.tool && hasNode(each.dataset.tool));

  // Which of them the selection has on, which are off, which rows of 更多 it leaves out; 更多 blue while one of its rows is on.
  function refresh(state) {
    for (const [id, { tile, row }] of Object.entries(nodes)) {
      const spec = SPECS[id];
      if (spec.mark) for (const each of [tile, row]) each.setAttribute("aria-pressed", String(Boolean(state[spec.mark])));
      const off = spec.off?.(state) ?? false;
      const gone = spec.gone?.(state) ?? false;
      switchOff(tile, off || gone);
      switchOff(row, off);
      row.hidden = gone && !row.hasAttribute("data-ge-place"); // no row to press for what it cannot do
    }
    moreTool.setAttribute("aria-pressed", String(shown.more.some((id) => id !== "underline" && !nodes[id].row.hidden && nodes[id].row.getAttribute("aria-pressed") === "true")));
  }
  const switchOff = (node, off) => (off ? node.setAttribute("aria-disabled", "true") : node.removeAttribute("aria-disabled"));

  const sub = element("div", { class: "ge-format-sub", hidden: "" });
  const box = element("div", { class: "ge-format-box" }, rows[0], rows[1], separator, turn);
  const node = element("div", { class: "ge-format", role: "toolbar", "aria-label": t("文字格式"), hidden: "" }, box, sub, colors, line, list);
  mount(node);

  let block = null; // { current, types } of the block the selection is in, or null
  // The panel open, one at a time: the colors below the "A" (or 更多), the underline's line below its button (or 更多), the
  // list of "更多" below it, what the block can be turned into beside the bar (PANELS).
  let current = null;
  let lineState = { color: null, weight: null }; // the selection's underline facets
  const inks = new Map(); // a line color's own (the kit's), read once
  let timer = 0; // a panel about to open or close
  let restedAt = 0; // when resting on its control opened the panel open (0: a click opened it)

  // The "A"s and the underline's button and row show the selection's colors and underline; the panels ring them.
  function paint(state) {
    const { text, highlight } = state;
    for (const each of samples) {
      each.className = ["ge-ink-sample", text && `doc-text-${text}`, highlight && `doc-highlight-${highlight}`].filter(Boolean).join(" ");
      each.setAttribute("data-ring", highlight ?? "default");
    }
    selected = { text, highlight };
    markColors();
    lineState = state.underline ? { color: state.underlineColor ?? null, weight: state.underlineWeight ?? null } : { color: "none", weight: null };
    markLine();
    // The underline's line: the selection's underline (a mix of them as the default), else the icon's own.
    for (const each of nodes.underline ? [nodes.underline.tile, nodes.underline.row] : []) {
      const mark = each.querySelector(".ge-line-mark");
      if (state.underline) {
        mark.style.strokeWidth = String(LINE_STROKE[state.underlineWeight ?? "default"]);
        each.style.setProperty("--ge-line-ink", ink(state.underlineColor ?? "default"));
      } else {
        mark.style.strokeWidth = "";
        each.style.removeProperty("--ge-line-ink");
      }
    }
  }

  // A line color as the kit draws it: read from an underline of that color, once.
  function ink(color) {
    if (!inks.has(color)) {
      const probe = mount(element("u", { class: color === "default" ? "" : `doc-underline-${color}`, style: "position: fixed; visibility: hidden" }, "x"));
      inks.set(color, getComputedStyle(probe).textDecorationColor);
      probe.remove();
    }
    return inks.get(color);
  }

  // ---------- the panels: the colors, the line, the list of "更多", the types beside the type row ----------

  // "更多" or the type row pressed: its panel opened; open already, kept open where resting opened it a moment ago (the press
  // meant to open it: RESTED_CLICK), else closed.
  function pressed(name) {
    clearTimeout(timer);
    if (current !== name) PANELS[name].open();
    else if (restedAt && performance.now() - restedAt < RESTED_CLICK) restedAt = 0;
    else closeSub();
  }

  // Opens panel `name` (PANELS) from `trigger` (its own by default): the one open goes, `fill` makes what it holds, `place` puts it by its trigger.
  function openPanel(name, fill, place, trigger = PANELS[name].trigger) {
    closeSub();
    hideTooltip();
    current = name;
    restedAt = 0; // opened by a click (hover() says when resting opened it)
    PANELS[name].trigger = trigger;
    const { node: panel } = PANELS[name];
    fill?.();
    for (const animation of panel.getAnimations?.() ?? []) animation.cancel(); // a fade out under way
    panel.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    place();
    appear(panel, trigger.getBoundingClientRect());
  }

  // Resting on what opens a panel opens it; leaving both closes it a little later ("更多", the type row). Not while a button is
  // dragged: the bar holds the pointer then (reorder.mjs), and 更多 stays open under it.
  function hover(name, delay) {
    const { node: panel, trigger: control, open } = PANELS[name];
    control.addEventListener("pointerenter", () => {
      if (reorder.active) return;
      clearTimeout(timer);
      if (current !== name) timer = setTimeout(() => {
        open();
        if (current === name) restedAt = performance.now();
      }, delay);
    });
    const leave = () => {
      if (reorder.active) return;
      clearTimeout(timer);
      if (current === name) timer = setTimeout(closeSub, LEAVE);
    };
    control.addEventListener("pointerleave", leave);
    panel.addEventListener("pointerenter", () => clearTimeout(timer));
    panel.addEventListener("pointerleave", leave);
  }

  // Below the "A" (or 更多), its left edge with the trigger's (above it when there is no room below).
  function openColors(trigger) {
    openPanel("color", () => {
      const marked = (list) => list.map((node) => (node.setAttribute("data-mark", ""), node));
      colors.replaceChildren(
        section(t("最近使用"), recentColors().map(({ family, value }) => swatch(family, value))),
        section(t("文本颜色"), marked([null, ...TEXT_COLORS].map((value) => swatch("text", value)))),
        section(t("背景颜色"), marked([null, ...HIGHLIGHTS].map((value) => swatch("highlight", value)))),
      );
      markColors();
    }, () => (trigger === moreTool ? besideBar(colors) : belowControl(colors, trigger)), trigger);
  }

  // Below the underline button (or 更多): no line or the line's colors, then its weights (the selection's
  // ringed; the weights drawn plain, in no color). A color or weight picked underlines the text so,
  // keeping the other facet as the text has it (red and 2px where it had no underline).
  function openLine(trigger) {
    const cell = (family, value, name, sample) => {
      const node = button(null, () => (value === "none" ? run("underline", false) : run(family, value)), { class: "ge-swatch", "aria-label": value === "none" ? name : t("下划线{0}", name), "data-family": family, "data-value": value, "data-ring": family !== "underlineColor" || value === "plain" || value === "none" ? "default" : value === "default" ? "red" : value });
      node.append(sample);
      tooltip(node, name);
      return node;
    };
    const colorRow = ["none", "default", ...UNDERLINE_COLORS].map((value) => cell("underlineColor", value, value === "none" ? t("无下划线") : LINE_COLORS[value],
      element("span", { class: ["ge-line-color", value === "none" && "ge-line-none", !["none", "default"].includes(value) && `doc-underline-${value}`].filter(Boolean).join(" "), text: "U" })));
    const weights = Object.keys(LINE_WEIGHTS).map((value) => {
      const [name, px] = LINE_WEIGHTS[value];
      return cell("underlineWeight", value, name, element("span", { class: "ge-line-weight" }, element("i", { style: `height: ${px}px` })));
    });
    openPanel("line", () => {
      line.replaceChildren(section(t("线的颜色"), colorRow), section(t("线的粗细"), weights));
      markLine();
    }, () => (trigger === moreTool ? besideBar(line) : belowControl(line, trigger, Math.max(0, trigger.offsetLeft - 8))), trigger);
  }
  function markLine() {
    const facet = { underlineColor: "color", underlineWeight: "weight" };
    for (const node of line.querySelectorAll(".ge-swatch")) {
      node.setAttribute("aria-pressed", String(lineState[facet[node.dataset.family]] === node.dataset.value));
    }
  }

  // Beside the bar, level with the type row; left of the bar when there is no room right of it,
  // lifted when it would leave the window.
  function openTurn() {
    if (!block) return;
    openPanel("turn", () => sub.replaceChildren(typeGrid(block.types, block.current, (type) => {
      closeSub();
      if (type !== block.current) run("turn", type);
    }, { columns: 5 })), () => {
      sub.removeAttribute("data-side");
      sub.style.top = `${turn.offsetTop - 4}px`;
      const rect = sub.getBoundingClientRect();
      if (rect.right > innerWidth - 12) sub.setAttribute("data-side", "left");
      if (rect.bottom > innerHeight - 12) sub.style.top = `${turn.offsetTop - 4 - (rect.bottom - innerHeight + 12)}px`;
    });
  }

  // `panel` beside the bar, level with "更多" (its first row with it), as the types stand beside the type row: right of the bar,
  // left of it where there is no room, below the card where there is none either (above it where that has none), lifted where
  // it would leave the window; never over the bar's rows or its type row (the user's 2026-12-16 visual check: below 更多 it hid
  // the type row). 更多's list stands so, and what a row of it opens (the colors, the line).
  function besideBar(panel) {
    const width = document.documentElement.clientWidth || innerWidth;
    const height = document.documentElement.clientHeight || innerHeight;
    if (panel === list) {
      panel.style.maxHeight = "";
      panel.scrollTop = 0;
    }
    const top = moreTool.offsetTop - (parseFloat(getComputedStyle(panel).paddingTop) || 0);
    panel.style.top = `${top}px`;
    panel.style.left = `${box.offsetWidth + 4}px`;
    let rect = panel.getBoundingClientRect();
    if (rect.right > width - 8) {
      panel.style.left = `${-panel.offsetWidth - 4}px`;
      rect = panel.getBoundingClientRect();
      if (rect.left < 8) {
        // Room on neither side: below the card, its right edge with the card's, inside the window.
        const left = node.getBoundingClientRect().left;
        const wanted = left + box.offsetWidth - panel.offsetWidth;
        panel.style.left = `${Math.max(8, Math.min(wanted, width - 8 - panel.offsetWidth)) - left}px`;
        panel.style.top = `${box.offsetHeight + 4}px`;
        if (panel.getBoundingClientRect().bottom > height - 8) {
          const bar = node.getBoundingClientRect();
          const above = bar.top - 12, below = height - bar.bottom - 12;
          if (panel === list) panel.style.maxHeight = `${Math.max(0, above, below)}px`;
          if (panel !== list || above >= below) panel.style.top = `${-panel.offsetHeight - 4}px`;
        }
        return;
      }
    }
    const y = Math.max(8, Math.min(rect.top, height - 8 - rect.height));
    if (y !== rect.top) panel.style.top = `${top + y - rect.top}px`;
  }
  const placeMore = () => besideBar(list);
  function openMore() {
    openPanel("more", null, placeMore);
  }

  // Each panel with what opens it and what it opens; the lists made again as they open are emptied as they go.
  const PANELS = {
    color: { node: colors, trigger: nodes.color?.tile ?? moreTool, open: () => openColors(nodes.color.tile), emptied: true },
    line: { node: line, trigger: nodes.underline?.tile ?? moreTool, open: () => openLine(nodes.underline.tile), emptied: true },
    more: { node: list, trigger: moreTool, open: openMore },
    turn: { node: sub, trigger: turn, open: openTurn, emptied: true },
  };

  // The panel open fades out; returns whether one was open (`at once`: the bar goes too).
  function closeSub(atOnce = false) {
    clearTimeout(timer);
    if (!current) return false;
    const { node: panel, trigger, emptied } = PANELS[current];
    current = null;
    trigger.setAttribute("aria-expanded", "false");
    if (atOnce) panel.hidden = true;
    fadeOut(panel, PANEL_OUT, emptied ? () => panel.replaceChildren() : null);
    return true;
  }

  // The bar by the selection (`at`: show()'s), its corner below and right of its last character (above where there is no room).
  function standBy(at) {
    const { offsetWidth: width, offsetHeight: height } = box;
    const { left, top } = besideText(at, { width, height });
    // Layout snaps the resting position to device pixels. A permanent translated parent
    // resamples the composited panels on fractional display scales and blurs the text.
    node.style.left = `${Math.round(left)}px`;
    node.style.top = `${Math.round(top)}px`;
  }

  // `change` lays the bar out again, each button sliding to its place (reorder.mjs slide); a card of other rows then grows or
  // shrinks to them with its type row (SLIDE), where its new size puts it by the selection (none of it under reduced motion).
  function reshape(change) {
    const height = box.offsetHeight;
    const from = node.getBoundingClientRect();
    const below = [separator, turn].filter((each) => !each.hidden).map((each) => [each, each.offsetTop]);
    reorder.slide(change);
    if (box.offsetHeight === height) return;
    if (lastAt) standBy(lastAt);
    if (still()) return;
    const options = { duration: SLIDE, easing: EASE };
    box.animate?.([{ height: `${height}px` }, { height: `${box.offsetHeight}px` }], options);
    const to = node.getBoundingClientRect();
    if (to.left !== from.left || to.top !== from.top) node.animate?.([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: "none" }], options);
    for (const [each, top] of below) each.animate?.([{ transform: `translateY(${top - each.offsetTop}px)` }, { transform: "none" }], options);
  }

  // ---------- the reader's order: a button dragged (reorder.mjs) ----------

  let ended = null; // where the pointer let a drag go
  const reorder = createReorder({
    root: node,
    rows: () => rows,
    moreTile: () => moreTool,
    list: () => list,
    listOpen: () => current === "more",
    openList: openMore,
    shown: () => shown,
    lay,
    nodes: placed,
    tail: () => [resetLine, hint], // below 更多's rows: they slide with them (reorder.mjs slide)
    visible: (id) => !nodes[id].row.hidden,
    lifting() {
      clearTimeout(timer);
      if (current && current !== "more") closeSub(); // its colors, its line, the types: they stand where the buttons move
    },
    done(next, at, { dragged, refused }) {
      ended = at;
      if (next) {
        const before = order;
        order = merged(order, next, { lent: shown.lent, dragged });
        if (!sameOrder(before, order)) keepOrder(kind, order);
      }
      if (refused) say(t("格式条上至少留一个按钮"));
      relay(true);
      // 更多 open and the pointer let go off it and its list: it closes a little later, as when the pointer leaves it.
      const under = ended ? document.elementFromPoint(ended.x, ended.y) : null;
      if (current === "more" && !(under && (list.contains(under) || moreTool.contains(under)))) timer = setTimeout(closeSub, LEAVE);
    },
  });
  node.addEventListener("pointerdown", (event) => {
    const item = event.target.closest?.(".ge-tool[data-tool], .ge-more-item[data-tool]");
    const id = item?.dataset.tool;
    if (!id || !hasNode(id) || (item !== nodes[id].tile && item !== nodes[id].row)) return;
    reorder.press(event, { id, part: item === nodes[id].tile ? "bar" : "more", node: item });
  });
  // The reader's order changed in another page (another document, the same in another tab): this one follows.
  onPreferences(() => {
    if (reorder.active) return;
    const next = readOrder(kind);
    if (sameOrder(next, order)) return;
    order = next;
    relay();
  });
  hover("turn", TURN_DELAY);
  hover("more", MORE_DELAY);

  return {
    node,
    get visible() { return !node.hidden; },
    holds: (target) => node.contains(target),
    /** Close the panel beside the bar or the colors, if one is open (Esc). */
    closeSub,

    /**
     * Show by `at`: { right, bottom } of the selection's last character (below and right of it)
     * and the selection's `top` (above it when there is no room below). state: { bold,
     * italic, strike, underline, code, link, text, highlight, underline facets } of the selection, what it allows
     * ({ links, fromSelection: the types of FROM_SELECTION offered, formula, annotates, richCopy }), and `block`: { current, types, first? } (what the block, or the
     * blocks of text across blocks, can be turned into; current null and `first` the first block's
     * type for several of different types) or null.
     */
    show(at, state) {
      lastState = state;
      lastAt = at;
      refresh(state);
      paint(state);
      const same = block && state.block && block.current === state.block.current && block.types.join() === state.block.types.join();
      block = state.block && state.block.types.length > 1 ? state.block : null;
      if (!same && current === "turn") closeSub();
      turn.hidden = !block;
      separator.hidden = !block;
      if (block) {
        // Several blocks of different types: "多个类型" by the first one's icon.
        const { label, icon: markup } = TYPE_INFO[block.current ?? block.first] ?? { label: t("文本"), icon: "" };
        turnIcon.innerHTML = markup;
        turnLabel.textContent = block.current === null && block.first ? t("多个类型") : label;
      }
      if (node.hidden) fadeIn(node, APPEAR);
      standBy(at);
    },

    hide() {
      reorder.cancel();
      closeSub(true);
      // Reassigning hidden on each key emits an attribute mutation even when the
      // toolbar is already hidden. That invalidates the editor's structural marks.
      if (!node.hidden) node.hidden = true;
    },
  };
}
