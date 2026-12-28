import { CARD, RAIL, TEXT_MOST, newAnnotationId, tidy } from "../../shared/annotations.mjs";
import { t } from "../../shared/i18n/index.mjs";
import { statusOf } from "../../shared/note-status.mjs";
import { WEB_NOTE_LIMITS, cleanAreaMessage, cleanBubble, cleanCandidates, cleanHit, cleanPick, cleanPlaces, cleanSelect, cleanWebAnchor, createRate, sourceState, webNoteId } from "../../shared/web-notes.mjs";
import { documentKey } from "../../shared/workspace-address.mjs";
import { STYLE as CARD_STYLE, cardNode, coverOf, fitField, sayStand } from "./annotate/card.mjs";
import { fadeGoing, goesIn, tickOff } from "./note-going.mjs";
import { keep as keepJson, local, stored } from "./storage.mjs";
import { addStyle, element, still, textButton } from "./ui.mjs";

// 批注 of a plain page, on its page of Gallery's (MF-12; docs/folders.md "Notes on a plain page"; ./web-page.mjs holds it). The
// page runs in its frame on the content source, another origin, its scripts running: a note's card is drawn here, over the frame,
// and the frame is told an anchor's words alone (its quote and the context around it: the page's own words), by a key of the
// moment, never a note's text, its time, its author or its id; what marks the notes in the page (their words' fill, their bubbles,
// 批注's boxes) the frame draws itself (../../server/web-notes-frame.mjs, its layer: hi-pick, 81 and 82 of the user's 2026-12-18:
// drawn here they came a frame or more behind the page's scroll).
//   - 批注 (the top bar's tool, `pick(on)`; the user's 2026-12-18, 80: “只有点击了右上角的…批注，才进入批注和选中模式”): nothing of
//     Gallery's comes of a selection of the page's words otherwise. While it is on, a drag over words selects them as the browser
//     does and, let go, opens a card on them at once (the frame's select, `done`); a press elsewhere picks the element there (the
//     frame draws a thin blue line round the one under the pointer, its kind at its top left, 卡片 · section; never over words) or
//     an area dragged, and opens a card on it at once (pick, area: a wheel turn over it or ↑ ↓ changes it to the box round it or
//     back: `level`). The card is written in and kept once it has words (500 ms after the last key, and as the card closes), on the
//     server (POST /__gallery/edit/annotations: ../../server/web-notes.mjs), never in the page; written, 批注 stays on for the next.
//     Esc (here or in the frame) takes one step back: a card not being written put away (its pick stays), the pick, then 批注 itself.
//   - Where each note is: the frame is told the anchors (find) whenever the page is shown (hello: the notes read again first, so
//     that the file's version is the one they were checked at) and the notes change, finds them in the page's words as they stand
//     (a script's too), and says where they stand (places), again as the page scrolls, changes size or changes. Told which to draw
//     (`marks`: each its number, the open ones in the list's order, and whether its card is open), the frame marks their words (a
//     warm fill and its underline, as a Gallery document's) and an element's box, and puts a filled bubble with its number at the
//     page's right edge by each; the pointer over a bubble shows its card by it (put away as it leaves, unless the reader writes
//     in it), a press on it or on the marked words (the frame's hit) keeps it open. One the page no longer has is listed apart in
//     the workbench's list (找不到原来的位置), its card at the frame's top right, its words and text to read and to delete. One whose
//     words the file no longer has (sourceState "gone": a file changed, or replaced by another page) is never told the frame:
//     listed apart at once. While the page scrolls (the frame's scrolling, scrolled) the card is put away and comes back where its
//     words then are: drawn here, it could not follow them in the same frame.
//   - What the frame says is checked field by field (../../shared/web-notes.mjs cleanSelect, cleanPlaces, cleanHit, cleanBubble), a
//     places taken at most every TAKE_EVERY ms (the last said winning), a hit at most ten a second, and believes nothing
//     but where to draw: a page that lies draws the marks askew, or opens a card on words of its choosing, no more. Nothing it
//     says puts away a card the reader is writing (its field holding the keys, or words not saved yet), and nothing it says
//     deletes a note: an emptied card's note is deleted only by the reader's own act here (Esc, Ctrl/⌘+Enter, a press outside it,
//     删除批注); put away by anything else, the note stays as it was kept. A hit is believed only with the pointer over the frame
//     (pointerenter and pointerleave of the frame's element: a press in the page has it there).
//   - The keys: a page may focus itself whenever it likes (no gesture needed). The card's field losing them to the frame is the
//     reader's own move only with the pointer over the frame and no key typed in the field the last STOLEN_WITHIN ms; else the
//     page took them: they are taken back to the field at once, and said. Either way the card stays (a press in the page, its
//     hit "", puts away one the reader is not writing). A card opened on marked words or by hovering has no keys (its field
//     would take what the reader types in the page's own fields): it says 点这里修改 until the reader presses in it. The frame's
//     Ctrl/⌘+Alt+M makes no note: the workbench's shortcut, as any other key the frame hands on.
//   - None while the frame shows another page than the file's.
//   - The workbench's 批注 list (the session's annotate and annotations, as a Gallery document's page answers them), 复制批注 in a
//     plain page's words, 全部删除, 删除已完成 and 撤销; gallery notes' changes heard on the stream (notes <version>).
//   - Nothing typed is lost: what the card holds and the server does
//     not is kept in this page's localStorage as it is typed (a draft: by the file id, each with its note's id and words), dropped
//     once the server has it. A card is put away only once its words are saved: until then it stays, saying 没存上 and offering
//     重试 when a save failed; another card waits for it. A page shown again (a reload, the document opened again) opens the card
//     of a draft by itself, its words in it, and saves them. 复制批注 waits for the saves on their way and copies nothing while
//     any note's words are not saved (unsaved: the workbench says how many). A note deleted while its first save is on its way
//     is never drawn again (a tombstone): its delete is sent once that save is answered (the server's queue: the save, then the
//     delete), whatever the save's answer said.
//   - Where it cannot tell (W2, ../../shared/web-locate.mjs): a note made keeps the hint of where its words were (the frame's,
//     stamped by the server with the version the page was served at: `shown`), told the frame with its place and path only at
//     that version. A note whose words are at several places the frame cannot tell apart (places: ambiguous) is drawn nowhere:
//     its card and the list say how many, the frame's candidates are listed (第 k 处 and the words around them) and drawn dashed
//     with their number while its card is open; a press on one scrolls to it, 就是这一处 (or a candidate pressed in the list:
//     pick) puts the note there. One whose words were edited (moved) is drawn where they are now, its card saying so (就是这里).
//     One lost, ambiguous or moved can be put on others the reader selects or picks anew (重新指定位置: 批注 goes on for it).
//     Moving it changes its anchor alone (the server's repoint): its text, status and created stay.
//   - Where each stands (W6, ../../shared/note-status.mjs; the server keeps it): an open one's card has 标为已完成 (an empty square beside
//     its delete, none while it is first written: resolved, the reader's own word); one an Agent said it acted on (gallery notes done) is resolved at once (已完成:
//     since 2026-12-16 no 待你确认 between, the owner's word), drawn nowhere but while the workbench's list opens its card, with
//     恢复为未处理. The workbench's list asks the same (resolve, reopen), and copies one (copyOne).
//   - A note of an element or an area keeps the element (an element note's anchor: ../../shared/web-notes.mjs cleanElement), told
//     the frame with its anchor so that it finds the element again (its box, an area's place in it): drawn as a thin line round it
//     (dashed for an area), its bubble beside it as any.

