import { FOLD_DOTS } from "../../../shared/code-folds.mjs";
import { LINE_START, NOTITLE, NOWRAP } from "../../../shared/code-lines.mjs";
import { UNIT, matchesSource, nestedBlocks, ownHTML } from "../../page/core.mjs";
import { atEdge, caretAt, caretRect, hostOf, hosts, pointRange, select } from "../../page/caret.mjs";
import { ICONS, createMenu, menuOpen } from "../../page/menu.mjs";
import { svg } from "../icons.mjs";
import { capsFor, texOnly } from "../registry.mjs";
import { addStyle, loadScript } from "../../page/ui.mjs";
import { convertCard } from "../../../shared/visual/cards.mjs";
import { FOLDED_LINES, LANGUAGE, LINE, VISUAL_LANGUAGE, cardShown, codeBaseline, codeLanguage, codePre, codeText, isCode, linesOf, openCode, setCode, syncGutter, titleRefused, visualLanguageOf } from "./index.mjs";
import { FOLDED_NOW, NOWRAP_NOW, VIEW_FOLD, VIEW_LINES, VIEW_VISUAL, VIEW_WRAP, codeFoldedNow, codeHeightNow, codeLinesNow, codeTitled, codeWrapsNow, setCodeView, setVisualLook, visualLookOf, wholeCodeHeight } from "../../../shared/code-view.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { preference } from "../../../shared/preferences.mjs";
import { allows, pageProfile } from "../../page/profile.mjs";

// 代码块 on the page. A code block keeps the lines the kit highlighted until the reader clicks into
// them (or the arrow keys reach it, or Enter in its title): its source text then goes into a `code`
// text block, the caret at the character pressed. While edited it is highlighted again as it is typed
// (not while an input method composes) and its line numbers follow; Enter breaks a line keeping its
// indentation, Tab indents two spaces, a paste keeps its lines. Its title is a text block of its own
// (plain text, one line; Enter goes into the code). The header's fold arrow and wrap button fold it and
// switch its wrapping, and the arrow beside a line that starts a structure folds that line, as the
// reader's reading state (0.5.2, 03 §4): no undo step, no commit, never in the file, kept in this
// browser (src/shared/code-view.mjs draws it over the file's classes and attributes, which stay as
// its author wrote them, where it starts; page/view-state.mjs keeps it). Its language label opens a
// menu of languages (自动识别 first: the language it looks like, the kit's guess), the one picked
// set as its data-language, one undo step, and the block drawn again in it. The kit's lines fold as
// the block's state says, and so do the open code's, a span a line, their numbers and arrows in the
// gutter (index.mjs syncGutter), the folds following the lines through typing. Its toolbar's "…" (the editor's, last in the
// kit's toolbar, on this page alone: 0.5.2's notes 6.4) opens a menu of 显示标题 (its title row shown or hidden,
// doc-code--notitle: one undo step, saved; hidden, its code always shows, unfolded, its lines' structures folding none) and
// 全部折叠 / 全部展开 (every code block of the page whose title row shows folded or opened: the reader's reading state, as
// its arrow's), and nothing else. A block whose title row is hidden, or that has none, folds neither way.
//
// Its two looks (可视化块, 0.5.2; one at a time since 0.5.4): a code block whose code the kit can draw (a visual block, or HTML:
// src/render/kit/visual.js) shows the card it draws, its header and code out of sight, or its code as any code block, and the
// button in its toolbar (the kit's) goes from one to the other in its place, the caret left where it is or, in code that goes out
// of sight, taken out of it. The reader's alone: no undo step, never saved; plain HTML shown as its card is kept in this browser as
// a fold is, a visual block's code shown is not (each load shows its card). "/" 可视化块 makes one (its type `visual`, index.mjs),
// its code shown, the caret in it, which says <div>…</div> while it is empty. The card is drawn from the code as it is when it is
// shown; what is typed is read a pause after (VISUAL_PAUSE; never while an input method composes: the button comes with the first
// code that draws something), undone or redone at once, and so is what a language picked and another's write bring; a block that
// holds the caret shows its code. The arrow keys select one showing its card as a whole block (as Notion's image), and go on past
// it from there; Enter on it selected opens its code, the caret at its start. Its "…" then says 下载为图片 alone (its picture as
// the block menu's makes it, ../../page/block-picture.mjs).

// How long typing in a code block rests before what it draws is read again.
const VISUAL_PAUSE = 200;
// The kit's button between a block's two looks (src/render/kit/visual.js): the editor's click here.
const SOURCE_BUTTON = ".doc-code-source";
// What the kit reads an AI answer's card kept as it was written by (```gallery-card), on a page that came without one: a page served
// with one has it of the kit's (visual-cards.js).
if (globalThis.document) globalThis.DocVisualCards ??= Object.freeze({ convertCard });

