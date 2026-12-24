import { FOLDED_LINES, NOTITLE, NOWRAP, validFolded } from "./code-lines.mjs";

// A code block's reading state on the page that edits it (0.5.2, 03 §4: 阅读时的折叠、临时换行、代码区域高度…不触发保存):
// folded to its header, its long lines wrapped or scrolled, the lines whose structure is folded, its frame's height, an HTML
// block shown as the card its code draws (0.5.4). The file's
// own (doc-code--folded, doc-code--nowrap, data-folded-lines, --doc-code-height: what its author or an Agent wrote) is where it
// starts, kept as it is; what the reader does is the page's alone, on attributes of the editor's own (data-ge-*, never written,
// never in an export of the view), kept in this browser (src/editor/page/view-state.mjs) and drawn over the file's: the kit's
// code.js and styles/code.css read a block's state through these, the editor's code page too. One with none of them is as its
// file says; a reading view (an export, which carries none) as before.

/** The class of a code block folded to its header, as its file writes it. */
export const FOLDED = "doc-code--folded";
/** Folded now: "1" folded, "0" open, over the file's class. */
export const VIEW_FOLD = "data-ge-view-fold";
/** Its long lines now: "1" wrapped, "0" scrolled, over the file's doc-code--nowrap. */
export const VIEW_WRAP = "data-ge-view-wrap";
/** The lines whose structure is folded now (as data-folded-lines writes them, "" none), over the file's. */
export const VIEW_LINES = "data-ge-view-lines";
/** Its frame's height is the reader's: "px" (the custom property below holds it) or "auto" (no height of its own: the kit's, CODE_TALLEST at most). */
export const VIEW_HEIGHT = "data-ge-view-height";
/** The tallest a frame of no height of its own grows, in px: 29 lines (styles/code.css's max-height). */
export const CODE_TALLEST = 600;
/** The frame's height the reader dragged it to ("none": every line), on the block's style, beside its marker VIEW_HEIGHT="px". */
export const VIEW_CODE_HEIGHT = "--ge-view-code-height";

// How a block whose code can be drawn shows (可视化块, 0.5.2; one look at a time and one place to switch it since 0.5.4: the kit's
// visual.js): the card its code draws ("card"), or its code as any code block ("source"). Of itself a visual block (language
// gallery, gallery-card) shows its card and plain HTML its code (visualLookOf's `null`); what is the reader's stands over that. On
// the page that edits it is the editor's attribute (never written; an export of the view takes every data-ge-* off), and of plain
// HTML shown as its card kept in this browser as the folds are (page/view-state.mjs), never of a visual block's code shown: each
// opening shows its card. On any other page (a reading view, an export) it is the kit's own, which a copy of the view carries
// (ui.js), so that it opens as it was seen, and nothing else writes.
/** The look the reader chose on the page that edits it: "card" or "source" (none: the block's own). */
export const VIEW_VISUAL = "data-ge-view-visual";
/** The same on a page that does not edit it: the kit's. */
export const VISUAL_LOOK = "data-doc-visual-look";
/** Every attribute of a block's reading state (what a change of it is watched by). */
export const VIEW_ATTRIBUTES = [VIEW_FOLD, VIEW_WRAP, VIEW_LINES, VIEW_HEIGHT, VIEW_VISUAL];

/** The look the reader chose for a block (either attribute), or null: the block's own. */
export function visualLookOf(block) {
  const look = block?.getAttribute?.(VIEW_VISUAL) ?? block?.getAttribute?.(VISUAL_LOOK);
  return look === "card" || look === "source" ? look : null;
}

/** Set the look of a block (null: its own again): the editor's attribute where the page edits (`editing`), else the kit's; the other one off either way. */
export function setVisualLook(block, look, { editing = false } = {}) {
  block.removeAttribute(editing ? VISUAL_LOOK : VIEW_VISUAL);
  const mine = editing ? VIEW_VISUAL : VISUAL_LOOK;
  if (look === null) block.removeAttribute(mine);
  else if (block.getAttribute(mine) !== look) block.setAttribute(mine, look);
}

/**
 * A selector of a code block folded now (never one whose title row is hidden: doc-code--notitle), and of one whose long lines
 * scroll now (the kit's styles/code.css writes the same).
 */
export const FOLDED_NOW = `:is(.${FOLDED}:not([${VIEW_FOLD}="0"]), .doc-code[${VIEW_FOLD}="1"]):not(.${NOTITLE})`;
export const NOWRAP_NOW = `:is(.${NOWRAP}:not([${VIEW_WRAP}="1"]), .doc-code[${VIEW_WRAP}="0"])`;

/**
 * Whether a code block shows its title row (0.5.2, notes 6.4): it has a title (.doc-code-title) and doc-code--notitle does not
 * hide it. One that does not is never folded, nor are its lines' structures: its code always shows. A diff (div.doc-diff) folds
 * as it did, its title or none (its header, its counts and its arrow, is drawn either way: the kit's code.css).
 */
export const codeTitled = (block) => Boolean(block?.classList?.contains("doc-diff"))
  || (Boolean(block?.querySelector?.(":scope > .doc-code-title")) && !block.classList?.contains(NOTITLE));

/** Whether a code block shows its header alone now: its reading state, else its file's class; never one of no title row shown. */
export function codeFoldedNow(block) {
  if (!codeTitled(block)) return false;
  const view = block?.getAttribute?.(VIEW_FOLD);
  return view === null || view === undefined ? Boolean(block?.classList?.contains(FOLDED)) : view === "1";
}

/** Whether a code block wraps its long lines now: its reading state, else its file's (no doc-code--nowrap). */
export function codeWrapsNow(block) {
  const view = block?.getAttribute?.(VIEW_WRAP);
  return view === null || view === undefined ? !block?.classList?.contains(NOWRAP) : view === "1";
}

