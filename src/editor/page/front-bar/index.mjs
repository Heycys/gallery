import { frontDiff, isGroup, linkModel, noProperties, nodeAt, nodesOf, pathKey, placeOf, shifted, shortOf, siblingsOf } from "../../../shared/front-matter.mjs";
import { ICON as PAGE_ICON } from "../../../shared/emoji/icon-value.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { workspaceAddress } from "../../../shared/workspace-address.mjs";
import { LOOK_ATTRIBUTES } from "../../../shared/components/page.mjs";
import { createMenu } from "../menu.mjs";
import { failure, postAnswer } from "../post.mjs";
import { hideTooltip, showTooltipAt, tooltipAt } from "../tooltip.mjs";
import { addStyle, element, mount } from "../ui.mjs";
import { blank, folded, ICON, lastProperty, lineMarks, tableHTML, why } from "./rows.mjs";
import { STYLE } from "./style.mjs";
import { TOKENS } from "../look.mjs";

// The front matter's bar of a local folder's Markdown page (docs/folders.md "The properties"; the plan's 2.3 and 3.6;
// the design approved 2026-12-05, properties-spec.md): folded, one line of the properties that fit and "+N" (fitFront,
// again as the fonts load, the window's width or the type's size changes); opened (a click on the line, Enter or Space
// on it; remembered per document for the tab: sessionStorage), the property table drawn from the bar's model
// (data-md-model, src/shared/front-matter.mjs), every value and key changed where it shows (rows.mjs draws it), rows
// added and deleted from a grip's menu, 添加属性 and the keys, 收起 and Esc folding it. Each change goes to the server
// (POST /__gallery/md/properties, with the hash of the front matter the page drew it from), which writes only the
// characters it changes into the front matter and answers the new bar; the table is drawn again from it, the caret put
// back where it was (rows' lines moved as the change moved them). After someone else's write the page took in (its pull:
// data-ge-pulls), the bar is read again (GET) and drawn again once the reader is not in it (a read asked before an answer of
// the page's own change drew its bar is read again rather than drawn: it may be older than that bar). No property to show (a
// file with no front matter, or one with nothing but the title: the bar hidden, render.mjs data-md-empty): 添加属性 beside
// 添加图标 while the pointer is in the header, on the page's icon's right when there is one (md-page-top, 2026-12-13, the
// reader's words), the first property writing a front matter at the file's start (or into the one there); the last property
// deleted ("−" under the table, or a grip's 删除), the bar goes with it, and with nothing left the front matter too (properties.mjs).
//
// Stage P2f: each change written is a step of the page's undo (`history`: the editor's, a side step among the text's),
// the front matter's source before it and after it kept in it; undone (Ctrl+Z, in the table where no words typed wait to
// be written, or on the page) the server is sent the source to put back (`restore`, through the same route, checked by
// the same hash), three ways against what the file holds now, and redone the same. A change or an undo the file refused
// (its front matter changed meanwhile, or someone else changed the same lines since) is a card of the editor's conflict
// panel (`conflicts`: 用文件里的, 复制我的文字), naming the property. Under review (`marks()`, the review's baseline's front
// matter, from changes/), what someone else added, changed and took out of it is marked red and green as the page's
// blocks are (rows.mjs), on the folded line too.
//
// It is a small editor of its own in the page (contenteditable="plaintext-only" cells in a contenteditable=false bar):
// every event of it stops at the window (FENCED), before the editor's keys, selection, paste, drag, box selection and
// undo see it, and is this module's alone; a key the workbench asked for (Ctrl+P…) still goes to it. No DOM change of
// the bar is any commit's: the editor reads blocks and units, and the bar has none. `readonly`: the read-only page's
// (folder-page.mjs): the table shown, nothing changed (no grip, no 添加属性).
//
// A Gallery document's page has the same bar and table, of its properties (the script in its head the server draws the bar of,
// src/formats/gallery-html/property-table.mjs): the same route, model and changes, the server writing them into its head alone.
// A value its head cannot hold ("</script", "<!--", "</head", "<body" in it: they would cut the head short) is refused, and said so.

const ROUTE = "/__gallery/md/properties";
const FENCED = ["keydown", "keyup", "keypress", "beforeinput", "input", "compositionstart", "compositionupdate", "compositionend", "paste", "copy", "cut", "mousedown", "mouseup", "pointerdown", "pointerup", "click", "dblclick", "auxclick", "contextmenu", "focusin", "focusout", "dragstart", "dragover", "dragenter", "drop", "selectstart"];
const BAR = ".doc-md-front, .doc-md-first";
const BUTTONS = ".doc-md-grip, .doc-md-tag-x, button.doc-md-check, .doc-md-add, .doc-md-less, .doc-md-fold, .doc-md-sum, .doc-md-unfold, .doc-md-first";
// The keys the table keeps with Ctrl or ⌘ held (what the browser does in a cell, or what the editor would do to the page).
const OWN_COMBOS = new Set(["a", "b", "c", "d", "e", "i", "k", "s", "u", "v", "x", "y", "z", "enter", "backspace", "delete", "arrowup", "arrowdown", "arrowleft", "arrowright", "home", "end", "tab", "escape", "/"]);
const NBSP = new RegExp(String.fromCharCode(160), "g");
const clean = (text) => text.replace(NBSP, " ");

/**
 * The bar of this page. `slug`: the document's id; `token`: the page's (its map's), with which a change is sent;
 * `readonly`: the read-only page's; `say(text, kind)`: a notice; `clearBlocks()`: the editor's selected blocks let go
 * (a press in the bar is no press on the page the editor hears); `isEditing()`: whether the page edits now (添加属性 only
 * then). The editor's page's besides (none on the read-only page): `history` ({ sideStep, undo(), redo() }: the page's undo, history.mjs), `conflicts` ({ add(entry), remove(key), show(node) }:
 * its conflict panel, conflicts.mjs, an entry of kind "property" settled by its own `decide(action)`), `wrote()` (a change
 * written: the review read again, changes/).
 */
