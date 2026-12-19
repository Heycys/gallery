import { t } from "../../../shared/i18n/index.mjs";
import { Z } from "../../../shared/layers.mjs";
import { TIP_DELAY } from "../../../shared/tooltip-delay.mjs";
import { can, emptyContainer, isFirstLine, isHost, newAtom, newContainer, newHost } from "../../page/core.mjs";
import { atEdge, editable, hosts, select, selectionContext } from "../../page/caret.mjs";
import { FOLLOW, task } from "../../page/frames.mjs";
import { begin, done, made } from "../../page/made.mjs";
import { foldsOf, keepFolds } from "../../page/outline/folds.mjs";
import { drawAt, layerOf } from "../../page/overlay-layer.mjs";
import { onSettle, own } from "../../page/overlays.mjs";
import { isPad, padCaret } from "../../page/pads.mjs";
import { local } from "../../page/storage.mjs";
import { shortcut } from "../../page/tooltip.mjs";
import { addStyle, appear, element, fadeAway, mount, still } from "../../page/ui.mjs";
import { UI_ICONS } from "../../../shared/ui-icons.mjs";
import { svg } from "../icons.mjs";
import { textFilters } from "../registry.mjs";
import { cssQuoted, footnotesIn, numberRules } from "../../../shared/footnote-numbers.mjs";
import { FOOTNOTE, FOOTNOTE_BOX, NOTE_ICON, SEARCH, areaOf, footnoteAround, footnoteId, isReference, nextLabel, referable, referenceId, referenceMarkup } from "./index.mjs";
import { FOOTNOTE_LABEL } from "../../../shared/components/footnote.mjs";
import { carriedNotes, firstLine, footnotesCopied, referredIn } from "./copy.mjs";
import { DIALOG } from "../kit.mjs";
import { entryOf } from "../dialog/index.mjs";

// 脚注 on a local folder's Markdown page (docs/folders.md "The page"; the user's 2026-12-06: 角标，光标停留会显示，点击会
// 滑动跳转到对应位置，脚注统一放到文档的最后面，能新建、能编辑) and on a Gallery document's (docs/editor.md "Footnotes"; the
// user's 2026-12-14: 脚注注册为一个内置的组件块…选中文字出现的选项卡的...按钮里面出现脚注选项，用于在选中文字后面插入脚注数字),
// the same markup on both:
//   - the numbers: each footnote numbered by where it is first referred to (the body's references in the order of the
//     page, then those in the footnotes numbered so far: src/formats/markdown/notes.mjs's rule, which the view orders the
//     area by), as the reader types: a sheet of the page's own, written again as references come and go, shows a
//     reference's number (its ::before: the editor fills a chip by its ::after, page/chip-fills.mjs), a footnote's
//     number before it, its place in the area (the area is a column, each footnote taking an order of its own: the
//     elements stay where they are, no step of the undo, nothing for the commits), ↩ after its last paragraph, and
//     "没有被引用" after one no reference names (a dash for its number);
//   - under the pointer (Gallery's tooltip wait, TIP_DELAY), a reference shows a card of its footnote's words;
//   - a click on a reference scrolls to its footnote (smoothly, unless the reader asks for less motion), lights it up a
//     moment and puts the caret at the end of its first paragraph; ↩, the number before a footnote and Esc in it go
//     back to the reference the reader came from (else its first), the caret right after it;
//   - "/" 脚注 and Ctrl+Alt+F (⌘⌥F on a Mac) make a footnote: its reference where the caret is (`[^n]`, n the first whole
//     number no footnote has), the footnote in the area at its number's place (the area made with the first one), one
//     undo step, the page scrolled to it and the caret in it; the Markdown writer puts `[^n]: ` at the file's end; on a
//     Gallery document the format bar's 更多 has 脚注 too (`fromSelection`, the type's row: the selected words stay as they
//     are, the reference right after them), where its text takes one (`selectionTakes`);
//   - a footnote's last reference deleted (Backspace or Delete beside it, a selection holding it, a block holding it)
//     takes the footnote with it, and a footnote deleted (Backspace in its one empty paragraph, the block menu, Delete
//     on it selected) takes its references: one undo step either way (the step's tidier, below); a cut leaves the
//     footnote, which its reference pasted again names;
//   - pasted (the clipboard's own data: the references made anew of their labels, each footnote they name carried beside
//     them, copy.mjs; the plan's D12, 脚注内容跟着过去，标签被占了换号): in its own document a reference
//     names its footnote as before (one gone since comes back, carried); in another one each footnote it names comes with
//     it, under its own label where that is free there and one a new footnote may have, else the first whole number free,
//     its references the same; one step with the paste (pasteNotes);
//   - in a Gallery document's detail card (a modal: the page under it, the area among it, inert) a reference goes to its
//     footnote, and a new one is made, as in the body, the cards open closed first (the caret then in the footnote, where
//     the words typed go); back to a reference in a card (↩, the number, Esc) opens that card again over the page;
//   - the keys in a footnote: Backspace at the start of its first line holding words does nothing (says why), Delete
//     at the end of its last block nothing, Tab nothing (a list in it indents its items: the lists' keys come first);
//   - 脚注列表 (the user's 2026-12-13: 像左侧栏一样的可以折叠的栏目标题文字…处于折叠状态就是只显示这个“脚注列表”栏目按钮，然后
//     展开状态，只能光标在脚注列表的全部范围里面，才显示): a title over the area's line, as the sidebar's column titles
//     (12px grey words, a › after them that turns down when open), drawn by the editor in its layer (no element of the
//     area's, which the undo and the commits read), in a band the area keeps for it (this sheet: the line drawn under
//     the band, 96px under the body as the kit's); shown while the pointer is over the area (or the handles' room
//     beside it) and always while folded; a click folds the footnotes away, the title alone left (`data-ge-fn-folded`
//     on the root: the reader's view, never the file's, kept per document in the browser as a heading's fold is,
//     gallery-edit:footnote-folds); going to a footnote (its reference clicked, a new one made) opens it again;
//   - the caret right after a reference with nothing after it on its line (a reference alone in a paragraph, or ending
//     it): Chrome keeps none there, the atom laying out nothing of its own (its <sup> hidden, its number a ::before), so
//     no caret was drawn and what was typed went in before it (the user's 2026-12-13: 在一个空的正文块插入脚注，就会
//     出现光标无法插入脚注的右侧); such a caret goes into a pad (page/pads.mjs: a zero-width space no file keeps), and →
//     and End take it there, ← out of it back before the reference, Backspace in it the reference.
// Nothing of it on a page of another profile (none but a Markdown document's and a Gallery document's has one).