/** The lines of a code block whose structure is folded now, as data-folded-lines writes them ("" none): its reading state, else its file's; none of one of no title row shown. */
export function codeLinesNow(block) {
  if (block?.querySelector && !codeTitled(block)) return "";
  return block?.getAttribute?.(VIEW_LINES) ?? block?.getAttribute?.(FOLDED_LINES) ?? "";
}

/** The file's frame height of a code block ("" none). */
export const fileCodeHeight = (block, name = "--doc-code-height") => block?.style?.getPropertyValue(name).trim() ?? "";

/** The height that shows every line of a code block: none of its own where the kit's frame does, else "none". */
export const wholeCodeHeight = (block) => ((block?.querySelector?.(":scope > pre")?.scrollHeight ?? 0) > CODE_TALLEST ? "none" : "");

/** A code block's frame height now: the reader's ("auto": none of its own), else its file's; "" for none. */
export function codeHeightNow(block, name = "--doc-code-height") {
  const view = block?.getAttribute?.(VIEW_HEIGHT);
  if (view === "auto") return "";
  if (view === "px") return block.style.getPropertyValue(VIEW_CODE_HEIGHT).trim();
  return fileCodeHeight(block, name);
}

/**
 * Set a code block's reading state, on the page alone: `fold` and `wrap` true or false, `lines` folded lines ("" none), `height` a
 * height ("120px"; "none" every line, "" none of its own), `visual` "card" (an HTML block as the card it draws); null takes the reader's off (the
 * file's again). A value the same as its file's takes it off too: a block of no reading state is as its file says. Returns
 * whether anything changed.
 */
export function setCodeView(block, { fold, wrap, lines, height, visual } = {}, name = "--doc-code-height") {
  if (!block?.setAttribute) return false;
  const said = () => [...VIEW_ATTRIBUTES.map((attribute) => block.getAttribute(attribute)), block.style.getPropertyValue(VIEW_CODE_HEIGHT)].join("|");
  const before = said();
  const put = (attribute, value) => (value === null ? block.removeAttribute(attribute) : block.getAttribute(attribute) !== value && block.setAttribute(attribute, value));
  if (fold !== undefined) put(VIEW_FOLD, fold === null || fold === block.classList.contains(FOLDED) ? null : fold ? "1" : "0");
  if (wrap !== undefined) put(VIEW_WRAP, wrap === null || wrap === !block.classList.contains(NOWRAP) ? null : wrap ? "1" : "0");
  if (lines !== undefined) put(VIEW_LINES, lines === null || lines === (block.getAttribute(FOLDED_LINES) ?? "") ? null : lines);
  if (visual !== undefined) put(VIEW_VISUAL, visual);
  if (height !== undefined) {
    const file = fileCodeHeight(block, name);
    const mine = height === null || height === file ? null : height;
    put(VIEW_HEIGHT, mine === null ? null : mine === "" ? "auto" : "px");
    if (mine) block.style.setProperty(VIEW_CODE_HEIGHT, mine);
    else block.style.removeProperty(VIEW_CODE_HEIGHT);
    if (block.getAttribute("style") === "") block.removeAttribute("style");
  }
  return before !== said();
}

/**
 * What a code block's file says of each ({ fold, wrap, lines, height }: as setCodeView takes them; of `visual` its language: the card
 * the reader asked for is of code in that language), where its reading state starts.
 */
export function codeFileOf(block, name = "--doc-code-height") {
  return { fold: block.classList.contains(FOLDED), wrap: !block.classList.contains(NOWRAP), lines: block.getAttribute(FOLDED_LINES) ?? "", height: fileCodeHeight(block, name), visual: block.getAttribute("data-language") ?? "" };
}

/**
 * A code block's reading state as kept ({ fold?, wrap?, lines?, height?, visual? }: only what it has of its own; `visual` an HTML
 * block's "card" alone, never a visual block's code shown), or null for none.
 */
export function codeViewOf(block) {
  const state = {};
  const fold = block.getAttribute(VIEW_FOLD);
  const wrap = block.getAttribute(VIEW_WRAP);
  const lines = block.getAttribute(VIEW_LINES);
  const height = block.getAttribute(VIEW_HEIGHT);
  if (fold !== null) state.fold = fold === "1";
  if (wrap !== null) state.wrap = wrap === "1";
  if (lines !== null) state.lines = lines;
  if (height === "auto") state.height = "";
  else if (height === "px") state.height = block.style.getPropertyValue(VIEW_CODE_HEIGHT).trim();
  if (block.getAttribute(VIEW_VISUAL) === "card") state.visual = "card";
  return Object.keys(state).length ? state : null;
}

const HEIGHT = /^(\d{1,4}(?:\.\d{1,2})?)px$/;
const fitHeight = (value) => value === "" || value === "none" || (typeof value === "string" && HEIGHT.test(value) && Number(HEIGHT.exec(value)[1]) >= 40 && Number(HEIGHT.exec(value)[1]) <= 4000);

/** A code block's reading state as kept (a browser's store, which a hand may have edited), what fits of it ({ fold, wrap, lines, height, visual }); null for nothing. */
export function fitCodeView(state) {
  const fit = {};
  if (typeof state?.fold === "boolean") fit.fold = state.fold;
  if (typeof state?.wrap === "boolean") fit.wrap = state.wrap;
  if (state?.lines === "" || validFolded(state?.lines)) fit.lines = state.lines;
  if (fitHeight(state?.height)) fit.height = state.height;
  if (state?.visual === "card") fit.visual = "card";
  return Object.keys(fit).length ? fit : null;
}
