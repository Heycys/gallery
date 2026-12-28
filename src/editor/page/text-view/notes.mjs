import { NOTE_ICON } from "../../components/icons.mjs";
import { TEXT_MOST, newAnnotationId, tidy } from "../../../shared/annotations.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { statusOf } from "../../../shared/note-status.mjs";
import { fadeGoing, goesIn, tickOff } from "../note-going.mjs";
import { closeCard, openCard } from "../data-view/cards.mjs";
import { el } from "../data-view/tree.mjs";
import { ICONS } from "../menu.mjs";
import { hideTooltip, shortcut, tooltip, tooltipAt } from "../tooltip.mjs";
import { addStyle } from "../ui.mjs";
import { keySaid } from "../own-menu.mjs";
import { addTextMenuRows } from "./line-ref.mjs";

// 批注 on a Markdown file's source view (md-notes-source; docs/folders.md "Notes on a Markdown file"): the same notes as its
// document view's (the same route, /__gallery/edit/annotations, the same annotations.json in the data folder, on the blocks its
// document's pages see: their shadow ids, never in the .md), so that switching views shows the same ones. What this page does with
// them, with nothing of the file written (no commit, no source-edit) and nothing of B2's edit right or B3's saver asked:
//   - the session's `annotate` ({ refresh } -> { ok, count }) and `annotations` (list, locate, away, place, remove, copy, copyOne,
//     resolve, reopen, review, clearDone, clear): the workbench's list, 复制批注, its ··· and Ctrl+Alt+M work as on the document's
//     page, its rows with the .md's lines each note is on (`lines`, `stale`: the server's);
//   - the marks (src/editor/surface/notes.mjs): a dot in the line numbers at each note's first line (the note's first line of words
//     over it as the pointer rests there; a press opens its card), its words marked where the page finds them in its lines (an
//     exact note), else its lines' background (a note on a block); the one located or open the stronger; drawn only where the lines
//     the server answered are of the text the editor holds (the version of the file it is), else the marks drawn last, mapped
//     through what changed, until they are; a file with none loads none of it (D14: config.notes.any false, nothing asked);
//   - a note made of a selection of the source: a button with the note's icon alone at the selection's end, Ctrl+Alt+M (⌘⌥M),
//     the editor's menu's 批注; a card for its words (Enter or Ctrl+Enter keeps it, Shift+Enter a new line, Esc, a press outside
//     or the window losing the focus keeps what it holds and closes it); sent as `put.source` { start, end, base } (the
//     selection's offsets of the editor's text, the version of the file it is: the server makes the anchor, D7), what waits of
//     the reader's typing written first (the saver flushed and settled: the offsets are of a text the file holds); refused
//     "none" (no block's words there: the front matter, a blank line), said in the card, the words kept in it; "moved" (the file
//     changed meanwhile) tried once more once its text is in the editor;
//   - a note's card from its dot or the list (its words rewritten, its 删除批注 and, while it is open, its 标为已完成: the same button as
//     on a document's card, note-going.mjs, its check drawn and the card gone; where it stands said: 已完成). A new note's card has
//     neither: written for the first time, it is closed by whatever takes the keys from it;
//   - 重新指定位置 (the list's place): the next selection's 批注 puts it there, its words and status kept;
//   - a file shown as its text (`raw`: past 2 MB, not UTF-8, too slow or heavy to read; md-notes-raw, D6): those it has listed,
//     copied, located (one whose lines may be out of date, `stale`, shown there all the same, said so), marked where the server
//     found their words in its lines (the words there, as an exact one's), their words rewritten, done, resolved and
//     deleted as anywhere; none made nor placed again: the selection's button greyed, its tip, Ctrl+Alt+M and the menu's row saying
//     why (rawSaid).
// Told by the stream ("notes <version>": ./index.mjs, src/server/folder-notes.mjs listen) and read again when the version is another.