// A code block as it is edited (the kit draws the rest, styles/code.css): the page's styles.
const STYLE = `
  /* A code block being edited looks as the kit draws it: its line numbers in a column of their
     own (the same size and gaps as the kit's), its code colored, redrawn as it changes, its long
     lines wrapped unless it scrolls them (doc-code--nowrap). Folded, it hides its code as the
     kit's does. */
  /* Opened, its code and line numbers side by side; the room below the last line the code's own (a row
     of flex items leaves the scroller's bottom padding out of what it scrolls through: scrolled to its
     end, the last line stood against the edge). */
  /* Not while the block shows its card (its code out of sight: the kit's styles/visual.css), but while the kit measures the
     scrollbar the code would have (code-bar.js). */
  [data-ge-editing] :is(.doc-code:not(${FOLDED_NOW}, :has(> .doc-visual)) > pre, .doc-code-tools[data-doc-code-measured] ~ pre):has(> code[data-ge-kind="code"]) { display: flex; align-items: flex-start; padding-bottom: 0; }
  [data-ge-editing] :is(.doc-code:not(${FOLDED_NOW}, :has(> .doc-visual)) > pre, .doc-code-tools[data-doc-code-measured] ~ pre):has(> code[data-ge-kind="code"]) > * { margin-bottom: 18px; } /* a margin: the line numbers count the code's own height */
  [data-ge-editing] pre > code[data-ge-kind="code"], [data-ge-editing] pre > code[data-ge-kind="code"]:focus { --ge-text-tint: none; flex: 1 1 auto; display: block; min-width: 0; min-height: var(--doc-code-line-height, 20px); padding: 0 2px; white-space: pre-wrap; word-break: break-word; outline: none; }
  [data-ge-editing] ${NOWRAP_NOW} > pre > code[data-ge-kind="code"] { flex: 1 0 auto; min-width: auto; white-space: pre; word-break: normal; }
  .ge-code-gutter { flex: none; display: flex; flex-direction: column; color: var(--doc-code-line-number, #b4b1ab); font-size: var(--doc-code-number-size, 12px); line-height: var(--doc-code-line-height, 20px); font-variant-numeric: tabular-nums; user-select: none; pointer-events: none; }
  .ge-code-row { display: flex; flex: none; min-height: var(--doc-code-line-height, 20px); }
  /* Numbers left-aligned on the line the title's text starts on, as wide as the last one: the kit's numbers, their size, inset and gap, and the rows' height, read from its custom properties (styles/code.css). */
  .ge-code-number { box-sizing: content-box; min-width: calc(var(--ge-code-digits, 1) * 1ch); padding: 0 var(--doc-code-number-gap, 12px) 0 var(--doc-code-number-inset, 6px); text-align: left; }
  .ge-code-gutter--bare .ge-code-row { padding-right: 4px; }
  /* A line's arrow (its structure folds), as the kit's: left of its number, under the block's own
     fold arrow; rounded, light, shown while the pointer is over the block (a folded one always,
     turned); a short fill while pressed. */
  .ge-code-fold, .ge-code-slot { flex: none; width: 16px; height: 16px; margin: 2px 0; }
  .ge-code-fold { display: flex; align-items: center; justify-content: center; border-radius: 4px; color: var(--doc-code-line-fold, #c1c0bc); cursor: pointer; pointer-events: auto; visibility: hidden; }
  .ge-code-fold svg { width: 10px; height: 10px; fill: currentColor; transition: transform .2s ease-out; }
  .ge-code-fold:active { background: var(--doc-code-pressed, rgb(31 35 41 / 12%)); }
  .doc-code:hover .ge-code-fold, .ge-code-fold[data-folded] { visibility: visible; }
  .ge-code-fold[data-folded] svg { transform: rotate(-90deg); }
  /* The open code's lines a fold hides, and "…" after a folded one (a click on it unfolds it). */
  [data-ge-editing] code[data-ge-kind="code"] > .ge-code-line--hidden { display: none; }
  [data-ge-editing] code[data-ge-kind="code"] > .ge-code-line--folded::after { content: ""; display: inline-block; width: 24px; height: 16px; margin-left: 6px; vertical-align: -3px; border-radius: 4px; background: ${FOLD_DOTS} center / 12px 2px no-repeat, var(--doc-code-fold-more, rgb(55 53 47 / 8%)); cursor: pointer; }
  [data-ge-editing] pre[data-ge-code] { cursor: text; }
  /* A code block's title being edited: one line (its placeholder is the typing's). */
  [data-ge-editing] .doc-code-title[contenteditable="true"] { --ge-text-tint: none; outline: none; text-overflow: clip; cursor: text; }
  /* Its language opens the menu of languages: a button with a chevron, held while the menu is open;
     folded, plain text (its language is picked unfolded), and none over a card (visual.css). */
  [data-ge-editing] main .doc-code:is(${UNIT}):not(${FOLDED_NOW}, :has(> .doc-visual)) .doc-code-language { display: inline-flex; align-items: center; gap: 2px; padding: 0 4px 0 6px; border-radius: 4px; cursor: pointer; }
  [data-ge-editing] main .doc-code:is(${UNIT}):not(${FOLDED_NOW}) .doc-code-language::after { content: ""; width: 12px; height: 12px; background: currentColor; -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M3.25 4.75 6 7.5l2.75-2.75' fill='none' stroke='black' stroke-width='1.3' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / 12px no-repeat; mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M3.25 4.75 6 7.5l2.75-2.75' fill='none' stroke='black' stroke-width='1.3' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / 12px no-repeat; }
  [data-ge-editing] main .doc-code:is(${UNIT}):not(${FOLDED_NOW}) .doc-code-language:hover, [data-ge-editing] .doc-code[data-ge-menu] .doc-code-language { background: var(--doc-hover); }
  [data-ge-editing] .doc-code[data-ge-menu] > .doc-code-tools { opacity: 1; pointer-events: auto; }
  /* Its "…" (more): last in the kit's toolbar, as its copy and wrap buttons are (styles/code.css): no frame, a fill under the
     pointer and while its menu is open; folded, it stays (全部展开 is in its menu); while the page is being edited alone. */
  .doc-code-more { display: none; align-items: center; justify-content: center; width: 24px; height: 24px; margin: 0; padding: 0; border: 0; border-radius: 4px; color: var(--doc-code-chrome); background: transparent; cursor: pointer; }
  [data-ge-editing] .doc-code-more { display: flex; }
  .doc-code-more svg { display: block; width: 16px; height: 16px; fill: currentColor; stroke: none; }
  .doc-code-more:hover, .doc-code[data-ge-more] .doc-code-more { background: var(--doc-hover); }
  [data-ge-editing] .doc-code[data-ge-more] > .doc-code-tools { opacity: 1; pointer-events: auto; }
  /* 可视化块: its empty code says what it takes (no word of it), as an empty block's placeholder (editor.mjs). */
  [data-ge-editing] pre > code[data-ge-kind="code"][data-ge-visual-empty]::before { content: "<div>…</div>"; position: absolute; color: var(--doc-muted, #716e69); opacity: .7; pointer-events: none; }
`;

// The "…" of a code block's toolbar: three dots, in the box of the kit's buttons.
const MORE = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1.25"/><circle cx="8" cy="8" r="1.25"/><circle cx="12.5" cy="8" r="1.25"/></svg>';
// Its menu's icons: a frame with its title's line (显示标题), arrows in and out (全部折叠, 全部展开).
const MORE_ICONS = {
  title: svg('<rect x="3.25" y="3.75" width="13.5" height="12.5" rx="2.25"/><path d="M3.25 7.75h13.5M6.25 5.75h4"/>'),
  fold: svg('<path d="M6.5 3.75 10 7.25l3.5-3.5M6.5 16.25 10 12.75l3.5 3.5"/>'),
  unfold: svg('<path d="M6.5 7.25 10 3.75l3.5 3.5M6.5 12.75l3.5 3.5 3.5-3.5"/>'),
};

/** Whether a new code block shows its title row: the reader's default (设置's 代码块, 0.5.2's notes 6.3), on until one is set. */
const newTitleShown = () => preference("newCodeTitle") !== false;

// A code block's code opened for editing, or null.
const openHost = (block) => codePre(block)?.querySelector(':scope > code[data-ge-kind="code"]') ?? null;

// The kit's code script (/kit/code.js) on a page served without it (a report with no code block
// yet): loaded when the page makes its first, so that block's header (arrow, language, buttons) shows
// at once, and its colors: those of the text it came with (a code block pasted) as soon as the script
// is there (colored), those typed as they are typed.
let colored = null; // (code element) => its text highlighted (create)
let watchTitle = null; // (block) => its title row watched, and its "…" put in (create)
// A new code block (one pasted, cut and pasted back, made by "/") read for what it draws once the page holds it (create): newCode
// makes it apart from the page and the paste or the "/" puts it in after, the kit mounts none put in later, and its language set
// before it is placed changes nothing the language watcher sees, so without this a 可视化块 copied and pasted showed as an open
// code block until the page was opened again (the review of 052-visual-edit).
let placedVisual = null;
const loadKit = () => loadScript("/kit/code.js", () => globalThis.DocCode);

/**
 * A new code block: div.doc-code (the block) holding its title (a text block, empty: 代码块) and a
 * pre holding a code element (its text block) with this text; its language, when one was picked, and
 * the number its first line shows, when it is a copy of an excerpt numbered as in its file. `showTitle`:
 * its title row shown (else doc-code--notitle: a copy of a block whose row was hidden, a Markdown fence of no title;
 * by default the reader's default for a new one); `wrap`: false for its long lines scrolled (doc-code--nowrap: a copy's).
 */
