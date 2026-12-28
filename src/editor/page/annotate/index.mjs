import { documentKey, workspaceAddress } from "../../../shared/workspace-address.mjs";
import { CARD, RAIL, cardTop, cardTops, markerLeft, markerTop, newAnnotationId, sameWords, squash, stackItems, tidy } from "../../../shared/annotations.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { statusFields, statusOf } from "../../../shared/note-status.mjs";
import { MD_CALLOUT, RECORD_BODY, SURFACE, SURFACE_BODY, SURFACE_MARKS } from "../../components/kit.mjs";
import { SHARES_HEIGHT, standsAsPicture } from "../../components/registry.mjs";
import { caretAt, editable, select } from "../caret.mjs";
import { ordered } from "../block-info.mjs";
import { UNIT, firstHost, isHost, unitElement } from "../core.mjs";
import { SIDE_BAR, createFills, onSideBars, sideBarsNow, sideEdgeOf } from "../fills.mjs";
import { reveal } from "../folded.mjs";
import { fillExtentOf } from "../geometry.mjs";
import { FOLLOW, task } from "../frames.mjs";
import { BAR } from "../handle-sizes.mjs";
import { MARGIN, margin, onMargin, rightRoom, setMargin } from "../margin.mjs";
import { note, own, provide } from "../overlays.mjs";
import { sectionOps } from "../page-objects.mjs";
import { placeBox } from "../placement.mjs";
import { placedPast } from "../../../shared/table-across.mjs";
import { settle } from "../notices.mjs";
import { failure, postAnswer, postJson } from "../post.mjs";
import { keep, local, stored } from "../storage.mjs";
import { addStyle, fadeIn, still } from "../ui.mjs";
import { annotatable, blockSelection, locate, pageText, textSelection, tighten, unitAfter } from "./anchors.mjs";
import { fadeGoing, goesIn, tickOff } from "../note-going.mjs";
import { GOING, HOT, MARK, STYLE, barNode, cardNode, coverOf, fitField, layerNode, markerNode, sayStand } from "./card.mjs";
import { prepareAll } from "../later.mjs";

// 批注 on the page (docs/editor.md "Annotations"; the workbench's button, docs/workbench.md): the
// reader's suggestions for a local Agent, each about words of the report or blocks of it, kept by the
// server in <workspace>/<slug>/annotations.json (editor/annotations.mjs), never in the document's HTML. They run
// from the editor's start on every page of a session: read from the server once the page is ready, its
// start never waiting for them, and a page with none has no layer, no observer and no pointer listener.
// With some, their cards or markers and the marks on their words are drawn from then on.
//
// They show in one of two forms, by the room at the column's right (margin.mjs: its `cards`). With
// room every annotation the page shows stands as a card in the margin, beside what it is about
// (shared/annotations.mjs cardTops), and its words are edited right there. One stands in front while
// its field has the focus, or from a press on its marked words or the workbench's list until a press
// elsewhere (a caret in the words stays in them), pulled back beside its anchor (only the cards it would meet making way); a new one opens so,
// and one opened for writing with its anchor's first line out of the window stands in the window. No
// button stands beside a block meanwhile. In a detail card, where the margin
// is not the page's, there are none. With no room what follows holds: a marker for each, and one card
// shown by its words or blocks. The form follows each width at once, a card being written keeping its
// field, its caret and its words as it goes from one to the other.
//
// One is started on purpose: from the format bar (words selected, in a block or across blocks), the
// button beside a block (handle/, right of its middle line: that block, or all those selected when it
// is one of them) or Ctrl+Alt+M (the words selected, else the blocks selected, else the caret's block,
// else the card of the marked words the caret is in). A block that has an annotation takes none of its
// own (annotated(): no button; a resolved one aside), its card or marker being the way to what is there, though words in it can be selected and annotated. No selection
// offers anything by itself. Its card opens with the caret in its field and its words keeping a warm
// mark (blocks, the fill selected blocks have, in a warm colour: fills.mjs): words have it where the
// format bar stood (below their last line, by their last character), blocks at the last one's bottom
// right (at the window's bottom where that is below it), always inside the column. It exists once
// something is typed in it (white space is nothing): a card left with none leaves nothing, and a saved
// one emptied goes as its card closes, offered back as its delete button's is (an annotation has words:
// the user's, 2026-11-06); typing saves it (500ms after the last key, at once when it closes; a text
// with no words never: the file keeps its last words while the card is open); a press elsewhere, Esc, Enter, Tab or Ctrl+Alt+M close it into a marker
// in the column's right gutter, at its first line or the middle of its several blocks (right of a
// section's strip for what is in that section; the place the button beside a block stands on:
// markerSpot(), which says no where a marker stands already). Closed
// by a key the caret goes back to its words, or to its blocks where the keys opened it; a card of
// blocks the pointer opened places none. Resting on a marker (or clicking it) shows its card again
// where it was written, by its words, which light up, and it stays while the pointer goes over to it.
// The button at a card's right deletes it (the square beside it, 标为已完成, resolves an open one: sayStand, never on one written for the
// first time; its check is drawn, then the card and what marks it fade out and it is put away: resolveHere), and so does emptying it, or its words or blocks going. One card shows at a time, and starting on the words of an open annotation already there shows its
// card rather than a second one (a resolved one's left as it is, a new one made: sameAs). The workbench's list asks for the page's annotations (rows()) and
// goes to one (goTo()): what hides it opened, the page scrolled to put it at the middle of what shows of it (centre), its card
// shown as resting on its marker shows it, until a press elsewhere or the words leave the window (the list stays open meanwhile). Markers stack without
// overlapping (shared/annotations.mjs stackItems), never past the page's end. While the page has one,
// the page's right side (margin.mjs) is told so: it gives their cards room where it can. Nothing in a
// detail card's dialog (v1). A resolved one (已完成) is put away (tucked: no card in the margin, no marker with no room, no mark on
// its words, no bar, the others laid out as if it were not there; the pointer over its words or blocks brings nothing) but while it
// is in front, brought there by the workbench's list (the user's 2026-12-17: “都已经完成了还显示这个干嘛？只有用户在右上角的批注列表
// 选项卡里面点击已完成的项后才有这个效果显示”).
//
// Those of a body a surface of the document shows (a database's record's body in its details, SURFACE: in the top
// layer, over the page) are drawn in it, in a layer of their own at its content's origin (absolute: they scroll with
// it, slide with it and are cut at its edges), by that body's column, in the form with no room (the details have no
// margin): a marker in the body's right gutter, the card shown by its words or blocks inside the details, whatever
// form the page's take. The page's right side is asked for room by the page's own alone: one of a record's body moves
// none of the page (the user's 2026-11-29: the card was drawn under the details, and the page moved left for it).
// The details going, theirs go with the body; nothing of them stands on the page.
//
// An annotation goes with its words. The page follows them through the reader's edits: found as they
// are (as the anchor says them now, or as it said them earlier in this visit: an undo), else where the
// reader's edit took them (the live range of the words, which grows with what is typed into them and
// shrinks with what is deleted of them: gone only when nothing of them is left), else as the server
// finds them (edited in part where they stood). What the page follows is told to the server right
// before the commit that writes the edit (autosave's `before`: `sync`), so the server's check after it
// finds the words as they are; the server's own rule, for writes the page did not make (an Agent's),
// stays strict (shared/annotations.mjs findQuote). When its words or blocks are deleted it no longer shows
// on the page (no mark, marker or card), and is never deleted for it (W7, the user's D7 of 2026-12-14): the server keeps
// it as it was, and the workbench's list puts it apart, under 找不到原来的位置; an undo that brings the words back brings it
// back to the page. One whose words are on the page as they are in several places alike, the words around telling none
// apart, is not drawn either (never at the first of them: the assessment's P1-5), listed under 有几处分不清. Either is placed
// again by the reader (重新指定位置, `place`): the page lights the places alike, a press on one of them, or the next words or
// blocks selected (or the format bar's 批注, the button beside a block, Ctrl+Alt+M meanwhile), take it, its words and its
// done mark as they were, its new blocks named as a new one's are. Its blocks get their ids through the
// page's commits (commits.idFor: named with the next one), and until the file holds them the server
// keeps a new annotation, or one placed again, as it was sent (editor/annotations.mjs).
//
// Given: slug, token (the map's); isEditing(); picked() (the blocks selected); unpick() (the blocks
// selected and text selected across blocks let go); wholePage() (the blocks Ctrl+A's top step selects,
// select-all/: the whole page takes none); crossTexts() (text selected across blocks, text-select/:
// [{ host, range }] or null); idFor(element) (the id a block has or is to have in the file); changed()
// (how many there are changed: the workbench hears it); removed(items) (one deleted from its card: the
// workbench offers it back); say(text, kind); keepsNone (a document of a format that keeps none: the server is asked for
// none); searchAll (a Markdown page's, whose blocks' ids are worked out by their words:
// words its blocks no longer hold are looked for in the whole page, as the server's check does: anchors.mjs locate).

const ROUTE = "/__gallery/edit/annotations";
const SAVE_AFTER = 500; // typing saves this long after the last key
const HOVER_IN = 150; // resting on a marker this long shows its card
const HOVER_OUT = 300; // the card shown by hover goes this long after the pointer left it and its marker (unless it is on its way to the card)
const REVEAL = 64; // a card pressed in the margin brings what it is about this far into the window, out of it
const TOP_ROOM = 52; // no marker above this (the page's top)
const END_ROOM = 16; // nor nearer the page's end than this
const SAME_LINE = 4; // annotations whose lines are this near stand in one row: the column further right first
const SYNC_WAIT = 1500; // the most a commit waits for the anchors it changes to be told
const HISTORY = 12; // the anchors each annotation had in this visit, the latest kept (an undo finds them as they were)
const PLACING_HOLD = 10 * 60 * 1000; // what 重新指定位置 says stands while it is under way, and the most it is (Esc, a place taken, an edit end both)
// Where a card stands by words: the format bar's place (format-bar/bar.mjs GAP_X, GAP_Y: its corner
// 4px right of the last character, 8px below its line or above the words), and 12px inside the window.
const GAP_X = 4;
const GAP_Y = 8;
const EDGE = 12;
// Blocks' card at the window's bottom stands above the notices there (notices.mjs, the workbench's
// toast: 24px up, about 37px tall, the selection's line while blocks are selected), 8px clear.
const NOTICE_ROOM = 70;
// The workbench's list staying open over the page after its row brought one: that one's card this far left of it.
const LIST_GAP = 12;
// The blocks of what takes its height from the tallest beside it: one growing there moves what is below
// it with no change of the page's height, and says so by its own size.
const IN_ROW = [...SHARES_HEIGHT].map((kind) => `[data-ge-unit-kind="${kind}"] > *`).join();