const ROUTE = "/__gallery/edit/annotations";
// Batch updates to positions. A completed selection arrives directly over the private channel.
const TAKE_EVERY = 40;
const SAVE_AFTER = 500;
// The field losing the keys to the frame within this long of a key typed in it: the page took them, never the reader's move.
const STOLEN_WITHIN = 300;
// Said at most once in this long (a page that takes the keys again and again is said once).
const SAID_EVERY = 4000;
// The most drafts kept for one document (the newest).
const DRAFTS_MOST = 50;
const STYLE = `
  .web-note-float[hidden], .web-note-float > [hidden] { display: none; }
  /* While the page scrolls (the frame's scrolling): put away, its keys kept; back where its words are once it stopped. */
  .web-note-float .ge-note-card { transition: opacity 120ms ease-out; }
  .web-note-float .ge-note-card[data-scrolling] { opacity: 0; pointer-events: none; transition: none; }
  @media (prefers-reduced-motion: reduce) { .web-note-float .ge-note-card { transition: none; } }
  .web-note-float { position: fixed; left: 0; top: 0; width: 0; height: 0; overflow: visible; z-index: 20; pointer-events: none;
    font: 14px/22px ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", Helvetica, Arial, sans-serif; }
  .web-note-float > * { position: absolute; left: 0; top: 0; pointer-events: auto; }
  .web-note-float .ge-note-card { position: absolute; }
  .web-note-float :is(.ge-note-delete, .ge-note-tick) svg { display: block; fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; }
  /* A note the page no longer has: what it was on, above its field. */
  .web-note-lost { margin: 0 28px 6px 0; color: var(--ge-tx2); font-size: 12px; line-height: 18px; }
  .web-note-lost-head { font-weight: 600; }
  .web-note-lost-quote { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
  /* Where its words are, when not simply there (W2): lost, edited, at several places, or being put on others. */
  .web-note-where { display: flex; flex-direction: column; gap: 4px; margin: 0 28px 6px 0; }
  /* Nothing to say (found where it was): none of it, its 6px either, the field the card's first line as on a document's card, beside
     its delete and its 标为已完成 (until the 2026-12-17 visual check it stood 6px lower, and that never went under the delete:
     card.mjs placeTick). Saying something while 标为已完成 stands: clear of it too. */
  .web-note-where[hidden] { display: none; }
  .web-note-float .ge-note-card[data-tick] .web-note-where { margin-right: 54px; }
  .web-note-where .web-note-lost { margin: 0; }
  .web-note-where-row { display: flex; flex-wrap: wrap; gap: 4px; }
  .web-note-where .ge-btn { height: 24px; padding: 0 6px; font-size: 12px; }
  .ge-btn.web-note-spot-row { justify-content: flex-start; gap: 6px; width: 100%; border-radius: var(--ge-r-small); text-align: left; line-height: 18px; }
  .web-note-spot-row > b { flex: none; font-weight: 500; }
  .web-note-spot-row > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* A card opened by a press in the page holds no keys: a line saying a press in it does. */
  .web-note-hint { margin-top: 2px; color: var(--ge-tx3); font-size: 12px; line-height: 18px; }
  .web-note-float .ge-note-card:focus-within .web-note-hint { display: none; }
  /* Its words not saved yet (a save failed; a draft put back): said under the field, 重试 beside it (the editor's quiet text button). */
  .web-note-state { display: flex; align-items: center; gap: 4px; margin: 4px 28px -2px 0; color: var(--ge-tx2); font-size: 12px; line-height: 18px; }
  .web-note-state[hidden] { display: none; }
  .web-note-state[data-failed] { color: light-dark(#b25b00, #f0a868); }
  .web-note-state-text { flex: 1; min-width: 0; }
  .web-note-state .ge-btn { flex: none; margin-right: -6px; }
  /* Where it stands (W6): the card's own (annotate/card.mjs sayStand, a document's card the same since 2026-12-17): 标为已完成, an
     empty square left of the delete, while it is open; 已完成 and 恢复为未处理 once resolved. Its words grey then. */
  .web-note-float .ge-note-card[data-status="resolved"] textarea { color: var(--ge-tx2); }
`;

/** What an element note's kind is called (W5: the frame's word, ../../shared/web-notes.mjs WEB_ELEMENT_KINDS). */
export const kindWords = () => ({ card: t("卡片"), group: t("区块"), image: t("图片"), video: t("视频"), button: t("按钮"), link: t("链接"), heading: t("标题"), paragraph: t("段落"), list: t("列表"), item: t("列表项"), table: t("表格"), cell: t("单元格"), code: t("代码"), quote: t("引用"), field: t("输入框"), element: t("元素") });
/** The label over an element under the pointer: its kind, and its tag where the kind is a box's (卡片 · section). */
export const kindLabel = (kind, tag) => {
  const word = kindWords()[kind] ?? kindWords().element;
  return kind === "card" || kind === "group" || kind === "element" ? `${word} · ${tag}` : word;
};

/**
 * slug: the document's file id; base: its folder's route prefix; token: the token its requests carry; frame: the live preview's
 * frame; shown: the version of the file the page was served at (W2: the hints told at it); tell(message): to the frame; ownPath: the path of the file's own page on the content source; hidden(): whether nothing is
 * drawn now (none by default); session(): the workbench's session (or null), to say what was removed (撤销) and that the count
 * changed; changed(): the count changed; onPicking(on): 批注 turned on or off (W5); onScrolling(on): the page began to scroll, or
 * stopped (what else is drawn over the frame put away meanwhile: ./web-inplace.mjs's line of a link's address).
 */