const REF = '.doc-md-atom[data-md-kind="footnote"][data-md-fn]';
const NOTE = `.${FOOTNOTE_BOX}`;
const ZW = /\u200b/g;
// A value in a CSS string, its quote and backslash escaped (an identifier GitHub takes may hold either).
const quoted = cssQuoted;

// 脚注列表's band over the area's line: the title 22px high in it, 4px above and below.
const HEAD = 30;
const FOLDS = "gallery-edit:footnote-folds";
const CHEVRON = svg(UI_ICONS.chevron.body, 16);
// The pointer counts as over the area this far past its sides: the handles' room beside the page's blocks.
const SIDE = 64;

const STYLE = `
  .ge-fn-card { position: fixed; left: 0; top: 0; z-index: ${Z.card}; box-sizing: border-box; width: max-content; max-width: min(380px, calc(100vw - 16px)); max-height: min(260px, calc(100vh - 24px)); overflow: auto;
    padding: 10px 14px; border-radius: var(--ge-r-card); background: var(--ge-bg); box-shadow: var(--ge-shadow-card); color: var(--ge-tx);
    font: 14px/20px var(--doc-font, system-ui); overflow-wrap: anywhere; }
  .ge-fn-card > :first-child { margin-top: 0; }
  .ge-fn-card > :last-child { margin-bottom: 0; }
  .ge-fn-card p { margin: 0 0 6px; }
  .ge-fn-card :is(ul, ol) { margin: 0 0 6px; padding-inline-start: 1.4em; }
  .ge-fn-card a { color: var(--doc-link); text-decoration: none; }
  .ge-fn-card code { font-family: var(--doc-mono); font-size: .88em; padding: .1em .3em; border-radius: 4px; color: var(--doc-code-inline); background: var(--doc-code-inline-fill); }
  .ge-fn-card pre { margin: 0 0 6px; white-space: pre-wrap; font: 12.5px/18px var(--doc-mono); }
  .ge-fn-card img { max-width: 100%; height: auto; }
  .ge-fn-card .doc-md-atom[data-md-kind="footnote"]::before { cursor: default; }
  .ge-fn-flash { position: absolute; z-index: ${Z.mark}; pointer-events: none; border-radius: 6px; background: var(--ge-btn-primary); }
  /* 脚注列表: the area keeps a band of HEAD over its line for the title (the line its ::before, the kit's border taken
     off), so that the line stands 96px under the body as the kit's does and nothing moves as the title shows. */
  :root[data-ge-footnotes] main section.doc-md-footnotes { margin-top: ${96 - HEAD}px; padding-top: ${HEAD}px; border-top: 0; }
  :root[data-ge-footnotes] main section.doc-md-footnotes::before { content: ""; flex: none; order: -1; height: 1px; margin-bottom: 8px; background: var(--doc-border); }
  :root[data-ge-fn-folded] main section.doc-md-footnotes::before, :root[data-ge-fn-folded] main section.doc-md-footnotes > .doc-md-footnote { display: none; }
  /* The title: the sidebar's column title (sidebar.css .sec-toggle): its words and › in the quiet grey, 22px high, a
     grey under the pointer round the words alone, the › shown under the pointer and while folded. */
  .ge-layer > .ge-fn-head:is([data-shown], :focus-visible) { pointer-events: auto; }
  .ge-fn-head { box-sizing: border-box; display: inline-flex; align-items: center; gap: 2px; height: 22px; margin: 0; padding: 0 4px 0 6px; border: 0; border-radius: 6px;
    color: var(--ge-tx3); background: transparent; font: 500 12px/16px var(--doc-font, system-ui); white-space: nowrap; cursor: pointer; user-select: none;
    opacity: 0; transition: opacity 120ms ease-out; }
  .ge-fn-head[data-shown], .ge-fn-head:focus-visible { opacity: 1; }
  .ge-fn-head:hover, .ge-fn-head:focus-visible { outline: none; background: var(--ge-hover); }
  .ge-fn-head:active { background: var(--ge-press); }
  .ge-fn-head > span { position: relative; top: -1px; }
  .ge-fn-head > svg { flex: none; width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; opacity: 0; transition: opacity 100ms, transform 130ms ease-out; }
  .ge-fn-head:is(:hover, :focus-visible) > svg, .ge-fn-head[aria-expanded="false"] > svg { opacity: 1; }
  .ge-fn-head[aria-expanded="true"] > svg { transform: rotate(90deg); }
  @media (prefers-reduced-motion: reduce) { .ge-fn-head, .ge-fn-head > svg { transition: none; } }
  /* An empty footnote's line says 脚注内容 under the caret: no ↩ (nor 没有被引用) over it then (the user's 2026-12-13:
     显示“脚注内容”灰色提示字的时候就不要出现蓝色箭头了). */
  :root[data-ge-editing][data-ge-footnotes] main .doc-md-footnote[data-md-footnote] > p[data-ge-placeholder]:last-child::after { content: none; }
  @media print {
    .ge-fn-head { display: none; }
    :root[data-ge-fn-folded] main section.doc-md-footnotes::before { display: block; }
    :root[data-ge-fn-folded] main section.doc-md-footnotes > .doc-md-footnote { display: block; }
  }
`;