export function newCode(doc, text = "", title = "", language = null, first = null, { showTitle = newTitleShown(), wrap = true } = {}) {
  const block = doc.createElement("div");
  block.className = "doc-code";
  // Framed like the code blocks of the file; its language is the one it looks like (自动识别) until
  // the reader picks one.
  for (const [name, value] of [["data-ge-new", ""], ["data-ge-type", "code"], ["data-ge-unit-kind", "code"], ["data-ge-frame", ""]]) block.setAttribute(name, value);
  if (language) block.setAttribute(LANGUAGE, language);
  if (first) block.setAttribute(LINE_START, String(first));
  if (!wrap) block.classList.add(NOWRAP);
  // Its title, where the page's profile has one (a Markdown page's too since 0.5.2: its fence's title="…"), its row hidden
  // where it is not to show (the kit draws it as a block of no title, code.css).
  const heading = allows("codeTitle") ? doc.createElement("div") : null;
  if (heading && !showTitle) block.classList.add(NOTITLE);
  if (heading) {
    heading.className = "doc-code-title";
    for (const [name, value] of [["contenteditable", "true"], ["data-ge-new", ""], ["data-ge-kind", "codeTitle"], ["data-ge-caps", capsFor("codeTitle")], ["data-ge-framed", ""], ["spellcheck", "false"]]) heading.setAttribute(name, value);
    heading.textContent = title;
  }
  const pre = doc.createElement("pre");
  const code = doc.createElement("code");
  for (const [name, value] of [["contenteditable", "true"], ["data-ge-new", ""], ["data-ge-kind", "code"], ["data-ge-caps", capsFor("code")], ["spellcheck", "false"]]) code.setAttribute(name, value);
  setCode(code, text);
  pre.append(code);
  block.append(...(heading ? [heading] : []), pre);
  // The header's arrow, language and buttons, as the kit draws them, and the colors of the text it
  // came with (a code block pasted): at once where the page has the kit's script, else once it came.
  if (globalThis.DocCode) {
    globalThis.DocCode.decorate(block);
    if (code.textContent.trim()) colored?.(code);
  } else if (doc === globalThis.document) loadKit().then((ok) => {
    if (!ok || !block.isConnected) return;
    globalThis.DocCode.decorate(block);
    if (code.textContent.trim()) colored?.(code);
    placedVisual?.(block);
  });
  syncGutter(code);
  watchTitle?.(block);
  placedVisual?.(block);
  return block;
}

/** A code block made again from the clipboard's description (its type's `build`, builders.mjs). */
export function build({ doc, block }) {
  return newCode(doc, block.text, block.title ?? "", block.language ?? null, block.lineStart ?? null, { showTitle: block.showTitle !== false, wrap: block.wrap !== false });
}

/**
 * A code block made of a block's text (its type's `create`), standing for that block: the caret goes into its code. Of the type
 * `visual` (可视化块, "/" and 在下方新建 alone: an empty block it stands for), a code block of the language gallery, its code shown,
 * and of no title row whatever the reader's default (its card has none; a Markdown page writes a bare ```gallery, as an Agent
 * does, and reads one back as such a block).
 */
export const make = ({ type, doc, text, put, stand }) => {
  const visual = type === "visual";
  const block = newCode(doc, text, "", visual ? VISUAL_LANGUAGE : null, null, visual ? { showTitle: false } : undefined);
  if (visual) block.setAttribute(VIEW_VISUAL, "source");
  return put(stand(block)).querySelector(":scope > pre > code");
};

/** Whether a text block is a code block's title. */
export const isCodeTitle = (host) => host?.getAttribute("data-ge-kind") === "codeTitle";

/**
 * Editing code blocks, with what the editor gives it: the edit map, the last
 * recorded content of each block, recordText (one step of typing), whether an input method is
 * composing, caretAtOffset (the caret after a number of characters of a block), look(element,
 * { classes, sizes, attributes }, select) (the editor's undoable change), say (the status line),
 * closeTools() (what a press closes that opens over the page: the format bar, the "/" menu, the formula box) and blocks() (the
 * block tools, blocks.mjs: a 可视化块 selected by the arrow keys, its picture downloaded).
 */
// What the kit draws of a code block that a page's profile without its features has no use for (page/profile.mjs; a
// Markdown document's has all three since 0.5.2): the fold arrow and the structures' arrows, the wrap switch, and the title (the field stays out of
// reach: it takes no caret hidden). Hidden by display: none !important, as a folded heading's blocks are (page/fold/):
// none of them shows, whatever display the kit's states (hover, focus, a fold) give them.
const PROFILED = {
  codeFold: ".doc-code > .doc-code-fold, .doc-code .doc-code-line-fold, .doc-code .ge-code-fold",
  codeWrap: ".doc-code .doc-code-wrap",
  codeTitle: ".doc-code > .doc-code-title",
};

