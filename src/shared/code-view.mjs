import { FOLDED_LINES, NOTITLE, NOWRAP, validFolded } from "./code-lines.mjs";

// A code block's reading state on the page that edits it (0.5.2, 03 §4: 阅读时的折叠、临时换行、代码区域高度…不触发保存):
// folded to its header, its long lines wrapped or scrolled, the lines whose structure is folded, its frame's height. The file's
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
/** Its frame's height is the reader's: "px" (the custom property below holds it) or "auto" (no height of its own: the kit's 40 lines). */
export const VIEW_HEIGHT = "data-ge-view-height";
/** The frame's height the reader dragged it to (on the block's style, beside its marker VIEW_HEIGHT="px"). */
export const VIEW_CODE_HEIGHT = "--ge-view-code-height";
/** Every attribute of a block's reading state (what a change of it is watched by). */
export const VIEW_ATTRIBUTES = [VIEW_FOLD, VIEW_WRAP, VIEW_LINES, VIEW_HEIGHT];

// A visual block's source shown (可视化块, 0.5.2: the kit's visual.js): a block shows what it draws alone until its </> opens its
// code above the drawing, and closes it again. The reader's on every page and never kept: not in the file, not in this browser
// (no attribute of VIEW_ATTRIBUTES, which page/view-state.mjs keeps), every opening of the page showing the drawing. On the page
// that edits it is the editor's attribute (never written, an export of the view takes every data-ge-* off); on any other page
// (a reading view, an export) the kit's own, which an export of the view takes off (the code component's runtime.attrs).
/** A visual block's source shown on the page that edits it: "source" (none: its drawing alone). */
export const VIEW_VISUAL = "data-ge-view-visual";
/** The same on a page that does not edit it: the kit's mark (present: its source shown). */
export const VISUAL_SOURCE = "data-doc-visual-source";

/** Whether a visual block shows its source now (either mark). */
export const visualSourceNow = (block) => block?.getAttribute?.(VIEW_VISUAL) === "source" || Boolean(block?.hasAttribute?.(VISUAL_SOURCE));

/**
 * Show a visual block's source (`on`) or its drawing alone: the editor's attribute where the page edits (`editing`), else the
 * kit's; the other one off either way. Returns whether anything changed.
 */
export function setVisualSource(block, on, { editing = false } = {}) {
  if (!block?.setAttribute) return false;
  const before = visualSourceNow(block) + "|" + block.getAttribute(VIEW_VISUAL) + "|" + block.hasAttribute(VISUAL_SOURCE);
  const mine = editing ? VIEW_VISUAL : VISUAL_SOURCE;
  const other = editing ? VISUAL_SOURCE : VIEW_VISUAL;
  block.removeAttribute(other);
  if (!on) block.removeAttribute(mine);
  else if (editing) block.setAttribute(VIEW_VISUAL, "source");
  else block.setAttribute(VISUAL_SOURCE, "");
  return before !== visualSourceNow(block) + "|" + block.getAttribute(VIEW_VISUAL) + "|" + block.hasAttribute(VISUAL_SOURCE);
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

/** A code block's frame height now: the reader's ("auto": none of its own), else its file's; "" for none. */
export function codeHeightNow(block, name = "--doc-code-height") {
  const view = block?.getAttribute?.(VIEW_HEIGHT);
  if (view === "auto") return "";
  if (view === "px") return block.style.getPropertyValue(VIEW_CODE_HEIGHT).trim();
  return fileCodeHeight(block, name);
}

/**
 * Set a code block's reading state, on the page alone: `fold` and `wrap` true or false, `lines` folded lines ("" none), `height` a
 * height ("120px"; "" none of its own); null takes the reader's off (the file's again). A value the same as its file's takes it off
 * too: a block of no reading state is as its file says. Returns whether anything changed.
 */
export function setCodeView(block, { fold, wrap, lines, height } = {}, name = "--doc-code-height") {
  if (!block?.setAttribute) return false;
  const before = block.getAttribute(VIEW_FOLD) + "|" + block.getAttribute(VIEW_WRAP) + "|" + block.getAttribute(VIEW_LINES) + "|" + block.getAttribute(VIEW_HEIGHT) + "|" + block.style.getPropertyValue(VIEW_CODE_HEIGHT);
  const put = (attribute, value) => (value === null ? block.removeAttribute(attribute) : block.getAttribute(attribute) !== value && block.setAttribute(attribute, value));
  if (fold !== undefined) put(VIEW_FOLD, fold === null || fold === block.classList.contains(FOLDED) ? null : fold ? "1" : "0");
  if (wrap !== undefined) put(VIEW_WRAP, wrap === null || wrap === !block.classList.contains(NOWRAP) ? null : wrap ? "1" : "0");
  if (lines !== undefined) put(VIEW_LINES, lines === null || lines === (block.getAttribute(FOLDED_LINES) ?? "") ? null : lines);
  if (height !== undefined) {
    const file = fileCodeHeight(block, name);
    const mine = height === null || height === file ? null : height;
    put(VIEW_HEIGHT, mine === null ? null : mine === "" ? "auto" : "px");
    if (mine) block.style.setProperty(VIEW_CODE_HEIGHT, mine);
    else block.style.removeProperty(VIEW_CODE_HEIGHT);
    if (block.getAttribute("style") === "") block.removeAttribute("style");
  }
  const after = block.getAttribute(VIEW_FOLD) + "|" + block.getAttribute(VIEW_WRAP) + "|" + block.getAttribute(VIEW_LINES) + "|" + block.getAttribute(VIEW_HEIGHT) + "|" + block.style.getPropertyValue(VIEW_CODE_HEIGHT);
  return before !== after;
}

/** What a code block's file says of each ({ fold, wrap, lines, height }: as setCodeView takes them), where its reading state starts. */
export function codeFileOf(block, name = "--doc-code-height") {
  return { fold: block.classList.contains(FOLDED), wrap: !block.classList.contains(NOWRAP), lines: block.getAttribute(FOLDED_LINES) ?? "", height: fileCodeHeight(block, name) };
}

/** A code block's reading state as kept ({ fold?, wrap?, lines?, height? }: only what it has of its own), or null for none. */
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
  return Object.keys(state).length ? state : null;
}

const HEIGHT = /^(\d{1,4}(?:\.\d{1,2})?)px$/;
const fitHeight = (value) => value === "" || (typeof value === "string" && HEIGHT.test(value) && Number(HEIGHT.exec(value)[1]) >= 40 && Number(HEIGHT.exec(value)[1]) <= 4000);

/** A code block's reading state as kept (a browser's store, which a hand may have edited), what fits of it ({ fold, wrap, lines, height }); null for nothing. */
export function fitCodeView(state) {
  const fit = {};
  if (typeof state?.fold === "boolean") fit.fold = state.fold;
  if (typeof state?.wrap === "boolean") fit.wrap = state.wrap;
  if (state?.lines === "" || validFolded(state?.lines)) fit.lines = state.lines;
  if (fitHeight(state?.height)) fit.height = state.height;
  return Object.keys(fit).length ? fit : null;
}