const STYLE = `
  /* The selection's 批注 button: a small card (no line round it), the note's icon alone, grey under the pointer. */
  .tvn-add { position: fixed; z-index: 25; display: grid; place-items: center; width: 28px; height: 28px; margin: 0; padding: 0; border: 0; border-radius: var(--ge-r-ctl);
    background: var(--ge-bg); color: var(--ge-ico); box-shadow: var(--ge-shadow-card); cursor: pointer; }
  .tvn-add[hidden] { display: none; }
  .tvn-add:hover { background: color-mix(in srgb, var(--ge-bg), var(--ge-tx) 6%); }
  .tvn-add:active { background: color-mix(in srgb, var(--ge-bg), var(--ge-tx) 10%); }
  .tvn-add svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.35; stroke-linecap: round; stroke-linejoin: round; }
  /* A file shown as its text (D6): the button there, greyed, its tip saying why none is made. */
  .tvn-add[aria-disabled="true"] { color: var(--ge-ico3); cursor: default; }
  .tvn-add[aria-disabled="true"]:hover, .tvn-add[aria-disabled="true"]:active { background: var(--ge-bg); }
  /* A note's card: the reference's card (line-ref.mjs .lr-card), its field the note's words, where it stands under them. */
  .lr-card.tvn-card { width: 300px; padding: 10px 12px; }
  .tvn-card .lr-field { height: auto; min-height: 44px; max-height: 220px; }
  .tvn-head { display: flex; align-items: center; gap: 6px; margin: 0 0 6px; }
  .tvn-head .lr-where { flex: 1 1 auto; min-width: 0; margin: 0; }
  :is(.tvn-delete, .tvn-tick) { flex: none; display: grid; place-items: center; width: 24px; height: 24px; margin: -2px -4px -2px 0; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--ge-ico3); cursor: pointer; }
  .tvn-tick[hidden] { display: none; }
  :is(.tvn-delete, .tvn-tick):hover { background: var(--ge-hover); color: var(--ge-ico); }
  :is(.tvn-delete, .tvn-tick):active { background: var(--ge-press); }
  /* 标为已完成 pressed: no pointer reaches the card while its check is drawn and it fades. */
  .tvn-card[data-going] { pointer-events: none; }
  .tvn-card[data-ticked] .tvn-tick { color: var(--ge-ico); }
  :is(.tvn-delete, .tvn-tick) svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.25; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
  .tvn-said { margin: 6px 0 0; color: var(--ge-tx3); font-size: 12px; line-height: 18px; }
  .tvn-said[data-bad] { color: var(--ge-red); }
  .tvn-said[hidden] { display: none; }
`;