export function createFrontBar({ slug, token = null, readonly = false, isEditing = () => !readonly, say = () => {}, clearBlocks = () => {}, history = null, conflicts = null, wrote = () => {} }) {
  addStyle(STYLE);
  // The editor's palette, for its tooltip and menu card on a page the editor does not run on (the read-only page).
  if (!document.querySelector("style[data-ge-palette]")) addStyle(TOKENS);
  const KEY = `gallery-md-front:${slug}`;
  const header = document.querySelector("main .doc-header");
  if (!header) return null;
  let bar = header.querySelector(":scope > .doc-md-front");
  let model = null;
  const ui = { fold: new Map(), pending: null, justMade: null };
  const live = new Set(); // identities ({ line }) moved as a change moves the rows
  let queue = Promise.resolve();
  let busy = 0; // changes on their way
  let placeAt = null; // where the caret goes in the cell focused next: "start" | "end"
  let rendering = false;
  let stale = null; // a write of someone else's read ({ html: its bar, asked: `drawn` as it was asked }), drawn once the reader has left the bar
  let drawn = 0; // the bars the answers of the page's own changes drew (send): a read of the file asked before one may be older than it
  let menu = null;
  let first = null; // 添加属性 beside 添加图标 (no property to show), made once, mounted as it first shows
  // Under review (marks()): the baseline's front matter (its model, linked; null for none) and the bar's two switches
  // (green: what was added and changed, red: what was taken out); null, nothing marked.
  let review = null;
  const held = new Set(); // the keys of this bar's cards in the conflict panel (the bar flagged while any stands)
  let cards = 0;

  const remembered = () => {
    try {
      return sessionStorage.getItem(KEY) === "1";
    } catch {
      return false;
    }
  };
  const remember = (open) => {
    try {
      if (open) sessionStorage.setItem(KEY, "1");
      else sessionStorage.removeItem(KEY);
    } catch {}
  };

  // ---------- the bar's element and its model ----------
  function adopt(element, draw = true) {
    bar = element;
    model = null;
    if (!bar) return;
    try {
      model = linkModel(JSON.parse(bar.getAttribute("data-md-model") ?? ""));
    } catch {
      model = null;
    }
    bar.setAttribute("data-js", "");
    bar.setAttribute("data-more", "");
    // No property to show: hidden (the server marks it so) unless the reader is making its first row (startFirst).
    bar.toggleAttribute("data-md-empty", noProperties(model) && !ui.pending);
    if (held.size > 0) bar.setAttribute("data-ge-flag", "conflict"); // a card of its own stands: the bar drawn anew flagged too
    const details = bar.querySelector(":scope > details");
    const open = Boolean(details?.open) || remembered() || Boolean(ui.pending);
    if (details) details.open = open;
    bar.toggleAttribute("data-open", open);
    if (open && draw) render();
    markLine();
    fitFront();
    sizes?.observe(bar);
    const line = bar.querySelector(".doc-md-line");
    if (line) sizes?.observe(line);
  }
  // The bar the server answered (its HTML, "" for none) in place of this one.
  function replaceBar(html) {
    const template = document.createElement("template");
    template.innerHTML = html;
    const next = template.content.querySelector(".doc-md-front");
    if (bar) sizes?.unobserve(bar);
    if (next) {
      if (bar?.isConnected) bar.replaceWith(next);
      else header.querySelector(".doc-title")?.after(next);
    } else {
      bar?.remove();
    }
    adopt(next, false);
    if (!offered()) hideFirst();
  }

  // ---------- folded: as many as fit ----------
  function fitFront() {
    const line = bar?.querySelector(".doc-md-line");
    if (!line || bar.hasAttribute("data-open")) return;
    const pairs = [...line.querySelectorAll(":scope > .doc-md-pair")];
    const more = line.querySelector(":scope > .doc-md-more");
    if (!more) return;
    const over = () => line.scrollWidth > line.clientWidth + 1;
    const count = (hidden) => {
      more.hidden = hidden === 0;
      more.textContent = `+${hidden}`;
    };
    for (const pair of pairs) {
      pair.hidden = false;
      pair.removeAttribute("data-shrink");
    }
    count(0);
    let shown = pairs.length;
    while (shown > 1 && over()) {
      pairs[--shown].hidden = true;
      count(pairs.length - shown);
    }
    if (over() && pairs[0]) pairs[0].setAttribute("data-shrink", "");
    else if (shown < pairs.length) {
      const next = pairs[shown];
      next.hidden = false;
      next.setAttribute("data-shrink", "");
      count(pairs.length - shown - 1);
      if (over() || next.scrollWidth > next.clientWidth + 1) {
        next.hidden = true;
        next.removeAttribute("data-shrink");
        count(pairs.length - shown);
      } else shown++;
    }
    for (const value of line.querySelectorAll(":scope > .doc-md-pair:not([hidden]) > .doc-md-v")) value.toggleAttribute("data-clipped", value.scrollWidth > value.clientWidth + 1 && value.dataset.type === "list");
    // Under review, a property marked among those "+N" stands for: marked too (green, or red for one taken out alone).
    const marked = pairs.filter((pair) => pair.hidden && (pair.dataset.diff || pair.hasAttribute("data-gone")));
    if (marked.some((pair) => pair.dataset.diff)) more.dataset.diff = "changed";
    else if (marked.length) more.dataset.diff = "gone";
    else delete more.dataset.diff;
  }
  const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(() => fitFront()) : null;
  // Fonts still loading say so as they come in. (Not document.fonts.ready: once it has resolved, reading it has the browser
  // work out the whole page's styles and layout there and then, 250 ms on 300 KB of Markdown as the editor starts.)
  document.fonts?.addEventListener?.("loadingdone", () => fitFront());
  // The type's size and the page's look (字号, 字体与布局) change the line's room as much as the window does.
  new MutationObserver(() => requestAnimationFrame(fitFront)).observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-doc-theme", ...Object.values(LOOK_ATTRIBUTES)] });

  // ---------- drawing the table ----------
  const table = () => bar?.querySelector(".doc-md-table");
  const navRows = () => [...(bar?.querySelectorAll(".doc-md-table > .doc-md-row:not([data-comment], [data-gone])") ?? [])];
  const focusIn = (row, col) => row?.querySelector(`.doc-md-cell[data-col="${col}"]:not([data-readonly]) .doc-md-focus`) ?? null;
  const rowNode = (row) => (row && row.dataset.line !== "pending" ? nodeAt(model, Number(row.dataset.line), Number(row.dataset.at)) : null);
  // What stands focused, as the table can find it again: a row's cell, "+", "−", 收起.
  const PARTS = { add: ".doc-md-add", less: ".doc-md-less", fold: ".doc-md-fold" };
  function identify(el) {
    if (!el || !bar?.contains(el)) return null;
    for (const [part, selector] of Object.entries(PARTS)) if (el.matches(selector)) return { part };
    const row = el.closest(".doc-md-row");
    const cell = el.closest(".doc-md-cell");
    if (!row || !cell) return null;
    return { line: row.dataset.line === "pending" ? "pending" : Number(row.dataset.line), col: cell.dataset.col };
  }
  function locate(id) {
    if (!id || !bar) return null;
    if (id.part) return bar.querySelector(PARTS[id.part]) ?? bar.querySelector(PARTS.add) ?? bar.querySelector(PARTS.fold);
    const row = bar.querySelector(`.doc-md-table > .doc-md-row[data-line="${id.line}"]`);
    return row ? focusIn(row, id.col) ?? focusIn(row, "key") ?? focusIn(row, "value") : null;
  }
  // What is focused in the bar, as it can be found again once drawn anew: its identity (its row's line moved as `moved`
  // says), what the reader typed in it and has not committed, where the caret stands.
  function capture(moved = null) {
    const active = document.activeElement;
    if (!active || !bar?.contains(active)) return null;
    const id = identify(active);
    if (!id) return null;
    if (typeof id.line === "number") id.line = shifted(id.line, moved);
    const selection = getSelection();
    const editing = active.matches("[contenteditable]");
    const offset = editing && selection.rangeCount && active.contains(selection.anchorNode) ? caretOffset(active) : null;
    const keyText = active.closest(".doc-md-row")?.querySelector('.doc-md-cell[data-col="key"]')?.textContent.trim() ?? null;
    return { id, text: editing ? clean(active.textContent) : null, typed: editing && active.dataset.typed === "1", offset, keyText };
  }
  // The cell a capture names, found again: by its row's line, when that row is still the one of its key (a write of
  // someone else's moves rows by what this page cannot tell), else the row of that key.
  function relocate(keep) {
    const el = locate(keep.id);
    if (!el || keep.keyText === null || typeof keep.id.line !== "number") return el;
    const keyOf = (node) => node?.closest(".doc-md-row")?.querySelector('.doc-md-cell[data-col="key"]')?.textContent.trim() ?? null;
    if (keyOf(el) === keep.keyText) return el;
    const row = [...(bar?.querySelectorAll(".doc-md-table > .doc-md-row:not([data-gone])") ?? [])].find((each) => keyOf(each.firstElementChild) === keep.keyText || each.querySelector('.doc-md-cell[data-col="key"]')?.textContent.trim() === keep.keyText);
    return row ? focusIn(row, keep.id.col) ?? focusIn(row, "key") ?? focusIn(row, "value") : null;
  }
  let carried = null; // what was focused in a bar send() replaced
  // The table drawn again; the focus where `target` says when `explicit` (a row just made), else where it was (what the
  // reader typed in a cell not committed yet and the caret kept), else at `target` (the cell a key or a click went to).
  function render(target = undefined, explicit = false) {
    if (!bar || !model) return;
    const details = bar.querySelector(":scope > details");
    if (!details) return;
    const keep = capture() ?? carried;
    carried = null;
    rendering = true;
    try {
      table()?.remove();
      details.insertAdjacentHTML("beforeend", tableHTML(model, ui, readonly, diffNow()));
      details.querySelector(":scope > .doc-md-props")?.remove();
      let el = explicit && target ? locate(target) : null;
      // What was typed in a row just written while it was on its way (its value, after its key): in the row it made.
      const moved = Boolean(el) && keep?.id?.line === "pending" && target.col === keep.id.col;
      const kept = !el && keep ? relocate(keep) : null;
      el = el ?? kept ?? (target ? locate(target) : null);
      if (el) {
        if ((kept || moved) && keep.typed && keep.text !== null && el.matches("[contenteditable]")) {
          el.textContent = keep.text;
          el.dataset.typed = "1";
        } else unmark(el); // the cell the caret goes to holds its words alone (a review's marks go from it)
        placeAt = (kept || moved ? keep.offset : null) ?? placeAt ?? "end";
        el.focus({ preventScroll: true });
      }
    } finally {
      rendering = false;
    }
  }
  // ---------- under review: what someone else changed (stage P2f) ----------
  // What the table marks now: the review's baseline compared with the front matter the page shows (null: nothing under
  // review, nothing changed, or a front matter the table only shows whole).
  function diffNow() {
    if (!review || !model || model.locked || (!review.green && !review.red)) return null;
    const diff = frontDiff(review.before, model);
    return diff.any ? { ...diff, before: review.before, green: review.green, red: review.red } : null;
  }
  // The folded line marked as the table is (rows.mjs lineMarks), and the bar's own bar in the margin while folded.
  function markLine() {
    const line = bar?.querySelector(".doc-md-line");
    if (!bar || !line) return;
    for (const ghost of line.querySelectorAll(":scope > .doc-md-pair[data-gone]")) ghost.remove();
    for (const pair of line.querySelectorAll(":scope > .doc-md-pair[data-diff]")) delete pair.dataset.diff;
    const diff = diffNow();
    if (diff) lineMarks(line, model, diff);
    const any = Boolean(line.querySelector(":scope > .doc-md-pair[data-diff], :scope > .doc-md-pair[data-gone]"));
    if (any) bar.dataset.diff = line.querySelector(":scope > .doc-md-pair[data-diff]") ? "changed" : "gone";
    else delete bar.dataset.diff;
  }
  // A cell the reader goes into holds its words alone: the marks in it go (its text, and where the caret is in it, kept),
  // as a block's words taken out go as the reader edits it (changes/).
  function unmark(el) {
    if (!el?.matches?.("[contenteditable]") || !el.querySelector(".doc-md-ins, .doc-md-del")) return;
    const selection = getSelection();
    const offset = selection.rangeCount && el.contains(selection.anchorNode) ? caretOffset(el) : null;
    el.textContent = el.textContent;
    if (offset !== null && document.activeElement === el) caretTo(el, offset);
  }

  const caretOffset = (el) => {
    const range = getSelection().getRangeAt(0);
    const head = document.createRange();
    head.selectNodeContents(el);
    head.setEnd(range.endContainer, range.endOffset);
    return head.toString().length;
  };
  function caretTo(el, where) {
    const range = document.createRange();
    if (typeof where === "number" && el.firstChild?.nodeType === 3) {
      range.setStart(el.firstChild, Math.min(where, el.firstChild.length));
      range.collapse(true);
    } else {
      range.selectNodeContents(el);
      range.collapse(where === "start");
    }
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
  function caretAt(el, end) {
    const selection = getSelection();
    if (!selection.rangeCount || !selection.isCollapsed) return false;
    const range = selection.getRangeAt(0);
    const part = document.createRange();
    part.selectNodeContents(el);
    if (end) part.setStart(range.endContainer, range.endOffset);
    else part.setEnd(range.startContainer, range.startOffset);
    return part.toString().length === 0;
  }

  // ---------- open and fold ----------
  function open(focusFirst = false) {
    const details = bar?.querySelector(":scope > details");
    if (!details) return;
    details.open = true;
    bar.setAttribute("data-open", "");
    remember(true);
    render(null);
    if (focusFirst) {
      placeAt = "end";
      (bar.querySelector(".doc-md-cell:not([data-readonly]) .doc-md-focus") ?? bar.querySelector(".doc-md-add, .doc-md-fold"))?.focus({ preventScroll: true });
    }
  }
  function fold() {
    closeMenu();
    const active = document.activeElement;
    run(() => {
      if (!ui.pending) return null;
      const op = commitPending();
      if (!op) ui.pending = null; // a row with no key (or one another has) goes as the table folds
      return op;
    }, { commit: active && bar?.contains(active) ? active : null, then: () => {
      ui.justMade = null;
      if (noProperties(model)) {
        active?.blur?.();
        dropMade();
        return null;
      }
      const details = bar?.querySelector(":scope > details");
      if (!details) return;
      details.open = false;
      bar.removeAttribute("data-open");
      remember(false);
      fitFront();
      bar.querySelector(":scope > details > summary")?.focus({ preventScroll: true });
      return null;
    } });
  }

  // ---------- changes, one at a time ----------
  // A job: what the focused cell holds committed first (`commit`), then `make()` (a change for the server, built from the
  // model as it is when its turn comes: an op, or null), then `then()`, the table drawn again (`focus`: where to).
  const track = (id) => {
    if (id && typeof id.line === "number") live.add(id);
    return id;
  };
  function run(make, { commit = null, then = null, focus = undefined } = {}) {
    const pending = commit ? cellChange(commit) : null;
    const target = focus && typeof focus.line === "number" ? track({ ...focus }) : focus;
    busy++;
    queue = queue.then(async () => {
      try {
        if (pending) await send(pending());
        const op = make?.();
        const answer = op ? await send(op) : null;
        const next = then?.(answer);
        if (next === null) return; // folded: nothing to draw
        if (bar?.hasAttribute("data-open")) render(next ?? target, next !== undefined);
      } catch (error) {
        console.error("[gallery] the property table:", error);
      } finally {
        if (target) live.delete(target);
        busy--;
        if (stale !== null && quiet()) takeStale();
        if (busy === 0) dropMade();
      }
    });
    return queue;
  }
  // Whether the bar can be drawn anew from the file now: no change on its way, the reader writing in none of it (words
  // typed in a cell, a row half made, its menu open).
  const quiet = () => busy === 0 && !(document.activeElement?.dataset?.typed === "1" && bar?.contains(document.activeElement)) && !ui.pending && !menu?.isOpen;

  // A change sent; the answer's bar drawn, every identity moved by it, a step of the page's undo (an undo's own, none).
  // Refused: a card of the conflict panel (changed: the front matter is not the one the page drew; clash: an undo whose
  // lines someone else changed since) or a notice.
  async function send(op) {
    // A restore needs no bar (the last property's deletion undone, a file with no front matter now: hash "").
    if (!op || (!model && op.op !== "restore")) return null;
    const body = { slug, hash: model?.hash ?? "", ...op };
    const name = op.label ?? labelOf(op); // the property it changes, as a card or an undo step names it
    const answer = await postAnswer(ROUTE, token, body);
    if (answer.ok) {
      if (answer.wrote && op.op !== "restore" && answer.front && answer.front.before !== answer.front.after) record({ ...answer.front, name });
      // Under review, the baseline's front matter as the reader's change left it (it takes the reader's change): marked by it.
      if (review && "baseline" in answer) review.before = answer.baseline ? linkModel(JSON.parse(answer.baseline)) : null;
      if (answer.wrote) wrote();
      const change = answer.change ?? null;
      if (change?.delta) {
        for (const id of live) id.line = shifted(id.line, change);
        ui.fold = new Map([...ui.fold].map(([line, shut]) => [shifted(line, change), shut]));
        if (ui.pending?.at) ui.pending.at = [shifted(ui.pending.at[0], change), ui.pending.at[1]];
        if (ui.justMade) ui.justMade = { ...ui.justMade, line: shifted(ui.justMade.line, change) };
      }
      if (typeof answer.bar === "string") {
        drawn++;
        if (bar?.hasAttribute("data-open")) remember(true);
        const keep = capture(change);
        rendering = true;
        try {
          replaceBar(answer.bar);
        } finally {
          rendering = false;
        }
        carried = keep ?? carried;
      }
      return answer;
    }
    if (answer.reason === "changed" || answer.reason === "clash") conflict(op, answer.reason, name);
    else if (answer.reason === "duplicate") say(t("已经有叫「{0}」的属性了", op.name ?? op.key ?? ""), "error");
    else if (["script-end", "comment", "head-end"].includes(answer.reason)) say(t("属性里不能写「</script」「<!--」「</head」「<body」：Gallery 文档把属性存在页面的 <head> 里，这几段字会把它截断。这处修改没有保存。"), "error");
    else say(failure(answer, t("这处修改没法写进 front matter，没有保存。")), "error");
    return answer;
  }

  // The property a change is of, as the reader knows it: its key, under the keys it is in ("hero › name"; an item its
  // number). Read off the model the change was made on.
  function labelOf(op) {
    if (op.op === "insert" && op.key && op.where === "end") return op.key;
    const node = op.at ? nodeAt(model, op.at[0], op.at[1]) : null;
    const parts = [];
    for (let at = node; at; at = at.container?.owner ?? null) parts.unshift(at.kind === "item" ? String((at.index ?? 0) + 1) : at.key);
    if (op.op === "insert" && op.key) parts.splice(Math.max(0, parts.length - 1), 1, op.key);
    return parts.filter(Boolean).join(" › ");
  }

  // ---------- the page's undo (stage P2f) ----------
  // A change written: one step of the page's undo, which puts the front matter's source back (`before`) and again
  // (`after`), each resolving false when the file refused it (the step goes then, history.mjs).
  function record(step) {
    history?.sideStep({ undo: () => replay(step, true), redo: () => replay(step, false) });
  }
  // An undo (`backwards`) or a redo of a step: the source to put back sent in turn, as a change is, checked by the hash of
  // the front matter the page drew from; the table opened to show it when folded (undo shows where it landed).
  function replay(step, backwards) {
    let done = false;
    return run(() => ({ op: "restore", from: backwards ? step.after : step.before, to: backwards ? step.before : step.after, label: step.name, undo: backwards ? "undo" : "redo" }), { then: (answer) => {
      done = Boolean(answer?.ok);
      if (done && answer.wrote && bar && !bar.hasAttribute("data-open")) {
        open(false);
        bar.scrollIntoView?.({ block: "nearest" });
      }
      return undefined;
    } }).then(() => done);
  }
  // Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z in the bar: in a cell holding words typed and not written yet (or that the browser's
  // undo took back, for its redo), the browser's own in the cell; else the page's, after what is on its way.
  function undoKey(event, el) {
    const letter = event.key.toLowerCase();
    if (!history || !(event.ctrlKey || event.metaKey) || event.altKey || (letter !== "z" && letter !== "y")) return false;
    const again = letter === "y" || event.shiftKey;
    if (event.isComposing || event.keyCode === 229) return true;
    if (el.matches?.("[contenteditable]") && (again ? Number(el.dataset.undone ?? 0) > 0 : unwritten(el))) return true;
    event.preventDefault();
    run(null, { then: () => {
      if (again) history.redo();
      else history.undo();
      return undefined;
    } });
    return true;
  }
  // Whether a cell holds words typed that are not in the file yet.
  function unwritten(el) {
    const row = el.closest(".doc-md-row");
    const text = clean(el.textContent);
    if (!row || row.dataset.line === "pending" || el.matches(".doc-md-tag-input")) return text.trim() !== "";
    const node = rowNode(row);
    if (!node) return false;
    if (el.closest(".doc-md-cell")?.dataset.col === "key") return text.trim() !== node.key;
    const value = node.multiline ? text.replace(/\n+$/, "") : text.replace(/\s*\n\s*/g, " ").trim();
    return value !== (node.type === "empty" ? "" : node.text ?? "");
  }

  // What a cell holds, as a change of the file (a builder run in its turn: the row found again by its moved line).
  function cellChange(el) {
    const row = el.closest(".doc-md-row");
    if (!row || !el.matches(".doc-md-text, .doc-md-tag-input")) return null;
    const col = el.closest(".doc-md-cell").dataset.col;
    const text = clean(el.textContent);
    if (row.dataset.line === "pending") {
      if (ui.pending) ui.pending[col === "key" ? "key" : "value"] = text;
      return null;
    }
    const id = track({ line: Number(row.dataset.line), at: Number(row.dataset.at) });
    const node = rowNode(row);
    if (!node) return null;
    if (el.matches(".doc-md-tag-input")) {
      el.textContent = "";
      const words = text.replace(/[,，]+$/, "").trim();
      if (!words) return null;
      return () => {
        live.delete(id);
        return { op: "tag-add", at: [id.line, id.at], text: words };
      };
    }
    if (col === "key") {
      const name = text.trim();
      if (!name || name === node.key) {
        el.textContent = node.key;
        delete el.dataset.typed;
        live.delete(id);
        return null;
      }
      if (node.container.members.some((other) => other !== node && other.key === name)) {
        el.textContent = node.key;
        delete el.dataset.typed;
        flashTip(row, t("已经有叫「{0}」的属性了", name));
        live.delete(id);
        return null;
      }
      return () => {
        live.delete(id);
        return { op: "rename", at: [id.line, id.at], name };
      };
    }
    const value = node.multiline ? text.replace(/\n+$/, "") : text.replace(/\s*\n\s*/g, " ").trim();
    if (value === (node.type === "empty" ? "" : node.text)) {
      live.delete(id);
      return null;
    }
    return () => {
      live.delete(id);
      return { op: "text", at: [id.line, id.at], text: value };
    };
  }

  // A row not in the file yet, where `place` ({ where, at, kind, lead }) says: the caret in its key (an item's: its value).
  function newRow(place) {
    ui.pending = { lead: [], key: "", value: "", ...place };
    return { line: "pending", col: place.kind === "item" ? "value" : "key" };
  }
  // The row half made written, when it has a key (an item: a value) that no other of its level has.
  function commitPending() {
    const pending = ui.pending;
    if (!pending) return null;
    const key = pending.key.trim();
    const value = pending.value.trim();
    if (pending.kind === "item" ? !value : !key) return null;
    const node = pending.at ? nodeAt(model, pending.at[0], pending.at[1]) : null;
    const place = placeOf(model, node, pending.where);
    if (pending.kind !== "item" && place.kind === "entry" && siblingsOf(model, place.parentRef).some((other) => other.key === key)) {
      pending.invalid = true;
      flashTip(table(), t("已经有叫「{0}」的属性了", key));
      return null;
    }
    ui.pending = null;
    return { op: "insert", where: pending.where, at: pending.at ?? null, key, value };
  }
  // Whether a row half made is a key of the top level called title (written with its value: once in the file, it is the
  // big title, no row of the table).
  const titled = (pending) => {
    if (pending.kind === "item" || pending.key.trim() !== "title") return false;
    const node = pending.at ? nodeAt(model, pending.at[0], pending.at[1]) : null;
    return placeOf(model, node, pending.where).parentRef === null;
  };
  // After a row is written, Enter in its value goes on with another of its kind right under it.
  const goOn = (made) => newRow({ where: "below", at: [made.line, made.col], kind: made.kind === "item" ? "item" : "entry", lead: made.kind === "item" ? made.lead : blank(made.lead ?? []) });

  // ---------- the menu of a row's grip ----------
  const menuCard = readonly ? null : createMenu();
  function openMenu(row) {
    closeMenu();
    const node = rowNode(row);
    const grip = row?.querySelector(":scope > .doc-md-grip");
    if (!node || !grip) return;
    grip.setAttribute("aria-expanded", "true");
    const firstOf = row.dataset.first ? row.dataset.first.split(":").map(Number) : null;
    const lead = row.dataset.lead ? row.dataset.lead.split(",") : [];
    const owner = firstOf ? nodeAt(model, firstOf[0], firstOf[1]) : null;
    const id = { line: node.line, at: node.col };
    const insert = (where) => () => {
      track(id);
      run(null, { then: () => {
        live.delete(id);
        return newRow({ where, at: [id.line, id.at], kind: node.kind === "item" ? "item" : "entry", lead: where === "above" && node.inline ? lead : blank(lead) });
      } });
    };
    const items = [
      { label: t("在上方插入"), icon: ICON.above, run: insert("above") },
      { label: t("在下方插入"), icon: ICON.below, run: insert("below") },
      { label: t("删除"), icon: ICON.trash, danger: true, disabled: Boolean(node.referenced), note: node.referenced ? why("referenced") : undefined, run: () => run(() => ({ op: "remove", at: [id.line, id.at] }), { focus: null }) },
    ];
    if (owner) {
      const item = { line: owner.line, at: owner.col };
      const maps = owner.container.members.every((member) => member.type === "map");
      items.push(
        { separator: true },
        { label: t("在下面加一项"), icon: ICON.below, run: () => {
          track(item);
          run(null, { then: () => {
            live.delete(item);
            return newRow({ where: "item", at: [item.line, item.at], kind: maps ? "mapItem" : "item", lead: [...blank(lead.slice(0, firstOf[2])), String(owner.index + 2)] });
          } });
        } },
        { label: t("删除第 {0} 项", owner.index + 1), icon: ICON.trash, danger: true, disabled: Boolean(owner.referenced), run: () => run(() => ({ op: "remove", at: [item.line, item.at] })) },
      );
    }
    menu = menuCard;
    menuCard.open(items, grip.getBoundingClientRect(), { side: "right", highlight: false, label: t("这一项的菜单"), onClose: () => {
      for (const each of document.querySelectorAll('.doc-md-grip[aria-expanded="true"]')) each.setAttribute("aria-expanded", "false");
      menu = null;
    } });
  }
  function closeMenu() {
    if (menu?.isOpen) menu.close();
    menu = null;
  }

  // ---------- tips: why a value only shows, a key refused ----------
  let tipped = null;
  function flashTip(target, text) {
    if (!target) return;
    showTooltipAt(target.getBoundingClientRect(), text);
    setTimeout(hideTooltip, 1800);
  }
  document.addEventListener("pointerover", (event) => {
    const target = event.target?.closest?.(".doc-md-front [data-tip]");
    if (target === tipped) return;
    tipped = target;
    if (target) tooltipAt(target.getBoundingClientRect(), target.dataset.tip);
    else hideTooltip();
  });

  // ---------- a change the file refused: a card of the editor's conflict panel (stage P2f) ----------
  // What the reader wrote of it (copied by 复制我的文字), the property it is of (named by the card), and the file's value
  // of that property now (read again: the card shows both, as a block's does), which 用文件里的 draws.
  const escapeWords = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  function conflict(op, reason, name) {
    const mine = op.op === "text" ? op.text : op.op === "rename" ? op.name : op.op === "tag-add" ? op.text : op.op === "insert" ? [op.key, op.value].filter(Boolean).join(": ") : "";
    const node = op.at && op.op !== "restore" ? nodeAt(model, op.at[0], op.at[1]) : null;
    const path = node && op.op !== "insert" ? pathKey(node) : null;
    if (!conflicts) return void say(t("属性「{0}」没有保存：文件里的属性在你改的时候被改过了。", name), "error");
    const key = `p${++cards}`;
    const entry = {
      key, kind: "property", reason, name, step: op.undo ?? null,
      node: () => (bar?.isConnected ? bar : null), // what the card flags and 定位 goes to: the bar as it stands now
      ...(mine ? { mine: escapeWords(mine) } : {}),
      decide: async (action) => {
        if (action !== "theirs") return false;
        held.delete(key);
        await reload(true);
        return true;
      },
    };
    held.add(key);
    bar?.setAttribute("data-ge-flag", "conflict");
    conflicts.add(entry);
    // The file's value of that property now, beside the reader's (a key renamed: its key).
    if (!path || !mine) return;
    fileBar().then((html) => {
      const now = html ? modelOf(html) : null;
      const found = now ? [...nodesOf(now)].find((each) => pathKey(each) === path) : null;
      const theirs = found ? (op.op === "rename" ? found.key : isGroup(found) ? "" : shortOf(found)) : "";
      if (held.has(key) && theirs && theirs !== mine) conflicts.add({ ...entry, theirs: escapeWords(theirs) });
    });
  }
  // The bar as the file is now (its HTML, "" for none; null when it could not be read), and a bar's model.
  async function fileBar() {
    try {
      const answer = await (await fetch(workspaceAddress(`${ROUTE}?doc=${encodeURIComponent(slug)}`), { cache: "no-store" })).json();
      return answer?.ok && typeof answer.bar === "string" ? answer.bar : null;
    } catch {
      return null;
    }
  }
  function modelOf(html) {
    const template = document.createElement("template");
    template.innerHTML = html;
    try {
      return linkModel(JSON.parse(template.content.querySelector(".doc-md-front")?.getAttribute("data-md-model") ?? ""));
    } catch {
      return null;
    }
  }

  // ---------- someone else's write ----------
  async function reload(force = false) {
    const asked = drawn;
    const html = await fileBar();
    if (html === null) return;
    const now = bar?.getAttribute("data-md") ?? "";
    const next = /data-md="([0-9a-f]+)"/.exec(html)?.[1] ?? "";
    if (!force && now === next) return;
    stale = { html, asked };
    // Drawn now unless the reader is writing in it: their change goes first, refused as the front matter is not the one
    // they saw (a card), or once they leave it.
    if (force || quiet()) return takeStale(force);
  }
  function takeStale(force = false) {
    const read = stale;
    stale = null;
    if (read === null) return;
    // Asked before a change of the page's own was answered (its bar drawn since: `drawn`), the read may hold the front matter
    // before that change, or the one a change of the page's own wrote that the page has gone past since (read after that
    // change wrote, answered before its answer came, and kept while the reader went on in the bar): drawn now, the table would
    // be the file as it was some changes ago and the caret lost (5a-G: scenario folderProperties, tests/unit/front-bar.mjs).
    // The file read again instead, as it is now: someone else's write is in it still, drawn by that read.
    if (read.asked !== drawn) return reload(force);
    const { html } = read;
    // The very bar the page draws now (read while a change of the page's own was on its way, which its answer drew since):
    // nothing to draw, a row half made and where Enter goes on kept.
    if (!force && bar && /data-md="([0-9a-f]+)"/.exec(html)?.[1] === bar.getAttribute("data-md")) return;
    ui.pending = null;
    ui.justMade = null;
    const keep = capture();
    replaceBar(html);
    carried = keep;
    if (bar?.hasAttribute("data-open")) render();
    carried = null;
  }
  if (!readonly) {
    new MutationObserver(() => reload()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-ge-pulls"] });
    // The big title renamed on the page: its commit may have written the properties' title too (a Gallery document's title
    // row that said the old title follows it; a Markdown file's title in its front matter is it), so that the front matter the
    // bar drew from is not the file's any more and the next change would be refused as someone else's. Read again once the
    // page is saved with another title than the one last seen.
    const titleWords = () => header?.querySelector(":scope > .doc-title")?.textContent ?? "";
    let titled = titleWords();
    new MutationObserver(() => {
      if (document.documentElement.getAttribute("data-ge-save") !== "saved") return;
      const now = titleWords();
      if (now === titled) return;
      titled = now;
      reload();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-ge-save"] });
  }

  // ---------- no property to show: 添加属性 beside 添加图标 ----------
  // A bar with no property to show (made on the page for the first property, hash "", or the file's with nothing but the
  // title), left with no row half made and not focused: gone (made here) or hidden again (the file's), 添加属性 offered.
  function dropMade() {
    if (!bar || !noProperties(model) || ui.pending || (document.activeElement && bar.contains(document.activeElement))) return;
    if (model.hash === "") {
      sizes?.unobserve(bar);
      bar.remove();
      adopt(null);
    } else bar.setAttribute("data-md-empty", "");
  }
  // Whether 添加属性 is offered: the page edits and shows no property (no bar, or the file's hidden one).
  const offered = () => !readonly && isEditing() && (!bar || bar.hasAttribute("data-md-empty")) && Boolean(header.querySelector(":scope > .doc-title"));
  const PLUS_MARK = `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.75v10.5M4.75 10h10.5"/></svg>`;
  let shown = false;
  function showFirst() {
    if (!offered()) return hideFirst();
    if (!first) first = element("div", { class: "doc-md-first", role: "button", tabindex: "0", contenteditable: "false", html: `${PLUS_MARK}${escapeHtml(t("添加属性"))}` });
    if (!first.isConnected) mount(first);
    placeFirst();
    if (!shown) requestAnimationFrame(() => { if (shown) first?.setAttribute("data-shown", ""); });
    shown = true;
  }
  function hideFirst() {
    shown = false;
    first?.removeAttribute("data-shown");
  }
  // On the right of the page's icon (centred on it) when there is one; else on the right of 添加图标 (the icon component's
  // .ge-add-icon, shown by the same pointer: placed again once it is), on its line.
  function placeFirst() {
    if (!first) return;
    const icon = header.querySelector(`:scope > .${PAGE_ICON}`);
    let left;
    let top;
    if (icon) {
      const box = icon.getBoundingClientRect();
      left = box.right + 8;
      top = box.top + (box.height - 28) / 2;
    } else {
      const add = document.querySelector(".ge-add-icon");
      const beside = add?.isConnected ? add.getBoundingClientRect() : null;
      if (beside && beside.width > 0) {
        left = beside.right + 2;
        top = beside.top;
      } else {
        // Where 添加图标 stands (components/icon/page.mjs showAdd) and about as wide.
        const title = header.querySelector(":scope > .doc-title");
        const range = document.createRange();
        range.selectNodeContents(title);
        const text = range.getClientRects()[0] ?? title.getBoundingClientRect();
        left = text.left - 8 + 104;
        top = header.firstElementChild.getBoundingClientRect().top - 28 - 6;
      }
    }
    first.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }
  if (!readonly) {
    // With the pointer in the header (40px above and left of it too, where 添加图标 stands) or on the control itself.
    document.addEventListener("mousemove", (event) => {
      if (!offered() || event.buttons) return hideFirst();
      if (first?.contains(event.target)) return;
      const box = header.getBoundingClientRect();
      const near = event.clientY >= box.top - 40 && event.clientY <= box.bottom && event.clientX >= box.left - 40 && event.clientX <= box.right;
      if (!near) return hideFirst();
      showFirst();
      requestAnimationFrame(() => { if (shown) placeFirst(); }); // after 添加图标 took its place for the same move
    }, { passive: true, capture: true });
    document.defaultView?.addEventListener("scroll", () => { if (shown) placeFirst(); }, { passive: true, capture: true });
  }
  const escapeHtml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  // The first property: the file's hidden bar shown (a front matter with nothing but the title), or a bar made on the page
  // for it alone (an empty model, hash ""), its row half made.
  function startFirst() {
    hideFirst();
    ui.pending = { where: "end", at: null, kind: "entry", lead: [], key: "", value: "" };
    if (bar) {
      adopt(bar);
    } else {
      const made = document.createElement("div");
      made.className = "doc-md-front";
      made.setAttribute("contenteditable", "false");
      made.setAttribute("data-md-kind", "yaml");
      made.setAttribute("data-md-model", JSON.stringify({ kind: "yaml", hash: "", locked: "", addAt: 0, rows: [] }));
      made.innerHTML = `<details open><summary><span class="doc-md-line"><span class="doc-md-more" hidden></span></span></summary></details>`;
      header.querySelector(":scope > .doc-title")?.after(made);
      adopt(made);
    }
    if (!bar?.hasAttribute("data-open")) open(false);
    const target = locate({ line: "pending", col: "key" });
    placeAt = "end";
    target?.focus({ preventScroll: true });
  }

  // ---------- the bar's events (FENCED: the window hands them here, and no one else hears them) ----------
  function onFocusOut(event) {
    if (rendering) return;
    const el = event.target;
    if (!el.matches?.(".doc-md-focus")) return;
    const row = el.closest(".doc-md-row");
    const toward = event.relatedTarget && bar?.contains(event.relatedTarget) ? event.relatedTarget : null;
    const leaving = !(toward && row?.contains(toward));
    if (row?.dataset.line === "pending") {
      const col = el.closest(".doc-md-cell").dataset.col;
      if (ui.pending) ui.pending[col === "key" ? "key" : "value"] = clean(el.textContent);
      const keyDone = col === "key" && ui.pending?.key.trim() && !titled(ui.pending);
      if (!leaving && !keyDone) return;
      const focus = toward ? identify(toward) : null;
      let made = null;
      run(() => {
        if (!ui.pending) return null;
        const pending = ui.pending;
        const op = commitPending();
        if (op) {
          made = pending;
          return op;
        }
        if (!leaving) return null;
        if (!pending.key.trim() && !pending.value.trim()) ui.pending = null;
        else pending.invalid = true;
        return null;
      }, { focus: focus ?? undefined, then: (answer) => {
        if (!made || !answer?.ok || !answer.made) return undefined;
        ui.justMade = { ...answer.made, kind: made.kind, lead: made.lead };
        return focus?.line === "pending" ? { line: answer.made.line, col: focus.col } : undefined;
      } });
      return;
    }
    const change = cellChange(el);
    if (!change) return;
    const focus = toward ? identify(toward) : undefined;
    run(change, { focus });
  }
  function onFocusIn(event) {
    const el = event.target;
    clearBlocks();
    unmark(el);
    if (placeAt !== null && el.matches?.("[contenteditable]")) caretTo(el, placeAt);
    placeAt = null;
    const line = el.closest?.(".doc-md-row")?.dataset.line;
    if (ui.justMade && line !== "pending" && Number(line) !== ui.justMade.line) ui.justMade = null;
  }
  function onInput(event) {
    const el = event.target;
    if (!el.matches?.("[contenteditable]")) return;
    el.dataset.typed = "1";
    // The browser's own undo in the cell, counted: its redo stays the browser's while there is one (undoKey).
    const kind = event.inputType ?? "";
    if (kind === "historyUndo") el.dataset.undone = String(Number(el.dataset.undone ?? 0) + 1);
    else if (kind === "historyRedo") el.dataset.undone = String(Math.max(0, Number(el.dataset.undone ?? 0) - 1));
    else delete el.dataset.undone;
    const row = el.closest(".doc-md-row");
    if (row?.dataset.line === "pending" && ui.pending) ui.pending[el.closest(".doc-md-cell").dataset.col === "key" ? "key" : "value"] = clean(el.textContent);
    // A comma typed in a list's cell (an input method's "，" too, which comes with no key of its own): a tag.
    if (el.matches(".doc-md-tag-input") && !event.isComposing && /[,，]/.test(el.textContent)) {
      const words = clean(el.textContent).split(/[,，]/);
      const rest = words.pop();
      const done = words.map((each) => each.trim()).filter(Boolean);
      el.textContent = rest;
      if (done.length) addTags(el, done);
    }
  }
  function addTags(el, words) {
    const row = el.closest(".doc-md-row");
    const id = track({ line: Number(row.dataset.line), at: Number(row.dataset.at) });
    words.forEach((text, index) => run(() => {
      if (index === words.length - 1) live.delete(id);
      return { op: "tag-add", at: [id.line, id.at], text };
    }));
  }

  function onKeydown(event) {
    const el = event.target;
    if (event.key === "Escape" && menu?.isOpen) {
      event.preventDefault();
      closeMenu();
      return;
    }
    if (first?.contains(el)) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        startFirst();
      }
      return;
    }
    if (!bar?.contains(el)) return;
    if (undoKey(event, el)) return;
    if (el.matches("summary") && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      open(true);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      fold();
      return;
    }
    if (!el.matches(".doc-md-focus") || event.isComposing || event.keyCode === 229) return;
    if (el.matches(".doc-md-sum, .doc-md-unfold") && (event.key === "Enter" || event.key === " ")) return; // their click
    const row = el.closest(".doc-md-row");
    const col = el.closest(".doc-md-cell").dataset.col;
    const rows = navRows();
    const index = rows.indexOf(row);
    const line = row.dataset.line === "pending" ? "pending" : Number(row.dataset.line);
    const at = Number(row.dataset.at);
    const go = (target, where = "end") => {
      if (!target) return;
      event.preventDefault();
      placeAt = where;
      target.focus({ preventScroll: true });
    };
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === "s") {
      event.preventDefault();
      el.blur();
      return;
    }
    if (el.matches(".doc-md-tag-input")) {
      if ((event.key === "Enter" || event.key === "," || event.key === "，") && clean(el.textContent).trim()) {
        event.preventDefault();
        const change = cellChange(el);
        if (change) run(change, { focus: { line, col: "value" } });
        return;
      }
      if (event.key === "Backspace" && el.textContent === "") {
        const node = nodeAt(model, line, at);
        if (node?.items?.length) {
          event.preventDefault();
          run(() => ({ op: "tag-remove", at: [line, at], index: node.items.length - 1 }), { focus: { line, col: "value" } });
        }
        return;
      }
    }
    if (event.key === "Enter") {
      if (event.shiftKey && el.hasAttribute("data-multiline")) return;
      event.preventDefault();
      if (line === "pending") {
        const pending = ui.pending;
        if (pending) pending[col === "key" ? "key" : "value"] = clean(el.textContent);
        // A key of the top level called title is the big title once written: its value first, then the row goes.
        if (col === "key" && pending && titled(pending)) return go(focusIn(row, "value"));
        let made = null;
        run(() => {
          const kind = ui.pending?.kind;
          const half = ui.pending;
          const op = commitPending();
          if (op) {
            made = half;
            return op;
          }
          if (ui.pending) ui.pending.invalid = kind !== "item" && Boolean(ui.pending.key.trim());
          return null;
        }, { then: (answer) => {
          if (!made || !answer?.ok || !answer.made) return { line: "pending", col: ui.pending?.kind === "item" ? "value" : col };
          ui.justMade = { ...answer.made, kind: made.kind, lead: made.lead };
          return col === "key" && made.kind !== "item" ? { line: answer.made.line, col: "value" } : goOn(ui.justMade);
        } });
        return;
      }
      if (col === "key" && focusIn(row, "value")) return go(focusIn(row, "value"));
      if (col === "value" && ui.justMade && ui.justMade.line === line) {
        const made = track({ ...ui.justMade });
        run(null, { commit: el, then: () => {
          live.delete(made);
          return goOn(made);
        } });
        return;
      }
      for (let k = index + 1; k < rows.length; k++) {
        const target = focusIn(rows[k], "value") ?? focusIn(rows[k], "key");
        if (target) return go(target);
      }
      run(null, { commit: el, then: () => newRow({ where: "end", at: null, kind: "entry", lead: [] }) });
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (mod || event.altKey || event.shiftKey) return; // the browser's: a selection widened in the cell
      const up = event.key === "ArrowUp";
      if (el.hasAttribute("data-multiline") && !caretAt(el, !up)) return;
      for (let k = index + (up ? -1 : 1); k >= 0 && k < rows.length; k += up ? -1 : 1) {
        const target = focusIn(rows[k], col);
        if (target) return go(target);
      }
      event.preventDefault();
      return;
    }
    if (event.key === "ArrowRight" && col === "key" && caretAt(el, true) && focusIn(row, "value")) return go(focusIn(row, "value"), "start");
    if (event.key === "ArrowLeft" && col === "value" && (el.matches("button") || caretAt(el, false)) && focusIn(row, "key")) return go(focusIn(row, "key"));
    if (event.key === "Backspace" && clean(el.textContent) === "" && (col === "key" || (line === "pending" && ui.pending?.kind === "item"))) {
      const empty = line === "pending" ? !ui.pending?.value.trim() || ui.pending?.kind === "item" : nodeAt(model, line, at)?.type === "empty";
      if (!empty) return;
      event.preventDefault();
      const above = rows[index - 1];
      const target = identify(above ? focusIn(above, "value") ?? focusIn(above, "key") : null);
      if (line === "pending") {
        ui.pending = null;
        render(target, true);
        return;
      }
      run(() => ({ op: "remove", at: [line, at] }), { focus: target ?? null });
    }
  }

  function onClick(event) {
    const target = event.target;
    if (first?.contains(target)) return startFirst();
    if (!bar?.contains(target)) return;
    if (held.size > 0) conflicts?.show?.(target); // flagged: its card shown, as a click on a flagged block shows the block's
    const summary = target.closest("summary");
    if (summary && !bar.hasAttribute("data-open")) {
      event.preventDefault();
      open(false);
      return;
    }
    if (readonly && target.closest(".doc-md-fold")) return fold();
    const active = document.activeElement && bar.contains(document.activeElement) ? document.activeElement : null;
    if (target.closest(".doc-md-fold")) return fold();
    if (target.closest(".doc-md-add")) {
      return run(null, { commit: active, then: () => newRow({ where: "end", at: null, kind: "entry", lead: [] }) });
    }
    // "−": the last row goes, the one half made if there is one (nothing written), else the last property (its why while
    // another refers to it); the bar with it when it was the last (dropMade, and the server's empty bar).
    const less = target.closest(".doc-md-less");
    if (less) {
      if (less.getAttribute("aria-disabled") === "true") return flashTip(less, why("referenced"));
      if (ui.pending) {
        ui.pending = null;
        render(null, true);
        dropMade();
        return undefined;
      }
      return run(() => {
        const node = lastProperty(model);
        return node && !node.referenced ? { op: "remove", at: [node.line, node.col] } : null;
      }, { commit: active, focus: null });
    }
    const row = target.closest(".doc-md-row");
    if (!row) return;
    const id = { line: Number(row.dataset.line), at: Number(row.dataset.at) };
    const toggle = target.closest(".doc-md-sum, .doc-md-unfold");
    if (toggle) {
      track(id);
      return run(null, { commit: active, then: () => {
        live.delete(id);
        const node = nodeAt(model, id.line, id.at);
        if (node && isGroup(node)) ui.fold.set(node.line, !folded(ui, node));
        return { line: id.line, col: "value" };
      } });
    }
    if (readonly) return;
    const x = target.closest(".doc-md-tag-x");
    if (x) {
      const index = Number(x.closest(".doc-md-tag").dataset.item);
      track(id);
      return run(() => {
        live.delete(id);
        return { op: "tag-remove", at: [id.line, id.at], index };
      }, { commit: active, focus: { line: id.line, col: "value" } });
    }
    if (target.closest("button.doc-md-check:not(:disabled)")) {
      track(id);
      return run(() => {
        live.delete(id);
        const node = nodeAt(model, id.line, id.at);
        return node ? { op: "bool", at: [id.line, id.at], on: !node.on } : null;
      }, { commit: active, focus: { line: id.line, col: "value" } });
    }
    if (target.closest(".doc-md-grip")) {
      // Its menu open: the second press closes it (the user's of 2026-12-16; the press outside leaves a grip's to its click).
      if (menu?.isOpen && target.closest(".doc-md-grip").getAttribute("aria-expanded") === "true") return closeMenu();
      if (active) {
        track(id);
        return run(null, { commit: active, then: () => {
          live.delete(id);
          requestAnimationFrame(() => openMenu(bar?.querySelector(`.doc-md-table > .doc-md-row[data-line="${id.line}"]`)));
          return undefined;
        } });
      }
      return openMenu(row);
    }
    const cell = target.closest(".doc-md-cell:not([data-readonly])");
    const focusable = cell?.querySelector(".doc-md-focus");
    if (focusable && !target.closest(".doc-md-focus") && document.activeElement !== focusable) {
      placeAt = "end";
      focusable.focus();
    }
  }

  function route(event) {
    switch (event.type) {
      case "focusout": return onFocusOut(event);
      case "focusin": return onFocusIn(event);
      case "input": return onInput(event);
      case "keydown": {
        onKeydown(event);
        relayCombo(event);
        return;
      }
      case "mousedown":
        if (event.target.closest?.(BUTTONS)) event.preventDefault();
        return;
      case "pointerdown":
        hideTooltip();
        if (menu?.isOpen && !event.target.closest?.(".doc-md-grip")) closeMenu();
        return;
      case "click": return onClick(event);
      case "compositionend":
        // The input method's comma, committed: a tag (its input came while composing).
        if (event.target.matches?.(".doc-md-tag-input")) onInput({ target: event.target, isComposing: false });
        return;
      case "paste": {
        // Words alone, on one line in a cell of one line.
        const el = event.target.closest?.("[contenteditable]");
        if (!el) return event.preventDefault();
        event.preventDefault();
        const text = clean(event.clipboardData?.getData("text/plain") ?? "");
        document.execCommand("insertText", false, el.hasAttribute("data-multiline") ? text : text.replace(/\s*[\r\n]+\s*/g, " "));
        return;
      }
      case "dragstart":
      case "drop":
        event.preventDefault();
        return;
      default:
    }
  }
  // A key the workbench asked for (it hears the page's keys at the window, which this bar's never reach): handed to it.
  function relayCombo(event) {
    if (event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey || event.altKey)) return;
    if (OWN_COMBOS.has(event.key.toLowerCase()) && !event.altKey) return;
    if (event.altKey && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "m") return; // 批注: no notes here
    window.dispatchEvent(new KeyboardEvent("keydown", { key: event.key, code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, shiftKey: event.shiftKey, bubbles: false }));
  }

  for (const type of FENCED) {
    window.addEventListener(type, (event) => {
      const target = event.target;
      if (!(target instanceof Node) || target === window) return;
      const element = target.nodeType === 1 ? target : target.parentElement;
      if (!element?.closest?.(BAR)) return;
      if (!readonly) event.stopPropagation();
      route(event);
    }, true);
  }
  // A press outside the bar while its menu is open closes it; leaving the bar draws a write of someone else's.
  document.addEventListener("pointerdown", (event) => {
    if (menu?.isOpen && !event.target.closest?.(".ge-pop") && !event.target.closest?.(BAR)) closeMenu();
  }, true);
  document.addEventListener("focusin", (event) => {
    if (stale !== null && busy === 0 && !bar?.contains(event.target) && !ui.pending) takeStale();
  });
  document.addEventListener("toggle", (event) => {
    if (!bar || event.target !== bar.querySelector(":scope > details")) return;
    const opened = event.target.open;
    bar.toggleAttribute("data-open", opened);
    remember(opened);
    if (opened && !table()) render(null);
    fitFront();
  }, true);

  adopt(bar);
  const api = {
    /** The bar's element now (null for none), its model (the tests' and a look's). */
    get bar() { return bar; },
    get model() { return model; },
    /** Whether a change is on its way. */
    get busy() { return busy > 0; },
    /** Resolves once every change on its way is answered (the page's undo waits for it). */
    settled: () => queue,
    reload,
    /**
     * What a review marks (changes/, as it draws): { before (the baseline's front matter's model, the page's form: JSON,
     * null for none), green, red (the review bar's switches) }, or null (nothing under review, 显示变更 off, the page as it
     * was before shown over the page): the table and the folded line marked again.
     */
    marks(state) {
      let before = null;
      try { before = state?.before ? linkModel(JSON.parse(state.before)) : null; } catch {}
      const next = state ? { before, green: Boolean(state.green), red: Boolean(state.red) } : null;
      if (!review && !next) return;
      review = next;
      if (!bar) return;
      if (bar.hasAttribute("data-open") && !rendering) render();
      markLine();
      fitFront();
    },
  };
  window.__galleryFrontBar = api; // the scenarios' look
  return api;
}