/** The page object of the footnotes (src/editor/components/pages.mjs): what the editor hands it. */
export function create({ map, struct, say, isEditing = () => true, isComposing = () => false, closeTools = () => {}, crossTexts = () => null }) {
  if (!map || ![null, undefined, "markdown"].includes(map.profile) || typeof document === "undefined") return {};
  addStyle(STYLE);
  document.documentElement.setAttribute("data-ge-footnotes", "");
  const main = () => document.querySelector("main");
  const sheet = document.createElement("style");
  sheet.dataset.docDev = "";
  sheet.setAttribute("data-ge-footnote-numbers", "");
  document.head.append(sheet);

  // ---------- 脚注列表 ----------

  const head = element("button", { type: "button", class: "ge-fn-head", "aria-expanded": "true", "aria-label": t("脚注列表") });
  head.innerHTML = `<span>${t("脚注列表")}</span>${CHEVRON}`;
  let folded = foldsOf(local, map.slug, FOLDS).has("notes");
  let overArea = false; // the pointer over the area (or the handles' room beside it)
  let clearSelection = () => {}; // the block tools' (blockTools, below)
  // The title over the area's line, at the area's left edge (its words where the line starts), wherever the area is
  // now: a task of the editor's frames (frames.mjs), run again whenever the page may have moved it while it shows.
  const follow = task("footnote list", {
    run() {
      const area = areaOf(document);
      if (!area || !main()?.contains(area) || area.getClientRects().length === 0) {
        head.remove();
        return false;
      }
      const layer = layerOf(area);
      const origin = layer.getBoundingClientRect();
      const box = area.getBoundingClientRect();
      drawAt(head, layer, box.left - 6 - origin.left, box.top + (HEAD - 22) / 2 - origin.top, origin);
      own(head, "footnote list", { owner: area, alive: () => area.isConnected });
      head.toggleAttribute("data-shown", folded || overArea);
      head.setAttribute("aria-expanded", String(!folded));
      return folded || overArea || head.matches(":focus-visible") ? FOLLOW : false;
    },
    fail: () => head.remove(),
  });
  // The area gone (its last footnote deleted, the paragraph of its reference with it): the title with it at once, before
  // the frames' audit finds it standing for nothing (md-empty-para, 2026-12-13).
  onSettle(() => {
    if (head.isConnected && !areaOf(document)?.isConnected) head.remove();
  });
  function fold(now) {
    if (folded === now) return;
    folded = now;
    document.documentElement.toggleAttribute("data-ge-fn-folded", folded);
    keepFolds(local, map.slug, new Set(folded ? ["notes"] : []), null, FOLDS);
    if (folded) {
      // Nothing left in what is folded away: the caret, the blocks selected, what stands open over them.
      const area = areaOf(document);
      const selection = getSelection();
      if (area && selection.rangeCount && area.contains(selection.anchorNode)) {
        selection.removeAllRanges();
        if (area.contains(document.activeElement)) document.activeElement.blur();
      }
      closeTools();
      clearSelection();
    }
    follow.wake();
  }
  document.documentElement.toggleAttribute("data-ge-fn-folded", folded);
  head.addEventListener("pointerdown", (event) => event.preventDefault()); // no caret moves, no box selection starts
  head.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    fold(!folded);
  });
  head.addEventListener("focus", () => follow.wake());
  head.addEventListener("blur", () => follow.wake());
  // Over the area: its box, the band of the title in it, and the handles' room either side.
  addEventListener("pointermove", (event) => {
    const area = areaOf(document);
    let now = false;
    if (area && event.pointerType !== "touch") {
      const box = area.getBoundingClientRect();
      now = event.clientY >= box.top && event.clientY <= box.bottom && event.clientX >= box.left - SIDE && event.clientX <= box.right + SIDE;
    }
    if (now === overArea) return;
    overArea = now;
    follow.wake();
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => {
    if (!overArea) return;
    overArea = false;
    follow.wake();
  });

  // ---------- the numbers ----------

  // The page's footnotes now: { notes (identifier -> its first footnote), numbers (identifier -> its number), first
  // (identifier -> the first reference to it) }.
  // (src/shared/footnote-numbers.mjs: the rule the server numbers a page no script of the editor's runs on by.)
  const count = () => footnotesIn(main());

  const hashes = new Map(); // a label -> the first 8 hex digits of the SHA-256 of [^label] (a reference's data-md)
  async function hashOf(label) {
    if (hashes.has(label)) return hashes.get(label);
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`[^${label}]`));
    const hash = [...new Uint8Array(bytes)].slice(0, 4).map((byte) => byte.toString(16).padStart(2, "0")).join("");
    hashes.set(label, hash);
    return hash;
  }
  const taken = () => new Set([...(main()?.querySelectorAll(NOTE) ?? [])].map(footnoteId));

  // The sheet: each reference's number, each footnote's number and its place in the area, "没有被引用".
  let painted = "";
  function paint() {
    const text = numberRules(count(), { scope: ":root[data-ge-footnotes] ", unreferred: t("没有被引用") }).join("\n");
    if (text !== painted) sheet.textContent = painted = text;
    follow.wake(); // the title, where the area is now (or gone with it)
    hashOf(nextLabel(taken())).catch(() => {}); // the next new one's, ready for "/" 脚注
  }
  let queued = false;
  const later = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      paint();
    });
  };
  const watch = () => {
    const root = main();
    if (!root) return;
    new MutationObserver(later).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-md-fn", FOOTNOTE] });
    paint();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch, { once: true });
  else watch();

  // ---------- going there and back ----------

  const came = new Map(); // a footnote's identifier -> the reference the reader came from
  const smooth = () => (still() ? "auto" : "smooth");
  // A moment's light over an element (a footnote gone to, a reference come back to), where it stands on the page.
  function flash(element) {
    const box = element?.getBoundingClientRect();
    if (!box?.width) return;
    const light = document.createElement("div");
    light.className = "ge-fn-flash";
    light.style.cssText = `left:${box.left + scrollX - 4}px;top:${box.top + scrollY - 2}px;width:${box.width + 8}px;height:${box.height + 4}px`;
    mount(light);
    const animation = light.animate?.([{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.55 }, { opacity: 0 }], { duration: still() ? 900 : 1600, easing: "ease-out" });
    if (animation) animation.onfinish = () => light.remove();
    setTimeout(() => light.remove(), 2000);
  }
  // The text block a footnote's words start in (its first line, else its first text block).
  const firstHostOf = (note) => [...note.querySelectorAll("[contenteditable='true']")].find(isHost) ?? null;
  // A reference's footnote, scrolled to and lit, the caret at the end of its first line; from a reference in an open detail
  // card, once the cards have closed (closeCards).
  function goTo(ref) {
    const note = count().notes.get(referenceId(ref));
    if (!note) return false;
    hide();
    came.set(referenceId(ref), ref);
    if (ref.closest(DIALOG.open)) void closeCards().then(() => note.isConnected && reach(note));
    else reach(note);
    return true;
  }
  function reach(note) {
    fold(false);
    note.scrollIntoView({ behavior: smooth(), block: "center" });
    const host = firstHostOf(note);
    if (host) {
      host.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(host);
      range.collapse(false);
      select(range);
    }
    flash(note);
  }
  // Back from a footnote to the reference the reader came from (else its first), the caret right after it; one in a
  // detail card opens that card again, over the page, as the kit opens one from its entry: once the key or the click asking
  // for it is done (Esc is heard by the editor, which leaves it to the browser: a card opened while it is heard would be
  // closed by it at once, as a reader's Esc closes one).
  function goBack(note) {
    const id = footnoteId(note);
    const from = came.get(id);
    const ref = from?.isConnected && referenceId(from) === id ? from : count().first.get(id);
    if (!ref) return false;
    const card = ref.closest(DIALOG.match);
    if (!card || card.matches(":modal")) return backTo(ref);
    setTimeout(() => {
      if (!ref.isConnected || !card.isConnected) return;
      card.removeAttribute("open");
      if (globalThis.DocDialogs?.open) globalThis.DocDialogs.open(card, entryOf(card) ?? undefined);
      else card.showModal?.();
      backTo(ref);
    });
    return true;
  }
  function backTo(ref) {
    ref.scrollIntoView({ behavior: smooth(), block: "center" });
    const host = editable(ref.parentElement);
    if (host) {
      host.focus({ preventScroll: true });
      caretAfter(ref, host);
    }
    flash(ref);
    return true;
  }
  // The detail cards open now closed (a Gallery document's, dialog/index.mjs: modal, the page under them inert, the area among
  // it), the one on top first, as the kit closes one (dialogs.js); resolves once each has closed: the dialog page has then put
  // the caret at its entry (dialog/page.mjs closed), which the caller moves on. A card that says nothing of closing counts
  // as closed after a while.
  function closeCards() {
    const open = [...document.querySelectorAll(DIALOG.open)].reverse();
    return Promise.all(open.map((card) => new Promise((resolve) => {
      card.addEventListener("close", () => resolve(), { once: true });
      setTimeout(resolve, 600);
      if (globalThis.DocDialogs?.close) globalThis.DocDialogs.close(card, "outside");
      else card.close?.();
    })));
  }
  // What a click came down on that goes back: the number before a footnote (in its column), or ↩ after its last
  // paragraph (right of the paragraph's last line's words, as wide as ↩); null for anything else.
  function backOf(event) {
    const target = event.target;
    if (target?.nodeType !== 1) return null;
    if (target.matches(NOTE)) {
      const box = target.getBoundingClientRect();
      return event.clientX < box.left + 26 && count().numbers.has(footnoteId(target)) ? target : null;
    }
    const note = target.matches("p") && target.parentElement?.matches(NOTE) && target === target.parentElement.lastElementChild ? target.parentElement : null;
    if (!note || !count().numbers.has(footnoteId(note))) return null;
    const range = document.createRange();
    range.selectNodeContents(target);
    const lines = [...range.getClientRects()].filter((rect) => rect.width > 0 || rect.height > 0);
    const last = lines.at(-1) ?? target.getBoundingClientRect();
    const size = parseFloat(getComputedStyle(target).fontSize) || 14;
    const left = lines.length ? last.right : target.getBoundingClientRect().left;
    return event.clientX >= left - 1 && event.clientX <= left + size * 1.8 && event.clientY >= last.top - 2 && event.clientY <= last.bottom + 2 ? note : null;
  }
  document.addEventListener("click", (event) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !main()?.contains(event.target)) return;
    const ref = event.target.closest?.(REF);
    if (ref && !card?.contains(ref)) {
      if (goTo(ref)) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    const back = backOf(event);
    if (back && goBack(back)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  // A press on ↩ or a number puts no caret there first.
  document.addEventListener("pointerdown", (event) => {
    if (event.button === 0 && main()?.contains(event.target) && backOf(event)) event.preventDefault();
  }, true);

  // ---------- the card under the pointer ----------

  let card = null;
  let over = null;
  let showing = null;
  let leaving = null;
  // A copy of a footnote's blocks to read: the editor's marks and UI taken off.
  function wordsOf(note) {
    const body = document.createDocumentFragment();
    for (const block of note.children) {
      if (block.hasAttribute("data-doc-dev")) continue;
      const copy = block.cloneNode(true);
      for (const node of [copy, ...copy.querySelectorAll("*")]) {
        for (const name of [...node.getAttributeNames()]) if (name === "contenteditable" || name === "id" || name === "data-block-id" || name.startsWith("data-ge-")) node.removeAttribute(name);
      }
      copy.querySelectorAll("[data-doc-dev]").forEach((node) => node.remove());
      body.append(copy);
    }
    return body;
  }
  function show(ref) {
    showing = null;
    const note = count().notes.get(referenceId(ref));
    if (!note || !ref.isConnected || !isEditing()) return;
    hide(true);
    card = document.createElement("div");
    card.className = "ge-fn-card";
    card.setAttribute("role", "tooltip");
    card.append(wordsOf(note));
    if (!card.textContent.trim() && !card.querySelector("img")) card.textContent = t("这条脚注还没有内容");
    mount(card);
    const box = ref.getBoundingClientRect();
    const size = card.getBoundingClientRect();
    const below = box.bottom + 8 + size.height <= innerHeight - 8 || box.top - 8 - size.height < 8;
    const left = Math.max(8, Math.min(box.left - 14, innerWidth - 8 - size.width));
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(below ? box.bottom + 8 : box.top - 8 - size.height)}px`;
    card.addEventListener("pointerenter", () => clearTimeout(leaving));
    card.addEventListener("pointerleave", () => hideSoon());
    appear(card, box);
  }
  function hide(now = false) {
    clearTimeout(leaving);
    if (!card) return;
    const going = card;
    card = null;
    if (now) going.remove();
    else fadeAway(going);
  }
  const hideSoon = () => {
    clearTimeout(leaving);
    leaving = setTimeout(() => hide(), 160);
  };
  document.addEventListener("pointerover", (event) => {
    const ref = event.target?.closest?.(REF);
    if (!ref || card?.contains(ref) || !main()?.contains(ref)) return;
    if (ref === over) return void clearTimeout(leaving);
    over = ref;
    clearTimeout(showing);
    clearTimeout(leaving);
    showing = setTimeout(() => show(ref), card ? 0 : TIP_DELAY);
  }, true);
  document.addEventListener("pointerout", (event) => {
    const ref = event.target?.closest?.(REF);
    if (!ref || ref !== over || ref.contains(event.relatedTarget)) return;
    over = null;
    clearTimeout(showing);
    hideSoon();
  }, true);
  for (const type of ["keydown", "scroll"]) addEventListener(type, () => { clearTimeout(showing); if (card) hide(true); }, true);

  // ---------- a new footnote ----------

  // The text a reference may go into: one of the body that takes links and atoms (no code, formula or title), outside
  // any footnote (a footnote referring to another is the file's to write).
  const takesNote = (host) => Boolean(host?.isConnected && main()?.contains(host) && !host.closest("header") && !footnoteAround(host) && textFilters(host) && can(host, "links") && !can(host, "plain"));

  /**
   * A new footnote: its reference at `range` in `host` (the "/…" typed, taken away first; the end of the selected words,
   * fromSelection's; else where the caret is, what is selected replaced), the footnote in the area at its number's place,
   * one undo step; the page scrolled to it, the caret in it. Resolves to the footnote made, or null.
   */
  // A new reference of `label` (`hash`: hashOf's), as the page makes one: a chip of the document's own, written as referenceMarkup.
  function referenceChip(label, hash) {
    const sup = document.createElement("sup");
    sup.textContent = label;
    const chip = newAtom(document, referenceMarkup(label, hash), [sup]);
    chip.className = "doc-md-atom";
    for (const [name, value] of [["data-md-kind", "footnote"], ["data-md", hash], ["data-md-fn", label]]) chip.setAttribute(name, value);
    chip.setAttribute("data-ge-own", ""); // the document's own atom, as the page takes the view's (core.mjs prepareBlock): no pads beside it
    return chip;
  }
  // The area made where there is none (a container of the change's making): after the page's last block, as a Gallery
  // document's detail cards (<dialog>, dialog/index.mjs) stand after it.
  function newArea(root) {
    const area = newContainer(document, "mdFootnotes");
    const last = [...root.children].filter((child) => child.matches("[data-ge-unit], [data-ge-new]") && child.localName !== "dialog").at(-1);
    const card = root.querySelector(":scope > dialog");
    if (last) last.after(area);
    else if (card) card.before(area);
    else root.append(area);
    return area;
  }
  // `note`, a footnote just put in `area`, at its number's place among the others (the page's references counted as they stand).
  function atItsPlace(note, area) {
    const { numbers } = count();
    const mine = numbers.get(footnoteId(note)) ?? Infinity;
    const next = [...area.children].find((other) => other !== note && other.matches(NOTE) && (numbers.get(footnoteId(other)) ?? Infinity) > mine);
    if (next) area.insertBefore(note, next);
  }

  async function addNote(host, range = null) {
    if (!isEditing()) return null;
    if (!takesNote(host)) {
      say(footnoteAround(host) ? t("脚注里不能再加脚注") : t("这里不能加脚注"));
      return null;
    }
    const selection = getSelection();
    const at = range ?? (selection.rangeCount && host.contains(selection.getRangeAt(0).startContainer) && host.contains(selection.getRangeAt(0).endContainer) ? selection.getRangeAt(0).cloneRange() : null);
    if (!at) return null;
    const label = nextLabel(taken());
    const hash = await hashOf(label).catch(() => null);
    if (!hash || !host.isConnected) return null;
    const chip = referenceChip(label, hash);
    const root = main();
    let area = areaOf(document);
    const fresh = !area;
    let words = null;
    const result = struct([fresh ? root : area], [host], () => {
      begin();
      at.deleteContents();
      at.insertNode(chip);
      if (fresh) area = made(newArea(root));
      const note = made(newContainer(document, "mdFootnote"));
      note.setAttribute(FOOTNOTE, label);
      words = newHost(document, "paragraph");
      note.append(words);
      area.append(note);
      atItsPlace(note, area);
      const { created } = done(null);
      return { touched: [host, words], focus: words, created };
    });
    if (!result || !words) return null;
    // Made in an open detail card: the footnote stands under it, inert while it is open; the cards closed first, so that the
    // caret and what is typed go into the footnote (they stayed in the card's text before).
    if (host.closest(DIALOG.open)) {
      await closeCards();
      if (!words.isConnected) return null;
    }
    fold(false);
    came.set(label, chip);
    paint();
    const note = words.parentElement;
    note.scrollIntoView({ behavior: smooth(), block: "center" });
    words.focus({ preventScroll: true });
    const caret = document.createRange();
    caret.setStart(words, 0);
    caret.collapse(true);
    select(caret);
    flash(note);
    say(t("已添加脚注 · Esc 回到正文 · Ctrl+Z 撤销"));
    return note;
  }
  // The format bar's 脚注 (更多, a Gallery document's: the type's `fromSelection`): a reference right after the selected words,
  // which stay as they are (out of a link, inline code or a formula the selection ends in: after it), the caret in the new
  // footnote. Where the text takes none (selectionTakes: the title, code, a formula, a footnote), the bar has no such row.
  function fromSelection() {
    const context = selectionContext();
    if (!context) return void say(t("先选中要加脚注的文字。"));
    const { host, range } = context;
    const at = range.cloneRange();
    at.collapse(false);
    let outer = null;
    for (let node = at.endContainer.nodeType === 1 ? at.endContainer : at.endContainer.parentElement; node && node !== host; node = node.parentElement) {
      if (node.matches("a, code, [data-ge-atom]")) outer = node;
    }
    if (outer) {
      at.setStartAfter(outer);
      at.collapse(true);
    }
    void addNote(host, at);
  }
  // Ctrl+Alt+F (⌘⌥F on a Mac): a new footnote where the caret is; with words of one block selected, after them, the words
  // kept (as the format bar's row it is the key of: fromSelection); across blocks none, said so. Before the editor's keys
  // (this listener is made first). Words selected across blocks are the editor's own selection (text-select/), the browser's
  // collapsed in one of them: none made at that caret either.
  document.addEventListener("keydown", (event) => {
    if (!isEditing() || event.isComposing || !(event.ctrlKey || event.metaKey) || !event.altKey || event.shiftKey || event.code !== "KeyF") return;
    if (crossTexts()?.some(({ host, range }) => !range.collapsed && main()?.contains(host))) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return void say(t("选中的文字跨了几块：链接、公式、详情卡片和脚注只能加在一块里的文字上。"));
    }
    const host = editable(getSelection().anchorNode);
    if (!host || !main()?.contains(host)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!getSelection().isCollapsed) {
      const context = selectionContext();
      if (context?.host === host) return fromSelection();
      if (!context) return void say(t("选中的文字跨了几块：链接、公式、详情卡片和脚注只能加在一块里的文字上。")); // (the format bar's words: format-bar/index.mjs run)
    }
    addNote(host);
  }, true);

  // ---------- pasted ----------

  // Whether what is pasted may hold references: at a caret in `host`, text a reference may go into (takesNote); after the
  // blocks selected (`anchor`, the last), blocks of the body (none in a footnote, nor in the page's header).
  const pastedIn = (host, anchor) => (host ? takesNote(host) : Boolean(anchor?.isConnected && main()?.contains(anchor) && !anchor.closest("header") && !footnoteAround(anchor)));

  /**
   * The clipboard's (clipboard/index.mjs; the plan's D12, 脚注内容跟着过去，标签被占了换号): the references a paste at a caret
   * in `host` (else after `anchor`) makes of those `copied` refers to (what it pastes: its blocks, or its inline HTML), and the
   * footnotes they bring, of `carried` (those the clipboard's own data carries, checked: carriedNotes, their blocks what the
   * page takes of them, each made to start with a paragraph here); `same`: copied in this document. A label of a
   * footnote this page has, copied here, names it as before; else a footnote carried comes with it, under its own label where
   * none here has it and a new footnote may have it (FOOTNOTE_LABEL), else the first whole number free; a label neither here
   * nor carried makes none (its words: an old copy's, or a reference to no footnote), but in its own document (a reference to
   * no footnote there, as it was). Resolves to null where it makes none, else { reference(label): a new reference for one of
   * the clipboard's (null: none), adds: whether footnotes may come with them, notes: those, parents(): what the paste's step
   * records for them (the area, else the page), place(make): the footnotes the references made name put in the area at their
   * numbers' places (the area made where there is none), each holding `make(note)`, its blocks made; the containers made }.
   */
  async function pasteNotes({ host = null, anchor = null, copied, carried = [], same = false }) {
    const labels = [...referredIn(copied)];
    if (!isEditing() || labels.length === 0 || !pastedIn(host, anchor)) return null;
    const here = taken();
    const byLabel = new Map(carried.map((note) => [note.label, { ...note, blocks: firstLine(note.blocks) }]));
    const named = new Map(); // a label of the clipboard's -> the one its references have here
    const adding = new Map(); // a label here -> the footnote carried for it
    const inUse = new Set(here);
    for (const label of labels) {
      const note = byLabel.get(label);
      if (same && (here.has(label) || !note)) {
        if (referable(label)) named.set(label, label);
        continue;
      }
      if (!note) continue;
      const mine = FOOTNOTE_LABEL.test(label) && !inUse.has(label) ? label : nextLabel(inUse);
      inUse.add(mine);
      named.set(label, mine);
      adding.set(mine, note);
    }
    if (named.size === 0) return null;
    const hashes = new Map();
    for (const label of new Set(named.values())) hashes.set(label, await hashOf(label));
    const used = new Set();
    return {
      adds: adding.size > 0,
      notes: [...adding.values()],
      reference(label) {
        const mine = named.get(label);
        if (!mine || !hashes.has(mine)) return null;
        used.add(mine);
        return referenceChip(mine, hashes.get(mine));
      },
      parents: () => [areaOf(document) ?? main()].filter(Boolean),
      place(make) {
        const root = main();
        const due = [...adding].filter(([label]) => used.has(label));
        if (!root || due.length === 0) return [];
        const created = [];
        let area = areaOf(document);
        if (!area) created.push((area = newArea(root)));
        const notes = due.map(([label, note]) => {
          const box = newContainer(document, "mdFootnote");
          box.setAttribute(FOOTNOTE, label);
          box.append(...make(note));
          area.append(box);
          created.push(box);
          return box;
        });
        notes.forEach((note) => atItsPlace(note, area));
        for (const [label] of due) adding.delete(label); // (put once)
        return created;
      },
    };
  }

  // ---------- deleted together ----------

  // The text block a reference stands in.
  const hostOfRef = (ref) => editable(ref.parentElement ?? ref);
  // What a structural step may leave of the footnotes (history.mjs `tidy`): a footnote whose last reference it takes
  // goes, and the references of a footnote it takes go, in the same step (the area, and the page holding it, recorded
  // with it; the text blocks holding references when it may take a footnote). A cut leaves them (the reference pasted
  // again names its footnote).
  function tidy(parents) {
    const root = main();
    if (!root || !root.querySelector(`${NOTE}, ${REF}`)) return { parents: [] };
    const area = areaOf(document);
    const touchesNotes = parents.some((node) => node.closest?.(NOTE) || (area && (node === area || area.contains(node) || node.contains?.(area))));
    const holds = parents.some((node) => node.matches?.(REF) || node.querySelector?.(`${REF}, ${NOTE}`) || node.closest?.(NOTE));
    if (!touchesNotes && !holds) return { parents: [] };
    const was = count();
    const referred = new Set([...root.querySelectorAll(REF)].map(referenceId));
    const extra = [];
    if (area) extra.push(area, area.parentElement);
    if (touchesNotes) extra.push(...new Set([...root.querySelectorAll(REF)].map(hostOfRef).filter(Boolean)));
    return {
      parents: extra.filter(Boolean),
      settle() {
        if (globalThis.event?.type === "cut") return;
        const now = count();
        const kept = new Set([...root.querySelectorAll(REF)].map(referenceId));
        // A footnote whose last reference the step took.
        for (const [id, note] of was.notes) {
          if (referred.has(id) && !kept.has(id) && note.isConnected) for (const each of root.querySelectorAll(`${NOTE}[${FOOTNOTE}=${quoted(id)}]`)) each.remove();
        }
        // The references of a footnote the step took.
        for (const id of referred) {
          if (was.notes.has(id) && !now.notes.has(id) && !count().notes.has(id)) for (const ref of root.querySelectorAll(`${REF}[data-md-fn=${quoted(id)}]`)) ref.remove();
        }
        const left = areaOf(document);
        if (left && !left.querySelector(NOTE)) left.remove();
      },
    };
  }

  // The node right beside the caret (`back`: before it), past empty text and the pads beside inline code; null where
  // a character stands between.
  function beside(range, back) {
    let node = range.startContainer;
    if (node.nodeType === 3) {
      const rest = back ? node.data.slice(0, range.startOffset) : node.data.slice(range.startOffset);
      if (rest.replace(ZW, "") !== "") return null;
      node = back ? node.previousSibling : node.nextSibling;
    } else node = back ? node.childNodes[range.startOffset - 1] : node.childNodes[range.startOffset];
    while (node && node.nodeType === 3 && node.data.replace(ZW, "") === "") node = back ? node.previousSibling : node.nextSibling;
    return node?.nodeType === 1 ? node : null;
  }
  /**
   * Backspace or Delete in `host` taking a footnote's last reference (beside the caret, or among what is selected):
   * the deletion made here as one structural step, which takes the footnote with it (tidy). Whether it was.
   */
  function deletes(host, key) {
    const selection = getSelection();
    if (!selection.rangeCount || !host?.isConnected) return false;
    const range = selection.getRangeAt(0);
    if (!host.contains(range.startContainer) || !host.contains(range.endContainer)) return false;
    const near = range.collapsed ? beside(range, key === "Backspace") : null;
    if (range.collapsed && isPad(range.startContainer) && !isReference(near)) {
      // Backspace in the pad before a reference starting its line, Delete in the one after a reference ending it: the
      // pad goes and the key is the editor's (the line joined to the one before, or the next block's to it), from
      // the reference's side, as it would be with no pad.
      const pad = range.startContainer;
      const ref = [pad.nextSibling, pad.previousSibling].find(isReference);
      if (ref) {
        const at = document.createRange();
        if (key === "Backspace") at.setStartBefore(ref);
        else at.setStartAfter(ref);
        at.collapse(true);
        pad.remove();
        select(at);
      }
      return false;
    }
    const refs = range.collapsed ? (isReference(near) ? [near] : []) : [...host.querySelectorAll(REF)].filter((ref) => range.intersectsNode(ref));
    if (refs.length === 0) return false;
    const root = main();
    const { notes } = count();
    const all = [...root.querySelectorAll(REF)];
    const last = refs.some((ref) => notes.has(referenceId(ref)) && !all.some((other) => !refs.includes(other) && referenceId(other) === referenceId(ref)));
    // From a pad beside it (the caret after a reference ending its line, or before one starting it), the reference goes
    // here too: the browser's key would take the pad's space alone.
    const padded = range.collapsed && isPad(range.startContainer);
    if (!last && !padded) return false;
    let caret = null;
    const result = struct([host], [host], () => {
      if (range.collapsed) {
        caret = document.createRange();
        caret.setStartBefore(near);
        caret.collapse(true);
        near.remove();
        if (padded) range.startContainer.remove();
      } else {
        range.deleteContents();
        caret = range.cloneRange();
        caret.collapse(true);
      }
      return { touched: [host], focus: host };
    });
    if (!result) return false;
    if (caret) select(caret);
    if (last) say(t("已删除脚注 · Ctrl+Z 撤销"));
    return true;
  }

  // ---------- the caret beside a reference ----------

  // What stands next to `node` in `host` going on (`back`: back), past empty text and pads, out of the inline
  // elements around it: null at the host's edge.
  function nextTo(node, host, back) {
    for (let at = node; at && at !== host; at = at.parentNode) {
      let next = back ? at.previousSibling : at.nextSibling;
      while (next?.nodeType === 3 && next.data.replace(ZW, "") === "") next = back ? next.previousSibling : next.nextSibling;
      if (next) return next;
    }
    return null;
  }
  // Whether nothing a caret could stand beside follows a reference on its line: the text block's end, a line break,
  // another chip.
  const endsLine = (ref, host) => {
    const next = nextTo(ref, host, false);
    return !next || next.nodeName === "BR" || (next.nodeType === 1 && next.hasAttribute("data-ge-atom"));
  };
  // Whether nothing a caret could stand beside comes before a reference on its line.
  const startsLine = (ref, host) => {
    const before = nextTo(ref, host, true);
    return !before || before.nodeName === "BR" || (before.nodeType === 1 && before.hasAttribute("data-ge-atom"));
  };
  /** The caret right before `ref` (in `host`): in a pad where nothing comes before it on its line, else just before it. */
  function caretBefore(ref, host) {
    if (startsLine(ref, host)) return void mine.add(padCaret(ref, "before"));
    const range = document.createRange();
    range.setStartBefore(ref);
    range.collapse(true);
    select(range);
  }
  /** The caret right after `ref` (in `host`): in a pad where nothing follows it on its line, else just after it. */
  function caretAfter(ref, host) {
    if (endsLine(ref, host)) return void mine.add(padCaret(ref, "after"));
    const range = document.createRange();
    range.setStartAfter(ref);
    range.collapse(true);
    select(range);
  }
  // The caret, collapsed, in a text block of the page (not in a pad already): { range, host }, or null.
  function caretHere() {
    const selection = getSelection();
    if (!selection.rangeCount || !selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    if (isPad(range.startContainer)) return null;
    const host = editable(range.startContainer);
    return host && main()?.contains(host) ? { range, host } : null;
  }
  // A caret the browser put right after a reference ending its line (a click right of it, Esc or ↩ coming back,
  // ↑ or ↓ onto that line) goes into a pad there. One that comes into a pad an undo step put back (its text as it was
  // with the caret in the pad) makes it a pad again (pads.mjs keeps it: what is typed there takes its space away, and
  // no zero-width space reaches the file).
  let pressed = false;
  const mine = new WeakSet(); // the pads made or taken again here
  function settleCaret() {
    if (pressed || isComposing()) return;
    const selection = getSelection();
    const pad = selection.rangeCount && selection.isCollapsed ? selection.anchorNode : null;
    if (isPad(pad)) {
      if (mine.has(pad) || !main()?.contains(pad)) return;
      if (isReference(pad.previousSibling)) mine.add(padCaret(pad.previousSibling, "after"));
      else if (isReference(pad.nextSibling)) mine.add(padCaret(pad.nextSibling, "before"));
      return;
    }
    const here = caretHere();
    if (!here) return;
    const after = beside(here.range, true);
    const before = beside(here.range, false);
    if (isReference(after) && here.host.contains(after) && endsLine(after, here.host)) mine.add(padCaret(after, "after"));
    else if (isReference(before) && here.host.contains(before) && startsLine(before, here.host)) mine.add(padCaret(before, "before"));
  }
  document.addEventListener("selectionchange", settleCaret);
  addEventListener("pointerdown", (event) => { if (event.button === 0) pressed = true; }, true);
  addEventListener("pointerup", () => {
    if (!pressed) return;
    pressed = false;
    setTimeout(settleCaret, 0); // once the editor has put the caret where the press ended
  }, true);
  // → right before a reference ending its line, and End on such a line: the caret after it, which the browser's own
  // keys never reach; Home on a line a reference starts: before it (the browser's stopped after it); ← in the pad after
  // a reference: right before it (the browser's took a press to leave the pad).
  document.addEventListener("keydown", (event) => {
    if (!isEditing() || event.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "End" || event.key === "Home") return void setTimeout(() => {
      const selection = getSelection();
      if (!selection.rangeCount || !selection.isCollapsed) return;
      const range = selection.getRangeAt(0);
      const node = range.startContainer;
      const host = editable(node);
      if (!host || !main()?.contains(host)) return;
      const near = isPad(node) ? [node.previousSibling, node.nextSibling].find(isReference) : beside(range, false);
      if (!isReference(near)) return;
      if (event.key === "End" && endsLine(near, host) && !(isPad(node) && node.previousSibling === near)) mine.add(padCaret(near, "after"));
      if (event.key === "Home" && startsLine(near, host) && !(isPad(node) && node.nextSibling === near)) caretBefore(near, host);
    }, 0);
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const selection = getSelection();
    if (!selection.rangeCount || !selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    const host = editable(range.startContainer);
    if (!host || !main()?.contains(host)) return;
    if (event.key === "ArrowRight") {
      const ref = beside(range, false);
      if (!isReference(ref) || !endsLine(ref, host)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      mine.add(padCaret(ref, "after"));
      return;
    }
    const pad = range.startContainer;
    const ref = isPad(pad) ? pad.previousSibling : null;
    if (!isReference(ref)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    caretBefore(ref, host);
  }, true);

  // ---------- the keys in a footnote ----------

  // Backspace at the start of a footnote's first line holding words: nothing (the footnote before it and the body
  // keep their words), the status line saying how a footnote goes. One holding nothing goes whole (removedEmpty).
  function backspace(host) {
    const note = footnoteAround(host);
    if (!note || host.parentElement !== note || !isFirstLine(host) || emptyContainer(host)) return false;
    say(t("脚注里还有内容：清空后再按 Backspace 会删除脚注"));
    return true;
  }
  // Delete at the end of a footnote's last block: nothing (the next footnote keeps its words).
  function forwardDelete(host) {
    const note = footnoteAround(host);
    if (!note) return false;
    return hosts().filter((node) => footnoteAround(node) === note).at(-1) === host && atEdge(host, true);
  }

  return {
    addNote,
    fromSelection,
    // The clipboard's (clipboard/index.mjs): the footnotes a copy's words refer to, for its own data; those its own data
    // carries, checked; references pasted made anew, the footnotes they name with them.
    copiedNotes: (own) => footnotesCopied(document, own),
    carriedNotes,
    pasteNotes,
    // Whether the format bar's 脚注 is offered for words selected in `host` (format-bar/: a type's fromSelection row).
    selectionTakes: (host) => takesNote(host),
    deletes,
    // The "/" menu's row among 内联 (slash-menu/): in text a reference can go into, outside a footnote; its key beside it.
    inline: [{ key: "inline:footnote", label: t("脚注"), icon: NOTE_ICON, hint: shortcut("mod+alt+f"), ...SEARCH, takes: (host) => takesNote(host), run: (host, typed) => void addNote(host, typed) }],
    tidy: [tidy],
    // The block tools' clearSelection, for what a fold of 脚注列表 hides (they ask every page object: blocks.mjs).
    blockTools: (tools) => {
      clearSelection = tools.clearSelection ?? clearSelection;
      return [];
    },
    // A footnote holds paragraphs and other components' blocks: what it does to their keys it says `around` them.
    keys: {
      around: {
        backspace: ({ host }) => backspace(host),
        delete: ({ host }) => forwardDelete(host),
        tab: ({ host }) => {
          if (!footnoteAround(host)) return false;
          say(t("脚注不能缩进：Tab 只在脚注里的列表中缩进。"));
          return true;
        },
        escape: ({ host }) => {
          const note = footnoteAround(host);
          return Boolean(note && goBack(note));
        },
      },
    },
  };
}