// What white space and the characters Markdown marks with are, left out of a note's words and of its lines alike to find them there
// (as note-places.mjs rawPlaces does on the server).
const MARKS = /[\s​﻿\\*_~`#>|[\]()!$<=^:+-]/;
const MOST_LINES = 400; // a note's lines looked through for its words, at most

/**
 * The ranges of the editor's text `doc` (CodeMirror's Text) from `from` to `to` that hold `quote`, its characters as they stand
 * there (marks and white space between them aside), where they are there once, one range a line (a list's second item's `- `, a
 * quote's `> ` out of them); else null.
 */
export function wordsIn(doc, from, to, quote) {
  const wanted = [...String(quote ?? "")].filter((char) => !MARKS.test(char)).join("");
  if (wanted.length === 0) return null;
  const text = doc.sliceString(from, to);
  const kept = [];
  const places = [];
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (MARKS.test(char)) continue;
    kept.push(char);
    places.push(from + at);
  }
  const joined = kept.join("");
  const first = joined.indexOf(wanted);
  if (first < 0 || joined.indexOf(wanted, first + 1) >= 0) return null;
  const ranges = [];
  let start = places[first];
  for (let at = first + 1; at < first + wanted.length; at++) {
    if (!text.slice(places[at - 1] - from, places[at] - from).includes("\n")) continue;
    ranges.push([start, places[at - 1] + 1]);
    start = places[at];
  }
  ranges.push([start, places[first + wanted.length - 1] + 1]);
  return ranges;
}

/**
 * The source view's 批注. Given: `config` (the page's: base, token, notes { any }), `slug`, `post(route, body)` (the page's: its
 * slug and `source` with it), `view()` (the editor), `surface` (the surface module: showNotes, EditorView), `state()` (what the
 * editor's text is of: { draft, version }, ./index.mjs referenceState), `settle()` (what waits of the reader's typing written:
 * true once it is), `showLine(line, { to })`, `session()` (the workbench's connection), `notice(text, tone)`, `changed()` (the
 * session told again: its count), `raw` (why the file is shown as its text, its notes there none made: "large", "encoding", "slow",
 * "heavy"; null). Returns { keys, commands, count(), heard(version), sync(), update(update) }.
 */
export function createSourceNotes({ config, slug, post, view, surface, state, settle, showLine, session, notice, changed = () => {}, raw = null }) {
  addStyle(STYLE);
  let answer = null; // the server's last list: { version, items, states }
  let version = null; // its version (annotations.json's)
  let reading = null; // the read in flight
  let drawnOf = null; // the version of the editor's text the marks were drawn of
  let askedFor = null; // the version of it the list was last asked again for (its lines of another)
  let hot = null; // the note located or open
  let card = null; // { id | null, field, said, range: { from, to } | null, saved }
  let placing = null; // the note 重新指定位置 puts on the next selection: { id }
  let any = config.notes?.any === true;

  // ---------- the server ----------
  async function get(query = "") {
    try {
      const response = await fetch(`${config.base}/__gallery/edit/annotations?slug=${encodeURIComponent(slug)}${query}`, { headers: { "X-Gallery-Token": config.token } });
      return (await response.json().catch(() => null)) ?? { ok: false, reason: "failed" };
    } catch {
      return { ok: false, reason: "offline" };
    }
  }
  const send = (body) => post("/__gallery/edit/annotations", body);
  // The server's answer taken in: its items, where each stands, the marks drawn again and the workbench told.
  function take(next) {
    if (!next?.ok || !Array.isArray(next.items)) return;
    answer = { version: next.version ?? null, items: next.items, states: next.states ?? answer?.states ?? {} };
    version = answer.version;
    if (answer.items.length) any = true;
    draw();
    redrawCard();
    changed();
  }
  async function read() {
    const next = await get();
    take(next);
    return next;
  }
  const ensure = () => (reading ??= read().finally(() => {
    reading = null;
  }));

  const items = () => answer?.items ?? [];
  const itemOf = (id) => items().find((item) => item.id === id) ?? null;
  const stateOf = (id) => answer?.states?.[id] ?? null;
  // Its lines, where they are of the text the editor holds now ({ start, end, exact }), else null.
  function linesNow(item) {
    if (!item?.lines || stateOf(item.id)) return null;
    const { draft, version: shown } = state() ?? {};
    if (draft || !shown) return null;
    const of = item.place?.version;
    if (of ? of !== shown : item.stale) return null;
    return item.lines;
  }

  // Why none is made on a file shown as its text (`raw`), in the reader's words; "" where one is.
  const rawSaid = !raw ? "" : raw === "large" ? t("这个文件太大，只能看已有的批注") : raw === "encoding" ? t("这个文件不是 UTF-8，只能看已有的批注") : t("这个文件读起来太费时，只能看已有的批注");

  // ---------- the marks ----------
  function draw() {
    const editor = view();
    if (!editor || !answer) return;
    const { draft, version: shown } = state() ?? {};
    // Lines of another text than the editor's (the reader typing, the file changed and not yet in): the marks drawn last, mapped.
    if (draft || !shown) return;
    if (!answer.items.length && drawnOf === null) return; // none, none drawn: nothing loaded (D14)
    // The server's lines of another version of the file than the editor's (written since, another's taken in): asked again, once
    // for that version, the marks drawn last (mapped through what changed) kept meanwhile.
    // (One `stale`, of a version before the file's now, is so whatever is read again: a file shown as its text, its words not found.)
    const behind = answer.items.some((item) => item.lines && !item.stale && !stateOf(item.id) && item.place?.version && item.place.version !== shown);
    if (behind) {
      if (askedFor !== shown) {
        askedFor = shown;
        void read(); // (not a read in flight, which may be of the version before)
      }
      return;
    }
    const doc = editor.state.doc;
    const notes = [];
    for (const item of answer.items) {
      // A resolved one (已完成): no dot, no mark, but while its card is open (the workbench's list's row), as on the document's page
      // (the user's 2026-12-17: “都已经完成了还显示这个干嘛？”).
      if (statusOf(item) === "resolved" && hot !== item.id) continue;
      const lines = linesNow(item);
      if (!lines) continue;
      const first = doc.line(Math.min(Math.max(1, lines.start), doc.lines));
      const last = doc.line(Math.min(Math.max(lines.start, lines.end), doc.lines));
      const near = lines.end - lines.start <= MOST_LINES;
      const words = lines.exact && item.anchor?.kind === "text" && near ? wordsIn(doc, first.from, last.to, item.anchor.quote) : null;
      notes.push({ from: first.from, to: last.to, words, hot: hot === item.id, done: statusOf(item) === "resolved" });
    }
    surface.showNotes(editor, { notes });
    drawnOf = shown;
  }
  // The editor's text another version of the file now (written, another's taken in): the marks drawn of it, by the lines last heard.
  function sync() {
    const { draft, version: shown } = state() ?? {};
    if (!draft && shown && shown !== drawnOf && answer) draw();
  }

  // The notes of the dot at a line, as drawn: none resolved (已完成), but the one whose card is open.
  const dotsAt = (line) => items().filter((item) => (statusOf(item) !== "resolved" || hot === item.id) && linesNow(item)?.start === line);
  let tipLine = 0;
  function pointed(event) {
    const editor = view();
    const dot = event.target?.closest?.(".cm-gutterElement.cm-note-at");
    if (!editor || !dot) {
      if (tipLine) hideTooltip();
      tipLine = 0;
      return null;
    }
    const block = editor.lineBlockAtHeight(event.clientY - editor.documentTop);
    return { dot, line: editor.state.doc.lineAt(block.from).number };
  }
  function attachDots(editor) {
    editor.dom.addEventListener("pointermove", (event) => {
      const at = pointed(event);
      if (!at || at.line === tipLine) return;
      tipLine = at.line;
      const here = dotsAt(at.line);
      if (!here.length) return;
      const first = here[0].text.split("\n")[0].trim();
      const words = first.length > 80 ? `${first.slice(0, 80)}…` : first;
      tooltipAt(at.dot.getBoundingClientRect(), here.length > 1 ? t("{0}（等 {1} 条）", words, here.length) : words);
    });
    editor.dom.addEventListener("pointerleave", () => {
      if (tipLine) hideTooltip();
      tipLine = 0;
    });
    // (Captured: the editor's own press in its gutter, a selection from that line, never starts.)
    editor.dom.addEventListener("mousedown", (event) => {
      const at = pointed(event);
      if (!at || event.button !== 0) return;
      const here = dotsAt(at.line);
      if (!here.length) return;
      event.preventDefault();
      event.stopPropagation();
      hideTooltip();
      openNote(here[0].id, { focus: true });
    }, true);
  }

  // ---------- the selection's button ----------
  const button = el("button", "tvn-add");
  button.type = "button";
  button.dataset.tvNoteAdd = "";
  button.setAttribute("aria-label", t("批注"));
  button.innerHTML = NOTE_ICON;
  button.hidden = true;
  if (raw) button.setAttribute("aria-disabled", "true");
  tooltip(button, () => (raw ? rawSaid : placing ? t("放到这里") : t("批注")), raw ? null : shortcut("mod+alt+m"));
  button.addEventListener("mousedown", (event) => event.preventDefault()); // the editor keeps its selection and its focus
  button.addEventListener("click", () => void openNew());
  document.body.append(button);
  let offered = false; // the reader's own selection (a press, the keys), which the button stands by
  let pressed = false;
  function placeButton() {
    const editor = view();
    const main = editor?.state.selection.main;
    if (!editor || !offered || !main || main.empty || pressed || card || editor.composing) {
      button.hidden = true;
      return;
    }
    const end = editor.coordsAtPos(main.to, -1) ?? editor.coordsAtPos(main.head);
    const top = editor.coordsAtPos(main.from, 1);
    if (!end || end.bottom < 0 || end.top > innerHeight) {
      button.hidden = true;
      return;
    }
    button.hidden = false;
    const y = Math.max(4, Math.min((top && top.top < end.top ? top.top : end.top) - 32, innerHeight - 32));
    const x = Math.max(4, Math.min(end.right + 4, innerWidth - 32));
    button.style.left = `${Math.round(x)}px`;
    button.style.top = `${Math.round(y)}px`;
  }
  addEventListener("scroll", () => requestAnimationFrame(placeButton), { passive: true, capture: true });
  addEventListener("pointerdown", (event) => {
    if (event.target === button || button.contains(event.target)) return;
    pressed = true;
    button.hidden = true;
  }, true);
  // (A press that became the browser's drag of the words selected ends in pointercancel, no pointerup: over all the same.)
  for (const type of ["pointerup", "pointercancel", "dragend"]) {
    addEventListener(type, () => {
      if (!pressed) return;
      pressed = false;
      requestAnimationFrame(placeButton);
    }, true);
  }

  // ---------- the cards ----------
  // Where a card stands: under the selection it is made of, or the lines its note is on.
  function rectOf(range) {
    const editor = view();
    if (!editor) return { left: 80, right: 80, top: 48, bottom: 48 };
    const from = editor.coordsAtPos(range.from, 1);
    const to = editor.coordsAtPos(range.to, -1) ?? from;
    if (to && to.bottom > 0 && to.top < innerHeight) return { left: (from && from.top === to.top ? from.left : to.left), right: to.right, top: from ? Math.min(from.top, to.top) : to.top, bottom: to.bottom };
    const scroller = editor.scrollDOM.getBoundingClientRect();
    const left = Math.max(8, scroller.left + 56);
    return { left, right: left, top: 48, bottom: 48 };
  }
  const placeOf = (lines) => (lines ? (lines.end > lines.start ? t("第 {0}–{1} 行@line", lines.start, lines.end) : t("第 {0} 行@line", lines.start)) : "");
  // What the card says under the words: where its note stands (W7), or why it was not kept.
  function said(node, text, { status = null, bad = false } = {}) {
    node.textContent = text;
    node.hidden = !text;
    node.toggleAttribute("data-bad", bad);
    if (status) node.dataset.status = status;
    else delete node.dataset.status;
  }
  function standing(item) {
    const status = statusOf(item);
    return status === "resolved" ? t("已完成") : item?.again ? t("你上次补充：{0}", item.again) : "";
  }
  function redrawCard() {
    if (!card?.id || card.going) return; // (one going says nothing new meanwhile: resolveHere)
    const item = itemOf(card.id);
    if (!item) return void closeCard();
    if (card.tick) card.tick.hidden = statusOf(item) !== "open"; // (none on a card just kept, first written)
    if (!card.bad) said(card.said, standing(item), { status: statusOf(item) });
  }
  function fit(field) {
    field.style.height = "auto";
    field.style.height = `${Math.min(220, Math.max(44, field.scrollHeight))}px`;
  }
  /**
   * A card for a note's words: `id` one kept (its words, its delete), else a new one of `range` (offsets of the editor's text) or,
   * placing again, the one `placing` names. `focus`: its field takes the keys.
   */
  function showCard({ id = null, range = null, text = "", where = "", focus = true }) {
    hideTooltip();
    closeCard();
    let made = null;
    const at = range ?? (() => {
      const item = itemOf(id);
      const lines = linesNow(item) ?? (item?.stale && !stateOf(item.id) ? item.lines : null); // (one stale: by the lines it was last on)
      const doc = view()?.state.doc;
      if (!lines || !doc) return null;
      return { from: doc.line(Math.min(lines.start, doc.lines)).from, to: doc.line(Math.min(lines.end, doc.lines)).to };
    })();
    openCard(rectOf(at ?? { from: 0, to: 0 }), (node) => {
      node.classList.add("lr-card", "tvn-card");
      node.dataset.tvNoteCard = id ?? "new";
      node.setAttribute("aria-label", t("批注"));
      const head = el("div", "tvn-head");
      head.append(el("p", "lr-where", where));
      let tick = null;
      if (id) {
        tick = el("button", "tvn-tick");
        tick.type = "button";
        tick.dataset.tvNoteDone = "";
        tick.setAttribute("aria-label", t("标为已完成"));
        tick.innerHTML = ICONS.markDone;
        tick.hidden = true;
        tooltip(tick, t("标为已完成"));
        tick.addEventListener("mousedown", (event) => event.preventDefault());
        tick.addEventListener("click", () => void resolveHere(made));
        head.append(tick);
        const erase = el("button", "tvn-delete");
        erase.type = "button";
        erase.dataset.tvNoteDelete = "";
        erase.setAttribute("aria-label", t("删除批注"));
        erase.innerHTML = ICONS.trash;
        tooltip(erase, t("删除批注"));
        erase.addEventListener("mousedown", (event) => event.preventDefault());
        erase.addEventListener("click", () => void removeNote(id));
        head.append(erase);
      }
      const field = el("textarea", "lr-field");
      field.rows = 2;
      field.maxLength = TEXT_MOST;
      field.spellcheck = false;
      field.placeholder = t("写下建议…");
      field.setAttribute("aria-label", t("批注"));
      field.value = text;
      field.addEventListener("input", () => {
        fit(field);
        if (made?.bad) {
          made.bad = false;
          said(made.said, "");
        }
      });
      field.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.shiftKey || event.altKey || event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        void keep();
      });
      const line = el("p", "tvn-said");
      line.hidden = true;
      const foot = el("div", "lr-foot");
      foot.append(el("span", "lr-hint", t("Enter 保存，Shift+Enter 换行，Esc 收起")));
      node.append(head, field, line, foot);
      made = { id, fresh: null, field, said: line, range: at, saved: text, bad: false, node, tick, keeping: null, placing: null, done: false, going: null };
      card = made;
      if (id) redrawCard();
      requestAnimationFrame(() => fit(field));
    }, { onClose: () => void closed(made) });
    hot = id;
    draw();
    placeButton();
    if (focus) made?.field.focus({ preventScroll: true });
    return made;
  }
  // The card closed (Esc, a press outside, the window's focus gone, kept): what it holds kept, the editor's focus back.
  async function closed(made) {
    if (card === made) card = null;
    if (!card && hot !== null) {
      hot = null;
      draw();
    }
    if (!card && document.hasFocus()) view()?.focus();
    if (made && !made.done && made.field.value.trim() && made.field.value !== made.saved) await save(made).catch(() => null);
    placeButton();
  }
  // Its words kept, the card closed (Enter); not kept, it stays with why.
  async function keep() {
    const made = card;
    if (!made) return;
    if (!made.field.value.trim()) {
      if (made.id) return void removeNote(made.id);
      made.done = true;
      return void closeCard();
    }
    const done = await save(made);
    if (!done) return;
    made.done = true;
    if (card === made) closeCard();
  }
  /**
   * 标为已完成 on the card `made` (its button, or the list's row while it is open), as on a document's (annotate/index.mjs resolveHere):
   * its check drawn, it fades out and is closed, while the server is asked (what was typed kept first); refused, it is back as it
   * was, saying so. Returns what move() returns.
   */
  function resolveHere(made) {
    made.going ??= (async () => {
      const tick = tickOff(made);
      made.node.setAttribute("data-going", "");
      hideTooltip();
      const unfade = fadeGoing([made.node], { after: tick.after });
      const gone = new Promise((resolve) => setTimeout(resolve, goesIn(tick.after)));
      const kept = !made.field.value.trim() || made.field.value === made.saved || (await save(made));
      const done = kept ? await move(made.id, { resolve: [made.id] }) : { ok: false, reason: "error" };
      await gone;
      made.going = null;
      if (done.ok) {
        made.done = true;
        if (card === made) closeCard();
        return done;
      }
      made.node.removeAttribute("data-going");
      tick.back();
      unfade();
      if (kept) {
        made.bad = true;
        said(made.said, t("批注的状态没有改成"), { bad: true });
      }
      return done;
    })();
    return made.going;
  }
  // Why a note was not kept, in the reader's words.
  const refusedSaid = (reason) => reason === "none" ? t("这里没有可以批注的字")
    : reason === "raw" ? t("这个文件现在只能看原文，不能新建批注")
      : reason === "moved" ? t("文件刚刚变了，再选一次要批注的字")
        : reason === "pending" ? t("还有字没写进文件，等它写完再批注")
          : reason === "conflict" ? t("先处理冲突卡片，再批注")
            : reason === "costly" || reason === "slow" ? t("这个文件读起来太费时，这次没能批注，稍后再试")
              : reason === "offline" ? t("连不上 Gallery，批注没有存上")
                : reason === "missing" ? t("文件不在了")
                  : t("批注没有存上");
  /** What a card holds sent: a new note of its range (or one placed again), or a kept one's words; true once kept. */
  async function save(made) {
    made.keeping ??= (async () => {
      const text = made.field.value;
      let answered;
      if (made.id && !made.placing) {
        const item = itemOf(made.id);
        if (!item) return false;
        answered = await send({ put: { id: made.id, text, anchor: item.anchor } });
      } else answered = await sendSource(made, text);
      if (!answered?.ok) {
        made.bad = true;
        said(made.said, refusedSaid(answered?.reason), { bad: true });
        return false;
      }
      made.saved = text;
      if (made.placing) placing = null;
      take(answered);
      return true;
    })().finally(() => {
      made.keeping = null;
    });
    return made.keeping;
  }
  // A selection's note sent as the server makes it (put.source): the reader's typing written first, the offsets of the text the file
  // holds; the file changed meanwhile, once more as soon as the editor holds what it is now.
  async function sendSource(made, text) {
    const id = made.placing ?? (made.fresh ??= newAnnotationId());
    for (let tries = 0; tries < 2; tries++) {
      let now = state() ?? {};
      if (now.draft === "conflict") return { ok: false, reason: "conflict" };
      if (now.draft) {
        if (!(await settle())) return { ok: false, reason: "pending" };
        now = state() ?? {};
        if (now.draft) return { ok: false, reason: now.draft === "conflict" ? "conflict" : "pending" };
      }
      if (!now.version || !made.range) return { ok: false, reason: "body" };
      const created = itemOf(id)?.created;
      const answered = await send({ put: { id, text, ...(created ? { created } : {}), source: { start: made.range.from, end: made.range.to, base: now.version } } });
      if (answered?.ok || answered?.reason !== "moved" || tries > 0) {
        if (answered?.ok && !made.placing) made.id = id;
        return answered;
      }
      // The file another now: its text taken into the editor (the stream's, a moment), then the selection as it maps there.
      const end = Date.now() + 2500;
      while (Date.now() < end && (state() ?? {}).version === now.version) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return { ok: false, reason: "moved" };
  }

  /** A note of the selection now (or, placing again, the one `placing` names put on it): its card. False where there is none. */
  function openNew() {
    const editor = view();
    const main = editor?.state.selection.main;
    if (!editor || !main || main.empty) return false;
    // A file shown as its text (D6): none made, said why.
    if (raw) {
      notice(rawSaid, "info");
      return true;
    }
    const range = { from: main.from, to: main.to };
    const doc = editor.state.doc;
    const first = doc.lineAt(range.from).number;
    const last = doc.lineAt(Math.max(range.from, range.to - 1)).number;
    const where = placeOf({ start: first, end: last });
    if (placing) {
      const item = itemOf(placing.id);
      if (!item) {
        placing = null;
        return false;
      }
      const made = showCard({ range, text: item.text, where: t("放到 {0}", where) });
      if (made) {
        made.placing = placing.id;
        made.id = null;
        void keep();
      }
      return true;
    }
    showCard({ range, where });
    return true;
  }
  /** A kept note's card, its lines shown (`focus`: its field takes the keys). */
  function openNote(id, { focus = false } = {}) {
    const item = itemOf(id);
    if (!item) return false;
    const lines = linesNow(item);
    const where = placeOf(lines ?? item.lines);
    return Boolean(showCard({ id, text: item.text, where: where && !lines && item.stale ? `${where} · ${t("行号可能过期")}` : where, focus }));
  }
  async function removeNote(id) {
    const item = itemOf(id);
    if (card?.id === id) {
      card.done = true;
      closeCard();
    }
    const answered = await send({ remove: id });
    if (!answered?.ok) {
      notice(t("没有删除批注"), "error");
      return { ok: false, reason: answered?.reason ?? "error" };
    }
    take(answered);
    if (item) session()?.annotationsRemoved([item]);
    return { ok: true };
  }

  // ---------- the session's commands ----------
  // One row per note: those found in the order of their lines, then those in several places alike, then those not found (W7).
  function rows() {
    const row = (item) => {
      const status = statusOf(item);
      return { id: item.id, text: item.text, quote: tidy(item.anchor?.quote), status, done: status === "resolved", ...(item.again ? { again: item.again } : {}), ...(item.lines ? { lines: item.lines, stale: item.stale === true } : {}) };
    };
    const found = items().filter((item) => !stateOf(item.id)).sort((a, b) => (a.lines?.start ?? Infinity) - (b.lines?.start ?? Infinity));
    const apart = items().filter((item) => stateOf(item.id));
    return [
      ...found.map(row),
      ...apart.filter((item) => stateOf(item.id).state === "ambiguous").map((item) => ({ ...row(item), ambiguous: stateOf(item.id).count ?? 2, placeable: true })),
      ...apart.filter((item) => stateOf(item.id).state !== "ambiguous").map((item) => ({ ...row(item), lost: true, placeable: true })),
    ];
  }
  async function copied(id) {
    if (card && card.field.value.trim() && card.field.value !== card.saved) await save(card);
    const one = typeof id === "string" ? `&id=${encodeURIComponent(id)}` : "";
    const got = await get(`&as=copy${one}`);
    if (!got.ok) return { ok: false, reason: got.reason ?? "error" };
    return { ok: true, data: { ...(got.kind ? { kind: got.kind } : {}), title: got.title, path: got.path, items: got.items, ...(got.why ? { why: got.why } : {}), ...(got.edited ? { edited: got.edited } : {}), ...(got.editedMore ? { editedMore: got.editedMore } : {}), ...(got.editedUnsure ? { editedUnsure: true } : {}) } };
  }
  async function move(id, body) {
    await ensure();
    if (typeof id !== "string" || !itemOf(id)) return { ok: false, reason: "missing" };
    const answered = await send(body);
    if (!answered?.ok) return { ok: false, reason: answered?.reason ?? "error" };
    take(answered);
    return { ok: true };
  }
  const ACTIONS = {
    async list() {
      await ensure();
      return { ok: true, items: rows() };
    },
    // 定位: its lines at the middle of the window and selected (the user's 2026-12-17: 上下的中间位置), its marks the stronger, its card
    // beside them (the focus left where it is).
    async locate(id) {
      await ensure();
      const item = itemOf(id);
      const lines = linesNow(item);
      // One whose lines may be out of date (`stale`: of a version before the file's now; a file shown as its text whose words were
      // not found there, one that is not UTF-8): those lines shown all the same, said so (its words are the ones to check by).
      if (item && !lines && item.stale && item.lines && !stateOf(item.id) && !(state() ?? {}).draft) {
        showLine(item.lines.start, { to: item.lines.end, centre: true });
        notice(t("行号可能过期，按批注的原文核对"), "info");
        requestAnimationFrame(() => openNote(id, { focus: false }));
        return { ok: true };
      }
      if (!item || !lines) return { ok: false, reason: "missing" };
      showLine(lines.start, { to: lines.end, centre: true });
      requestAnimationFrame(() => openNote(id, { focus: false }));
      return { ok: true };
    },
    // (`closed`: the workbench's list closing by itself, Esc: a resolved one's card alone goes, as on the document's page.)
    away(_, message) {
      if (card && !card.node.contains(document.activeElement) && (message?.closed !== true || statusOf(itemOf(card.id)) === "resolved")) closeCard();
      return { ok: true };
    },
    // 重新指定位置 (W7): the reader's next selection and its 批注 put it there.
    async place(id) {
      await ensure();
      if (!itemOf(id)) return { ok: false, reason: "missing" };
      if (raw) {
        notice(rawSaid, "info"); // (a file shown as its text: none placed again, D6)
        return { ok: false, reason: "raw" };
      }
      placing = { id };
      notice(t("选中新位置的字，再点「批注」按钮（或按 {0}）", keySaid("mod+alt+m")), "info");
      return { ok: true };
    },
    async remove(id) {
      await ensure();
      if (!itemOf(id)) return { ok: false, reason: "missing" };
      return removeNote(id);
    },
    copy: () => copied(null),
    copyOne: (id) => (typeof id === "string" ? copied(id) : { ok: false, reason: "missing" }),
    // (Its card open: it goes as from its own button.)
    resolve: (id) => (card?.id === id ? resolveHere(card) : move(id, { resolve: [id] })),
    reopen: (id, message = {}) => move(id, { reopen: [id], again: typeof message.again === "string" ? message.again : "" }),
    async review(id) {
      if (typeof id !== "string") return { ok: false, reason: "missing" };
      const got = await get(`&as=review&id=${encodeURIComponent(id)}`);
      return got.ok ? { ok: true, review: got } : { ok: false, reason: got.reason ?? "error" };
    },
    async clearDone() {
      const answered = await send({ removeDone: true });
      if (!answered?.ok) return { ok: false, reason: answered?.reason ?? "error" };
      take(answered);
      return { ok: true, slug, removed: answered.removed ?? [] };
    },
    async clear() {
      if (card) {
        card.done = true;
        closeCard();
      }
      placing = null;
      const answered = await send({ clear: true });
      if (!answered?.ok) return { ok: false, reason: answered?.reason ?? "error" };
      take(answered);
      return { ok: true, slug, removed: answered.removed ?? [] };
    },
  };

  // The editor's menu: 批注 after the reference's rows (the selection's; grey with none).
  addTextMenuRows((context) => [{ label: placing ? t("放到这里") : t("批注"), hint: keySaid("mod+alt+m"), disabled: context.empty || Boolean(raw), run: () => void openNew(), ...(raw ? { note: rawSaid } : context.empty ? { note: t("先选中要批注的字") } : {}) }]);
  // Esc while placing again: no longer.
  addEventListener("keydown", (event) => {
    if (event.key === "Escape" && placing && !card) placing = null;
  });


  return {
    /** The editor's keys: Ctrl+Alt+M (⌘⌥M) with words selected, their note's card; none selected, the workbench's (its list). */
    keys: [{ key: "Mod-Alt-m", run: () => openNew(), preventDefault: false }],
    commands: {
      annotate: async ({ refresh = false } = {}) => {
        if (refresh || any) await (refresh ? read() : ensure());
        return { ok: true, count: count() ?? 0 };
      },
      annotations: (message = {}) => (Object.hasOwn(ACTIONS, message.action) ? ACTIONS[message.action](message.note ?? message.id, message) : { ok: false, reason: "action" }),
    },
    /** The editor made: its dots answer the pointer. */
    attach: attachDots,
    /** The page shown and its session connected: a file's notes read (none asked of a file with none, D14). */
    start() {
      if (any) void ensure();
    },
    /** The open card's words typed and not yet kept, sent now (the page going), given at most `wait` ms. */
    async flush(wait = 1400) {
      if (!card || card.done || !card.field.value.trim() || card.field.value === card.saved) return;
      await Promise.race([save(card).catch(() => false), new Promise((resolve) => setTimeout(resolve, wait))]);
    },
    /** How many notes it has (0 for a file with none: nothing asked, D14; undefined while those it has are read). */
    count,
    /** The stream's "notes <version>": read again where it is another than the one held. */
    // ("": none kept, which a page that read none already knows: a file with none read for nothing, its check reading the document,
    // D14; the server tells it to every page listening after any request of notes.)
    heard(next) {
      if (next === version || (!answer && !next)) return;
      void read();
    },
    sync,
    /** The editor's update: the card's selection mapped through what changed, the button where the selection is now. */
    update(update) {
      if (update.docChanged && card?.range) card.range = { from: update.changes.mapPos(card.range.from, 1), to: update.changes.mapPos(card.range.to, -1) };
      if (update.selectionSet) {
        offered = update.transactions.some((transaction) => transaction.isUserEvent("select") || transaction.isUserEvent("input") || transaction.isUserEvent("delete"));
        offered &&= !update.state.selection.main.empty;
      }
      if (update.selectionSet || update.docChanged || update.geometryChanged || update.focusChanged) placeButton();
    },
  };
  function count() {
    return answer ? items().length : any ? undefined : 0;
  }
}