export function createAnnotate({ slug, token, isEditing, picked, unpick = () => {}, wholePage = () => [], crossTexts, idFor, idWritten = () => null, commitNow = null, changed = () => {}, removed = () => {}, say, keepsNone = false, searchAll = false }) {
  const stashKey = `gallery-edit:${documentKey(slug)}:notes`; // what could not be saved (offline), sent by the next page that reads them
  let reading = null; // the first read from the server, under way or done (taken back when it failed)
  let counted = false; // that read is in and what it brought found: the page can say how many it has
  let items = new Map(); // id -> { id, created, updated, text, anchor } in page order, as the server last said, with the page's own changes
  let filed = new Map(); // id -> its text as the file last held it (the server's last answer): what 撤销 brings back of one emptied in its card
  let version = null; // the file's, as last read or written
  let toldAt = null; // when the removal by a gallery command the workbench was last told of happened (gallery notes remove)
  const timers = new Map(); // id -> the timer of its save (typed, not saved yet)
  const sending = new Map(); // id -> its latest queued save
  const refused = new Set(); // edited notes the server did not accept yet, including ones already on file
  const made = new Map(); // id -> { kind, units, range, excerpt }: made on the page this visit, until its first save names its blocks
  const named = new Map(); // id -> its blocks' elements: saved with the ids the next commit gives them, until they carry them
  const namings = new Map(); // id -> a new annotation's watch of the commit naming its blocks (watchNaming), while it watches
  const history = new Map(); // id -> the anchors it had this visit ({ kind, blocks, quote, prefix, suffix }), oldest first
  const ambiguity = new Map(); // id -> { count, places: [{ range, units }] }: its words on the page in several places alike (W7)
  const watches = new Map(); // id -> what could bring one the page does not show (lost, ambiguous) back: watchOf, mayReturn
  let placing = null; // { id, places: [{ range, units }], off }: 重新指定位置 under way (W7), `off` taking its listeners away
  const placedAgain = new Set(); // ids placed again this visit whose new blocks' naming is watched: never deleted if refused
  // id -> { range (its words, live: it follows the reader's edits), units (their blocks' elements),
  // excerpt ({ quote, prefix, suffix } as the page has them now), marker, bar, hidden, folded }
  const views = new Map();
  let layer = null;
  // id -> its card (cardNode), and what the margin last gave it ({ width, left, top, height }; `height`
  // 0: to be fitted and measured): all those standing in the margin, or the one shown.
  const cards = new Map();
  let standing = false; // the cards stand in the margin, else markers and the one card by its words
  let quiet = false; // the form just changed: what comes stands at once, no fade
  let laid = null; // what the margin was last laid out by: { front, left }
  let moves = false; // the margin's cards were laid out once: from now on they move
  let remeasure = true; // all of them to measure again (what may move them: the page's size, its structure), else those in `stale`
  let changeBars = null; // where the bars of an Agent's changes stand now (fills.mjs sideBarsNow), read once a draw (barOff); null: not yet
  const stale = new Set(); // ids found again since they were measured
  // The annotation whose card shows, or stands in front: { id, focus, hover, keys, located, side, begun,
  // opening, within, late }: `keys`, opened by the keys, which give the caret back; `located`, shown by
  // the workbench's list; `late`, resolved by someone else while it is written (take), drawn as it was till it
  // closes; `side`, by its words, "below" or "above" them, kept while it is written;
  // `begun`, new; `opening`, opened for writing and not laid out yet in
  // the margin; `within`, what it is laid out by there instead of its anchor, which is out of the window.
  let shown = null;
  let hot = null; // the id whose words are under the pointer (or its card, or its marker): setHot
  // id -> { faded, answer, back }: its 标为已完成 pressed (resolveHere), its check drawn, fading (goesIn) and then put away until the server said (`answer`:
  // true, false; `back` brings what faded back).
  const going = new Map();
  let tuckedWas = ""; // the ones put away when last drawn: a change places the bars again
  let started = false; // the page has drawn once: a marker that comes from then on fades in, those it starts with just stand
  let resolved = false; // the views are found again for what the page shows now
  let everything = true; // all of them to find again (else only those whose blocks `touched` holds)
  const touched = new Set(); // nodes whose text changed since they were last found
  const grown = new Set(); // elements put on the page since then (a block added: touched holds only what it went into)
  let placed = null; // { side }: where the card was last drawn by words
  let pointer = null; // { x, y, moved }: where the pointer last was over the page, and whether it moved to get there
  let hovering = null; // the id a marker's hover is waiting to show
  let hoverTimer = 0;
  let leaveTimer = 0;
  let saidError = false;
  let marksChanged = true; // what the marks are drawn from changed since they were last drawn
  let painted = null; // the annotation lit when they were
  let heard = false; // the server said what there is
  let roomAsked = null; // what the page's right side was last told (margin.mjs): whether there are any
  let observer = null;
  let resizer = null;
  let watched = null; // the blocks in a row `resizer` looks at
  let unmargin = null;
  // The workbench's list over the page, open after a row of it brought one (locate's `cover`, window coordinates; the user's
  // 2026-12-17 has it stay open, and its 2026-12-17 visual check found the card it brought, in the margin, all but whole under it):
  // that card stands clear of it (asideOf), no marker half out at its edge meanwhile (foldCards). Gone with the next press (in the
  // workbench, `away`; in the page) and as the list closes.
  let listOver = null;
  const fills = createFills({ kind: "note fill", className: "ge-note-halo", stands: () => Boolean(shown) || (standing && Boolean(hot)) });
  const frames = task("annotate", { run: draw, fail: () => takeDown() });
  const wake = () => frames.wake();
  // A bar of an Agent's changes came or went beside a block: the block anchors' bars placed again, beside it or back on its line (barOff).
  onSideBars(() => {
    if (views.size === 0) return;
    remeasure = true;
    wake();
  });

  // The page's text changed: the anchors in what changed are found again (a block's id given or
  // taken, a structure changed: all of them), and measured; words typed in a line move nothing else
  // (their block's height changing says so: the page's, or that block's in a row, `resizer`).
  function observed(records) {
    let structure = false;
    for (const record of records) {
      // What is drawn in a surface's layer of our own (in the page's main) is no change of the page's text.
      const node = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (node?.closest(".ge-note-layer") || (record.type === "childList" && [...record.addedNodes, ...record.removedNodes].every((each) => each.nodeType === 1 && each.matches(".ge-note-layer")))) continue;
      if (record.type !== "characterData") remeasure = true;
      if (record.type === "attributes") {
        if (record.attributeName === "data-block-id") everything = true;
        continue; // a disclosure opened, a tab shown, a surface showing a body: only where things are
      }
      if (record.type === "childList") {
        structure = true;
        for (const added of record.addedNodes) if (added.nodeType === 1) grown.add(added);
      }
      touched.add(record.target);
    }
    if (structure) watchRows();
    resolved = false;
    wake();
  }

  // ---------- the server ----------
  let chain = Promise.resolve();
  const send = (body) => {
    const run = chain.then(() => postAnswer(ROUTE, token, { slug, ...body }));
    chain = run.catch(() => {});
    return run;
  };
  // A GET of the document's annotations (`query` after its slug: none for all of them, `&as=copy`, `&as=review`). A document of a
  // format that keeps none (`keepsNone`; no format with a page of its own now, a Markdown file's since 2026-12-15 kept as a Gallery
  // document's) is answered 404's { ok: false, reason: "folder" } here, with no request: each one the page sent failed in the console
  // and the console's store, kept for the whole workbench window, held memory that grew with every page opened (C3 shape-linear, 2026-12-15).
  const getNotes = (query = "") => (keepsNone ? Promise.resolve({ ok: false, reason: "folder" })
    : fetch(workspaceAddress(`${ROUTE}?slug=${encodeURIComponent(slug)}${query}`), { headers: { "X-Gallery-Token": token }, cache: "no-store" })
      .then((response) => response.json()).catch(() => ({ ok: false, reason: "offline" })));
  const fetchAll = () => getNotes();
  const wire = (item) => ({ id: item.id, created: item.created, updated: item.updated, text: item.text, anchor: item.anchor });

  // What the server says the file holds now: taken in, what the reader is typing kept as typed, what
  // it made and has not saved yet kept. (A check deletes none: one the answer does not hold was deleted, by the reader or a
  // command.)
  function take(answer) {
    if (!answer?.ok) return false;
    heard = true;
    version = answer.version;
    filed = new Map((answer.items ?? []).map((item) => [item.id, item.text]));
    const next = new Map();
    for (const item of answer.items ?? []) {
      const mine = items.get(item.id);
      if (mine?.anchor && !sameWords(mine.anchor, item.anchor)) remember(item.id, mine.anchor);
      const keepText = mine && (timers.has(item.id) || sending.has(item.id) || refused.has(item.id) || shown?.id === item.id || made.has(item.id));
      next.set(item.id, keepText ? { ...item, text: mine.text, ...(made.has(item.id) ? { anchor: mine.anchor } : {}) } : item);
    }
    for (const [id, item] of items) {
      if (next.has(id)) continue;
      if (made.has(id) || sending.has(id) || timers.has(id) || (shown?.id === id && writing())) next.set(id, item);
    }
    if (placing && !next.has(placing.id)) endPlacing();
    for (const id of refused) if (!next.has(id)) refused.delete(id);
    // The one whose card shows, resolved by someone else meanwhile (an Agent's done, another page's 标为已完成).
    const finished = shown && !shown.late && !going.has(shown.id) && items.has(shown.id) && !resolvedOne(shown.id) && statusOf(next.get(shown.id)) === "resolved" ? shown.id : null;
    items = next;
    if (shown?.late && statusOf(items.get(shown.id)) !== "resolved") shown.late = false; // open again (its words rewritten, reopened)
    resolved = false;
    everything = true;
    remeasure = true;
    marksChanged = true; // done ones are drawn quietly
    if (items.size > 0) followText();
    wake();
    changed();
    // Its card never grows into 已完成 where it stands (32px taller, and by its words with no room below, over them): only looked
    // at, it goes as from its own check; being written, it stays as it was till it closes (close).
    if (finished && !(shown.focus || focused())) fadeAway(finished);
    else if (finished) shown.late = true;
    // An Agent removed some at the reader's word (gallery notes remove): offered back as a card's delete button's is.
    const gone = answer.commandRemoved;
    if (gone?.items?.length > 0 && gone.at !== toldAt) {
      toldAt = gone.at;
      removed(gone.items);
    }
    return true;
  }

  // What the server holds read, what waits in the browser sent: once, unless it could not be read.
  async function read() {
    if (!take(await fetchAll())) {
      reading = null;
      return;
    }
    await sendStash();
    if (items.size > 0) prepareAll(); // a long page's text blocks that wait (later.mjs): its words found and marked as prepared
    if (items.size > 0 && !resolved) resolveAll();
    counted = true;
    changed();
    note("annotate", "read");
  }

  // An anchor it had: found as it was again when an undo brings those words back.
  function remember(id, anchor) {
    if (!anchor || anchor.kind !== "text") return;
    const list = history.get(id) ?? [];
    if (list.some((other) => sameWords(other, anchor))) return;
    list.push(anchor);
    if (list.length > HISTORY) list.shift();
    history.set(id, list);
  }

  function failed(answer, item) {
    if (answer.reason === "offline") {
      stash(item);
      if (!saidError) say(t("批注没能保存：{0}", t("连不上本地服务")), "error");
    } else if (answer.reason === "raw") {
      // A Markdown file that became one shown as its text meanwhile (past 2 MB, no longer UTF-8…): none is made there. What the
      // reader wrote waits as one written offline does, sent by the next page that shows the file as a document.
      if (!stash(item)) {
        saidError = false; // a later save may be the first one actually kept in the browser
        say(t("浏览器存储写不进去（空间满了，或被禁用）：没保存的修改只在这个页面上，先不要关掉它。"), "error");
        return;
      }
      // A new note must let the raw page open once its card closes. Only a later editable page can
      // send its stash. A refused change of an existing note (including a new anchor) still holds.
      if (made.has(item.id) && !placedAgain.has(item.id)) refused.delete(item.id);
      if (!saidError) say(t("批注没能加上：这个文件现在只能看原文。写的字留在这个浏览器里，文件能编辑以后会加上"), "error");
    } else if (!saidError) say(t("批注没能保存：{0}", failure(answer, answer.reason ?? "")), "error");
    saidError = true;
  }

  // What could not be saved waits in the browser, sent the next time they are read (each once, as last
  // typed, with when: the server keeps a newer text). A later save or delete of it that reaches the
  // server takes it out, so an old text never comes back over a newer one.
  const stash = (item) => {
    const waiting = stored(stashKey, [], Array.isArray).filter((other) => other?.id !== item.id);
    const text = JSON.stringify([...waiting, wire(item)]);
    return local.set(stashKey, text) && local.get(stashKey) === text;
  };
  const unstash = (id) => {
    const waiting = stored(stashKey, [], Array.isArray);
    if (waiting.some((other) => other?.id === id)) keep(stashKey, waiting.filter((other) => other?.id !== id));
  };
  async function sendStash() {
    const waiting = stored(stashKey, [], Array.isArray);
    if (waiting.length === 0) return;
    const answer = await send({ restore: waiting });
    if (answer.ok) {
      keep(stashKey, []);
      take(answer);
    }
  }

  // The anchor of an annotation's words or blocks as the page has them now, its blocks named (their
  // ids, or those the next commit gives them).
  function anchorOf(id, record = made.get(id)) {
    const view = views.get(id);
    const kind = record?.kind ?? items.get(id)?.anchor?.kind;
    const units = (view?.units ?? record?.units ?? []).filter((unit) => unit.isConnected);
    const blocks = units.map((unit) => idFor(unit)).filter(Boolean);
    if (kind === "text") return { kind: "text", blocks, ...(view?.excerpt ?? record.excerpt) };
    return { kind: "blocks", blocks, quote: record?.excerpt.quote ?? items.get(id)?.anchor?.quote ?? "" };
  }

  function schedule(id) {
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => save(id), SAVE_AFTER));
  }

  // Taken away in the file (its delete button, a new one taken back).
  async function remove(id) {
    const answer = await send({ remove: id });
    if (answer.ok) {
      unstash(id);
      take(answer);
    }
    return answer;
  }

  // Save it now: made (its first save) or changed; never with no words (left so, it goes: close).
  async function save(id) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    const item = items.get(id);
    if (!item) return;
    if (!item.text.trim()) return; // no words: nothing to save, the file keeps its last words
    if (!item.anchor) {
      if (!made.has(id)) return;
      item.anchor = anchorOf(id);
    }
    const request = send({ put: wire(item) });
    sending.set(id, request);
    const answer = await request;
    if (sending.get(id) === request) sending.delete(id);
    if (!answer.ok) {
      if (!items.has(id)) return;
      refused.add(id);
      return failed(answer, item);
    }
    refused.delete(id);
    saidError = false;
    unstash(id);
    const record = made.get(id);
    if (record) named.set(id, views.get(id)?.units ?? record.units);
    made.delete(id);
    take(answer);
    if (record && !namings.has(id)) namings.set(id, watchNaming(id, views.get(id)?.units ?? record.units).finally(() => namings.delete(id)));
  }

  // A new annotation's blocks the file holds no id of yet are named by the next commit (idFor); saved before that commit lands
  // (the server keeps it as it was sent: "Ids" in docs/editor.md), it is watched until it does (`commitNow`, autosave's flush).
  // The commit answered and an id not written (someone's write changed or took that block out meanwhile, its change held on a
  // card): the annotation was never made, so it goes, from the file and the page, and the reader is told why (2a); never one
  // kept of no block. The server unreachable or busy, or the page stopped: it waits as before (the server, or the browser, keeps it).
  async function watchNaming(id, units) {
    const written = () => units.length > 0 && units.every((unit) => unit.isConnected && idWritten(unit) !== false);
    if (!commitNow || written()) return;
    const outcome = await Promise.resolve(commitNow()).catch(() => "error");
    // Only an answer that came (saved, nothing to save) says the id was refused; offline, busy, an error (a page reloading or
    // stopped) leave it waiting, for the next page to name (the recheck's low 9).
    if (written() || !items.has(id) || (outcome !== "saved" && outcome !== "nothing")) return;
    // One placed again (W7) was made before: never deleted for it, it waits as before (the server keeps it, then finds it by
    // its words, or lists it apart again), and the reader is told.
    if (placedAgain.has(id)) {
      placedAgain.delete(id);
      say(t("批注没能挂到新的位置：那一块没能写进文件（文件刚被改过，或那里有冲突），请再指定一次"), "error");
      return;
    }
    if (shown?.id === id) shown = null;
    forget(id);
    changed();
    wake();
    say(t("批注没有加上：它所在的那一块没能写进文件（文件刚被改过，或那里有冲突），请再加一次"), "error");
  }

  // ---------- telling the server where the words went ----------

  // The anchors that followed the reader's edit since the server last heard of them: { id: anchor }, or null.
  function followed() {
    if (items.size === 0) return null;
    if (!resolved) resolveAll();
    const out = {};
    for (const [id, item] of items) {
      if (made.has(id) || sending.has(id) || item.anchor?.kind !== "text") continue;
      const view = views.get(id);
      if (!view?.excerpt || view.unknown) continue;
      const blocks = view.units.map((unit) => unit.getAttribute("data-block-id") ?? "");
      if (sameWords({ kind: "text", blocks, ...view.excerpt }, item.anchor)) continue;
      out[id] = anchorOf(id);
    }
    return Object.keys(out).length > 0 ? out : null;
  }

  /**
   * Tell the server where annotations' words went with the reader's edits (autosave calls it right
   * before a commit goes, so the check after that commit finds them as they are). Resolves once it
   * has heard (SYNC_WAIT at most), or at once when nothing changed.
   */
  function sync({ keepalive = false } = {}) {
    const anchors = followed();
    if (!anchors) return null;
    if (keepalive) {
      postJson(ROUTE, token, { slug, anchors }, { keepalive: true }).catch(() => {});
      return null;
    }
    const told = send({ anchors }).then((answer) => {
      if (!answer.ok) return;
      version = answer.version;
      for (const [id, anchor] of Object.entries(anchors)) {
        const item = items.get(id);
        if (!item) continue;
        remember(id, item.anchor);
        item.anchor = answer.items?.find((each) => each.id === id)?.anchor ?? anchor;
      }
      note("annotate", "anchors told");
    });
    return Promise.race([told, new Promise((resolve) => setTimeout(resolve, SYNC_WAIT))]);
  }

  /** Save what is typed and not saved yet, now (Ctrl+S, the workbench's save, the page closing: `keepalive`). */
  function flush({ keepalive = false } = {}) {
    // What was typed, and one begun and not saved yet; one with no words saves nothing (save), and one
    // the file has keeps its last words (the page going, no 撤销 could be offered for its going).
    // Don't replay a refused edit of an existing note: a put would also recreate it if deleted elsewhere.
    const ids = [...new Set([...timers.keys(), ...[...made.keys()].filter((id) => !sending.has(id))])];
    if (keepalive) {
      sync({ keepalive: true });
      for (const id of ids) {
        clearTimeout(timers.get(id));
        timers.delete(id);
        const item = items.get(id);
        if (!item?.text.trim()) continue;
        if (!item.anchor && made.has(id)) item.anchor = anchorOf(id);
        postJson(ROUTE, token, { slug, put: wire(item) }, { keepalive: true }).catch(() => {});
      }
      return Promise.resolve();
    }
    return Promise.all([...ids.map(save), sync()]).then(() => chain);
  }

  // ---------- what can be annotated ----------

  // In a detail card's dialog, where nothing is annotated (v1) and the margin is not the page's.
  const inDialog = (node) => Boolean(node?.closest?.("dialog"));

  // Text that can be: the body's, a header's lines but its title (v1: none on the title or the page as
  // a whole), not a tab's name, nothing in a detail card's dialog (v1).
  const annotatableText = (host) => host && host.closest("main") && host.getAttribute("data-ge-kind") !== "title" && !host.closest(".doc-title, .doc-sheet-tabs, dialog");

  // Whether blocks are of what can be, looked at without reading their text: none in a detail card's
  // dialog (v1), nor the whole page (Ctrl+A to the top, v1).
  function annotatableBlocks(list) {
    if (list.length === 0 || list.some(inDialog)) return false;
    if (list.length > 1) {
      const page = wholePage();
      const set = new Set(list);
      if (page.length > 1 && page.every((unit) => set.has(unit))) return false;
    }
    return list.some(annotatable);
  }

  // Whether a block has an annotation, of its words or of it whole (or one being written): it takes
  // none of its own. Its marker is how to reach what is there; words in it can
  // still be selected and annotated. A resolved one (已完成) is put away (tucked): the block's button is
  // back, and a press on it starts a new one (sameAs).
  function annotated(unit) {
    if (items.size === 0) return false;
    if (!resolved) resolveAll();
    for (const [id, view] of views) if (view.units?.includes(unit) && !resolvedOne(id)) return true;
    return false;
  }

  // Whether these blocks can take an annotation, one for them all: blocks that can be, one of them
  // at least with none yet.
  const canBlocks = (list) => annotatableBlocks(list) && list.some((unit) => annotatable(unit) && !annotated(unit));

  // What is selected now, as an anchor: { kind, units, range, excerpt }, or null where it can take
  // none (white space alone, the title…).
  function selected() {
    const list = picked();
    if (list.length > 0) return canBlocks(list) ? blockSelection(list) : null;
    const texts = crossTexts();
    if (texts?.length) {
      if (texts.some(({ host }) => inDialog(host))) return null;
      const range = document.createRange();
      range.setStart(texts[0].range.startContainer, texts[0].range.startOffset);
      range.setEnd(texts.at(-1).range.endContainer, texts.at(-1).range.endOffset);
      return textSelection(range);
    }
    const selection = getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    const host = editable(range.commonAncestorContainer) ?? editable(range.startContainer);
    return annotatableText(host) && host.contains(range.endContainer) ? textSelection(range.cloneRange()) : null;
  }

  // The block the caret is in, as an anchor, or null.
  function caretBlock() {
    const selection = getSelection();
    const host = selection?.rangeCount ? editable(selection.anchorNode) : null;
    const unit = annotatableText(host) ? unitElement(host) : null;
    return unit && canBlocks([unit]) ? blockSelection([unit]) : null;
  }

  // The annotation whose marked words hold the caret, its id, or null.
  function markedAtCaret() {
    const selection = getSelection();
    if (!selection?.rangeCount) return null;
    for (const [id, view] of views) {
      if (!view.folded && marked(id) && view.range?.isPointInRange(selection.anchorNode, selection.anchorOffset)) return id;
    }
    return null;
  }

  // ---------- writing ----------

  // A card's field has the focus (a card being written); `shown.focus` follows it.
  const focused = () => Boolean(document.activeElement?.closest?.(".ge-note-card"));
  const writing = () => Boolean(shown) && focused();
  // A new one with no words (made on the page, not saved yet, nothing typed but white space): no
  // annotation yet: no marker, no count, no row; left so, it leaves nothing (close).
  const drafted = (id) => made.has(id) && !(items.get(id)?.text ?? "").trim();
  // Its words rewritten here, the server not holding them yet: it is open again once it does (note-status.mjs "rewritten").
  const rewriting = (id) => (timers.has(id) || sending.has(id)) && filed.has(id) && filed.get(id) !== items.get(id)?.text;
  // Where it stands as the page draws it: as the server says, but open while its words are rewritten or its card is `late`.
  const stateOf = (id) => (rewriting(id) || (shown?.id === id && shown.late) ? "open" : statusOf(items.get(id)));
  // Resolved (已完成): an Agent's done or the reader's 标为已完成.
  const resolvedOne = (id) => stateOf(id) === "resolved";
  // A resolved one is put away (the user's 2026-12-17, 60: none of it drawn, its card, its marker, its bar, its words' mark, and the
  // pointer over its words or blocks brings none of them): drawn only while it is in front (the workbench's list's row: goTo), the
  // others laid out as if it were not there. One whose 标为已完成 was just pressed (going): drawn as it was while it fades, then put away.
  const tucked = (id) => {
    const fading = going.get(id);
    return fading ? fading.faded : resolvedOne(id) && shown?.id !== id;
  };
  // Whether the reader can see a mark of it: its words' mark, a press or the pointer over them (one put away has none).
  const marked = (id) => !going.has(id) && !tucked(id);

  // The open annotation already on `selection` (the same words or blocks), or undefined: never a resolved one (已完成), nor one
  // whose 标为已完成 was just pressed: a new one is made beside it, and it is brought back from the workbench's list alone (the
  // user's 2026-12-28: “都标记为已完成了，那么重新点击那个的批注的时候就不需要显示旧的批注了，就直接是新的空白批注即可”).
  function sameAs(selection) {
    if (!resolved) resolveAll();
    return [...items.values()].find((item) => {
      if (resolvedOne(item.id) || going.has(item.id)) return false;
      const view = views.get(item.id);
      const quote = view?.excerpt?.quote ?? item.anchor?.quote;
      return view && item.anchor?.kind === selection.kind && squash(quote) === squash(selection.excerpt.quote)
        && selection.units.every((unit) => view.units.includes(unit));
    });
  }

  // An annotation started on `selection`: its words keep the hot mark, its card the field with the
  // caret; on the words of an open one already there, its card. A card being written closes first. Blocks
  // selected and text selected across blocks give way to it (the status line that names them goes
  // with them). False when the field could not take the focus (show).
  function begin(selection, { keys = false } = {}) {
    if (placing) return attach(selection); // 重新指定位置 under way: what is selected takes that one
    const same = sameAs(selection);
    unpick();
    if (same) return show(same.id, { focus: true, keys });
    if (shown?.focus || focused()) close();
    const id = newAnnotationId();
    made.set(id, { kind: selection.kind, units: selection.units, range: selection.range, excerpt: selection.excerpt });
    const at = new Date().toISOString();
    items.set(id, { id, created: at, updated: at, text: "", anchor: null });
    shown = { id, focus: false, hover: false, begun: true };
    resolved = false;
    followText();
    note("annotate", "begun");
    return show(id, { focus: true, keys });
  }

  // An annotation's card, saying what the annotation says (what is being typed in it stays as it is).
  // Where it stands (W7, as a plain page's W6: ../../../shared/note-status.mjs; the same card's sayStand): an open one 标为已完成
  // (left of its delete) and what the reader added sending it back, if they did; a resolved one 已完成 with
  // 恢复为未处理 under its words, the card quiet (an Agent's done puts it there at once since 2026-12-16); one not saved yet
  // (no anchor in the file, or no words), or written for the first time (`begun`, till its card closes: however long it is, saved
  // meanwhile or not, the window left and come back to), neither.
  function cardOf(id) {
    const card = cards.get(id) ?? makeCard(id);
    // Its 标为已完成 pressed: as it was while it fades (resolveHere); resolved by someone else while it is written: as it was too (take).
    if (going.has(id) || (card.stood && shown?.id === id && shown.late)) return card;
    const item = items.get(id);
    const text = item?.text ?? "";
    const status = item ? stateOf(id) : "open";
    card.node.toggleAttribute("data-done", status === "resolved");
    card.node.dataset.status = status;
    const first = shown?.id === id && Boolean(shown.begun);
    if (sayStand(card, { status: item?.anchor && !drafted(id) && !first ? status : null, again: item?.again ?? "", resolvedAt: item?.resolvedAt ?? "", reopen: () => void ACTIONS.reopen(id) })) card.height = 0;
    if (card.field.value !== text && document.activeElement !== card.field) {
      card.field.value = text;
      card.height = 0;
    }
    return card;
  }

  function makeCard(id) {
    const card = { ...cardNode({ resolve: () => void resolveHere(id) }), width: null, left: null, top: null, height: 0, tall: 0 };
    const { node, field } = card;
    node.dataset.note = id;
    cards.set(id, card);
    field.addEventListener("input", (event) => {
      const tall = fitField(node, field);
      if (tall !== card.tall) {
        card.tall = tall;
        card.height = 0;
        wake();
      }
      if (!event.isComposing) typed(id);
    });
    field.addEventListener("compositionend", () => typed(id));
    field.addEventListener("scroll", () => fitField(node, field), { passive: true });
    field.addEventListener("focus", () => focusIn(id));
    // A press elsewhere closes it, in the page or in the workbench (Chrome takes the focus from the field).
    field.addEventListener("blur", () => setTimeout(() => { if (!focused()) close(); }, 0));
    field.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      const mod = event.ctrlKey || event.metaKey;
      const closing = (event.key === "Enter" && !event.shiftKey && !mod && !event.altKey) || event.key === "Escape" || (event.key === "Tab" && !mod && !event.altKey)
        || (mod && event.altKey && !event.shiftKey && event.code === "KeyM"); // the keys that opened it close it
      if (closing) {
        event.preventDefault();
        event.stopPropagation();
        backToText();
      }
    });
    // A press in a card edits it, the caret where pressed (at the end of its text for a press beside the
    // field), what it is about brought into the window. A press on a button of it (its delete, 标为已完成,
    // 恢复为未处理) moves nothing: the card stays as it is until the click.
    node.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || event.target.closest?.(".ge-note-delete, .ge-note-tick, .ge-note-stand .ge-btn")) return;
      if (stands(id) && shown?.id !== id) bringAnchor(id);
      if (event.target !== field) {
        event.preventDefault();
        field.focus({ preventScroll: true });
        field.setSelectionRange(field.value.length, field.value.length);
      }
    });
    card.erase.addEventListener("pointerdown", (event) => event.preventDefault());
    card.erase.addEventListener("click", () => erase(id));
    // Under the pointer a card in the margin lights its words or blocks; one shown by hover stays.
    node.addEventListener("pointerenter", () => {
      clearTimeout(leaveTimer);
      if (stands(id)) lightUp(id);
    });
    node.addEventListener("pointerleave", () => {
      if (going.has(id)) return; // its 标为已完成 pressed (no pointer reaches it now): as it was till it is gone (fadeAway)
      if (stands(id)) lightUp(null);
      else leaveSoon();
    });
    return card;
  }

  // The annotation under the pointer in the margin.
  function lightUp(id) {
    setHot(id);
    paintMarks();
    wake();
  }

  // The annotation under the pointer (its words, its card, its marker): `hot` (never one put away: markedAt).
  function setHot(id) {
    hot = id;
  }

  // What a card pressed is about in the window, where it is out of it (REVEAL in from the window's edge).
  function bringAnchor(id) {
    const line = views.has(id) ? lineOf(views.get(id)) : null;
    const height = document.documentElement.clientHeight;
    if (line && (line.top < REVEAL || line.top > height - REVEAL)) scrollBy({ top: line.top - REVEAL, behavior: still() ? "instant" : "smooth" });
  }

  // A field took the focus: its card is the one written, whichever it was.
  function focusIn(id) {
    if (shown && shown.id !== id) close();
    shown ??= { id, focus: false, hover: false };
    shown.focus = true;
    shown.hover = false;
    shown.side ??= placed?.side ?? null; // by its words, on the side it stood when pressed (growing as it is written, it never jumps over them)
    wake();
  }

  // Its card shown; with `focus`, for writing (the caret at its end). False when the field could not
  // take the focus (a modal dialog over the page): an annotation just begun then goes as it came. The
  // card being written closes first (saved), the field keeping the focus.
  function show(id, { focus = false, hover = false, keys = false } = {}) {
    const item = items.get(id);
    if (!item) return false;
    clearTimeout(leaveTimer);
    clearTimeout(hoverTimer);
    hovering = null;
    if (shown && shown.id !== id && (shown.focus || focused())) close();
    const kept = shown?.id === id ? shown : null;
    shown = { ...kept, id, focus: kept ? kept.focus || focused() : false, hover: kept ? kept.hover && hover : hover, keys: keys || Boolean(kept?.keys) };
    if (focus) shown.opening = true;
    const card = cardOf(id);
    draw();
    if (!focus) return true;
    card.field.focus({ preventScroll: true });
    if (document.activeElement !== card.field) {
      if (drafted(id)) {
        items.delete(id);
        made.delete(id);
        dropView(id);
        shown = null;
        wake();
      }
      return false;
    }
    shown.focus = true; // as the focus event says, also when the field had it already (another card was written)
    shown.hover = false;
    const end = card.field.value.length;
    card.field.setSelectionRange(end, end);
    wake();
    return true;
  }

  function hide() {
    if (!shown || shown.focus || focused()) return;
    shown = null;
    wake();
  }

  // What 撤销 puts back of one going at the reader's word (its delete button, emptied and closed): as
  // it is, or, emptied in its card, with the words the file last held; null when the file never had it. Where it stands (W7b's
  // review: its status and what is beside it, the document's version it was made at) with it, as the server last said them:
  // 撤销 brings back one resolved or waiting for the reader as it was, never as a new open one.
  function backOf(id) {
    const item = items.get(id);
    if (!item?.anchor) return null;
    const text = item.text.trim() ? item.text : filed.get(id);
    return text ? { ...wire(item), text, ...statusFields(item), ...(typeof item.version === "string" ? { version: item.version } : {}) } : null;
  }

  // An annotation gone at the reader's word, from the page and the file (one never saved leaves nothing).
  function forget(id) {
    const item = items.get(id);
    if (!item) return;
    items.delete(id);
    refused.delete(id);
    clearTimeout(timers.get(id));
    timers.delete(id);
    if (!made.has(id) || item.anchor) remove(id);
    made.delete(id);
    unstash(id);
    dropView(id);
  }

  // The card closes into its marker: what was typed saved at once. One left with no words is none: it
  // goes, from the page and the file, and one the file had is offered back as its delete button's is
  // (`removed`, with its last words). `drop`: it goes whatever it says (its delete button, which offers
  // it back itself). With room it goes back among the others.
  function close({ drop = false } = {}) {
    if (!shown) return;
    const { id, late } = shown;
    shown = null;
    const item = items.get(id);
    if (item && (drop || !item.text.trim())) {
      const back = drop ? null : backOf(id);
      forget(id);
      if (back) removed([back]);
    } else if (item && (timers.has(id) || !item.anchor)) save(id);
    else if (late && resolvedOne(id)) fadeAway(id); // resolved while it was written, nothing rewritten since
    changed();
    wake();
  }

  // A card's delete button: its annotation goes at once, and the workbench offers it back (emptied in
  // its card, with the words the file last held). One never saved leaves nothing to bring back.
  function erase(id) {
    const item = items.get(id);
    if (!item) return;
    const was = backOf(id);
    if (shown?.id !== id) {
      forget(id);
      changed();
      wake();
    } else if (focused()) backToText({ drop: true });
    else close({ drop: true });
    if (was) removed([was]);
  }

  // 标为已完成 (its card's button, or the list's row while its card is drawn): its check is drawn where the button shows (tickOff), then
  // the card, its marker, its bar, its blocks' fill and its words' mark fade out together (the user's 2026-12-17: “点击已完成就直接淡出消失就好，不需要有一个什么已完成的
  // 状态显示然后光标移走才消失”), drawn as they were meanwhile (cardOf: no 已完成 said on it) and the others standing still; then it is
  // put away (tucked), those below moving up into its room as cards move. What was typed is saved first (move). The server saying no,
  // it comes back as it was, said (`quiet`: by the one that asked, the workbench's list). Returns what move() returns.
  const resolveHere = (id, { quiet = false } = {}) => fadeAway(id, { quiet, ask: () => move(id, { resolve: [id] }) });

  // The going of it, `ask` what the server is asked meanwhile: nothing for one it said resolved already (take, close).
  function fadeAway(id, { quiet = false, ask = async () => ({ ok: true }) } = {}) {
    if (!items.has(id)) return Promise.resolve({ ok: false, reason: "missing" });
    if (going.has(id)) return going.get(id).run;
    const view = views.get(id);
    const fading = { faded: false, answer: null, back: () => {}, run: null };
    going.set(id, fading);
    clearTimeout(leaveTimer); // (its card stays till it has gone, though no pointer reaches it now)
    const tick = tickOff(cards.get(id));
    cards.get(id)?.node.setAttribute("data-going", "");
    marksChanged = true;
    paintMarks();
    const holder = view?.range?.commonAncestorContainer;
    const words = holder?.nodeType === 1 ? holder : holder?.parentElement ?? null;
    const back = fadeGoing([cards.get(id)?.node, view?.marker, view?.bar, ...(fills.count && (shown?.id === id || hot === id) ? document.querySelectorAll(".ge-note-halo") : [])].filter((node) => node?.isConnected), { words, after: tick.after });
    fading.back = () => {
      tick.back();
      back();
    };
    const settle = () => {
      if (!fading.faded || fading.answer === null || going.get(id) !== fading) return;
      going.delete(id);
      // What comes back (the server said no) stands again at once; what is put away is taken out by the next draw first, its
      // fade let go of only after that (the marker and the bar are drawn again later as they are: never a frame of it whole).
      if (fading.answer) requestAnimationFrame(() => requestAnimationFrame(fading.back));
      else fading.back();
      cards.get(id)?.node.removeAttribute("data-going");
      if (!fading.answer && !quiet) say(t("批注的状态没有改成"), "error");
      marksChanged = true;
      if (cards.has(id)) cards.get(id).height = 0;
      wake();
    };
    setTimeout(() => {
      fading.faded = true;
      if (shown?.id === id) {
        if (focused()) document.activeElement.blur();
        shown = null;
      }
      if (hot === id) hot = null;
      marksChanged = true;
      wake();
      settle();
    }, goesIn(tick.after));
    fading.run = ask().then((answer) => {
      fading.answer = answer.ok;
      settle();
      return answer;
    }, () => {
      fading.answer = false;
      settle();
      return { ok: false, reason: "error" };
    });
    return fading.run;
  }

  // Esc, Enter, Tab, Ctrl+Alt+M: the caret back in the page, at the end of the words, collapsed, or at
  // the end of the last block where the keys opened the card; of blocks the pointer opened it on there
  // was no caret to give back, and the page stays where it is.
  function backToText({ drop = false } = {}) {
    const view = views.get(shown?.id);
    const range = view?.range;
    const host = range ? editable(range.endContainer) : null;
    if (range && host) {
      host.focus({ preventScroll: true });
      const caret = range.cloneRange();
      caret.collapse(false);
      select(caret);
    } else if (shown?.keys && view?.units?.length) {
      const last = view.units.at(-1);
      const text = isHost(last) ? last : firstHost(last);
      if (text) caretAt(text, "end");
    }
    if (focused()) document.activeElement.blur();
    close({ drop }); // whether or not the field heard its blur (a window without the system's focus)
  }

  // What was typed: kept and saved soon; not while an input method composes (its letters are no
  // words yet), but when it ends.
  function typed(id) {
    const field = cards.get(id)?.field;
    const item = items.get(id);
    if (!field || !item || item.text === field.value) return;
    const was = drafted(id);
    item.text = field.value;
    item.updated = new Date().toISOString();
    schedule(id);
    changed();
    if (!stands(id) || was !== drafted(id)) wake();
  }

  // Whether the pointer is over `box` (window coordinates), as last seen.
  const under = (box) => Boolean(pointer && box) && pointer.x >= box.left && pointer.x <= box.right && pointer.y >= box.top && pointer.y <= box.bottom;
  // How far the pointer is from the card (Infinity when it is not over the page, or no card shows).
  function fromCard() {
    const node = cards.get(shown?.id)?.node;
    if (!pointer || !node?.isConnected) return Infinity;
    const box = node.getBoundingClientRect();
    return Math.hypot(Math.max(box.left - pointer.x, 0, pointer.x - box.right), Math.max(box.top - pointer.y, 0, pointer.y - box.bottom));
  }

  // The card shown by hover goes once the pointer has left it and its marker for HOVER_OUT: not while
  // it is over either again (what a still pointer's events say after the card was drawn), nor while it
  // is on its way from the marker to the card (nearer to it than when last looked: the marker stands
  // in the gutter, the card by its words).
  function leaveSoon() {
    clearTimeout(hoverTimer);
    clearTimeout(leaveTimer);
    hovering = null;
    if (!shown?.hover || shown.focus || focused()) return;
    let was = fromCard();
    leaveTimer = setTimeout(function away() {
      if (!shown?.hover || shown.focus || focused()) return;
      const marker = views.get(shown.id)?.marker;
      const node = cards.get(shown.id)?.node;
      const now = fromCard();
      if ((node?.isConnected && under(node.getBoundingClientRect())) || (marker?.isConnected && under(marker.getBoundingClientRect())) || now < was - 2) {
        was = now;
        leaveTimer = setTimeout(away, HOVER_OUT);
        return;
      }
      hide();
    }, HOVER_OUT);
  }

  // ---------- markers ----------
  function markerOf(id) {
    const view = views.get(id);
    if (view.marker) return view.marker;
    const node = own(markerNode(id), "note marker", { owner: null, alive: () => views.has(id) });
    node.addEventListener("pointerenter", () => {
      clearTimeout(leaveTimer);
      setHot(id);
      paintMarks();
    });
    // Its card shows once the pointer rests on it, and only for a pointer that moved there: a marker
    // that came under a still pointer (the margin drawn again) opens nothing. Resting on another while
    // a card shows by hover switches at once. Never while a card is being written.
    node.addEventListener("pointermove", () => {
      if (!pointer?.moved) return;
      clearTimeout(leaveTimer);
      if (shown?.focus || focused() || shown?.id === id || hovering === id) return;
      clearTimeout(hoverTimer);
      if (shown?.hover) {
        show(id, { hover: true });
        return;
      }
      hovering = id;
      hoverTimer = setTimeout(() => {
        hovering = null;
        if (!shown?.focus && !focused()) show(id, { hover: true });
      }, HOVER_IN);
    });
    node.addEventListener("pointerleave", () => {
      if (hot === id) setHot(null);
      paintMarks();
      leaveSoon();
    });
    node.addEventListener("pointerdown", (event) => event.preventDefault()); // the selection stays where it is
    // A click opens its card to write in (one that resting on it showed, the click takes it in); its card written in already, a
    // second click closes it (the user's of 2026-12-16: a second press closes what the first opened).
    node.addEventListener("click", () => (shown?.id === id && writing() ? close() : show(id, { focus: true })));
    view.marker = node;
    return node;
  }

  // An annotation no longer on the page: its marker, bar and card go at once.
  function dropView(id) {
    const view = views.get(id);
    view?.marker?.remove();
    view?.bar?.remove();
    views.delete(id);
    cards.get(id)?.node.remove();
    cards.delete(id);
    laid = null;
    marksChanged = true;
  }

  // ---------- the workbench's list ----------

  // Where a view's words or blocks start, as a collapsed range: what page order compares.
  function startOf(view) {
    const at = document.createRange();
    if (view.range?.startContainer.isConnected) at.setStart(view.range.startContainer, view.range.startOffset);
    else at.setStartBefore(view.units.find((unit) => unit.isConnected));
    at.collapse(true);
    return at;
  }

  // One row per annotation, those the page shows in page order: what it says, and its words (a block
  // annotation's, its blocks' as they read now); then those it does not (W7), in the order the file keeps them, with the
  // words they were on: `ambiguous` (how many places alike) where the page has them in several places alike, else `lost`.
  function rows() {
    if (!resolved) resolveAll();
    const listed = [...items.values()].filter((item) => views.has(item.id) && !drafted(item.id))
      .map((item) => ({ item, view: views.get(item.id), at: startOf(views.get(item.id)) }))
      .sort((a, b) => a.at.compareBoundaryPoints(Range.START_TO_START, b.at));
    // Where each stands (W7): the workbench's list in two tabs (StagedList), `again` what the reader added sending it back.
    // A Markdown file's: the lines of the .md the server last placed it on (`lines`, exact or its blocks' whole), `stale` where
    // they are of another version of the file (one it cannot place now: where it was).
    const standing = (item) => {
      const status = statusOf(item);
      return { status, done: status === "resolved", ...(item.again ? { again: item.again } : {}), ...(item.lines ? { lines: item.lines, stale: item.stale === true } : {}) };
    };
    const found = listed.map(({ item, view }) => {
      const words = view.range || view.unknown ? view.excerpt?.quote ?? item.anchor?.quote : blockSelection(view.units)?.excerpt.quote;
      return { id: item.id, text: item.text, quote: tidy(words), ...standing(item) };
    });
    const apart = [...items.values()].filter((item) => !views.has(item.id) && !drafted(item.id) && item.anchor).map((item) => {
      const row = { id: item.id, text: item.text, quote: tidy(item.anchor.quote), ...standing(item), placeable: true };
      return ambiguity.has(item.id) ? { ...row, ambiguous: ambiguity.get(item.id).count } : { ...row, lost: true };
    });
    return [...found, ...apart.filter((row) => row.ambiguous), ...apart.filter((row) => row.lost)];
  }

  // An annotation brought to the reader: what hides it opened, the page scrolled to put it at the middle of what shows (centre), its
  // card in front in the margin until a press elsewhere; with no room, by its words, without the focus, and gone with them when they
  // leave the window (draw): the pointer never came to it to leave it. False where no card stands for it (in a detail card's dialog,
  // which is opened).
  function goTo(id, over = null) {
    if (!resolved) resolveAll();
    const view = views.get(id);
    if (!view || drafted(id)) return false;
    const start = view.range?.startContainer ?? view.units[0];
    reveal(start.nodeType === 1 ? start : start.parentElement); // a folded heading's section too (fold/)
    remeasure = true; // what was hidden stands now, before the observer says so
    const line = lineOf(view);
    if (!line) return false;
    centre(view, line);
    listOver = over;
    if (!show(id, { hover: !stands(id) }) || !shown) return false;
    shown.located = true;
    shown.aside = false;
    if (over) draw(); // (its card clear of the list: asideOf, for the one located)
    return true;
  }

  // What the list's row is about, its words or its blocks (lineOf's `line`), at the middle of what shows of the page: the window (the
  // frame below the workbench's top bar; the list over it counts for nothing), or the inner box of the record's details it is in, as
  // far as they show in the window (the user's 2026-12-17: “自动滚动定位到那个项，并且应该是在页面显示区域的上下的中间位置，目前是偏上的”;
  // it went to 35% down, and only where it was out of the window). Taller than that, its start 35% down (a little above the middle, as
  // search's hit), in sight; near the page's start or end as far as it goes.
  function centre(view, line) {
    const top = line.box?.top ?? line.top;
    const bottom = line.box?.bottom ?? line.bottom ?? line.top + line.height;
    const surface = surfaceOf(view)?.surface ?? null;
    let area = { top: 0, bottom: document.documentElement.clientHeight };
    if (surface) {
      const rect = surface.getBoundingClientRect();
      area = { top: Math.max(0, rect.top + surface.clientTop), bottom: Math.min(area.bottom, rect.top + surface.clientTop + surface.clientHeight) };
    }
    const height = area.bottom - area.top;
    const by = bottom - top <= height ? (top + bottom) / 2 - (area.top + area.bottom) / 2 : top - (area.top + height * 0.35);
    if (Math.abs(by) < 1) return;
    if (surface) surface.scrollTop += by;
    else scrollTo({ top: Math.max(0, scrollY + by), behavior: "instant" });
  }

  // ---------- finding and drawing ----------

  // Where an annotation's words or blocks are on the page now: { range, units, excerpt } (range null
  // for blocks), `unknown` when it cannot be told, null when they are gone. Words: as they are, by
  // what the page last found them as, by what the file says, by what they were earlier this visit (an
  // undo); else where the reader's edit took them (their live range: typed into, partly deleted); else
  // as the server finds them (edited in part where they stood, or once elsewhere). `live`: the live
  // range may be used (not for what a check deleted: its words came back or they did not). `page` (anchors.mjs pageText): the
  // whole page as read for the others looked for in this pass.
  function find(id, item, view, { live = true, page = null } = {}) {
    const record = made.get(id);
    const kind = item.anchor?.kind ?? record?.kind;
    if (kind === "blocks") {
      if (item.anchor) return locate(item.anchor, named.get(id) ?? null);
      const units = record.units.filter((unit) => unit.isConnected);
      return units.length > 0 ? { range: null, units } : null;
    }
    const candidates = [];
    if (view?.excerpt && view.units?.some((unit) => unit.isConnected)) candidates.push([{ kind: "text", blocks: [], ...view.excerpt }, view.units]);
    if (item.anchor) candidates.push([item.anchor, named.get(id) ?? null]);
    for (const anchor of [...(history.get(id) ?? [])].reverse()) candidates.push([anchor, null]);
    for (const [anchor, elements] of candidates) {
      const found = locate(anchor, elements, { exact: true, page });
      const words = found?.range && derive(found.range);
      if (words) return words;
    }
    const range = live ? view?.range ?? record?.range : null;
    const words = range && derive(range);
    if (words) return words;
    if (!item.anchor) return null;
    const found = locate(item.anchor, named.get(id) ?? null, { searchAll, page });
    if (!found || found.unknown || found.ambiguous) return found; // several places alike: none taken for it (W7)
    return derive(found.range);
  }

  // A range of words as the page reads an anchor: its blocks, the words trimmed, what they say now.
  function derive(range) {
    const tight = tighten(range);
    const words = tight && textSelection(tight);
    return words && { range: words.range, units: words.units, excerpt: words.excerpt };
  }

  // Where each annotation is on the page now (those whose blocks the page's changes touched, or all);
  // what no longer is, or is in several places alike, goes from it (kept in the file and listed apart, W7). One the page does
  // not show is looked for again only where the page's changes could bring it back (mayReturn): looking for it in the whole page
  // on each key typed read a long page's every block for each such one (2026-12-15: 1 MB of Markdown, three lost, about 2 s a
  // key); the whole page is read at most once a pass, for all of them (pageText).
  function resolveAll() {
    resolved = true;
    const all = everything;
    const changedNodes = [...touched];
    const added = [...grown];
    everything = false;
    touched.clear();
    grown.clear();
    const page = pageText();
    let changes = null;
    const changedUnits = () => (changes ??= unitsChanged(changedNodes, added));
    const affected = (view) => !view.units?.length || view.unknown || view.units.some((unit) => !unit.isConnected
      || changedNodes.some((node) => node === unit || unit.contains(node) || node.contains(unit)))
      || (view.range && changedNodes.some((node) => view.range.intersectsNode(node)));
    for (const [id, item] of items) {
      const known = views.get(id);
      if (!all && known && !made.has(id) && !named.has(id) && !affected(known)) continue; // its blocks untouched: where it was
      if (!all && !known && !made.has(id) && !named.has(id) && !mayReturn(id, item, changedUnits(), page)) continue; // apart, and nothing that could bring it back changed
      const asked = page.asked;
      const found = find(id, item, known, { page });
      // Its blocks carry the ids it was saved with: found by them from now on.
      if (named.has(id) && item.anchor?.blocks.every((block, index) => named.get(id)[index]?.getAttribute("data-block-id") === block)) named.delete(id);
      const view = known ?? {};
      if (found?.ambiguous) ambiguity.set(id, { count: found.count, places: found.places });
      else ambiguity.delete(id);
      if (!found || found.ambiguous || (found.units?.length ?? 0) === 0) {
        // A new one with no words, not saved yet, is about nothing now: it goes with them, for no save to keep.
        if (drafted(id) && !item.anchor) {
          forget(id);
          if (shown?.id === id) shown = null;
          continue;
        }
        view.marker?.remove();
        view.bar?.remove();
        views.delete(id);
        marksChanged = true;
        watches.set(id, watchOf(id, item, page, page.asked > asked));
        continue;
      }
      watches.delete(id);
      if (found.unknown) views.set(id, { ...view, units: found.units, unknown: true });
      else views.set(id, { ...view, range: found.range, units: found.units, excerpt: found.excerpt ?? null, unknown: false });
      stale.add(id);
      marksChanged = true;
    }
    for (const [id, view] of views) {
      if (items.has(id)) continue;
      view.marker?.remove();
      view.bar?.remove();
      views.delete(id);
      marksChanged = true;
    }
    for (const id of ambiguity.keys()) if (!items.has(id)) ambiguity.delete(id);
    for (const id of watches.keys()) if (!items.has(id) || views.has(id)) watches.delete(id);
    changed();
  }

  // The blocks whose text changed since the last pass: those holding a node that changed (each block around it: a list item's
  // words are its list's too), and those put on the page; { units, set }.
  function unitsChanged(nodes, added) {
    const set = new Set();
    for (const node of nodes) {
      if (!node.isConnected) continue;
      for (let unit = (node.nodeType === 1 ? node : node.parentElement)?.closest(UNIT) ?? null; unit && !set.has(unit); unit = unit.parentElement?.closest(UNIT) ?? null) set.add(unit);
    }
    for (const node of added) {
      if (!node.isConnected) continue;
      if (node.matches(UNIT)) set.add(node);
      for (const unit of node.querySelectorAll(UNIT)) set.add(unit);
    }
    return { units: [...set], set };
  }

  // What could bring annotation `id` back to the page, which shows it nowhere now (lost, or its words in several places alike):
  // its words, or those of an anchor it had this visit (an undo), in a block whose text changes; one of its blocks, or the block
  // right after them (words split by Enter), changed, gone or named otherwise, or a block of its ids put on the page; a block the
  // whole page was looked through for its words that holds them (`holders`, its places alike among them) changed, gone or no
  // longer one of the file's; one made on the page holding them (`fresh`: not looked through until the file has it) made the
  // file's. `consulted`: the whole page was looked through for it in this pass.
  function watchOf(id, item, page, consulted) {
    const anchors = [item.anchor, ...(history.get(id) ?? [])].filter(Boolean);
    const needles = [...new Set(anchors.filter((anchor) => anchor.kind === "text").map((anchor) => squash(anchor.quote)).filter(Boolean))];
    const ids = new Set(anchors.flatMap((anchor) => anchor.blocks ?? []));
    const own = page.elementsOf([...ids]);
    const holds = (unit) => needles.some((needle) => page.flat(unit).includes(needle));
    const main = document.querySelector("main");
    return {
      anchor: item.anchor, history: history.get(id) ?? null, had: history.get(id)?.length ?? 0, needles, ids, own,
      after: own.map((unit) => unitAfter(unit)),
      holders: consulted ? page.units().filter(holds) : [],
      fresh: consulted && main ? [...main.querySelectorAll("[data-ge-new]")].filter(holds) : [],
    };
  }

  // Whether what changed since the last pass (`changes`: unitsChanged) could bring annotation `id` back (watchOf); with no watch,
  // or an anchor other than the one it was watched for, it may.
  function mayReturn(id, item, changes, page) {
    const watch = watches.get(id);
    if (!watch || watch.anchor !== item.anchor || watch.history !== (history.get(id) ?? null) || watch.had !== (history.get(id)?.length ?? 0)) return true;
    const stirred = (unit) => !unit.isConnected || changes.set.has(unit);
    if (watch.own.some((unit, index) => stirred(unit) || !watch.ids.has(unit.getAttribute("data-block-id")) || unitAfter(unit) !== watch.after[index] || (watch.after[index] && stirred(watch.after[index])))) return true;
    if (watch.holders.some((unit) => stirred(unit) || !unit.hasAttribute("data-ge-unit"))) return true;
    if (watch.fresh.some((unit) => !unit.isConnected || unit.hasAttribute("data-ge-unit"))) return true;
    return changes.units.some((unit) => watch.ids.has(unit.getAttribute("data-block-id")) || watch.needles.some((needle) => page.flat(unit).includes(needle)));
  }

  // ---------- placing one again (W7) ----------

  // 重新指定位置 of annotation `id` begun: the places alike of an ambiguous one lit (the window brought to the first), and the
  // reader told what to do; from now a press on one of them, the next words or blocks selected (a press let go: `pressedAt`), or
  // what the format bar's 批注, the button beside a block or Ctrl+Alt+M would annotate (begin) takes it; Esc, an edit of the
  // page (beforeinput), PLACING_HOLD gone by, or the annotation going, ends it. False where there is no such annotation.
  function startPlacing(id) {
    if (!resolved) resolveAll();
    const item = items.get(id);
    if (!item || drafted(id)) return false;
    endPlacing();
    if (shown?.focus || focused()) backToText();
    else hide();
    // What was selected before is no place: the next press, or selection, says where.
    unpick();
    getSelection()?.removeAllRanges();
    const places = (ambiguity.get(id)?.places ?? []).filter((place) => place.range?.startContainer.isConnected);
    const keyed = (event) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      endPlacing();
      say(t("已取消重新指定位置"));
    };
    const pressed = (event) => {
      if (event.button !== 0 || event.target?.closest?.(".ge-note-layer")) return; // a card's, a marker's: no place
      const at = { x: event.clientX, y: event.clientY };
      setTimeout(() => pressedAt(at), 0); // the selection as the press left it (a double click's word too)
    };
    // The reader edits instead (types, deletes, pastes: went on with the page), or the prompt's time is out: given up, so that
    // words selected later for something else (to bold them) never take it (the W7 review).
    const edited = () => {
      endPlacing();
      say(t("已取消重新指定位置"));
    };
    const timer = setTimeout(endPlacing, PLACING_HOLD);
    addEventListener("keydown", keyed, true);
    addEventListener("pointerup", pressed, true);
    addEventListener("beforeinput", edited, true);
    placing = { id, places, off: () => { removeEventListener("keydown", keyed, true); removeEventListener("pointerup", pressed, true); removeEventListener("beforeinput", edited, true); clearTimeout(timer); } };
    marksChanged = true;
    if (places.length > 0) {
      const box = places[0].range.getBoundingClientRect();
      if (box.top < TOP_ROOM || box.bottom > innerHeight - EDGE) scrollTo({ top: Math.max(0, scrollY + box.top - innerHeight * 0.35), behavior: "instant" });
    }
    followText();
    wake();
    say(places.length > 0 ? t("点一处标出来的字，或者选中别的字，这条批注就挂到那里 · Esc 取消") : t("选中一段字或几块，这条批注就挂到那里 · Esc 取消"), "prompt", PLACING_HOLD);
    note("annotate", "placing");
    return true;
  }

  // 重新指定位置 ended (taken, or given up).
  function endPlacing() {
    if (!placing) return;
    placing.off();
    placing = null;
    marksChanged = true;
    settle();
    wake();
  }

  // A press let go while placing one, at `at` (window coordinates): on one of the places alike lit, that one; else what is
  // selected now, if it can take an annotation (words, blocks), that.
  function pressedAt(at) {
    if (!placing) return;
    const place = placing.places.find((each) => each.range.startContainer.isConnected && [...each.range.getClientRects()].some((rect) => at.x >= rect.left - 2 && at.x <= rect.right + 2 && at.y >= rect.top - 2 && at.y <= rect.bottom + 2));
    const selection = getSelection();
    const collapsed = !selection?.rangeCount || selection.isCollapsed;
    if (place && collapsed && picked().length === 0) return attach(textSelection(place.range.cloneRange()));
    const chosen = selected();
    if (chosen) attach(chosen);
  }

  // The annotation being placed again (`placing`) put on `selection` (an anchor's: { kind, units, range, excerpt }): its
  // anchor what that is now, its blocks named as a new one's are (made, then its save: anchorOf, the commit's ids), its
  // words, its done mark and when it was made as they were; its card shown there, as the workbench's list shows one. False
  // where it took nothing.
  function attach(selection) {
    const id = placing?.id;
    endPlacing();
    const item = items.get(id);
    if (!item || !selection) return false;
    unpick();
    getSelection()?.collapseToEnd?.();
    history.delete(id);
    ambiguity.delete(id);
    dropView(id);
    made.set(id, { kind: selection.kind, units: selection.units, range: selection.range, excerpt: selection.excerpt });
    items.set(id, { ...item, anchor: null });
    placedAgain.add(id);
    resolved = false;
    everything = true;
    save(id);
    followText();
    note("annotate", "placed");
    say(t("批注已挂到新的位置"));
    changed();
    goTo(id);
    return true;
  }

  function ensureLayer() {
    if (!layer?.isConnected) {
      addStyle(STYLE);
      layer = layerNode();
      document.body.append(layer);
    }
    followPage(true);
    return layer;
  }

  // The outermost closed disclosure (or folded Obsidian callout) `node` is hidden in (in its content,
  // not its title, nor `node` itself: it shows, as its title), or the folded heading whose section
  // hides it (fold/: the outermost, the heading its own title), whichever holds the other; null where
  // neither hides it.
  function closedAround(node) {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    let found = null;
    for (let details = element?.closest(`details:not([open]), ${MD_CALLOUT.folded}`); details; details = details.parentElement?.closest(`details:not([open]), ${MD_CALLOUT.folded}`)) {
      if (details !== node && !details.querySelector(`:scope > summary, ${MD_CALLOUT.head}`)?.contains(element)) found = details;
    }
    let marked = null;
    for (let at = element?.closest("[data-ge-folded]"); at; at = at.parentElement?.closest("[data-ge-folded]")) marked = at;
    const heading = marked && document.querySelector(`[data-ge-id="${CSS.escape(marked.getAttribute("data-ge-folded"))}"]`);
    if (!heading) return found;
    return found && found.contains(heading) ? found : heading;
  }

  // What stands for a closed disclosure or a folded section (closedAround): the disclosure's title, or
  // the heading itself, which has none.
  const titleOf = (closed) => closed.querySelector(`:scope > summary, ${MD_CALLOUT.head}`) ?? closed;

  // The middle of a line of words, down the window: what a card in the margin has its own first line level with (standCards).
  const middleOf = (rect) => rect.top + rect.height / 2;

  // The first line of `node` (window coordinates): { top, height, left }: of its first words; where a
  // picture standing as a block comes before them, the picture's top (as the handle's first line,
  // handle/: not its caption, far from there); its box's top where it holds neither. `level`: what a card's first line is level
  // with (middleOf); beside what has no line, where the card's top is at its top (one less tall than the card's line, their middles).
  function firstLine(node) {
    const first = (each) => (each.nodeType === 3
      ? /\S/.test(each.data) && !each.parentElement?.closest("[data-doc-dev], [aria-hidden='true']")
      : standsAsPicture(each));
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, { acceptNode: (each) => (first(each) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
    let top = node;
    for (let text; (text = walker.nextNode());) {
      if (text.nodeType === 1) {
        top = text;
        break;
      }
      const at = text.data.search(/\S/);
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + 1);
      const rect = [...range.getClientRects()].find((each) => each.width > 0 && each.height > 0);
      if (rect) return { top: rect.top, height: rect.height, left: rect.left, level: middleOf(rect) };
    }
    const rect = top.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(node).lineHeight) || 26;
    const height = Math.min(lineHeight, rect.height || lineHeight);
    return { top: rect.top, height, left: rect.left, level: rect.top + Math.min(rect.height / 2, CARD.line) };
  }

  // The line a view's marker stands by (window coordinates): { top, height, left, level, bottom (of all it
  // holds), box (what it stands for as shown) }, or null when it does not show: its first line, or all
  // of them for several blocks, from the first's top to the last's bottom, the marker at their middle
  // (`level`, a card's in the margin, the first one's first line's: firstLine).
  // In a closed disclosure (laid out though hidden), its title's line: checked first, as the hidden
  // text still has boxes; in a folded heading's section (fold/), the heading's.
  function lineOf(view) {
    const start = view.range?.startContainer ?? view.units?.find((unit) => unit.isConnected);
    if (!start?.isConnected) return null;
    const closed = closedAround(start);
    if (closed) {
      const summary = titleOf(closed);
      if (!summary?.getClientRects().length) return null;
      const box = summary.getBoundingClientRect();
      return { ...firstLine(summary), folded: true, box, bottom: box.bottom };
    }
    if (view.range) {
      const rects = [...view.range.getClientRects()].filter((each) => each.width > 0 && each.height > 0);
      const rect = rects[0];
      return rect ? { top: rect.top, height: rect.height, left: rect.left, level: middleOf(rect), bottom: Math.max(...rects.map((each) => each.bottom)) } : null;
    }
    const units = view.units.filter((unit) => unit.isConnected && unit.getClientRects().length);
    if (units.length === 0) return null;
    const first = units[0].getBoundingClientRect();
    const last = units.at(-1).getBoundingClientRect();
    const left = Math.min(...units.map((unit) => unit.getBoundingClientRect().left));
    const right = Math.max(...units.map((unit) => unit.getBoundingClientRect().right));
    const line = units.length > 1 ? { top: first.top, height: last.bottom - first.top, left, level: firstLine(units[0]).level } : firstLine(units[0]);
    return { ...line, box: { top: first.top, bottom: last.bottom, left, right }, bottom: last.bottom };
  }

  // The right edge of the column (of 分栏) a view's words stand in, or the page's: annotations in one
  // row stand the column further right first, the one beside the margin.
  function columnRight(view) {
    const start = view.range?.startContainer ?? view.units?.[0];
    const element = start?.nodeType === 1 ? start : start?.parentElement;
    const column = element?.closest(".doc-column");
    return column ? column.getBoundingClientRect().right : Infinity;
  }

  const highlights = () => globalThis.CSS?.highlights && globalThis.Highlight;

  // Whether a view's line (lineOf) shows it: what its mark goes by.
  function seen(view, line) {
    if (view.hidden !== !line || view.folded !== Boolean(line?.folded)) marksChanged = true;
    view.hidden = !line;
    view.folded = Boolean(line?.folded);
  }

  // The marks, drawn again only when something of them changed: a Highlight made anew repaints every
  // mark on the page.
  function paintMarks() {
    if (!highlights()) return;
    const hotId = shown?.id ?? hot;
    if (!marksChanged && painted === hotId) return;
    marksChanged = false;
    painted = hotId;
    const plain = [];
    const strong = [];
    const fading = [];
    for (const [id, view] of views) {
      if (!view.range || view.hidden || view.folded) continue;
      // Its 标为已完成 pressed: its words' mark fading with its card (GOING); a resolved one put away: none (tucked).
      if (going.has(id)) {
        if (!going.get(id).faded) fading.push(view.range);
      } else if (!tucked(id)) (id === hotId ? strong : plain).push(view.range);
    }
    if (shown?.id && !views.has(shown.id) && made.get(shown.id)?.range) strong.push(made.get(shown.id).range);
    for (const place of placing?.places ?? []) if (place.range.startContainer.isConnected) strong.push(place.range); // 重新指定位置: the places alike
    CSS.highlights.set(GOING, new Highlight(...fading));
    CSS.highlights.set(MARK, new Highlight(...plain));
    CSS.highlights.set(HOT, new Highlight(...strong));
    for (const [id, view] of views) {
      if (going.has(id)) continue; // as it was while it fades
      // Where it stands (W7): a resolved one (已完成) quiet.
      const status = stateOf(id);
      view.marker?.toggleAttribute("data-hot", id === hotId);
      view.marker?.toggleAttribute("data-done", status === "resolved");
      view.bar?.toggleAttribute("data-hot", id === shown?.id || id === hot);
      view.bar?.toggleAttribute("data-done", status === "resolved");
      for (const node of [view.marker, view.bar]) if (node && node.dataset.status !== status) node.dataset.status = status;
    }
  }

  function takeDown() {
    layer?.remove();
    layer = null;
    for (const node of document.querySelectorAll(".ge-note-layer")) node.remove();
    standing = false;
    laid = null;
    moves = false;
    cards.clear();
    fills.clear();
    followPage(false);
    marksChanged = true;
    for (const view of views.values()) { view.marker = null; view.bar = null; }
    if (highlights()) {
      CSS.highlights.delete(GOING);
      CSS.highlights.delete(MARK);
      CSS.highlights.delete(HOT);
    }
  }

  // What a card stands by (window coordinates), or null when it does not show: words, their box and
  // where their last line ends ({ words, top, left, right: the last character's, bottom: the last
  // line's }); blocks, theirs ({ top, bottom and right: the last one's }); in a closed disclosure (laid
  // out though hidden), its title as a block; in a folded heading's section, the heading.
  function anchorBox(target) {
    const start = target.range?.startContainer ?? target.units?.find((unit) => unit.isConnected);
    if (!start?.isConnected) return null;
    const closed = closedAround(start);
    if (closed) {
      const summary = titleOf(closed);
      if (!summary?.getClientRects().length) return null;
      const box = summary.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, right: box.right };
    }
    if (target.range) {
      const rects = [...target.range.getClientRects()].filter((each) => each.width > 0 && each.height > 0);
      if (rects.length === 0) return null;
      const box = target.range.getBoundingClientRect();
      return { words: true, top: box.top, left: box.left, right: rects.at(-1).right, bottom: rects.at(-1).bottom };
    }
    const units = target.units.filter((unit) => unit.isConnected && unit.getClientRects().length);
    if (units.length === 0) return null;
    const last = units.at(-1).getBoundingClientRect();
    return { top: units[0].getBoundingClientRect().top, bottom: last.bottom, right: last.right };
  }

  // Where the card of `size` stands by `box` (anchorBox), inside the column and the window (window
  // coordinates): words have it where the format bar would stand (placeBox: below their last line, its
  // left by their last character, above them where the window has no room below); blocks at the last
  // one's bottom right, or at the window's bottom where that is below it (the visible part of a long
  // block; above the notices there, the selection's line), or above them where even their top is too
  // low for it. `side` ("below": by the words' last line, the blocks' bottom or the window's; "above"),
  // the side it stood on when pressed, is kept while it is written: a card growing with its text grows
  // from where it stands and never jumps over its words or blocks, held in the window (the caret in
  // it: typing never scrolls the page).
  // `area`: what it stays inside instead of the window (a surface's inner box, window coordinates).
  function placeCard(box, size, column, side, area = null) {
    const view = area ?? { left: 0, top: 0, width: document.documentElement.clientWidth || innerWidth, height: document.documentElement.clientHeight || innerHeight };
    const height = view.top + view.height;
    const inColumn = (left) => Math.max(column.left, Math.min(left, column.right - size.width));
    const inWindow = (top, room) => Math.max(view.top + EDGE, Math.min(top, height - room - size.height));
    if (box.words) {
      const origin = { left: box.left - view.left, right: box.right - view.left, top: box.top - view.top, bottom: box.bottom - view.top, width: box.right - box.left, height: box.bottom - box.top };
      const placedIn = placeBox(origin, size, { x: box.right + GAP_X - view.left, gap: GAP_Y, margin: EDGE, view: { width: view.width, height: view.height } });
      const at = { left: placedIn.left + view.left, top: placedIn.top + view.top };
      const top = side === "below" ? inWindow(box.bottom + GAP_Y, EDGE) : side === "above" ? inWindow(box.top - GAP_Y - size.height, EDGE) : at.top;
      return { left: inColumn(at.left), top, side: side ?? (top >= box.bottom ? "below" : "above") };
    }
    const floor = height - NOTICE_ROOM - size.height; // the lowest its top goes in the window (or the area)
    const chosen = side ?? (box.top <= floor ? "below" : "above");
    const top = chosen === "below" ? box.bottom + GAP_Y : box.top - GAP_Y - size.height;
    return { left: inColumn(Math.min(box.right, column.right) - size.width), top: inWindow(top, NOTICE_ROOM), side: chosen };
  }

  const pageColumn = () => document.querySelector("main.doc-page") ?? document.querySelector("main");
  const windowWidth = () => document.documentElement.clientWidth || innerWidth;
  // The lowest a marker reaches, the page's end being `bottom` (its content's, or the window's when that
  // is shorter).
  const pageEnd = (bottom) => Math.max(bottom, document.documentElement.clientHeight) - END_ROOM;

  // Whether a marker, or a card in the margin (10px from the column, where the button beside a block
  // would stand), stands on the 24px square at `spot` (window coordinates).
  const over = (box, spot) => Boolean(box) && box.left < spot.left + RAIL.marker && box.right > spot.left && box.top < spot.top + RAIL.marker && box.bottom > spot.top;
  const markerOn = (spot) => [...views.values()].some((view) => over(view.marker?.isConnected ? view.marker.getBoundingClientRect() : null, spot))
    || [...cards.values()].some((card) => over(card.node.parentNode === layer ? card.node.getBoundingClientRect() : null, spot));

  // The right edge what stands right of `units` goes by, the column's being `right`: a table or a 多维表格 among them
  // placed past the text (宽表格, 宽多维表格: the kit's tables/across.js, database/across.js; shared/table-across.mjs
  // placedPast) reaches past the column, and a marker or a bar of its stands right of it, not over it (as far as the
  // page's area at full width, whose gutter holds them as a page read full width does).
  const pastText = (right, units = []) => Math.max(right, ...units.map((unit) => placedPast(unit)?.getBoundingClientRect().right ?? -Infinity));

  // Where across the window a marker of `units` stands, the column's right edge being `right`: with any
  // of them in a section, past its strip, as far out as the pointer finds that (handle-sizes.mjs
  // BAR.reach), so that each keeps the pointer it is for, and within the column's right room (margin.mjs);
  // beside a table placed past the text, right of it (pastText).
  // `edge` and `room`: the right edge it stays inside and the room right of the column, the window's and the page's
  // margin's but for a body a surface shows (columnOf).
  function markerAcross(right, units, { edge = windowWidth(), room = rightRoom() } = {}) {
    const section = units.map((unit) => sectionOps()?.sectionOf(unit)).find(Boolean);
    const reach = pastText(right, units);
    return markerLeft(reach, edge, section ? Math.min(section.getBoundingClientRect().right + BAR.gap + BAR.width + 2, right + room - RAIL.marker) : 0);
  }

  // The column `unit` stands in, as markerAcross goes by it ({ right, edge, room }, window coordinates): the page's
  // (main), or for a block of the body a surface of the document shows (a database's record details, SURFACE) that
  // body's: its words' right edge, inside its padding, and the surface's own inner right edge (its scrollbar left out)
  // in place of the window's, so that the button beside a block there stands in the details' right gutter, as the
  // page's does in the page's, not at the page's column, over the details' words (the user's 2026-11-29).
  function columnOf(unit) {
    const at = surfaceOf({ units: [unit] });
    if (at) return surfaceColumn(at.surface, at.body);
    const page = pageColumn();
    return page ? { right: page.getBoundingClientRect().right } : null;
  }

  // The surface of the document's whose body holds what an annotation is about (its words or blocks: a view, or one
  // made and not found yet), showing it now: { surface, body }, or null (the page's).
  function surfaceOf(target) {
    const start = target?.range?.startContainer ?? target?.units?.find((unit) => unit.isConnected);
    const element = start?.nodeType === 1 ? start : start?.parentElement;
    const surface = element?.closest(SURFACE);
    const body = surface?.querySelector(SURFACE_BODY);
    return body?.contains(element) ? { surface, body } : null;
  }
  const targetOf = (id) => views.get(id) ?? made.get(id) ?? null;
  // Whether an annotation is about a record's body (shown or not): it asks the page's right side for no room.
  function inRecordBody(id) {
    const target = targetOf(id);
    const start = target?.range?.startContainer ?? target?.units?.find((unit) => unit.isConnected);
    const element = start?.nodeType === 1 ? start : start?.parentElement;
    return Boolean(element?.closest(RECORD_BODY));
  }
  // Whether an annotation's card stands in the page's margin (the page's form with room): never one of a surface's.
  const stands = (id) => standing && !surfaceOf(targetOf(id));

  // A surface's body as a column (window coordinates): its words' box, inside its padding ({ left, right, top,
  // bottom, width }); what a marker stays inside ({ edge, room, body }: markerAcross), the surface's inner right edge
  // (its scrollbar left out); and its inner box (`area`: what a card stays inside).
  function surfaceColumn(surface, body) {
    const box = body.getBoundingClientRect();
    const style = getComputedStyle(body);
    const left = box.left + (parseFloat(style.paddingLeft) || 0);
    const right = box.right - (parseFloat(style.paddingRight) || 0);
    const rect = surface.getBoundingClientRect();
    const area = { left: rect.left + surface.clientLeft, top: rect.top + surface.clientTop, width: surface.clientWidth, height: surface.clientHeight };
    const edge = area.left + area.width;
    return { left, right, top: box.top, bottom: box.bottom, width: right - left, edge, room: Math.max(0, edge - right), body, area };
  }

  // The layer of our own in a surface (made when first needed), at its content's origin.
  function surfaceLayer(surface) {
    let found = [...surface.children].find((child) => child.classList.contains("ge-note-layer"));
    if (!found) {
      addStyle(STYLE);
      found = layerNode();
      surface.append(found);
    }
    return found;
  }

  // Where a marker of `unit` alone stands (window coordinates): the place of the button beside it
  // (handle/), which writing leaves a marker on, to the pixel. Null where the block does not show, or
  // a marker stands there already (stacked down from the block above, a closed disclosure's on its
  // title, a section's on its heading): the pointer there would be that marker's, so the block has no
  // button and keeps its handle and the shortcut; or a card does (in the margin, 10px from the column:
  // the block keeps 批注 in its menu and the shortcut); or while a card stands in front in the margin
  // (none while an annotation is selected).
  function markerSpot(unit) {
    if (shown && stands(shown.id)) return null;
    const column = columnOf(unit);
    const line = column && lineOf({ range: null, units: [unit] });
    if (!line) return null;
    // Stacked as its marker would be: in the page, or in the surface's content (drawSurfaces).
    const surface = column.body?.parentElement;
    const { top: origin, bottom } = surface ? { top: column.area.top - surface.scrollTop, bottom: null } : document.documentElement.getBoundingClientRect();
    const range = surface ? { top: 0, bottom: surface.scrollHeight - END_ROOM } : { top: TOP_ROOM, bottom: pageEnd(bottom - origin) };
    const [top] = stackItems([{ ideal: markerTop(line) - origin, height: RAIL.marker, marker: true, active: false }], range);
    const spot = { left: markerAcross(column.right, [unit], column), top: top + origin };
    return markerOn(spot) ? null : spot;
  }

  // The right side of the page told whether it has any: until the server has said, what the page's
  // head was told stands.
  function askRoom() {
    const wanted = [...items.keys()].some((id) => !inRecordBody(id));
    if ((!heard && !wanted) || wanted === roomAsked) return;
    roomAsked = wanted;
    setMargin({ notes: wanted });
  }

  // The left edge (window coordinates) a block anchor's bar stands by: its blocks' as the bars of an Agent's changes go by
  // them (geometry.mjs fillExtentOf: a list item's marker, a 多维表格's drawing placed past the text; fills.mjs sideEdgeOf: a
  // block in a quote, a callout, a framed disclosure by that box's edge), a closed disclosure's title's or a folded section's
  // heading's (lineOf) where they are in one.
  function blocksLeft(view, line) {
    if (line.folded) return line.box.left;
    const lefts = (view.units ?? []).filter((unit) => unit.isConnected).map((unit) => {
      const left = fillExtentOf(unit)?.left;
      return Number.isFinite(left) ? sideEdgeOf(unit, left) : null;
    }).filter(Number.isFinite);
    return lefts.length ? Math.min(...lefts) : line.box.left;
  }

  // How far left of its blocks a block anchor's bar stands (its right edge): on the line of an Agent's changes' bars (SIDE_BAR.off),
  // or, where one of those stands on that line beside these blocks (`edge`, window coordinates, from `top` to `bottom`), 2px
  // inside it (SIDE_BAR.inner), the two side by side.
  function barOff(edge, top, bottom) {
    changeBars ??= sideBarsNow();
    const right = Math.round(edge) - SIDE_BAR.off;
    const taken = changeBars.some((rect) => rect.left < right + 1 && rect.right > right - SIDE_BAR.width - 1 && rect.top < bottom && rect.bottom > top);
    return taken ? SIDE_BAR.inner : SIDE_BAR.off;
  }

  // A block anchor's bar beside its blocks (beside a closed disclosure's title when they are in it), in their left margin
  // where the bars of an Agent's changes stand (fills.mjs SIDE_BAR: 10 to 8px left of the blocks; the owner's 2026-12-16,
  // “gallery的不是在选中块的左侧吗”: it stood 7px right of the column until then), or beside such a bar where one stands
  // there (barOff), `left` the blocks' left edge across the layer (`into`: the page's, or a surface's), `origin` the layer's
  // top in the window.
  function placeBar(id, view, line, left, origin, into = layer) {
    if (!line || view.range) {
      view.bar?.remove();
      return;
    }
    view.bar ??= own(barNode(), "note bar", { alive: () => views.has(id) });
    if (view.bar.parentNode !== into) into.append(view.bar);
    const off = line.box ? barOff(blocksLeft(view, line), line.box.top, line.box.bottom) : SIDE_BAR.off;
    Object.assign(view.bar.style, { transform: `translate(${Math.round(left) - off - SIDE_BAR.width}px, ${Math.round(line.box.top - origin)}px)`, height: `${Math.max(2, Math.round(line.box.bottom - line.box.top))}px` });
    view.bar.toggleAttribute("data-inside", off !== SIDE_BAR.off);
    view.bar.toggleAttribute("data-hot", shown?.id === id || hot === id);
  }

  // The form changed: what the other left goes, and all of it is placed anew. A card being written keeps
  // its node, so its field, caret and words; one only looked at goes.
  function changeForm(inMargin) {
    standing = inMargin;
    quiet = true;
    layer.toggleAttribute("data-margin", inMargin);
    layer.removeAttribute("data-moves");
    laid = null;
    moves = false;
    remeasure = true;
    hot = null;
    placed = null;
    marksChanged = true;
    if (shown && !shown.focus && !shown.begun && !focused()) shown = null;
    if (shown) shown.opening = true;
    if (inMargin) for (const view of views.values()) view.marker?.remove();
    for (const card of cards.values()) Object.assign(card, { width: null, left: null, top: null, height: 0 });
  }

  // What a card is laid out by, down the layer: its anchor's first line (lineOf's `level`), its own first line level with it, or
  // the place in the window it was given as it opened. A new one stands where it will once left (until 2026-12-28 it opened 14
  // further down and went up as it was left).
  const laidBy = (id, view) => (shown?.id === id ? shown.within ?? view.level : view.level);

  // A card opened for writing stands where the reader is looking: with its place above the window (a
  // caret at the end of a long block, blocks selected across screens) it stands as far in as a card
  // pressed brings its anchor, by the window's foot only as high as shows it whole, and the page does not move for it, so that its
  // first key does not either.
  // `origin`: the layer's top in the window. Returns whether that changed where it is laid out.
  function standWithin(origin) {
    const view = views.get(shown.id);
    if ((view?.level ?? null) === null) return false;
    const was = shown.within;
    shown.opening = false;
    shown.within = null;
    const top = cardTop(laidBy(shown.id, view)) + origin;
    const lowest = document.documentElement.clientHeight - (cards.get(shown.id)?.height || 2 * CARD.line) - EDGE;
    if (top < 0 || top > lowest) shown.within = (top < 0 ? REVEAL : lowest) + CARD.line - origin;
    return shown.within !== was;
  }

  // With room: each annotation the page shows as a card right of the column, its first line level with the first line of what it
  // is about (cardTops). What a key did not move is left alone: only those found again are measured until the
  // page's size or structure changed, and the cards are laid out only when a place, a height or the one
  // in front did. Their left is where the column is going, not where a slide has it now. Those a surface shows
  // (`inside`: drawSurfaces) are none of them.
  function standCards({ left, column, cards: width }, inside) {
    const origin = layer.getBoundingClientRect().top;
    const columnLeft = pageColumn()?.getBoundingClientRect().left ?? left;
    let moved = false;
    for (const id of remeasure ? [...views.keys()] : [...stale]) {
      const view = views.get(id);
      if (!view) continue;
      if (inside.has(id)) {
        if (view.level != null) moved = true;
        view.level = null;
        if (view.bar?.parentNode === layer) view.bar.remove();
        continue;
      }
      const line = lineOf(view);
      seen(view, line);
      // The blocks' left where the column is going (`left`), not where a slide has it now: their place in the column now.
      placeBar(id, view, tucked(id) ? null : line, line?.box ? left + blocksLeft(view, line) - columnLeft : 0, origin);
      const level = line && !view.units?.some(inDialog) ? line.level - origin : null;
      if (level !== view.level) moved = true;
      view.level = level;
    }
    remeasure = false;
    stale.clear();
    for (const [id, card] of cards) {
      if (inside.has(id) || ((views.get(id)?.level ?? null) !== null && !tucked(id))) continue;
      card.node.remove();
      cards.delete(id);
      moved = true;
    }
    if (shown && !inside.has(shown.id) && !cards.has(shown.id) && !focused()) shown = null;
    if (shown?.opening && !inside.has(shown.id) && standWithin(origin)) moved = true;
    for (const [id, view] of views) {
      if ((view.level ?? null) === null || tucked(id)) continue;
      const card = cardOf(id);
      if (card.node.parentNode !== layer) {
        card.node.style.top = `${Math.round(cardTop(laidBy(id, view)))}px`;
        layer.append(card.node);
        if (moves && !quiet) fadeIn(card.node);
      }
      if (card.width !== width) {
        card.width = width;
        card.node.style.width = `${width}px`;
        card.height = 0;
      }
      if (!card.height) {
        card.tall = fitField(card.node, card.field);
        card.height = card.node.offsetHeight;
        moved = true;
      }
    }
    const front = shown && !inside.has(shown.id) ? shown.id : null;
    const across = Math.round(left + column + MARGIN.lane);
    const aside = front ? asideOf(front, across, width) : null;
    const asideKey = aside ? `${aside.left},${aside.top}` : "";
    if (!moved && laid?.front === front && laid?.left === across && laid?.aside === asideKey) {
      underList(front, width, inside);
      return;
    }
    laid = { front, left: across, aside: asideKey };
    const entry = ([id, card]) => ({ id, height: card.height, created: items.get(id)?.created ?? "", line: laidBy(id, views.get(id)) });
    const order = cardTops([...cards].filter(([id]) => !inside.has(id)).map(entry), front);
    order.forEach(({ id, top }, index) => {
      const card = cards.get(id);
      const by = id === front ? aside : null;
      const at = by ? by.top : Math.round(top);
      const x = by ? by.left : across;
      // Going aside and back at once (no slide of its top from one place to the other; its left never slides).
      const jump = Boolean(by) !== card.node.hasAttribute("data-aside");
      if (jump) card.node.style.transition = "none";
      card.node.toggleAttribute("data-aside", Boolean(by));
      if (card.top !== at) card.node.style.top = `${(card.top = at)}px`;
      if (card.left !== x) card.node.style.left = `${(card.left = x)}px`;
      if (jump) {
        void card.node.offsetTop;
        card.node.style.transition = "";
      }
      card.node.toggleAttribute("data-front", id === front);
      card.node.toggleAttribute("data-last", index === order.length - 1);
    });
    underList(front, width, inside);
    if (moves) return;
    moves = true;
    requestAnimationFrame(() => layer?.setAttribute("data-moves", ""));
  }

  // The cards in the margin the workbench's list open over the page covers any of (listOver), but the one in front: put away
  // meanwhile (data-under), none showing a strip of itself at the list's edge; as the page scrolls too. Back as the list goes.
  let underAny = false;
  function underList(front, width, inside) {
    if (!listOver && !underAny) return;
    const origin = layer.getBoundingClientRect();
    underAny = false;
    for (const [id, card] of cards) {
      if (inside.has(id) || card.node.parentNode !== layer) continue;
      const top = (card.top ?? 0) + origin.top;
      const left = (card.left ?? 0) + origin.left;
      const under = id !== front && overList({ left, right: left + width, top, bottom: top + (card.height || card.node.offsetHeight) });
      card.node.toggleAttribute("data-under", under);
      underAny ||= under;
    }
  }

  // Where the card in front stands aside of the workbench's list open over it (listOver: brought by the list's row, located), as one
  // with no room stands by its words or blocks (placeCard), its right edge LIST_GAP left of the list; null where its place in the
  // margin (its own top there: cardTops keeps the one in front at it) is clear of the list. Layer coordinates.
  function asideOf(id, across, width) {
    const card = cards.get(id);
    const view = views.get(id);
    if (!listOver || !shown?.located || shown.id !== id || !card || !view || (view.level ?? null) === null) return null;
    const origin = layer.getBoundingClientRect();
    const top = cardTop(laidBy(id, view)) + origin.top;
    // Once aside it stays so while the list is open (the page scrolled under the list: no to and fro).
    if (!shown.aside && !overList({ left: across + origin.left, right: across + origin.left + width, top, bottom: top + card.height })) return null;
    shown.aside = true;
    const box = anchorBox(view);
    if (!box) return null;
    const at = placeCard(box, { width, height: card.height }, { left: EDGE, right: listOver.left - LIST_GAP }, null);
    return { left: Math.round(at.left - origin.left), top: Math.round(at.top - origin.top) };
  }
  const overList = (box) => Boolean(listOver) && box.left < listOver.right && box.right > listOver.left && box.top < listOver.bottom && box.bottom > listOver.top;

  // With no room: where each annotation is, its marker in the column's right gutter (stacked without
  // overlapping); the card shown by its words or blocks. Of the page (its layer, its column, the window) or of a
  // body a surface shows (drawSurfaces: the surface's layer, the body's column, the stack within the surface's
  // content, the card within its inner box): `ids` the annotations drawn there, `bounds` what a marker stays inside
  // (markerAcross), `highest` and `end(origin)` the stack's bounds (layer coordinates), `area` the card's, `holds`
  // whether the card shown is drawn there (the other cards standing there go).
  function foldCards({ ids, into, column, starting, highest, end, bounds, area = null, holds }) {
    const origin = into.getBoundingClientRect();
    const x = (value) => value - origin.left;
    const y = (value) => value - origin.top;

    const stack = [];
    for (const id of ids) {
      const view = views.get(id);
      const line = lineOf(view);
      seen(view, line);
      // None for a new one while it is written with no words yet: an annotation once left, or once it has them.
      if (!line || drafted(id)) {
        view.marker?.remove();
        view.bar?.remove();
        continue;
      }
      if (tucked(id)) {
        if (view.marker?.isConnected) marksChanged = true;
        view.marker?.remove();
        view.bar?.remove();
        continue;
      }
      const marker = markerOf(id);
      if (marker.parentNode !== into) {
        into.append(marker);
        marksChanged = true;
        if (!starting && !quiet) fadeIn(marker);
      }
      const units = (view.units ?? []).filter((unit) => unit.isConnected);
      placeBar(id, view, line, line.box ? x(blocksLeft(view, line)) : 0, origin.top, into);
      stack.push({ id, node: marker, left: markerAcross(column.right, units, bounds), ideal: y(markerTop(line)), marker: true, height: RAIL.marker, active: false, row: { right: columnRight(view), order: stack.length } });
    }
    // One row (two columns of 分栏 side by side): the column beside the gutter first.
    const rows = [...stack].sort((a, b) => a.ideal - b.ideal || a.row.order - b.row.order);
    for (let start = 0; start < rows.length;) {
      let stop = start + 1;
      while (stop < rows.length && rows[stop].ideal - rows[start].ideal <= SAME_LINE) stop++;
      const group = rows.slice(start, stop);
      if (group.length > 1 && new Set(group.map((item) => item.row.right)).size > 1) {
        const top = Math.min(...group.map((item) => item.ideal));
        group.sort((a, b) => b.row.right - a.row.right || a.row.order - b.row.order).forEach((item, index) => { item.ideal = top + index * 0.001; });
      }
      start = stop;
    }
    const tops = stackItems(stack, { top: highest, bottom: end(origin) });
    stack.forEach((item, index) => {
      item.node.style.transform = `translate(${Math.round(x(item.left))}px, ${Math.round(tops[index])}px)`;
      // Under the workbench's list while it stays open: put away, none half out at its edge.
      const top = origin.top + tops[index];
      item.node.toggleAttribute("data-under", overList({ left: item.left, right: item.left + RAIL.marker, top, bottom: top + RAIL.marker }));
    });

    // The cards standing here go but the one shown where it is drawn here; and the page's, those standing nowhere
    // but the one shown (made a moment ago, for its surface to draw).
    const keep = holds ? shown?.id : null;
    for (const [id, each] of cards) {
      const here = each.node.parentNode === into;
      const loose = into === layer && !each.node.isConnected && id !== shown?.id;
      if (id === keep || !(here || loose)) continue;
      each.node.remove();
      cards.delete(id);
    }
    if (!holds) return;
    // The card: the annotation shown (by hover, a click, being written).
    const target = shown ? views.get(shown.id) ?? made.get(shown.id) : null;
    let box = target ? anchorBox(target) : null;
    const low = area ? area.top + area.height : document.documentElement.clientHeight;
    if (shown && !(shown.focus || focused()) && (!box || (shown.located && (box.bottom < (area?.top ?? 0) || box.top > low)))) {
      hide();
      box = null;
    }
    if (box) {
      const card = cardOf(shown.id);
      const appended = card.node.parentNode !== into;
      if (appended) into.append(card.node);
      card.node.hidden = false;
      card.node.style.width = `${Math.round(Math.min(RAIL.card, column.width))}px`;
      fitField(card.node, card.field);
      // Fading in as it appears, or shows another annotation.
      if (appended && !quiet) fadeIn(card.node);
      const size = { width: card.node.offsetWidth, height: card.node.offsetHeight };
      const at = placeCard(box, size, column, shown?.focus ? shown.side : null, area);
      // Brought by the list's row, the list open over it: its right edge LIST_GAP left of the list.
      if (shown.located && overList({ left: at.left, right: at.left + size.width, top: at.top, bottom: at.top + size.height })) at.left = Math.max(EDGE, listOver.left - LIST_GAP - size.width);
      placed = { side: at.side };
      if (shown?.focus && at.side) shown.side ??= at.side;
      Object.assign(card.node.style, { left: `${Math.round(x(at.left))}px`, top: `${Math.round(y(at.top))}px` });
    } else cards.get(shown?.id)?.node.remove();
  }

  // Those of the bodies surfaces show, in each surface's own layer, in the form with no room (foldCards): the body's
  // column, the stack within the surface's content, the card inside its inner box. A surface's layer with nothing
  // of them any more goes (the details put away). Each body is watched for its size (the details dragged wider), as
  // the page is.
  function drawSurfaces(inside, starting) {
    const shows = new Map(); // surface -> { body, ids }
    for (const [id, { surface, body }] of inside) {
      if (!shows.has(surface)) shows.set(surface, { body, ids: [] });
      if (views.has(id)) shows.get(surface).ids.push(id);
    }
    for (const old of document.querySelectorAll(".ge-note-layer")) {
      if (old === layer || shows.has(old.parentElement)) continue;
      for (const [id, card] of cards) if (card.node.parentNode === old) cards.delete(id);
      old.remove();
    }
    for (const [surface, { body, ids }] of shows) {
      const into = surfaceLayer(surface);
      const column = surfaceColumn(surface, body);
      if (resizer && !watched.has(body)) {
        watched.add(body);
        resizer.observe(body);
      }
      foldCards({ ids, into, column, starting, highest: 0, end: () => surface.scrollHeight - END_ROOM, bounds: column, area: column.area, holds: Boolean(shown) && inside.get(shown.id)?.surface === surface });
    }
  }

  // One frame: the room asked for, then the annotations in the form it gives, the fill and the marks.
  // With nothing to draw nothing stands: no layer, nothing listening for the pointer.
  function draw() {
    changeBars = null;
    if (!isEditing()) {
      takeDown();
      return false;
    }
    if (!resolved) resolveAll();
    const starting = !started;
    started = true;
    askRoom();
    if (!shown && views.size === 0 && !placing?.places.length) {
      takeDown();
      return false;
    }
    ensureLayer();
    const page = pageColumn();
    if (!page) return false;
    // Those a surface shows now (a record's body in its details) are drawn there; the others are the page's.
    const inside = new Map();
    for (const [id, view] of views) {
      const at = surfaceOf(view);
      if (at) inside.set(id, at);
    }
    if (shown && !views.has(shown.id) && made.has(shown.id)) {
      const at = surfaceOf(made.get(shown.id));
      if (at) inside.set(shown.id, at);
    }
    const away = [...views.keys()].filter(tucked).join();
    if (away !== tuckedWas) {
      tuckedWas = away;
      remeasure = true;
    }
    const room = margin();
    if (room.cards > 0 !== standing) changeForm(room.cards > 0);
    if (standing) standCards(room, inside);
    else {
      const ids = [...views.keys()].filter((id) => !inside.has(id));
      foldCards({ ids, into: layer, column: page.getBoundingClientRect(), starting, highest: TOP_ROOM, end: (origin) => pageEnd(document.documentElement.getBoundingClientRect().bottom - origin.top), holds: !shown || !inside.has(shown.id) });
    }
    drawSurfaces(inside, starting);
    quiet = false;

    // A block anchor's blocks filled while it is shown, or its card in the margin is under the pointer;
    // those in a closed disclosure, the disclosure; in a folded section, its heading.
    const filled = views.get(shown?.id ?? (standing ? hot : null));
    fills.paint(filled && !filled.range && !filled.hidden ? ordered(filled.units.filter((unit) => unit.isConnected).map((unit) => closedAround(unit) ?? unit)) : []);
    paintMarks();
    return fills.count > 0 ? FOLLOW : false;
  }

  // Where the pointer is, and whether it moved to get there (a marker drawn under a still pointer
  // hears an enter without a move); over marked words, they and their marker are hot (no card: the
  // words are for editing).
  let moved = null;
  function pointerAt(event) {
    const was = pointer;
    pointer = { x: event.clientX, y: event.clientY, moved: !was || was.x !== event.clientX || was.y !== event.clientY };
    if (!event.buttons) layer?.removeAttribute("data-pressed");
  }
  // Into the workbench: over nothing of the page (no words hot either).
  const pointerOut = (event) => {
    if (event.relatedTarget) return;
    pointer = null;
    if (hot) {
      setHot(null);
      paintMarks();
      for (const [id, view] of views) view.bar?.toggleAttribute("data-hot", shown?.id === id);
    }
  };
  function pointerMoved(event) {
    if (event.buttons || event.target?.closest?.(".ge-note-layer")) return;
    const first = !moved;
    moved = { x: event.clientX, y: event.clientY };
    if (first) requestAnimationFrame(hotAt);
  }
  // The annotation whose marked words are under this point (window coordinates), or null.
  function markedAt(x, y) {
    for (const [id, view] of views) {
      if (!view.range || view.hidden || view.folded || !marked(id)) continue;
      for (const rect of view.range.getClientRects()) if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return id;
    }
    return null;
  }
  function hotAt() {
    const x = moved?.x ?? -1;
    const y = moved?.y ?? -1;
    const over = markedAt(x, y);
    moved = null;
    if (over !== hot) {
      setHot(over);
      paintMarks();
      for (const [id, view] of views) view.bar?.toggleAttribute("data-hot", id === hot || shown?.id === id);
    }
  }

  // The annotation whose marked words `event` came down on: what stands over them keeps a press to itself.
  const markedBy = (event) => (event.target?.closest?.("main") && !inDialog(event.target) ? markedAt(event.clientX, event.clientY) : null);
  // A press elsewhere takes away a card only looked at: one the pointer never rested on has no leaving.
  // In the margin it takes the one in front back among the others, but for a press on its marked words
  // (one being written goes by its field's blur). Begun out of the margin, it leaves the cards out of
  // the pointer's way until it moves with no button down (`pointerAt`; a release on the scrollbar says
  // nothing): a selection dragged over them is the page's.
  const pressed = (event) => {
    if (event.target?.closest?.(".ge-note-layer")) return;
    if (listOver) {
      listOver = null; // (the list closing as the frame takes the press)
      wake();
    }
    layer?.setAttribute("data-pressed", "");
    if (!shown || shown.focus) return;
    if (shown.hover || (stands(shown.id) && markedBy(event) !== shown.id)) hide();
  };
  // A press out of the frame, heard as the frame's blur where the page had the focus, or told by the
  // workbench (`away`: a press there, another of the list's rows included): one only in front goes back too (one being written goes
  // by its field's blur); a resolved one the list's row brought out goes away, with no room too, and so as the list closes by itself
  // (`closed`: Esc, the list staying open since 2026-12-17), which leaves an open one where it is, as a row's press closing the list did.
  const leftFrame = ({ closed = false } = {}) => {
    if (shown && ((shown.located && resolvedOne(shown.id)) || (!closed && stands(shown.id)))) hide();
  };
  // A click on marked words, no words selected by it, brings their card in front in the margin; the
  // caret stays in them. With no room the words are for editing: no card.
  const clicked = (event) => {
    if (!standing || event.target?.closest?.(".ge-note-layer") || !getSelection()?.isCollapsed) return;
    const id = markedBy(event);
    if (id && id !== shown?.id && stands(id)) show(id);
  };

  // The server's word that the file changed (another tab, an Agent's own write).
  addEventListener("doc-annotations-changed", (event) => {
    if (reading && (event.detail?.version ?? "") !== version) fetchAll().then(take);
  });
  // The card follows the scroll where the window holds it (by words, as the format bar does; at the
  // window's bottom by a long block). Those in the margin scroll with the page.
  const scrolled = () => { if ((shown && !stands(shown.id)) || listOver) wake(); };
  // What may have moved what they stand beside.
  const pageMoved = () => {
    remeasure = true;
    wake();
  };

  // The page's text followed, from the first annotation on: a page with none has no observer.
  function followText() {
    const main = document.querySelector("main");
    if (observer || !main) return;
    observer = new MutationObserver(observed);
    observer.observe(main, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["data-block-id", "open", "hidden", "class", ...SURFACE_MARKS] });
  }

  // What moves what is drawn, and the pointer over it, listened to while the layer stands.
  function followPage(wanted) {
    if (wanted === Boolean(resizer)) return;
    const listen = wanted ? addEventListener : removeEventListener;
    listen("resize", pageMoved);
    listen("scroll", scrolled, { passive: true, capture: true }); // the page's, and a surface's of its own
    listen("mousemove", pointerMoved, { passive: true, capture: true });
    listen("pointermove", pointerAt, { passive: true, capture: true });
    listen("pointerout", pointerOut, { passive: true, capture: true });
    listen("pointerdown", pressed, { passive: true, capture: true });
    listen("click", clicked, { passive: true, capture: true });
    listen("blur", leftFrame);
    if (!wanted) {
      resizer.disconnect();
      resizer = null;
      unmargin();
      unmargin = null;
      clearTimeout(hoverTimer);
      clearTimeout(leaveTimer);
      hovering = null;
      return;
    }
    const main = document.querySelector("main");
    resizer = new ResizeObserver(pageMoved);
    watched = new WeakSet();
    resizer.observe(document.documentElement);
    if (main) resizer.observe(main);
    watchRows();
    unmargin = onMargin(pageMoved);
  }

  // The blocks standing in a row, each looked at once (a block in a row added says so as it comes).
  function watchRows() {
    if (!resizer) return;
    for (const block of document.querySelector("main")?.querySelectorAll(IN_ROW) ?? []) {
      if (watched.has(block)) continue;
      watched.add(block);
      resizer.observe(block);
    }
  }

  // Once the marks are drawn (a frame after the annotations came), 500ms at most.
  const drawn = () => new Promise((resolve) => {
    const timer = setTimeout(resolve, 500);
    requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve(); }));
  });

  // What the workbench's list and its two actions ask of the page: the rows of the list; going to the
  // one `id` says; a press in the workbench after that, where the page has no focus to lose; what
  // 复制批注 hands the workbench; 全部删除, what was typed saved first, so that 撤销 brings all of it back.
  // 撤销 is the workbench's, by the report's slug (the page shown then may be another's), and then the
  // page reads them again (`annotate`).
  // What 复制批注 hands the workbench (`id`: that one alone), what was typed saved first.
  async function copyNotes(id) {
    await flush();
    const one = typeof id === "string" ? `&id=${encodeURIComponent(id)}` : "";
    const answer = await getNotes(`&as=copy${one}`);
    return answer.ok ? { ok: true, data: { ...(answer.kind ? { kind: answer.kind } : {}), title: answer.title, path: answer.path, items: answer.items, ...(answer.edited ? { edited: answer.edited } : {}), ...(answer.editedMore ? { editedMore: answer.editedMore } : {}), ...(answer.editedUnsure ? { editedUnsure: true } : {}) } } : { ok: false, reason: answer.reason ?? "error" };
  }

  // Where one stands moved by the server (W7): what it answers taken in (its card and marks say it at once).
  async function move(id, body) {
    await (reading ??= read());
    if (typeof id !== "string" || !items.has(id)) return { ok: false, reason: "missing" };
    // What was typed first (its card's check pressed while it is written): words kept after its status moved would open it again (moveStatus).
    await flush().catch(() => {});
    const answer = await send(body);
    if (!answer.ok) return { ok: false, reason: answer.reason ?? "error" };
    take(answer);
    return { ok: true };
  }

  const ACTIONS = {
    async list() {
      await (reading ??= read());
      return { ok: true, items: rows() };
    },
    // (`cover`: where the workbench's list stays open over the page, window coordinates: listOver.)
    async locate(id, message) {
      await (reading ??= read());
      return goTo(id, coverOf(message?.cover)) ? { ok: true } : { ok: false, reason: "missing" };
    },
    away(_, message) {
      const over = listOver;
      listOver = null;
      leftFrame({ closed: message?.closed === true });
      if (over) wake();
      return { ok: true };
    },
    // 重新指定位置 (W7): the page lights the places alike of an ambiguous one, and the reader's next press takes it there.
    async place(id) {
      await (reading ??= read());
      return startPlacing(id) ? { ok: true } : { ok: false, reason: "missing" };
    },
    // 删除 from the list (one the page does not show, W7): as its card's delete button, the workbench offering it back.
    async remove(id) {
      await (reading ??= read());
      if (!items.has(id)) return { ok: false, reason: "missing" };
      if (placing?.id === id) endPlacing();
      erase(id);
      return { ok: true };
    },
    // 复制批注: the open ones (W7), with what the reader changed in Gallery since the last copy (edited). (Its message's `id` is
    // the command's own: never a note's.)
    copy() {
      return copyNotes(null);
    },
    // 复制这一条给 Agent (W7): that one alone, whatever its status.
    copyOne(id) {
      return typeof id === "string" ? copyNotes(id) : { ok: false, reason: "missing" };
    },
    // Where one stands (W7, the workbench's list): 标为已完成 (resolve), 恢复为未处理 (reopen).
    async resolve(id) {
      // its card or marker drawn: it fades out as from its check (the list says what went wrong)
      return cards.get(id)?.node.isConnected || views.get(id)?.marker?.isConnected ? resolveHere(id, { quiet: true }) : move(id, { resolve: [id] });
    },
    async reopen(id, message = {}) {
      return move(id, { reopen: [id], again: typeof message.again === "string" ? message.again : "" });
    },
    // What was 待你确认's 对比 (the server's review; the workbench asks it no more since 2026-12-16): { ok, review: { unit, rows, near, changed, line? } }.
    async review(id) {
      if (typeof id !== "string") return { ok: false, reason: "missing" };
      const answer = await getNotes(`&as=review&id=${encodeURIComponent(id)}`);
      return answer.ok ? { ok: true, review: answer } : { ok: false, reason: answer.reason ?? "error" };
    },
    // 删除已完成: the resolved ones (W7), what was typed saved first; 撤销 brings them back (the workbench's).
    async clearDone() {
      await flush();
      const answer = await send({ removeDone: true });
      if (!answer.ok) return { ok: false, reason: answer.reason ?? "error" };
      take(answer);
      return { ok: true, slug, removed: answer.removed ?? [] };
    },
    async clear() {
      if (focused()) document.activeElement.blur();
      close();
      await flush();
      shown = null;
      endPlacing();
      made.clear();
      named.clear();
      ambiguity.clear();
      placedAgain.clear();
      history.clear();
      const answer = await send({ clear: true });
      if (!answer.ok) return { ok: false, reason: answer.reason ?? "error" };
      keep(stashKey, []);
      items = new Map();
      take(answer);
      return { ok: true, slug, removed: answer.removed ?? [] };
    },
  };

  /** How many annotations the page has (a new one once it has words): those it shows, and those it lists apart (W7). */
  const count = () => [...items.values()].filter((item) => !drafted(item.id) && (views.has(item.id) || item.anchor)).length;

  provide("annotations", () => ({
    items: items.size, found: [...views.keys()].filter((id) => !drafted(id)),
    lost: [...items.values()].filter((item) => item.anchor && !views.has(item.id) && !ambiguity.has(item.id) && !drafted(item.id)).map((item) => item.id),
    ambiguous: Object.fromEntries([...ambiguity].map(([id, { count: places }]) => [id, places])), placing: placing?.id ?? null,
    card: shown && { id: shown.id, focus: shown.focus, hover: shown.hover }, standing,
    quotes: Object.fromEntries([...views].map(([id, view]) => [id, view.excerpt?.quote ?? null])),
  }));

  return {
    /** Whether `node` is the margin's (a card, a marker): the editor's own keys, presses and clipboard leave it alone. */
    holds: (node) => Boolean(node?.closest?.(".ge-note-layer")),
    /** The version of the 批注 the page shows, as the server says it (null: not read yet). */
    version: () => (reading ? version : null),
    /** The page is ready: what the server holds is read, in the background. */
    start() {
      reading ??= read();
    },
    /** Whether these blocks can take an annotation, one for them all (the button beside a block). */
    canBlocks,
    /** Where a marker of this block alone stands: where the button beside it stands; null where it has none. */
    markerSpot,
    /** An annotation on these blocks (the button beside a block). */
    annotateBlocks(units) {
      if (canBlocks(units)) begin(blockSelection(units));
    },
    /** Whether what is selected now can be annotated (the format bar's row). */
    canSelection: () => Boolean(selected()),
    /** An annotation on what is selected now (the format bar's row). */
    annotateSelection() {
      const selection = selected();
      if (selection) begin(selection);
    },
    /** Whether a card is being written (it has the focus, or what was typed waits to be saved): the page is not swapped meanwhile. */
    writing: () => writing() || timers.size > 0 || sending.size > 0 || refused.size > 0,
    /** How many annotations the page has, for the workbench's button; undefined until it can say. */
    count: () => (counted ? count() : undefined),
    flush,
    /** Before a commit goes (autosave's `before`): where annotations' words went with the edit it writes, told first (a promise, or null). */
    sync: () => sync(),
    /** The session's `annotate`: { refresh } -> { ok, count }: what there is read (`refresh`: read again) and drawn, so that a page is swapped in with its marks. */
    async command({ refresh = false }) {
      await (reading ??= read());
      if (refresh) take(await fetchAll());
      if (views.size > 0) await drawn();
      return { ok: true, count: count() };
    },
    /** The session's `annotations`: what the workbench asks of them by name (`ACTIONS`). */
    // The annotation: `note` (place, remove, resolve, reopen, review, copyOne), else `id` (locate: the workbench sends it
    // unanswered, its own id put over the command's, as web-notes.mjs reads it); the message itself after it (reopen's `again`).
    action: (message) => (Object.hasOwn(ACTIONS, message.action) ? ACTIONS[message.action](message.note ?? message.id, message) : { ok: false, reason: "action" }),
    /**
     * Ctrl/⌘+Alt+M in the page: an annotation on the words selected, else on the blocks selected, else
     * on the caret's block; a caret in marked words, whose block takes none, their card. True when it
     * did one of these (else the key is the workbench's: a press of its button).
     */
    key(event) {
      if (!(event.ctrlKey || event.metaKey) || !event.altKey || event.shiftKey || event.code !== "KeyM") return false;
      const selection = selected() ?? caretBlock();
      const marked = selection ? null : markedAtCaret();
      if (!selection && !marked) return false;
      event.preventDefault();
      if (selection) begin(selection, { keys: true });
      else show(marked, { focus: true, keys: true });
      return true;
    },
    /** The page goes away: what is typed goes now. */
    leave() {
      endPlacing();
      return flush({ keepalive: true });
    },
  };
}