export function create({ map, lastKnown, recordText, isComposing, caretAtOffset, look, say, closeTools, blocks = () => null }) {
  addStyle(STYLE);
  const hidden = Object.entries(PROFILED).filter(([feature]) => !allows(feature)).map(([, selector]) => selector);
  if (hidden.length > 0) addStyle(`:is(${hidden.join(", ")}) { display: none !important; }`);
  // A new code block's text highlighted once the kit's script has come (newCode): no step of its own,
  // its last known content the highlighted one.
  colored = (code) => {
    highlight(code);
    lastKnown.set(code, ownHTML(code));
  };
  // A code block keeps the lines the kit highlighted until the reader clicks into it (openAt);
  // its baseline is its source text. The code block is its unit, the pre, which holds no text block
  // meanwhile: one written with no code element has the pre for its element, and what the kit drew
  // there is not its text. Returns that baseline (none of one locked), as the display formula's does,
  // for the caller to keep: a page taken up beside this one (page/autosave.mjs recover) has a map and
  // baselines of its own.
  // `unit`: its unit's element where the caller has found it (enter(), by core.mjs unitsOnPage), else searched.
  function prepare(block, unit = document.querySelector(`[data-ge-unit="${block.unit}"]`)) {
    const pre = codePre(unit);
    if (!pre) return undefined;
    if (!matchesSource(pre, block.inner)) {
      pre.setAttribute("data-ge-lock", "script");
      return undefined;
    }
    pre.setAttribute("data-ge-code", String(block.id));
    pre.removeAttribute("data-ge-block");
    watchTitle(unit);
    return codeBaseline(block.inner);
  }

  // Open a code block for editing, with the caret where the reader pressed (or at its start).
  function openAt(pre, point = null) {
    const id = Number(pre.getAttribute("data-ge-code"));
    const block = map.blocks.find((entry) => entry.id === id);
    let offset = 0;
    const at = point && pointRange(point.x, point.y);
    if (at && pre.contains(at.startContainer)) {
      const probe = document.createRange();
      probe.selectNodeContents(pre);
      probe.setEnd(at.startContainer, at.startOffset);
      offset = probe.toString().length;
    }
    const host = openCode(pre, id, block.inner);
    host.focus({ preventScroll: true });
    const caret = document.createRange();
    caret.setStart(host.firstChild, Math.min(offset, host.firstChild.length - 1));
    select(caret);
    highlight(host);
    lastKnown.set(host, host.innerHTML);
    return host;
  }

  // The characters from a block's start to the caret, or null when the caret is elsewhere.
  function caretOffset(host) {
    const selection = getSelection();
    if (!selection.rangeCount || !host.contains(selection.anchorNode)) return null;
    const head = document.createRange();
    head.setStart(host, 0);
    head.setEnd(selection.anchorNode, selection.anchorOffset);
    return head.toString().length;
  }

  // A code block's colors while it is edited: the kit's highlighter (DocCode, when the report
  // has code blocks) draws its code again in its language (自动识别: the one it looks like now, shown
  // in its header), a span a line (LINE), the caret kept at the same character; its folds carried
  // over (carriedFolds) and marked on its lines. The line numbers follow either way.
  const drawnIn = new WeakMap(); // block -> the language it was last drawn in
  function highlight(host) {
    const pre = host.closest("pre");
    const block = host.closest(".doc-code");
    const kit = globalThis.DocCode;
    if (pre && block && kit && !isComposing()) {
      const text = codeText(host);
      const caret = caretOffset(host);
      const scratch = document.createElement("pre");
      const language = kit.languageOf(block, text);
      try {
        kit.drawLines(scratch, text, language);
        const lines = [...scratch.querySelectorAll(".doc-code-content")].map((content, index) => {
          const line = document.createElement("span");
          line.className = LINE;
          if (index > 0) line.append(document.createTextNode("\n"));
          line.append(...content.childNodes);
          return line;
        });
        const regions = foldsOf(block, text, language);
        markFolds(lines, regions, carriedFolds(host, block, text, regions, caret));
        host.replaceChildren(...lines, document.createTextNode("\n"));
        if (caret !== null) caretAtOffset(host, caret);
        drawnIn.set(block, language);
      } catch {}
      kit.decorate(block);
    }
    syncGutter(host);
    if (block) host.toggleAttribute("data-ge-visual-empty", visualLanguageOf(block) && codeText(host) === "");
  }

  // The lines folded before a change, where they are now: a folded line's span keeps its place
  // through what the browser typed in the code, so the line it starts now is the one folded (code just
  // opened or made, with no spans yet, takes the block's data-folded-lines). Kept while the line
  // still starts a structure, and not when a line was made or joined with the caret inside its
  // structure (Enter or Backspace there opens it).
  function carriedFolds(host, block, text, regions, caret) {
    const kit = globalThis.DocCode;
    const lines = linesOf(host);
    let folded;
    if (lines.length === 0) folded = kit.folds.foldedLines(codeLinesNow(block));
    else {
      folded = new Set();
      let at = 0;
      for (const node of host.childNodes) {
        const own = node.textContent;
        if (node.nodeType === 1 && node.classList.contains(`${LINE}--folded`)) folded.add(at + Number(own.startsWith("\n")));
        at += own.split("\n").length - 1;
      }
    }
    const remade = lines.length > 0 && lines.length !== text.split("\n").length;
    return new Set([...folded].filter((line) => {
      const region = regions.get(line);
      return region && !(remade && caret !== null && caret >= region.from && caret <= region.to);
    }));
  }

  // The structures of a block's code that fold (the kit's): none where its title row is hidden or it has none.
  const foldsOf = (block, text, language) => (codeTitled(block) ? globalThis.DocCode.folds.regions(text, language) : new Map());

  // Lines marked as their structure folds: those starting one, those folded, those a fold hides.
  function markFolds(lines, regions, folded) {
    const hidden = globalThis.DocCode.folds.hiddenLines(regions, folded);
    lines.forEach((line, index) => {
      line.classList.toggle(`${LINE}--foldable`, regions.has(index));
      line.classList.toggle(`${LINE}--folded`, folded.has(index));
      line.classList.toggle(`${LINE}--hidden`, hidden.has(index));
    });
  }

  // A code block drawn again in the language it has now (picked, undone, or 自动识别 after its
  // title changed): its open code by the editor, else its lines by the kit.
  function redraw(block) {
    const kit = globalThis.DocCode;
    if (!kit || !block.isConnected) return;
    const host = openHost(block);
    if (host) return highlight(host);
    const language = kit.languageOf(block);
    if (drawnIn.get(block) !== language) {
      kit.draw(block);
      drawnIn.set(block, language);
    }
    kit.decorate(block);
  }

  // Its folded lines changed (an arrow, undo, redo): its lines folded as they say, the kit's or (its
  // code open) the editor's; nothing when they already are (the open code's own lines wrote them).
  // The caret leaves the lines folded away, to the end of the line folding them.
  function refold(block) {
    const kit = globalThis.DocCode;
    if (!kit || !block.isConnected) return;
    const host = openHost(block);
    if (!host) return kit.fold(block);
    const lines = linesOf(host);
    if (lines.length === 0) return;
    const wanted = kit.folds.foldedLines(codeLinesNow(block));
    const now = lines.flatMap((line, index) => line.classList.contains(`${LINE}--folded`) ? [index] : []);
    if (now.length === wanted.size && now.every((line) => wanted.has(line))) return;
    const text = codeText(host);
    const regions = foldsOf(block, text, kit.languageOf(block, text));
    markFolds(lines, regions, new Set([...wanted].filter((line) => regions.has(line))));
    const selection = getSelection();
    const inside = selection.rangeCount ? lines.find((line) => line.classList.contains(`${LINE}--hidden`) && line.contains(selection.anchorNode)) : null;
    if (inside) {
      let shown = lines.indexOf(inside);
      while (shown > 0 && lines[shown].classList.contains(`${LINE}--hidden`)) shown--;
      caretAtOffset(host, lines.slice(0, shown + 1).reduce((sum, line) => sum + line.textContent.length, 0));
    }
    lastKnown.set(host, host.innerHTML);
    syncGutter(host);
  }

  // Its title row hidden or shown again (显示标题, undo, redo): its lines' structures fold again, or none do (refolded: its
  // open code's lines marked anew, the kit's lines folded as it says now), its header as it is now.
  function retitled(block) {
    const kit = globalThis.DocCode;
    if (!kit || !block.isConnected) return;
    const host = openHost(block);
    if (host) highlight(host);
    else kit.fold(block);
    kit.decorate(block);
  }

  // A block's own classes watched (its title row: retitled), each block once it is the page's to edit (prepared, made, arrived,
  // its "…" put in): not every class of the page, which changes as the reader works.
  const titleRows = new MutationObserver((records) => {
    for (const { target, oldValue } of records) {
      if ((oldValue ?? "").split(/\s+/).includes(NOTITLE) !== target.classList.contains(NOTITLE)) retitled(target);
    }
  });
  const watched = new WeakSet();
  watchTitle = (block) => {
    if (!block) return;
    putMore(block);
    if (watched.has(block)) return;
    watched.add(block);
    titleRows.observe(block, { attributes: true, attributeOldValue: true, attributeFilter: ["class"] });
  };

  // ---------- its "…" ----------
  // The kit's toolbar (language, copy, wrap) gets the editor's "…" last, once a block is the page's to edit (prepared, made,
  // arrived, or the pointer over it: a long page prepares its blocks as they near). Its menu (below it, at its right edge):
  // 显示标题, checked while its title row shows; 全部折叠, or 全部展开 once every code block whose title row shows is folded; and of
  // a block showing its card 下载为图片 alone.
  function putMore(block) {
    const bar = block.querySelector(":scope > .doc-code-tools > .doc-code-toolbar");
    if (!bar || bar.querySelector(":scope > .doc-code-more") || !block.closest("main") || !block.matches(UNIT)) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "doc-code-more";
    button.setAttribute("aria-label", t("代码块的更多操作"));
    button.setAttribute("aria-haspopup", "menu");
    button.innerHTML = MORE;
    bar.append(button);
  }
  document.addEventListener("pointerover", (event) => {
    const block = event.target?.closest?.(".doc-code");
    if (block && !block.querySelector(":scope > .doc-code-tools > .doc-code-toolbar > .doc-code-more")) watchTitle(block);
  });
  // The page's code blocks whose title row shows (those 全部折叠 folds); none that shows its card (it shows whatever its code's folding).
  const titledBlocks = () => [...document.querySelectorAll("main .doc-code")].filter((block) => block.matches(UNIT) && codeTitled(block) && !cardShown(block));
  const moreMenu = createMenu();
  let moreFrom = null; // the "…" a press closed its menu from: its click does not open it again
  function openMore(block, button) {
    const card = cardShown(block);
    let rows;
    if (card) rows = [{ label: t("下载为图片"), icon: ICONS.download, disabled: !blocks()?.picture, run: () => blocks().picture(block) }];
    else {
      const titled = codeTitled(block);
      const titledOnes = titledBlocks();
      const open = titledOnes.some((each) => !codeFoldedNow(each));
      const folds = open || titledOnes.length === 0;
      rows = [
        { label: t("显示标题"), icon: MORE_ICONS.title, checked: titled, disabled: !block.querySelector(":scope > .doc-code-title"), run: () => showTitle(block, !titled) },
        { label: folds ? t("全部折叠") : t("全部展开"), icon: folds ? MORE_ICONS.fold : MORE_ICONS.unfold, disabled: titledOnes.length === 0, run: () => foldAll(open) },
      ];
    }
    block.setAttribute("data-ge-more", "");
    moreMenu.open(rows, button.getBoundingClientRect(), { label: card ? t("可视化块") : t("代码块"), align: "end", onClose: () => block.removeAttribute("data-ge-more") });
  }
  // 显示标题: its title row shown or hidden, one undo step (doc-code--notitle, saved); hidden, its code shows (folded no more, the
  // reader's; the caret, its language menu off what folds away).
  function showTitle(block, on) {
    if (!block.isConnected) return;
    if (!on && block.querySelector(":scope > .doc-code-title")?.contains(document.activeElement)) document.activeElement.blur();
    if (!on && codeFoldedNow(block)) setCodeView(block, { fold: false });
    if (!look(block, { classes: { [NOTITLE]: !on } }, block)) return;
    say(t("{0} · Ctrl+Z 撤销", on ? t("已显示代码块标题") : t("已隐藏代码块标题")));
  }
  // 全部折叠 / 全部展开: every code block of the page whose title row shows, the reader's reading state (no undo step, never
  // saved: code-view.mjs, kept by page/view-state.mjs); one of no title row shown as it is.
  function foldAll(fold) {
    const blocks = titledBlocks();
    let changed = 0;
    for (const block of blocks) {
      if (fold && block.contains(document.activeElement)) document.activeElement.blur();
      if (fold && block.hasAttribute("data-ge-menu")) menu.close();
      if (setCodeView(block, { fold })) changed++;
      globalThis.DocCode?.decorate?.(block);
    }
    say(fold ? t("已折叠 {0} 个代码块", changed) : t("已展开 {0} 个代码块", changed));
  }

  // ---------- its two looks ----------
  // The text the kit draws a block's card from: its open code's (its pre holds the line numbers too), else what the kit reads.
  const drawnFrom = (block) => (openHost(block) ? codeText(openHost(block)) : undefined);

  // Its card ("card") or its code ("source"), where it stands (the kit's DocCode.look): the caret out of code that goes out of
  // sight, and out of code that comes into it with no focus in it (an undo left the selection there while its card showed); its
  // language menu closed. No undo step, nothing saved.
  function showLook(block, look) {
    if (!block?.isConnected) return;
    if (look === "card" || !inCode(block)) leaveCode(block);
    if (look === "card" && block.hasAttribute("data-ge-menu")) menu.close();
    globalThis.DocCode?.look?.(block, look, drawnFrom(block));
  }
  // Its code shown, the caret at its start (Enter on its card selected).
  function openSource(block) {
    showLook(block, "source");
    codeAtStart(block);
  }

  // The caret out of a block (its card shown): its focus and the selection in it both go, or the next redraw of its code
  // (highlight's caretAtOffset) puts the caret back, focusin showing its code again.
  function leaveCode(block) {
    if (inCode(block)) document.activeElement.blur(); // (its switch, pressed from the keyboard, keeps the focus)
    const selection = document.getSelection();
    if (selection?.rangeCount && block.contains(selection.anchorNode)) selection.removeAllRanges();
  }

  // Unfolded (the reader's, never saved) where the reader goes into its code: the switch to its code leaves it as folded as it was.
  function unfold(block) {
    if (!codeFoldedNow(block)) return;
    setCodeView(block, { fold: false });
    globalThis.DocCode?.decorate?.(block);
  }

  // A code block's code with the caret at its start: unfolded first, opened where it is not yet.
  function codeAtStart(block) {
    unfold(block);
    const pre = codePre(block);
    const host = openHost(block) ?? (pre?.hasAttribute("data-ge-code") ? openAt(pre) : null);
    if (!host) return null;
    host.focus({ preventScroll: true });
    const caret = document.createRange();
    caret.setStart(host.firstChild ?? host, 0);
    select(caret);
    return host;
  }

  // A code block read again for what it draws, as its code says now (the kit's DocCode.visual): its card drawn anew, or the button
  // to it put in or taken off; `later`: once typing rests (VISUAL_PAUSE), never while an input method composes. Code that holds the
  // caret stays shown, whatever it has come to draw (a language undone, its first `<` typed again).
  const visualTimers = new Map(); // block -> its timer
  function drawVisual(block, { later = false } = {}) {
    clearTimeout(visualTimers.get(block));
    visualTimers.delete(block);
    if (later) {
      visualTimers.set(block, setTimeout(() => {
        visualTimers.delete(block);
        drawVisual(block, { later: isComposing() });
      }, VISUAL_PAUSE));
      return;
    }
    const kit = globalThis.DocCode;
    if (!block?.isConnected || typeof kit?.visual !== "function") return;
    if (inCode(block) && visualLookOf(block) !== "source") setVisualLook(block, visualLanguageOf(block) ? "source" : null, { editing: true });
    kit.visual(block, drawnFrom(block));
  }

  // A new one (newCode: pasted, made by "/") read once the page holds it: the paste and the "/" put it in within the same task
  // (else at the next frame).
  placedVisual = (block) => queueMicrotask(() => {
    if (block.isConnected) drawVisual(block);
    else requestAnimationFrame(() => drawVisual(block));
  });

  // Whether the focus is in a code block's code or its title row (the reader's typing there).
  const inCode = (block) => Boolean(document.activeElement?.closest?.(".doc-code > pre, .doc-code > .doc-code-title")?.parentElement === block);

  // ---------- the keys around a block showing its card ----------
  // The arrow keys stop on it as on a picture (Notion's): from text before or after it, an arrow that leaves that block for it
  // selects it whole (its code, hidden, never takes the caret); from it selected alone, an arrow goes on to the place beyond it
  // (caret.mjs's: the text before at its end or the text after at its start, a code block opened, another card selected);
  // Enter opens its code, the caret at its start. Held before the editor's keys (its keydown listener, registered after
  // the page objects are made), which never see these.
  const FOLLOWING = 4; // Node.DOCUMENT_POSITION_FOLLOWING
  const reachable = (node) => node.getClientRects().length > 0 && !node.closest("[inert]") && node.checkVisibility?.() !== false;
  // Where the arrow keys stop, in document order (caret.mjs places's: the text blocks, a formula block's none, and the code
  // blocks a press opens), and the blocks showing their card.
  function stops() {
    const scope = document.querySelector("dialog[open]") ?? document;
    const cards = [...scope.querySelectorAll("main .doc-code")].filter((block) => block.matches(UNIT) && cardShown(block) && reachable(block));
    const outside = (node) => !cards.some((block) => block.contains(node)); // its code and title: none of the keys' (hidden by the kit's styles too)
    const codes = [...scope.querySelectorAll("main pre[data-ge-code]")].filter((pre) => reachable(pre) && outside(pre));
    return [...hosts().filter((node) => !texOnly(node) && outside(node)), ...codes, ...cards].sort((a, b) => (a.compareDocumentPosition(b) & FOLLOWING ? -1 : 1));
  }
  // The stop beyond `from` (forward: after it, else before it), none inside it.
  function beyond(from, forward, list = stops()) {
    const outside = (node) => !from.contains(node) && !node.contains(from);
    return forward ? list.find((node) => outside(node) && from.compareDocumentPosition(node) & FOLLOWING) ?? null
      : list.findLast((node) => outside(node) && node.compareDocumentPosition(from) & FOLLOWING) ?? null;
  }
  // Whether the caret stands on a text block's first line (up) or last (down): none of the block's own words beyond its line
  // (nor, in code, a line break), so that the editor's ↑/↓ would take it out of the block.
  function onEdgeLine(host, down) {
    const selection = getSelection();
    if (!selection.rangeCount || !selection.isCollapsed) return false;
    const at = selection.getRangeAt(0);
    if (isCode(host)) {
      const side = document.createRange();
      side.selectNodeContents(host);
      if (down) side.setStart(at.startContainer, at.startOffset);
      else side.setEnd(at.startContainer, at.startOffset);
      if (side.toString().replace(/\n$/, "").includes("\n")) return false;
    }
    const caret = caretRect(at, true);
    if (!caret || (caret.top === 0 && caret.bottom === 0)) return true;
    const held = nestedBlocks(host);
    const range = document.createRange();
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.data.trim() || held.some((block) => block.contains(node))) continue;
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.height >= 4 && (down ? rect.top >= caret.bottom - 1 : rect.bottom <= caret.top + 1)) return false;
      }
    }
    return true;
  }
  // A block showing its card selected by the keys: the block tools' selection (its fill, its handle), the status line saying what Enter does.
  function selectCard(block) {
    const tools = blocks();
    if (!tools) return false;
    tools.select(block, { quiet: true });
    block.scrollIntoView({ block: "nearest", inline: "nearest" });
    say(t("已选中{0} · Enter 编辑源码 · Delete 删除 · Esc 取消", t("可视化块")));
    return true;
  }
  // The caret, or a selection, at a stop the keys reach from a card: a text block's start (forward) or end, a code block
  // opened (at its start, or its end coming back), another card selected.
  function reach(stop, forward) {
    if (stop.matches(".doc-code")) return selectCard(stop);
    if (stop.localName === "pre") {
      const host = openAt(stop);
      if (!forward) caretAtOffset(host, codeText(host).length);
      return true;
    }
    stop.scrollIntoView({ block: "nearest", inline: "nearest" });
    caretAt(stop, forward ? "start" : "end");
    return true;
  }
  const ARROWS = { ArrowUp: false, ArrowLeft: false, ArrowDown: true, ArrowRight: true };
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!document.documentElement.hasAttribute("data-ge-editing") || menuOpen()) return; // a menu's keys are its own (the "/" menu's ↑/↓)
    if (event.target?.closest?.("input, textarea, select, .ge-pop, .ge-popup-layer")) return; // and a field's
    const forward = ARROWS[event.key];
    const tools = blocks();
    const picked = tools?.picked ?? [];
    const stop = () => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    // One selected alone: Enter opens its code; an arrow goes on past it.
    if (picked.length === 1 && cardShown(picked[0]) && !event.shiftKey) {
      const [block] = picked;
      if (event.key === "Enter") {
        stop();
        tools.clear();
        openSource(block);
      } else if (forward !== undefined) {
        stop();
        const next = beyond(block, forward);
        if (!next) return;
        tools.clear();
        reach(next, forward);
      }
      return;
    }
    // The caret in text leaving its block for one showing its card: that one selected.
    if (forward === undefined || event.shiftKey || picked.length > 0) return;
    const host = hostOf(event);
    if (!host?.closest("main") || !getSelection().isCollapsed) return;
    const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
    if (vertical ? !onEdgeLine(host, forward) : !atEdge(host, forward)) return;
    // From a table's cell, ↑/↓ go along its column (caret.mjs vertical): out of the table only from its first or last row.
    const cell = vertical ? host.closest("td, th") : null;
    const table = cell?.closest("table");
    if (cell && table && cell.parentElement !== table.rows[forward ? table.rows.length - 1 : 0]) return;
    const next = beyond(cell && table ? table : host, forward);
    if (!next?.matches(".doc-code")) return;
    stop();
    selectCard(next);
  }, true);
  // The focus come into the code of a block showing its card (undo putting the caret back in it, a search's match): its code
  // shown, never typed in unseen, unfolded where it was folded (its title's alone shows folded too).
  // (A link in its card taking the focus is the card's.)
  document.addEventListener("focusin", (event) => {
    const into = event.target?.closest?.("main .doc-code > pre, main .doc-code > .doc-code-title");
    const block = into?.parentElement;
    if (!block || !cardShown(block) || !block.matches(UNIT)) return;
    showLook(block, "source");
    if (into.localName === "pre") unfold(block);
  });

  // ---------- a title a Markdown fence can hold ----------
  // On a Markdown page its title is the inside of its fence's title="…" (src/shared/code-fence.mjs): no backtick (a fence of
  // backticks cannot hold one), and never both kinds of quote (no escape reads back in every tool). Typing either is refused
  // there, and the status line says why.
  // A paste there is the clipboard's (clipboard/index.mjs: its plain field's words, the same refusal).
  document.addEventListener("beforeinput", (event) => {
    if (!/^insert(Text|ReplacementText)$/.test(event.inputType) || event.isComposing) return;
    const host = hostOf(event);
    if (!isCodeTitle(host) || pageProfile()?.name !== "markdown") return;
    const typed = event.data ?? event.dataTransfer?.getData?.("text/plain") ?? "";
    const refused = /["'`]/.test(typed) ? titleRefused(host.textContent + typed) : null;
    if (!refused) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    say(refused);
  }, true);

  // Its language set or removed (the menu, undo, redo), or its title typed in: drawn again; its
  // folded lines (the file's, the reader's): folded again; folded or wrapped (the reader's, by the
  // editor or the kit): its header says so.
  new MutationObserver((records) => {
    const changed = new Map();
    for (const { target, attributeName } of records) if (target.matches?.(".doc-code")) changed.set(target, (changed.get(target) ?? new Set()).add(attributeName));
    for (const [block, names] of changed) {
      if (names.has(LANGUAGE)) {
        // Its look its own again, but for one holding the caret (a language undone with it in its code: drawVisual).
        setVisualLook(block, null, { editing: true });
        redraw(block);
        drawVisual(block);
      }
      else if (names.has(FOLDED_LINES) || names.has(VIEW_LINES)) refold(block);
      if (names.has(VIEW_FOLD) || names.has(VIEW_WRAP)) globalThis.DocCode?.decorate?.(block);
    }
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: [LANGUAGE, FOLDED_LINES, VIEW_LINES, VIEW_FOLD, VIEW_WRAP] });
  document.addEventListener("input", (event) => {
    const block = isCodeTitle(event.target) ? event.target.closest(".doc-code") : null;
    if (block && !codeLanguage(block) && !isComposing()) redraw(block);
  });
  document.addEventListener("compositionend", (event) => {
    const block = isCodeTitle(event.target) ? event.target.closest(".doc-code") : null;
    if (block && !codeLanguage(block)) redraw(block);
  });

  // Type into a code block: its text, a line break with the indentation of the line it breaks.
  function type(host, text) {
    const selection = getSelection();
    if (!selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (text === "\n") {
      const head = document.createRange();
      head.setStart(host, 0);
      head.setEnd(range.startContainer, range.startOffset);
      text += /[^\n]*$/.exec(head.toString())[0].match(/^[ \t]*/)[0];
    }
    range.deleteContents();
    // At the very end, a line break needs one after it for the browser to show the new line.
    const tail = document.createRange();
    tail.setStart(range.endContainer, range.endOffset);
    tail.setEnd(host, host.childNodes.length);
    const node = document.createTextNode(text.endsWith("\n") && tail.toString() === "" ? `${text}\n` : text);
    range.insertNode(node);
    range.setStart(node, text.length);
    range.collapse(true);
    select(range);
    highlight(host);
    recordText(host);
    visualTyped(host);
  }

  // A block's code typed in: what it draws read again once typing rests.
  function visualTyped(host) {
    const block = host.closest(".doc-code");
    if (block) drawVisual(block, { later: true });
  }

  // A code block's code, opened for editing or not; null when it cannot be read (left to a script).
  // What copying a code block takes (its `clipboard.describe`).
  function textOf(unit) {
    const pre = codePre(unit) ?? unit;
    const host = pre.querySelector(':scope > code[data-ge-kind="code"]');
    if (host) return codeText(host);
    const block = pre.hasAttribute("data-ge-code") ? map.blocks.find((entry) => entry.id === Number(pre.getAttribute("data-ge-code"))) : null;
    if (!block) return null;
    const template = document.createElement("template");
    template.innerHTML = block.inner;
    return template.content.textContent;
  }

  // A click on a code block's fold arrow, wrap button or language (the kit's, in its header) while
  // the page is edited: the arrow folds it or opens it, the button wraps its long lines or scrolls
  // them, the reader's reading state (no undo step, never saved: code-view.mjs), the kit's own click
  // not running; the language opens the menu of languages. Returns whether it was one.
  function headerClick(event) {
    if (lineFoldClick(event)) return true;
    const button = event.target?.closest?.(`.doc-code-fold, .doc-code-wrap, .doc-code-language, .doc-code-more, ${SOURCE_BUTTON}`);
    const block = button?.closest(".doc-code");
    if (!block || !block.closest("main") || !block.matches(UNIT)) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    // Its other look (the reader's, never saved), not the kit's own click.
    if (button.matches(SOURCE_BUTTON)) {
      showLook(block, cardShown(block) ? "source" : "card");
      return true;
    }
    if (button.matches(".doc-code-more")) {
      if (moreFrom !== button) openMore(block, button);
      moreFrom = null;
      return true;
    }
    if (button.matches(".doc-code-language")) {
      // Folded, its language is not picked: only unfolded.
      if (closedFrom !== button && !codeFoldedNow(block)) openLanguages(block, button);
      closedFrom = null;
      return true;
    }
    const folds = button.matches(".doc-code-fold");
    if (!allows(folds ? "codeFold" : "codeWrap")) return true; // none on a page whose profile has neither (profile.mjs hides them)
    if (folds && !codeTitled(block)) return true; // no title row shown: its code always shows (code.css hides its arrow)
    if (folds) {
      const on = !codeFoldedNow(block);
      // The caret leaves code that folds away, and so does its language menu.
      if (on && block.contains(document.activeElement)) document.activeElement.blur();
      if (on && block.hasAttribute("data-ge-menu")) menu.close();
      if (setCodeView(block, { fold: on })) say(on ? t("已折叠代码块") : t("已展开代码块"));
    } else {
      const wraps = !codeWrapsNow(block);
      if (setCodeView(block, { wrap: wraps })) say(wraps ? t("代码已自动换行") : t("代码已取消自动换行"));
    }
    globalThis.DocCode?.decorate?.(block);
    return true;
  }

  // ---------- folding a line's structure ----------
  // The control a press or click is on, with its block and line: a line's arrow (the kit's in its
  // lines, the editor's in the open code's gutter) or the "…" after a folded line (the kit's, or the
  // one the open code's folded line shows after its text). Null for anything else.
  function lineFoldAt(event) {
    const target = event.target;
    const kit = target?.closest?.(".doc-code-line-fold, .doc-code-line-more");
    const gutter = !kit && target?.closest?.(".ge-code-fold");
    const more = !kit && !gutter && target?.matches?.(`.${LINE}--folded`) && pastText(target, event.clientX) ? target : null;
    const control = kit || gutter || more;
    const block = control?.closest(".doc-code");
    if (!block || !block.closest("main") || !block.matches(UNIT)) return null;
    const row = kit?.closest(".doc-code-line");
    const line = row ? [...row.parentElement.children].indexOf(row) : gutter ? Number(gutter.getAttribute("data-line")) : linesOf(more.parentElement).indexOf(more);
    return { block, line, unfold: Boolean(more) || control.matches(".doc-code-line-more") };
  }
  // Whether a point is past a line's text (on the "…" its ::after draws).
  function pastText(line, x) {
    const range = document.createRange();
    range.selectNodeContents(line);
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
    return rects.length > 0 && x >= rects[rects.length - 1].right - 1;
  }
  // A press on one moves no caret and opens no code; its click folds or unfolds the line, the reader's (never saved).
  document.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !lineFoldAt(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  function lineFoldClick(event) {
    const at = allows("codeFold") ? lineFoldAt(event) : null;
    const kit = globalThis.DocCode;
    if (!at || !kit || !codeTitled(at.block)) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    const folded = kit.folds.foldedLines(codeLinesNow(at.block));
    const fold = !folded.has(at.line) && !at.unfold;
    if (fold) folded.add(at.line);
    else folded.delete(at.line);
    if (setCodeView(at.block, { lines: kit.folds.foldedValue(folded) ?? "" })) say(t("{0}第 {1} 行的代码结构", fold ? t("已折叠") : t("已展开"), at.line + 1));
    return true;
  }

  // ---------- its language ----------
  // The language label opens a menu below it: a search field, 自动识别
  // (the language the block looks like, shown beside it), then the kit's languages; the current one
  // checked. What is picked is the block's data-language (自动识别 removes it): one undo step, saved.
  const menu = createMenu();
  let closedFrom = null; // the label a press closed the menu from: its click does not open it again
  function openLanguages(block, label) {
    const kit = globalThis.DocCode;
    if (!kit) return;
    const own = codeLanguage(block);
    const detected = kit.languageName(kit.autoLanguage(block));
    const rows = (query) => {
      const typed = query.trim().toLowerCase();
      const found = (words) => !typed || words.toLowerCase().includes(typed);
      return [
        ...(found(t("自动识别 auto detect zidong zdsb")) ? [{ label: t("自动识别"), hint: detected, current: !own, run: () => pick(block, null) }, { separator: true }] : []),
        // Each by the name the kit's header gives it (纯文本 in the UI's language).
        ...kit.languages.filter((language) => found(`${language.name} ${language.words}`))
          .map((language) => ({ label: kit.languageName(language.id), current: Boolean(own) && kit.languageName(own) === kit.languageName(language.id), run: () => pick(block, language.id) })),
      ];
    };
    block.setAttribute("data-ge-menu", "");
    menu.open(rows(""), label.getBoundingClientRect(), {
      label: t("代码语言"), width: 220, height: 300, align: "end", icons: false, empty: t("没有找到这种语言"), showCurrent: true,
      search: { placeholder: t("搜索语言…"), filter: rows },
      onClose: () => block.removeAttribute("data-ge-menu"),
    });
  }
  function pick(block, language) {
    const kit = globalThis.DocCode;
    if (!block.isConnected) return;
    if (language === "html" && visualLanguageOf(block)) return; // its code is HTML already: the word of its fence stays the file's
    if (!look(block, { attributes: { [LANGUAGE]: language } })) return;
    say(t("{0} · Ctrl+Z 撤销", language ? t("代码语言：{0}", kit.languageName(language)) : t("代码语言：自动识别（{0}）", kit.languageName(kit.autoLanguage(block)))));
  }
  // A press elsewhere, scrolling the page, resizing or leaving the window closes the menu. Every press
  // says anew whether it closes it from its label: one whose click
  // never came to the label (released off it, of another button) says nothing of the next click.
  document.addEventListener("pointerdown", (event) => {
    const label = menu.isOpen ? event.target.closest?.(".doc-code-language") : null;
    closedFrom = label?.closest(".doc-code")?.hasAttribute("data-ge-menu") ? label : null;
    if (menu.isOpen && !menu.contains(event.target)) menu.close();
    const more = moreMenu.isOpen ? event.target.closest?.(".doc-code-more") : null;
    moreFrom = more?.closest(".doc-code")?.hasAttribute("data-ge-more") ? more : null;
    if (moreMenu.isOpen && !moreMenu.contains(event.target)) moreMenu.close();
  }, true);
  addEventListener("scroll", (event) => {
    if (menu.isOpen && !menu.contains(event.target)) menu.close();
    if (moreMenu.isOpen && !moreMenu.contains(event.target)) moreMenu.close();
  }, { passive: true, capture: true });
  addEventListener("resize", () => { menu.close(); moreMenu.close(); });
  addEventListener("blur", () => { menu.close(); moreMenu.close(); });

  // Enter in a code block's title: the caret goes into its code (opened, unfolded first: the reader's), at its start.
  function titleEnter(host) {
    if (!isCodeTitle(host)) return false;
    const block = host.closest(".doc-code");
    if (block) codeAtStart(block);
    return true;
  }

  /**
   * A press on its lines (`press`): it opens for editing, the caret where the pointer was. True when
   * the press was its.
   */
  function press(event) {
    const pre = event.target.closest?.("main pre[data-ge-code]");
    if (!pre) return false;
    event.preventDefault();
    closeTools();
    openAt(pre, { x: event.clientX, y: event.clientY });
    return true;
  }

  return {
    create: make, prepare, openAt, type, textOf, press,
    /**
     * A code block someone else's write put on the page where it stands (page/pull/: the kit draws the page's code
     * blocks once, as it loads, and none put in later): its header and lines drawn as the kit draws them then, before
     * the editor prepares it (prepare), as at a load.
     */
    arrived(block) {
      if (!globalThis.DocCode) return;
      globalThis.DocCode.decorate(block);
      globalThis.DocCode.draw(block);
      watchTitle(block);
    },
    click: headerClick,
    // Undo and redo with the focus on a button of it (a press leaves it there: its switch, its wrap button, a fold's arrow): the
    // page's, no text block being there to hear them. The focus stays, so that Enter presses the button again.
    undoHere: (node) => Boolean(node?.closest?.("main .doc-code button")),
    /** What the reader calls a block showing its card (the block menu's title, a drag's label, its picture's name); undefined for another code block. */
    nameOf: (target) => (cardShown(target) ? t("可视化块") : undefined),
    /**
     * What was typed in its code highlighted; a change of its text undone or redone, its line numbers.
     * After a composition (`composed`) a task later: a browser may still put the composed words in after
     * compositionend (in the place of the letters composed, selected as it ends, or by an input that
     * still says it composes), and code drawn again at once lost those words or kept the letters; what
     * this drawing changes is recorded with the typing it came with. Not while the next composition is
     * under way: its end draws it.
     */
    typed(host, { composed = false } = {}) {
      if (!isCode(host)) return;
      visualTyped(host);
      if (!composed) return highlight(host);
      setTimeout(() => {
        if (!host.isConnected || isComposing()) return;
        highlight(host);
        recordText(host);
      });
    },
    afterText(host) {
      if (!isCode(host)) return;
      syncGutter(host);
      const block = host.closest(".doc-code");
      if (block) {
        host.toggleAttribute("data-ge-visual-empty", visualLanguageOf(block) && codeText(host) === "");
        drawVisual(block); // what it draws, as its code is again
      }
    },
    // Its keys: in its code Enter breaks the line, and Tab types two
    // spaces; Shift+Enter is Enter there as it is anywhere; Enter in its title goes into its code.
    keys: {
      enter({ host }) {
        if (!isCode(host)) return titleEnter(host);
        type(host, "\n");
        return true;
      },
      shiftEnter({ host, enter }) {
        if (!isCode(host)) return false;
        enter();
        return true;
      },
      tab({ host }, back) {
        if (back || !isCode(host)) return false;
        type(host, "  ");
        return true;
      },
    },
    /** A new one: its text highlighted, as what it last held. */
    onCreated(code) {
      highlight(code);
      lastKnown.set(code, ownHTML(code));
      const block = code.closest(".doc-code");
      if (block) drawVisual(block); // its card, or the button to it
      return false;
    },
    /**
     * Enter on it selected: opened, when it is one of the file's (a new one's code takes the caret as any text); one showing its
     * card, its code shown, the caret at its start.
     */
    activate(unit) {
      if (cardShown(unit)) {
        openSource(unit);
        return true;
      }
      const pre = unit.matches(".doc-code") ? unit.querySelector(":scope > pre[data-ge-code]") : null;
      if (pre) openAt(pre);
      return Boolean(pre);
    },
    /**
     * A code block's row of the block menu once its frame has a height (the reader's, or its file's) that may hide some of it:
     * 显示全部代码, every line of it for the reader (none for another block, nor for one showing its card).
     */
    menuItems(target) {
      if (target?.getAttribute?.("data-ge-unit-kind") !== "code" || cardShown(target) || ["", "none"].includes(codeHeightNow(target))) return [];
      return [{ label: t("显示全部代码"), icon: ICONS.reset, run: () => { if (setCodeView(target, { height: wholeCodeHeight(target) })) say(t("代码块已显示全部代码")); } }];
    },
    /** Whether a node is the language menu's or the "…" menu's (its keys are its own). */
    keepsKeys: (node) => menu.contains(node) || moreMenu.contains(node),
    /** The nodes to keep in the top layer when a modal dialog opens. */
    get nodes() { return [...menu.nodes, ...moreMenu.nodes]; },
  };
}