export function createWebNotes({ slug, base, token, shown = "", frame, tell, ownPath, hidden = () => false, session = () => null, changed = () => {}, onPicking = () => {}, onScrolling = () => {} }) {
  addStyle(CARD_STYLE);
  addStyle(STYLE);
  const float = element("div", { class: "web-note-float" });
  document.body.append(float);

  let items = new Map(); // id -> the server's item
  let version = null;
  let counted = false;
  let reading = null;
  let toldAt = null;
  let own = false; // the frame shows the file's own page
  let gen = 0;
  let keys = new Map(); // key -> id, of the last find
  let sentAnchors = "";
  let sentMarks = "";
  let places = new Map(); // id -> { at, rects, state, count }
  let spots = new Map(); // id -> the places it could be at, or is at edited: [{ at, rects, prefix, suffix, quote, hint }] (W2)
  let view = { w: 0, h: 0 };
  let selection = null; // { anchor, rects, view, picked? }: what a card is opened on next (批注's words or pick)
  let behind = false; // the notes changed while a card was being written: read once it is put away (heardVersion)
  let card = null; // { id, fresh, anchor, node, field, erase, saved, focus, lost, closing, failed, restored, tried, erased, where, said, pick, repointing, picked, made, hovering, by }
  const erased = new Map(); // id -> the server's item or null: deleted here, its delete not answered yet (never drawn again)
  let restoredAll = false; // every draft kept from before put back (or none)
  let saveTimer = 0;
  let saving = Promise.resolve();
  let drawing = 0;
  let pointerIn = false; // the pointer over the frame (its element's pointerenter, pointerleave: the page cannot say it)
  let keyAt = 0; // a key typed in the card's field last
  let saidAt = -Infinity; // the page's taking the keys said last
  let scrolling = false; // the page scrolls (the frame's scrolling, until its scrolled)
  let scrollTimer = 0;
  let hoverTimer = 0;
  let overCard = false; // the pointer over the card (a bubble's card stays while it is)
  let repointOn = false; // 批注 turned on by 重新指定位置 (off again once the note is put, or it is let be)
  const rates = { hit: createRate(10), bubble: createRate(30) };
  // The last of each kind the frame said, taken at most every TAKE_EVERY ms (latest).
  const latest = (handle) => {
    let held = null;
    let timer = 0;
    let last = 0;
    const run = () => {
      timer = 0;
      last = Date.now();
      const message = held;
      held = null;
      if (message) handle(message);
    };
    return (message) => {
      held = message;
      if (!timer) timer = setTimeout(run, Math.max(0, last + TAKE_EVERY - Date.now()));
    };
  };
  // 批注's words (the frame says them only while it is on): let go after a drag (`done`), a card on them at once; moved (a scroll),
  // the card just opened on them follows; none (a press on words that selects none), a card just opened and not written in goes.
  function takeSelect(message) {
    if (!own || hidden() || !picking) return;
    const now = cleanSelect(message);
    if (!now) return;
    if (!now.quote) {
      selection = null;
      if (card?.fresh && !card.picked && !card.repointing && !writing()) closeCard();
      return draw();
    }
    view = now.view;
    const anchor = { kind: "web", quote: now.quote, prefix: now.prefix, suffix: now.suffix, hint: now.hint };
    if (!now.done) {
      if (card?.fresh && !card.picked && card.anchor?.quote === anchor.quote) card.rects = now.rects; // its own words moving (a scroll)
      return draw();
    }
    selection = { anchor, rects: now.rects, view: now.view };
    void begin();
  }
  const takePlaces = latest((message) => {
    const now = cleanPlaces(message, keySet(), gen);
    if (!now) return;
    view = now.view;
    places = new Map([...now.places].map(([key, place]) => [keys.get(key), place]));
    if (card) card.waiting = false;
    whereNow();
    draw();
  });
  const takeCandidates = latest((message) => {
    const now = cleanCandidates(message, keySet(), gen);
    if (!now) return;
    spots = new Map([...now].map(([key, list]) => [keys.get(key), list]));
    whereNow();
    draw();
  });
  // 批注 (W5; hi-pick 80): on or off, the frame's pick shown (its id: 0 none; what Esc puts away before 批注 itself).
  let picking = false;
  let pickShown = 0;
  const taking = () => picking && own && !hidden();
  const takePick = latest((message) => {
    const now = taking() ? cleanPick(message) : null;
    if (!now) return;
    if (!now.id) {
      pickShown = 0;
      if (selection?.picked) selection = null;
      return draw();
    }
    pickedNow(now);
  });
  const takeArea = latest((message) => {
    const now = taking() ? cleanAreaMessage(message) : null;
    if (!now?.done) return;
    pickedNow({ ...now, words: null, image: false });
  });
  /**
   * An element picked or an area drawn (W5): a card on it at once (hi-pick 80: “出现选取框后点击也就是直接出现那个批注输入框”), or (the
   * same pick said again: it moved, or was read again) the card open on it following it.
   */
  function pickedNow(now) {
    view = now.view;
    if (now.id === pickShown) {
      if (card?.fresh && card.picked === now.id) {
        card.rects = [now.rect];
        card.anchor = now.anchor;
      }
      return draw();
    }
    pickShown = now.id;
    selection = { anchor: now.anchor, rects: [now.rect], view: now.view, picked: now.id };
    void begin();
  }
  /** 批注 on or off (W5): the frame told; off, what it picked put away (a card open on it stays). */
  function setPicking(on) {
    const next = Boolean(on) && own && !hidden();
    if (next === picking) return picking;
    picking = next;
    tell({ type: "picking", on: picking });
    selection = null;
    pickShown = 0;
    onPicking(picking);
    draw();
    return picking;
  }
  /** The element picked put away, 批注 still on (Esc's second step). */
  function unpick() {
    if (!pickShown) return;
    pickShown = 0;
    selection = null;
    tell({ type: "unpick" });
    draw();
  }
  /**
   * Esc while 批注 is on (here, or in the page: the frame's `escape`), one step back (hi-pick, the plan's 3.5, the pill's step gone
   * since the user's 2026-12-18): a card not being written in put away (its pick stays), the pick, then 批注 itself; a note being put
   * on other words (重新指定位置) let be. True when one was taken (the page hears none of it); none once 批注 is off: the next Esc is
   * the page's own.
   */
  function escape() {
    if (!picking) return false;
    if (card?.repointing) {
      stopRepoint(card);
      setPicking(false);
      return true;
    }
    if (card && !writing()) {
      closeCard({ reader: true, back: true });
      return true;
    }
    if (card) return true; // one being written in: the reader's (its own Esc puts it away)
    if (pickShown) {
      unpick();
      return true;
    }
    setPicking(false);
    return true;
  }
  // Esc and ↑ ↓ pressed here while 批注 is on (the keys in this page: the tool just pressed), a card's field aside: its own.
  addEventListener("keydown", (event) => {
    if (!picking || !event.isTrusted || event.defaultPrevented || (card && card.node.contains(document.activeElement))) return;
    if (event.key === "Escape") {
      if (event.isComposing) return;
      if (escape()) event.preventDefault();
    } else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && pickShown > 0 && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      tell({ type: "level", step: event.key === "ArrowUp" ? 1 : -1 });
    }
  });

  // ---------- the server ----------
  const address = (query = "") => `${base}${ROUTE}?slug=${encodeURIComponent(slug)}${query}`;
  const fetchJson = (url, init) => fetch(url, { cache: "no-store", ...init }).then((response) => response.json()).catch(() => ({ ok: false, reason: "offline" }));
  const get = (query) => fetchJson(address(query), { headers: { "X-Gallery-Token": token } });
  const post = (fields, keepalive = false) => fetchJson(`${base}${ROUTE}`, { method: "POST", keepalive, headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug, ...fields }) });

  function take(answer) {
    if (!answer?.ok || !Array.isArray(answer.items)) return false;
    for (const item of answer.items) if (erased.has(item.id)) erased.set(item.id, item);
    const wasOpen = Boolean(card && !card.fresh && !card.going && !card.late) && statusOf(items.get(card.id)) === "open";
    items = new Map(answer.items.filter((item) => !erased.has(item.id)).map((item) => [item.id, item]));
    version = answer.version ?? null;
    counted = true;
    const gone = answer.commandRemoved;
    if (gone?.items?.length > 0 && gone.at !== toldAt) {
      toldAt = gone.at;
      session()?.annotationsRemoved(gone.items);
    }
    if (card && !card.fresh && !items.has(card.id) && !writing()) closeCard({ keep: false });
    // Resolved by someone else while its card is open (an Agent's done, another page's 标为已完成): the card never grows into 已完成
    // where it stands. Only looked at, it goes as from its own check; being written, it stays as it was till it closes (`late`).
    const done = Boolean(card && !card.fresh) && statusOf(items.get(card.id)) === "resolved";
    if (card?.late && !done) card.late = false; // open again (its words rewritten, reopened)
    if (wasOpen && done) {
      if (writing()) card.late = true;
      else resolveHere(card, async () => ({ ok: true }));
    }
    if (card && !card.fresh && !card.going && !card.late) standOf(card); // (one fading out says nothing new meanwhile: resolveHere)
    find();
    changed();
    draw();
    restoreDrafts();
    return true;
  }
  async function read() {
    take(await get(""));
  }

  // ---------- the frame: find, places, select, hit ----------
  // An anchor's hint as the frame is told it: its place and path only where it was taken on the version shown (W2).
  const toldHint = (hint) => (hint ? { of: hint.of, rival: hint.rival, reach: hint.reach, ...(hint.version && hint.version === shown ? { occurrence: hint.occurrence, path: hint.path } : {}) } : null);
  // An element note's element as the frame is told it (W5): what tells it from another (never the note's text), an area's place.
  const toldElement = (anchor) => (anchor.target ? [{ target: anchor.target, tag: anchor.element.tag, selector: anchor.element.selector, attrs: anchor.element.attrs, more: anchor.element.more === true, digest: anchor.element.mark?.[0] ?? null, ...(anchor.area ? { area: anchor.area } : {}) }] : []);
  /** The anchors told the frame (again only when they changed, or `force`: a page shown again); never those the file no longer has. */
  function find(force = false) {
    const list = [...items.values()].filter((item) => sourceState(item.anchor) !== "gone");
    if (card?.fresh && !card.rects && card.anchor && !items.has(card.id)) list.push({ id: card.id, anchor: card.anchor }); // a draft's, put back
    const said = JSON.stringify(list.map((item) => [item.id, item.anchor.quote, item.anchor.prefix, item.anchor.suffix, toldHint(item.anchor.hint), ...toldElement(item.anchor)]));
    if (!own || hidden() || (!force && said === sentAnchors)) return;
    sentAnchors = said;
    gen += 1;
    keys = new Map();
    const anchors = list.slice(0, WEB_NOTE_LIMITS.notes).map((item, index) => {
      const key = `k${index.toString(36)}`;
      keys.set(key, item.id);
      return [key, item.anchor.quote, item.anchor.prefix, item.anchor.suffix, toldHint(item.anchor.hint), ...toldElement(item.anchor)];
    });
    // Where they stood stays drawn (by id) until the frame's answer to this find: no flicker as a note is saved.
    for (const id of places.keys()) if (!items.has(id)) places.delete(id);
    for (const id of spots.keys()) if (!items.has(id)) spots.delete(id);
    tell({ type: "find", gen, anchors });
  }
  const keySet = () => new Set(keys.keys());

  /** A message of the frame's top page (web-page.mjs passes select, places and hit here): true when it was one of them. */
  function heard(message) {
    switch (message.type) {
      case "select":
        takeSelect(message);
        return true;
      case "places":
        takePlaces(message);
        return true;
      case "candidates":
        takeCandidates(message);
        return true;
      case "pick":
        takePick(message);
        return true;
      case "area":
        takeArea(message);
        return true;
      case "picking":
        // The page's own word (an old frame's Esc; the page may say it whenever it likes: it ends 批注, no more).
        if (message.on === false) setPicking(false);
        return true;
      case "escape":
        // Esc in the page while 批注 is on: one step back (the page may say it too: a step back, no more).
        if (taking()) escape();
        return true;
      case "bubble":
        // The pointer over a note's bubble (the frame's layer), off it, or a press on it: its card by it.
        if (!rates.bubble.take() || hidden() || !own) return true;
        bubbleHeard(cleanBubble(message, keySet()));
        return true;
      case "scrolling":
        // The page scrolls: the card put away until it stopped (at most a moment past its last word: a page that says it and
        // never says it stopped hides nothing for long).
        scrolling = true;
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(scrolled, 700);
        if (card?.hovering && !writing()) closeCard();
        if (card) card.by = null;
        onScrolling(true);
        draw();
        return true;
      case "scrolled":
        // A moment after it stopped: the places of then taken first (latest's), the card where its words are now.
        clearTimeout(scrollTimer);
        scrollTimer = setTimeout(scrolled, TAKE_EVERY + 20);
        return true;
      case "hit": {
        // A press in the page: the pointer is over it. Never while the reader writes in a card (its field has the keys, or words
        // not saved yet): the page may say it whenever it likes.
        if (!rates.hit.take() || hidden() || !pointerIn) return true;
        const key = cleanHit(message, keySet());
        if (key === null || focused()) return true;
        if (key === "") {
          // A press in the page while the reader picks new words for a note (重新指定位置): theirs, the card stays.
          if (card && !card.repointing) closeCard();
        } else if (!writing() && !card?.repointing) {
          const id = keys.get(key);
          // A resolved one's (已完成) words: nothing of it there (the user's 2026-12-17: “已完成的，光标停在对应的原文也不要再出现什么
          // 已完成卡片或什么高亮的任何提示”), a press on them one elsewhere; its card shows only as the workbench's list opens it.
          if (id && items.has(id) && statusOf(items.get(id)) === "resolved") {
            if (card && card.id !== id) closeCard();
          } else if (id && items.has(id) && card?.id !== id) openCard(id, { focus: false });
        }
        return true;
      }
    }
    return false;
  }

  function scrolled() {
    clearTimeout(scrollTimer);
    if (!scrolling) return;
    scrolling = false;
    onScrolling(false);
    draw();
  }
  // ---------- a bubble's card (hi-pick 82: “光标移上去出现批注的内容”) ----------
  /** The pointer over a bubble: its note's card by it, unfocused, put away as the pointer leaves both; a press keeps it open. */
  function bubbleHeard(now) {
    if (!now) return;
    const id = keys.get(now.key);
    if (!id || !items.has(id)) return;
    if (now.press) {
      if (!pointerIn) return;
      clearTimeout(hoverTimer);
      if (card?.id === id) {
        card.hovering = false;
        if (!focused()) card.field.focus({ preventScroll: true });
        return draw();
      }
      if (writing()) return;
      void openCard(id, { focus: true }).then(() => {
        if (card?.id !== id) return;
        card.hovering = false;
        card.by = now.rect;
        draw();
      });
      return;
    }
    if (now.on) {
      clearTimeout(hoverTimer);
      if (card?.id === id || scrolling) return;
      if (card && (writing() || !card.hovering)) return; // a card the reader opened or writes in stays
      void openCard(id, { focus: false }).then(() => {
        if (card?.id !== id) return;
        card.hovering = true;
        card.by = now.rect;
        draw();
      });
    } else if (card?.id === id && card.hovering) hoverAway();
  }
  function hoverAway() {
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      if (card?.hovering && !card.going && !overCard && !focused() && !writing()) closeCard(); // (one going stays till it has gone: resolveHere)
    }, 250);
  }

  /**
   * The frame's page said hello: `path` its address's path; the file's own page gets the anchors, the notes read again first (the
   * file may have changed: its version's check says which words it no longer has, never told the page). A card the reader writes
   * stays whatever page says hello (the page's word: it may say it whenever it likes).
   */
  function hello(path) {
    own = typeof path === "string" && path === ownPath;
    selection = null;
    pickShown = 0;
    sentMarks = "";
    if (own) tell({ type: "words", kinds: kindWords() });
    // 批注 goes on in the page shown again (its frame's script made anew), and ends where it is another page.
    if (picking && own && !hidden()) tell({ type: "picking", on: true });
    else if (picking) {
      tell({ type: "picking", on: false });
      picking = false;
      onPicking(false);
    }
    places = new Map();
    spots = new Map();
    sentAnchors = "";
    if (!own && card && !writing()) closeCard();
    // Not answered (the server gone a moment): the anchors as held, those known gone left out still.
    if (own) void get("").then((answer) => { if (!take(answer)) find(true); }, () => find(true));
    draw();
  }

  // ---------- the drawing ----------
  // What is drawn of the notes is the frame's (its layer): told which (marks), each its number (the open ones in the list's order:
  // rows), whether its card is open, resolved (drawn only then), fading out; the places of one whose card is open while it is at
  // several (W2: spot, the candidate picked). Here the card alone, over the frame.
  function draw() {
    if (drawing) return;
    drawing = requestAnimationFrame(() => {
      drawing = 0;
      paint();
    });
  }
  function paint() {
    const off = hidden() || !own || !frame.isConnected;
    if (off) {
      // A card the reader writes stays where it is (another page's hello is the page's word: it may say it to hide the card).
      if (card && (hidden() || !frame.isConnected || !writing())) card.node.hidden = true;
      return;
    }
    sendMarks();
    placeCard(frame.getBoundingClientRect());
  }
  function sendMarks() {
    // A quick server reply must not remove the bubble before its card has finished fading (nor one resolved while it is written).
    const going = card?.going || card?.late ? card.id : null;
    const numbers = new Map(rows().filter((row) => !row.done || row.id === going).map((row, index) => [row.id, index + 1]));
    const list = [];
    for (const [key, id] of keys) {
      const item = items.get(id);
      if (!item) continue;
      const hot = card?.id === id;
      const resolved = id !== going && statusOf(item) === "resolved";
      // A resolved one (已完成): nothing of it but while its card is open (the workbench's list's row), no bubble even then.
      if (resolved && !hot) continue;
      list.push([key, resolved ? 0 : numbers.get(id) ?? 0, (hot ? 1 : 0) | (resolved ? 2 : 0) | (hot && card.fading ? 4 : 0)]);
    }
    const spotKey = card && !card.fresh && places.get(card.id)?.state === "ambiguous" ? keyOf(card.id) : null;
    const message = { type: "marks", gen, list, spot: spotKey ? [spotKey, card.pick ?? -1] : null };
    const said = JSON.stringify(message);
    if (said === sentMarks) return;
    sentMarks = said;
    tell(message);
  }
  // The card: under its words (over them where there is no room), at the frame's top right where the page no longer has them.
  function placeCard(box) {
    if (!card) return;
    card.node.hidden = false;
    card.node.toggleAttribute("data-scrolling", scrolling);
    const rects = card.fresh ? card.rects ?? places.get(card.id)?.rects : places.get(card.id)?.rects ?? card.rects;
    const width = card.node.offsetWidth || RAIL.card;
    const heightNow = card.node.offsetHeight || 44;
    let x;
    let y;
    if (card.by) {
      // By its bubble (opened from it): left of it, its first line level with the bubble.
      x = box.left + card.by.x - width - 8;
      y = box.top + card.by.y + card.by.h / 2 - CARD.line;
    } else if (rects?.length) {
      const first = rects[0];
      const last = rects[rects.length - 1];
      x = box.left + first.x;
      y = box.top + last.y + last.h + 8;
      if (y + heightNow > innerHeight - 8) y = box.top + first.y - heightNow - 8;
    } else {
      x = box.left + Math.min(view.w || box.width, box.width) - width - 16;
      y = box.top + 16;
    }
    x = Math.max(8, Math.min(x, innerWidth - width - 8));
    y = Math.max(box.top + 4, Math.min(y, innerHeight - heightNow - 8));
    // Brought by the workbench's list, which stays open over the page (`over`, locate's cover): clear of it, its right edge 12px
    // left of the list (the 2026-12-17 visual check: a document's card stood under it, 恢复为未处理 out of sight; the same here).
    const over = card.over;
    if (over && x < over.right && x + width > over.left && y < over.bottom && y + heightNow > over.top) x = Math.max(8, over.left - 12 - width);
    card.node.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  addEventListener("resize", draw);
  frame.parentElement?.addEventListener("scroll", draw, { passive: true });

  // ---------- the card ----------
  const focused = () => Boolean(card && card.node.contains(document.activeElement) && document.hasFocus());
  const writing = () => Boolean(card && (focused() || saveTimer || card.field.value !== card.saved));
  frame.addEventListener("pointerenter", () => { pointerIn = true; });
  frame.addEventListener("pointerleave", () => { pointerIn = false; });

  /** The keys gone into the frame while `at`'s field had them: the reader's own move, or the page's taking them (back to the field). */
  function keysLeft(at) {
    if (card !== at || focused() || !(document.hasFocus() && document.activeElement === frame)) return false;
    if (pointerIn && Date.now() - keyAt >= STOLEN_WITHIN) return false; // the reader pressed in the page: the card stays
    window.focus();
    at.field.focus({ preventScroll: true });
    if (Date.now() - saidAt > SAID_EVERY) {
      saidAt = Date.now();
      session()?.notice({ text: t("网页想拿走键盘，已经回到批注卡片"), tone: "error" });
    }
    return true;
  }

  function makeCard(id, { fresh, anchor = null, rects = null, focus, text = null }) {
    // Where it stands (W6): the card's 标为已完成 (beside its delete) while it is open, which draws its check and fades it out (resolveHere);
    // under the field 已完成 and 恢复为未处理 once resolved (standOf: the card's sayStand), as the workbench's list opens it.
    const made = cardNode({ resolve: () => void resolveHere(next) });
    const item = items.get(id);
    const face = made.node.querySelector(".ge-note-face");
    const where = element("div", { class: "web-note-where" });
    face.prepend(where);
    // Opened without the keys (a press in the page, the workbench's list): a press in it gives them.
    if (!focus) face.insertBefore(element("div", { class: "web-note-hint", text: t("点这里修改") }), made.tick);
    made.field.value = item?.text ?? "";
    made.field.placeholder = t("写给 Agent：哪里要改、改成什么");
    made.node.setAttribute("data-note", id);
    // What it says of its words not saved, and 重试 (W1): under the field, shown only then.
    const retry = element("button", { type: "button", class: "ge-btn web-note-retry", "data-quiet": "", text: t("重试") });
    const state = element("div", { class: "web-note-state" }, element("span", { class: "web-note-state-text" }), retry);
    state.hidden = true;
    face.insertBefore(state, made.tick);
    const words = anchor ?? (item ? { kind: "web", quote: item.anchor.quote, prefix: item.anchor.prefix, suffix: item.anchor.suffix } : null);
    // `waiting`: a draft put back, its words found only as the frame says next (no panel of where it is till then: W1, W2).
    const next = { id, fresh, anchor: words, rects, node: made.node, field: made.field, erase: made.erase, saved: made.field.value, state, closing: false, failed: null, restored: false, tried: false, erased: false, first: fresh && focus, where, said: null, pick: null, repointing: false, waiting: typeof text === "string", tick: made.tick, stand: made.stand, stood: null };
    if (typeof text === "string") made.field.value = text; // a draft's words, put back
    retry.addEventListener("pointerdown", (event) => event.preventDefault()); // the keys stay in the field
    // A card a bubble's hover opened (hovering) stays while the pointer is over it, goes a moment after it leaves; a press in it
    // keeps it open (the reader's from then).
    made.node.addEventListener("pointerenter", () => { overCard = true; clearTimeout(hoverTimer); });
    made.node.addEventListener("pointerleave", () => { overCard = false; if (card === next && next.hovering) hoverAway(); });
    made.node.addEventListener("pointerdown", () => { if (card === next) next.hovering = false; });
    retry.addEventListener("click", () => void save(next));
    made.field.addEventListener("input", () => {
      fitField(next.node, next.field);
      next.closing = false; // the reader writes in it again
      next.restored = false;
      keepDraft(next);
      sayState(next);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = 0;
        void save(next);
      }, SAVE_AFTER);
      draw();
    });
    made.field.addEventListener("keydown", (event) => {
      keyAt = Date.now();
      if (event.isTrusted && (event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey)))) {
        event.preventDefault();
        closeCard({ reader: true, back: event.key === "Escape" });
        frame.focus();
      } else if (event.isTrusted && (event.key === "ArrowUp" || event.key === "ArrowDown") && picking && next.fresh && next.picked && next.picked === pickShown && !next.field.value && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        // Nothing typed yet on an element picked (hi-pick 80: its card at once): ↑ ↓ still the pick's level, the card following it.
        event.preventDefault();
        tell({ type: "level", step: event.key === "ArrowUp" ? 1 : -1 });
      }
    });
    // The keys gone: into the frame (the reader's press there, or the page's taking them: keysLeft), the card stays (a new note's written
    // for the first time till then: 标为已完成 on it from here on, standOf); the host's
    // window left (the workbench, another window), the field still its focus, the card stays and its words are kept now; else
    // (the field's focus elsewhere in this page) put away, its words kept, its note never deleted (an emptied one stays as kept).
    made.field.addEventListener("blur", () => setTimeout(() => {
      if (card !== next || focused() || next.closing) return; // put away by the reader, its words on their way: never the page's taking
      if (document.activeElement === frame) {
        if (!keysLeft(next) && next.first) {
          next.first = false;
          standOf(next);
        }
        return;
      }
      if (document.activeElement === next.field) {
        if (saveTimer) {
          clearTimeout(saveTimer);
          saveTimer = 0;
          void save(next);
        }
        return;
      }
      closeCard();
    }, 0));
    made.erase.addEventListener("pointerdown", (event) => event.preventDefault());
    made.erase.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      void erase(next);
    });
    float.append(made.node);
    whereOf(next);
    standOf(next);
    fitField(made.node, made.field);
    if (focus) {
      window.focus();
      made.field.focus({ preventScroll: true });
      made.field.setSelectionRange(made.field.value.length, made.field.value.length);
    }
    return next;
  }
  /** Another note's card opened: the one open now put away first (its words saved: it waits for that, and stays when they are not). */
  async function openCard(id, { focus, reader = false, repointing = false, pick = null }) {
    if (card && !(await letGo({ reader }))) return;
    if (!items.has(id) || hidden() || card) return;
    card = makeCard(id, { fresh: false, focus });
    card.repointing = repointing;
    card.pick = pick;
    whereOf(card);
    draw();
  }

  // ---------- where a note's words are, when not simply there (W2) ----------
  const stateOf = (id) => places.get(id)?.state ?? "lost";
  // A place's words as a row says them (…前文【原文】后文…): a few characters either side, so that its words themselves show in a narrow row.
  const around = (spot) => `…${tidy(spot.prefix).slice(-6)}【${tidy(spot.quote)}】${tidy(spot.suffix).slice(0, 6)}…`;
  const spotAnchor = (spot) => ({ kind: "web", quote: spot.quote, prefix: spot.prefix, suffix: spot.suffix, hint: spot.hint });
  /** The open card's panel of where its words are, made again only when what it says changed. */
  function whereOf(at) {
    if (!at || at.fresh || (at.waiting && !at.repointing && !places.has(at.id))) {
      if (at) {
        at.where.hidden = true;
        at.said = null;
      }
      return;
    }
    const item = items.get(at.id);
    const state = stateOf(at.id);
    const list = state === "ambiguous" ? spots.get(at.id) ?? [] : [];
    const said = JSON.stringify([state, places.get(at.id)?.count ?? 0, at.repointing, at.pick, list.map(around), item?.anchor?.quote ?? ""]);
    if (said === at.said) return;
    at.said = said;
    at.where.replaceChildren();
    const ofElement = Boolean(item?.anchor?.target);
    // An element found otherwise than as it was (moved): drawn where it is, nothing to say (its card's words name it).
    at.where.hidden = (state === "found" || (ofElement && state === "moved")) && !at.repointing;
    if (at.where.hidden) return;
    const head = (text) => element("div", { class: "web-note-lost-head", text });
    const quote = () => element("div", { class: "web-note-lost-quote", text: item?.anchor ? quoteOf(item.anchor) : "" });
    const again = () => textButton(t("重新指定位置"), () => void startRepoint(at.id), { quiet: true });
    const row = (...buttons) => element("div", { class: "web-note-where-row" }, ...buttons);
    if (at.repointing) {
      at.where.append(element("div", { class: "web-note-lost" }, head(ofElement ? t("在页面上点一个元素，批注会挂到那里") : t("在页面上选一段字，批注会挂到那里"))), row(textButton(t("取消"), () => stopRepoint(at), { quiet: true })));
    } else if (ofElement && state === "ambiguous") {
      at.where.append(element("div", { class: "web-note-lost" }, head(t("页面上有 {0} 个一样的元素，分不清是哪一个", places.get(at.id)?.count ?? 2))), row(again()));
    } else if (state === "ambiguous") {
      const choices = list.map((spot, index) => {
        const picked = at.pick === index;
        const node = textButton("", (event) => {
          if (!event.isTrusted || card !== at) return;
          const focused = node === document.activeElement;
          at.pick = index;
          const key = keyOf(at.id);
          if (key) tell({ type: "reveal", key, index });
          whereOf(at);
          // Choosing a match rebuilds the list. Keep Tab next to the chosen match, without scrolling the document.
          if (focused) at.where.querySelector(".web-note-spot-row[aria-pressed=true]")?.focus({ preventScroll: true });
          draw();
        }, { class: "web-note-spot-row", primary: picked, quiet: !picked, "aria-pressed": String(picked) });
        node.append(element("b", { text: t("第 {0} 处", index + 1) }), element("span", { text: around(spot) }));
        return node;
      });
      const pick = textButton(t("就是这一处"), () => { if (at.pick !== null && list[at.pick]) void repoint(at.id, spotAnchor(list[at.pick])); }, { primary: true });
      pick.disabled = at.pick === null;
      at.where.append(element("div", { class: "web-note-lost" }, head(t("页面上有 {0} 处一样的字，分不清是哪一处", places.get(at.id)?.count ?? list.length))), ...choices, row(pick, again()));
    } else if (state === "moved") {
      const here = textButton(t("就是这里"), () => { const spot = spots.get(at.id)?.[0]; if (spot) void repoint(at.id, spotAnchor(spot)); }, { primary: true });
      at.where.append(element("div", { class: "web-note-lost" }, head(t("原文改过，位置可能变了")), quote()), row(here, again()));
    } else {
      at.where.append(element("div", { class: "web-note-lost" }, head(t("找不到原来的位置")), quote()), row(again()));
    }
    for (const button of at.where.querySelectorAll(".ge-btn")) button.addEventListener("pointerdown", (event) => event.preventDefault());
    fitField(at.node, at.field);
  }
  const whereNow = () => whereOf(card);

  // ---------- where a note stands (W6) ----------
  /**
   * The open card's part saying where its note stands (the card's sayStand, a document's the same), made again only when that
   * changed: open, 标为已完成 beside the delete (none while a new note is written for the first time, `first`: until the keys leave
   * its card, saved meanwhile or not) and the word it was sent back with (one of before 2026-12-16); resolved (已完成), the word
   * and 恢复为未处理.
   */
  function standOf(at) {
    if (!at) return;
    const item = at.fresh ? null : items.get(at.id);
    const status = item ? statusOf(item) : null;
    if (status) at.node.dataset.status = status;
    else delete at.node.dataset.status;
    if (!sayStand(at, { status: at.first ? null : status, again: item?.again ?? "", resolvedAt: item?.resolvedAt ?? "", reopen: () => void move(at, "reopen") })) return;
    fitField(at.node, at.field);
    draw();
  }
  /** Where `at`'s note stands moved by the reader (W6): resolve (标为已完成) or reopen (恢复为未处理). */
  async function move(at, how, again = "") {
    const done = await changeStatus(at.id, how, again);
    if (card === at && !at.going && !at.late) standOf(at); // one fading out says nothing new meanwhile (resolveHere)
    return done;
  }
  /**
   * 标为已完成 on its card (the user's 2026-12-17: “点击已完成就直接淡出消失就好，不需要有一个什么已完成的状态显示然后光标移走才消失”):
   * its check drawn (tickOff), the card, its marker and its marks fade out together (a document's the same: annotate/index.mjs resolveHere) while
   * the server is asked (move: what is typed saved first); then it is put away, drawn no more but as the workbench's list opens it.
   * The server saying no (said by changeStatus): all of it back as it was. Returns what move() returns. `ask`: what the server is
   * asked meanwhile, nothing for one it said resolved already (take).
   */
  function resolveHere(at, ask = () => move(at, "resolve")) {
    if (at.going) return at.going;
    let faded = false;
    let answer = null;
    const tick = tickOff(at);
    at.node.setAttribute("data-going", "");
    const unfade = fadeGoing([at.node], { after: tick.after }); // its marks and bubble fade in the page (marks: going)
    const back = () => {
      tick.back();
      unfade();
    };
    const settle = () => {
      if (!faded || answer === null) return;
      at.node.removeAttribute("data-going");
      const run = at.going;
      at.going = null;
      at.fading = false;
      if (answer && card === at) putAway(at);
      // Its marker drawn no more first, its fade let go of after (never a frame of it whole); one the server kept stands again at once.
      if (answer) requestAnimationFrame(() => requestAnimationFrame(back));
      else back();
      if (!answer && card === at) standOf(at);
      draw();
      return run;
    };
    setTimeout(() => {
      faded = true;
      settle();
    }, goesIn(tick.after));
    at.going = ask().then((done) => {
      answer = done.ok;
      settle();
      return done;
    });
    setTimeout(() => {
      if (!at.going) return;
      at.fading = true;
      draw(); // its marks fade with it, its check drawn first
    }, tick.after);
    return at.going;
  }
  /** The server's resolve or reopen of note `id`, what is typed saved first (a rewritten suggestion is open: then this). */
  async function changeStatus(id, how, again = "") {
    await flush();
    const answer = await post({ [how]: [id], ...(how === "reopen" && typeof again === "string" && again.trim() ? { again } : {}) });
    if (!answer.ok) {
      session()?.notice({ text: t("批注的状态没有改成"), tone: "error" });
      return { ok: false, reason: answer.reason ?? "error" };
    }
    take(answer);
    return { ok: true };
  }
  const keyOf = (id) => [...keys].find(([, value]) => value === id)?.[0];
  /** 重新指定位置: what the reader takes next in the page (批注 turned on for it) is the note's place. */
  async function startRepoint(id) {
    if (!items.has(id) || hidden()) return;
    if (card?.id !== id) await openCard(id, { focus: false });
    if (card?.id !== id) return;
    card.repointing = true;
    card.pick = null;
    selection = null;
    repointOn = !picking; // 批注 turned on for it: off again once it is put, or let be
    setPicking(true); // words dragged over or an element picked in the page (批注's: W5, hi-pick 80)
    whereOf(card);
    draw();
  }
  function stopRepoint(at) {
    at.repointing = false;
    if (repointOn) setPicking(false);
    repointOn = false;
    whereOf(at);
    draw();
  }
  /** The note's anchor put on other words (the server's repoint: its text, done and created as they were). */
  async function repoint(id, anchor) {
    await saving;
    const answer = await post({ repoint: { id, anchor }, shown });
    if (!answer.ok) {
      session()?.notice({ text: t("批注没有挂上"), tone: "error" });
      return { ok: false, reason: answer.reason ?? "error" };
    }
    if (repointOn) setPicking(false);
    repointOn = false;
    if (card?.id === id) {
      card.repointing = false;
      card.pick = null;
      card.anchor = anchor; // its words now (a note gone from the server meanwhile is made again on them: W1's save)
    }
    // Where it stood is no longer where it is: drawn again at the frame's next answer.
    places.delete(id);
    spots.delete(id);
    take(answer);
    whereNow();
    return { ok: true };
  }
  /** A new note on what 批注 took (words let go, an element or an area picked), or the open card's note put on it (重新指定位置). */
  async function begin() {
    if (selection && card?.repointing && !hidden()) {
      const anchor = selection.anchor;
      selection = null;
      void repoint(card.id, anchor);
      draw();
      return true;
    }
    if (!selection || hidden() || items.size >= WEB_NOTE_LIMITS.notes) return false;
    const taken = selection;
    selection = null;
    if (card && !(await letGo())) return void draw();
    if (card || hidden()) return false;
    card = makeCard(newAnnotationId(), { fresh: true, anchor: taken.anchor, rects: taken.rects, focus: true });
    card.picked = taken.picked ?? null; // an element picked (W5): its card follows it as the frame says it again
    paint();
    return true;
  }
  /** The card open now put away for another (W1): false while it stays (its words not saved: said on it). */
  async function letGo(options = {}) {
    const at = card;
    await closeCard(options);
    if (card !== at) return card === null;
    draw();
    return false;
  }
  // A press of this page's outside the card (the bar, the stage's sides) puts it away (an emptied one's note deleted: the reader's act).
  addEventListener("pointerdown", (event) => {
    if (event.isTrusted && card && !card.node.contains(event.target)) closeCard({ reader: true });
  }, true);

  // ---------- its words kept until the server has them (W1) ----------
  const draftKey = `gallery-edit:${documentKey(slug)}:web-notes`;
  /** The drafts kept for this document, each as it was typed: [{ id, fresh, anchor, text, at }], those that are none left out. */
  function drafts() {
    const all = stored(draftKey, {}, (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value));
    return Object.values(all).filter((draft) => draft && webNoteId(draft.id) && typeof draft.text === "string" && draft.text.trim() && draft.text.length <= TEXT_MOST && Number.isFinite(draft.at) && (draft.anchor == null || cleanWebAnchor(draft.anchor, { page: true })))
      .map((draft) => ({ id: draft.id, fresh: draft.fresh === true, anchor: draft.anchor ? cleanWebAnchor(draft.anchor, { page: true }) : null, text: draft.text, at: draft.at }));
  }
  function writeDrafts(list) {
    if (list.length === 0) return local.remove(draftKey);
    const newest = [...list].sort((a, b) => b.at - a.at).slice(0, DRAFTS_MOST);
    keepJson(draftKey, Object.fromEntries(newest.map((draft) => [draft.id, draft])));
  }
  /** `at`'s words kept as a draft while the server has other ones (none once they are the same, or emptied). */
  function keepDraft(at) {
    const others = drafts().filter((draft) => draft.id !== at.id);
    const text = at.field.value;
    writeDrafts(text.trim() && text !== at.saved && !at.erased ? [...others, { id: at.id, fresh: at.fresh, anchor: at.anchor, text, at: Date.now() }] : others);
  }
  const dropDraft = (id) => {
    const all = drafts();
    if (all.some((draft) => draft.id === id)) writeDrafts(all.filter((draft) => draft.id !== id));
  };
  /**
   * The drafts kept from before put back, one card at a time (the page shown again: its first reading of the notes): a draft the
   * server has as it is dropped; else its card opened with its words, and saved now (a new note's on its words: found in the page).
   */
  function restoreDrafts() {
    if (restoredAll || card || !own || hidden()) return;
    for (const draft of drafts().sort((a, b) => b.at - a.at)) {
      const item = items.get(draft.id);
      if (erased.has(draft.id) || item?.text === draft.text || (!item && !draft.anchor)) {
        dropDraft(draft.id);
        continue;
      }
      card = makeCard(draft.id, { fresh: !item, anchor: item ? null : draft.anchor, focus: false, text: draft.text });
      card.restored = true;
      sayState(card);
      fitField(card.node, card.field);
      if (!item) find();
      void save(card);
      draw();
      return;
    }
    restoredAll = true;
  }
  // What a card says of its words (W1): a save that failed (why, and 重试), a draft put back, else nothing.
  function sayState(at) {
    const failed = at.failed && at.field.value !== at.saved;
    const text = failed ? t("没存上：{0}", at.failed) : at.restored ? t("上次没存上的字，已经放回来") : "";
    at.state.firstChild.textContent = text;
    at.state.hidden = !text;
    at.state.toggleAttribute("data-failed", Boolean(failed));
    at.state.lastChild.hidden = !failed;
    draw();
  }
  const FAILED = () => ({ offline: t("连不上 Gallery"), full: t("这个网页的批注已经到上限了"), write: t("写进磁盘时出错") });

  /**
   * Its words saved, one save at a time (`saving`). Not saved: the card says so and offers 重试 (said once by a notice too); saved:
   * its draft dropped, and a card the reader put away meanwhile (`closing`) goes now. A new note's id the server says is another
   * note's (409 id) made anew; a note gone from the server while its words were typed made again on its words.
   */
  function save(at, keepalive = false) {
    saving = saving.then(async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const text = at.field.value;
        if (at.erased || !text.trim() || text === at.saved) break;
        if (at.fresh) at.tried = true;
        const answer = await post({ put: at.fresh ? { id: at.id, text, anchor: at.anchor } : { id: at.id, text }, shown }, keepalive);
        if (answer.ok) {
          at.saved = text;
          at.fresh = false;
          at.failed = null;
          if (at.field.value === text) dropDraft(at.id);
          take(answer);
          break;
        }
        if (attempt === 0 && answer.reason === "id" && at.fresh) {
          dropDraft(at.id);
          at.id = newAnnotationId();
          at.node.setAttribute("data-note", at.id);
          keepDraft(at);
          continue;
        }
        if (attempt === 0 && answer.reason === "ids" && !at.fresh && at.anchor) {
          at.fresh = true;
          keepDraft(at);
          continue;
        }
        if (!at.failed && !at.erased) session()?.notice({ text: answer.reason === "full" ? t("这个网页的批注已经到上限了") : t("批注没有存下"), tone: "error" });
        at.failed = FAILED()[answer.reason] ?? t("服务没有收下");
        break;
      }
      if (at.erased) return;
      sayState(at);
      if (at.closing && (at.field.value === at.saved || !at.field.value.trim())) putAway(at);
    });
    return saving;
  }
  /**
   * 删除批注: the card gone at once, its draft dropped, its note never drawn again (a tombstone) while the delete goes: sent once a
   * save on its way is answered (the server's queue: the save, then the delete), whatever that save's answer said; not done (the
   * server not reached): said, the note drawn again as the server has it.
   */
  async function erase(at) {
    at.erased = true;
    erased.set(at.id, items.get(at.id) ?? null);
    items.delete(at.id);
    if (card === at) card = null;
    at.node.remove();
    clearTimeout(saveTimer);
    saveTimer = 0;
    dropDraft(at.id);
    changed();
    draw();
    await saving;
    if (at.fresh && !at.tried) {
      erased.delete(at.id); // never sent: nothing of it on the server
      return draw();
    }
    const answer = await post({ remove: at.id });
    const item = erased.get(at.id);
    erased.delete(at.id);
    if (answer.ok) take(answer);
    if (answer.ok && item) session()?.annotationsRemoved([item]);
    else if (!answer.ok && answer.reason !== "ids") {
      session()?.notice({ text: t("批注没有删掉"), tone: "error" });
      void read();
    }
    draw();
  }
  /**
   * The card put away: its words saved first. An emptied one's note deleted (撤销 offered) only by the reader's own act (`reader`:
   * Esc, Ctrl/⌘+Enter, a press outside it, its marker pressed again): put away by anything else (the frame's word, the keys
   * going), its note stays as it was kept. With words the server does not have, the card stays until it does (W1): put away once
   * they are saved, else saying they are not.
   */
  function closeCard({ keep = true, reader = false, back = false } = {}) {
    const at = card;
    if (!at) return Promise.resolve();
    clearTimeout(saveTimer);
    saveTimer = 0;
    const words = at.field.value;
    if (keep && words.trim() && words !== at.saved) {
      at.closing = true;
      return save(at);
    }
    // Esc (`back`) on a card just opened on a pick, nothing written in it: one step back (hi-pick, 3.5), the pick as it was (the
    // next Esc puts it away); a note made of it puts the pick away (its mark in its place).
    const again = back && at.fresh && at.picked && picking && !words.trim();
    putAway(at, { unpick: !again });
    if (!again && at.picked && pickShown === at.picked) pickShown = 0;
    if (!keep) return Promise.resolve();
    if (!words.trim()) dropDraft(at.id);
    return !words.trim() && reader && !at.fresh && items.has(at.id) ? erase(at) : Promise.resolve();
  }
  function putAway(at, { unpick = true } = {}) {
    if (card === at) card = null;
    overCard = false;
    if (at.picked && unpick) tell({ type: "unpick", id: at.picked });
    at.node.remove();
    draw();
    if (at.restored || !restoredAll) restoreDrafts();
    if (behind && !card) {
      behind = false;
      void read();
    }
  }

  // ---------- the workbench's ----------
  const count = () => items.size;
  // What a row (and a lost card) says a note is on: its words, or an element's kind and the words it starts with (W5).
  const quoteOf = (anchor) => {
    if (!anchor.target) return tidy(anchor.quote);
    const kind = kindWords()[anchor.element?.kind] ?? kindWords().element;
    const named = anchor.target === "area" ? t("{0}里的一块", kind) : kind;
    return anchor.quote ? `${named}：${tidy(anchor.quote)}` : named;
  };
  function rows() {
    const found = [];
    const unsure = [];
    const lost = [];
    for (const item of items.values()) {
      const place = places.get(item.id);
      const state = place?.state ?? "lost";
      const status = statusOf(item);
      const row = { id: item.id, text: item.text, quote: quoteOf(item.anchor), status, done: status === "resolved", ...(item.again ? { again: item.again } : {}) };
      if (state === "lost") row.lost = true;
      if (state === "moved") row.moved = true;
      if (state === "ambiguous") {
        row.ambiguous = place.count;
        row.candidates = (spots.get(item.id) ?? []).map((spot, index) => ({ index, around: around(spot) }));
      }
      (state === "lost" ? lost : state === "ambiguous" ? unsure : found).push({ row, at: place?.at ?? 0 });
    }
    found.sort((a, b) => a.at - b.at);
    unsure.sort((a, b) => a.at - b.at);
    return [...found, ...unsure, ...lost].map((entry) => entry.row);
  }
  const ACTIONS = {
    async list() {
      await (reading ??= read());
      return { ok: true, items: rows() };
    },
    async locate(id, message) {
      await (reading ??= read());
      if (!items.has(id) || hidden()) return { ok: false, reason: "missing" };
      const key = keyOf(id);
      if (key && places.get(id)?.rects.length) tell({ type: "reveal", key });
      await openCard(id, { focus: false });
      if (card?.id === id) {
        card.over = coverOf(message?.cover); // (where the workbench's list stays open over the page: placeCard)
        draw();
      }
      return { ok: true };
    },
    /** W2: the note put on its `index`-th candidate (the workbench's list: 第 k 处 pressed). */
    async pick(id, { index } = {}) {
      await (reading ??= read());
      const spot = Number.isInteger(index) ? spots.get(id)?.[index] : null;
      if (!items.has(id) || !spot || hidden()) return { ok: false, reason: "missing" };
      const done = await repoint(id, spotAnchor(spot));
      if (done.ok) await openCard(id, { focus: false });
      return done;
    },
    /** W2: 重新指定位置 (the workbench's list): the reader's next selection is the note's words. */
    async repoint(id) {
      await (reading ??= read());
      if (!items.has(id) || hidden()) return { ok: false, reason: "missing" };
      await startRepoint(id);
      return { ok: true };
    },
    /** The same, by the name a Gallery document's page answers it (W7's placeAnnotation: one call for both). */
    place(id) {
      return ACTIONS.repoint(id);
    },
    // A press in the workbench: the card open goes. The list closing by itself (`closed`, Esc): a resolved one's alone, which nothing
    // but the list's row opens (an open one's stays, as when a row's press closed the list before 2026-12-17).
    away(_, message) {
      if (card?.over) {
        card.over = null; // the list closing, or a press elsewhere: the card back by its words
        draw();
      }
      if (card && !focused() && (message?.closed !== true || statusOf(items.get(card.id)) === "resolved")) closeCard();
      return { ok: true };
    },
    async copy() {
      return copied("");
    },
    /** W6: 复制这一条给 Agent (whatever it stands at). */
    async copyOne(id) {
      return copied(id);
    },
    /** W6: where a note stands moved from the workbench's list (标为已完成: resolve; 恢复为未处理: reopen). */
    async resolve(id) {
      await (reading ??= read());
      if (!items.has(id)) return { ok: false, reason: "missing" };
      if (card?.id === id) return resolveHere(card); // its card open: it fades out as from its check
      const done = await changeStatus(id, "resolve");
      return done;
    },
    async reopen(id, { again = "" } = {}) {
      await (reading ??= read());
      if (!items.has(id)) return { ok: false, reason: "missing" };
      const done = await changeStatus(id, "reopen", again);
      if (card?.id === id) standOf(card);
      return done;
    },
    /** W6: what was 待你确认's 对比 of note `id` (the server's review; the workbench asks it no more since 2026-12-16). */
    async review(id) {
      const answer = await get(`&as=review&id=${encodeURIComponent(id)}`);
      return answer.ok ? { ok: true, review: { status: answer.status, line: answer.line, rows: answer.rows, near: answer.near, changed: answer.changed } } : { ok: false, reason: answer.reason ?? "error" };
    },
    /** W6: one note deleted from the workbench's list (its ···), 撤销 offered as a card's delete does. */
    async remove(id) {
      await (reading ??= read());
      if (!items.has(id)) return { ok: false, reason: "missing" };
      if (card?.id === id) {
        await erase(card);
        return { ok: true };
      }
      await saving;
      const item = items.get(id);
      const answer = await post({ remove: id });
      if (!answer.ok) return { ok: false, reason: answer.reason ?? "error" };
      take(answer);
      if (item) session()?.annotationsRemoved([item]);
      return { ok: true };
    },
    async clearDone() {
      await flush();
      const answer = await post({ removeDone: true });
      if (!answer.ok) return { ok: false, reason: answer.reason ?? "error" };
      take(answer);
      return { ok: true, slug, removed: answer.removed ?? [] };
    },
    async clear() {
      if (card) await closeCard({ keep: false });
      await saving;
      local.remove(draftKey); // the reader's 全部删除: what was not saved of them too
      const answer = await post({ clear: true });
      if (!answer.ok) return { ok: false, reason: answer.reason ?? "error" };
      take(answer);
      return { ok: true, slug, removed: answer.removed ?? [] };
    },
  };
  /** The notes that hold words the server does not have: the open card's, and drafts kept for this document. */
  function unsaved() {
    const ids = new Set(card && card.field.value.trim() && card.field.value !== card.saved ? [card.id] : []);
    for (const draft of drafts()) if (!erased.has(draft.id) && items.get(draft.id)?.text !== draft.text) ids.add(draft.id);
    return ids;
  }
  /**
   * 复制批注 (`id` "": the open ones; else that one, W6): what is typed saved first; nothing copied while a note's words are not
   * saved (W1: the workbench says how many); the reader's own edits since the last copy with them (W6: edited).
   */
  async function copied(id) {
    await flush();
    const waiting = unsaved();
    if (waiting.size > 0 && (!id || waiting.has(id))) return { ok: false, reason: "unsaved", count: id ? 1 : waiting.size };
    const answer = await get(`&as=copy${id ? `&id=${encodeURIComponent(id)}` : ""}`);
    return answer.ok ? { ok: true, data: { kind: "web", title: answer.title, path: answer.path, items: answer.items, ...(answer.edited ? { edited: answer.edited, editedMore: answer.editedMore ?? 0 } : {}), ...(answer.editedUnsure ? { editedUnsure: true } : {}) } } : { ok: false, reason: answer.reason ?? "error" };
  }
  /** What was typed, saved now (the page goes: `keepalive`, the workbench copies). */
  async function flush({ keepalive = false } = {}) {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (card && card.field.value.trim() && card.field.value !== card.saved) await save(card, keepalive);
    await saving;
  }

  return {
    heard,
    hello,
    /** The page shown, its notes read in the background. */
    start() {
      reading ??= read();
    },
    /** How many notes the page has (undefined until read). */
    count: () => (counted ? count() : undefined),
    /** The session's annotate: { refresh } -> { ok, count }. */
    async command({ refresh = false } = {}) {
      await (reading ??= read());
      if (refresh) await read();
      return { ok: true, count: count() };
    },
    /** The session's annotations: what the workbench asks by name. */
    // The note named by `note` (a command's own `id` is the reply's: a note's id there takes its place, and the reply is lost).
    action: (message = {}) => (Object.hasOwn(ACTIONS, message.action) ? ACTIONS[message.action](message.note ?? message.id, message) : { ok: false, reason: "action" }),
    /** The stream's notes <version>: read again where it is not the one held. */
    heardVersion(next) {
      if (next === version) return;
      if (writing()) behind = true;
      else void read();
    },
    flush,
    /** 批注 on or off (W5: the top bar's tool), its state answered. */
    pick: (on) => setPicking(on),
    /** Whether 批注 is on. */
    picking: () => picking,
    redraw: draw,
    /** The card open put away, its words kept (hi-inplace D31: words edited in place, a card the first press opened goes). */
    putCardAway() {
      if (card) void closeCard({ keep: true });
    },
    /** What 批注 took put away (words edited in place, or written). */
    unselect() {
      selection = null;
      draw();
    },
    /** The version of the file the page shows now (W3: its own write shown in place): the hints told at it. */
    reshown(next) {
      if (typeof next !== "string" || next === shown) return;
      shown = next;
      find(true);
    },
  };
}
