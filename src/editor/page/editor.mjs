import { documentKey, workspaceStoragePrefix } from "../../shared/workspace-address.mjs";
import { projectBase, projectOfPath, workspaceAddress } from "../../shared/workspace-address.mjs";
// First: what the browser keeps under the names before 2026-10-28 carried to the new ones (the
// editor's gallery-edit:… keys, src/shared/renamed-storage.mjs), before any module below reads them.
import "../../shared/renamed-storage.mjs";
// Then what has a long page's text blocks prepared before anything reaches one that waits (later.mjs): its guard on the
// window's events listens before any module below does.
import { ownerOf, prepareAll, prepareNear, startLater, waiting as waitingToPrepare } from "./later.mjs";
import { clickedEarly, pressedEarly } from "./early-start.mjs";
import { typedEarly } from "./early-keys.mjs";
import { keepView } from "../../shared/kept-view.mjs";
import { OUTER, can, captureLayout, editableAhead, firstByAttribute, firstHost, framedLater, isHost, largeMarkdown, limitText, markFrames, markKinds, matchesSource, newHost, newMention, ownHTML, plainText, prepareBlock, readCorners, splitBlock, textEnd, tidyEmptied, unitElement, unitsOnPage, withLeads } from "./core.mjs";
import { createBlocks } from "./blocks.mjs";
import { createBlockPicture } from "./block-picture.mjs";
import { createBlockInfo } from "./block-info.mjs";
import { hiddenByFold, reveal } from "./folded.mjs";
import { createFlags } from "./flags.mjs";
import { createFrame } from "./frame.mjs";
import { createHistory } from "./history.mjs";
import { innerHost, hosts as textHosts, caretRect, editable, hostOf, select, selectAt, caretAt, caretAtOffset, atEdge, endArrowRun, arrow, besideLine, chipsPress, chipsParagraph, followPress, outOfAtom, showCaret, followEnd, selectionContext, textNear } from "./caret.mjs";
import { closePanel, messageKind, noticeNode, panelItem, panelNode, relayTo, say, settle, showPanel } from "./notices.mjs";
import { failure, postAnswer } from "./post.mjs";
import { exportReport } from "./export-report.mjs";
import { createCommits, kindOf } from "./commit.mjs";
import { createConflicts, packageChanged, unfit, wasPutBack } from "./conflicts.mjs";
import { checkLeft, createAutosave, dropLost, keepLost, keepWith, lostKey, pendingKey, readLost, recover, reloadView, savedState, setReloader, takeView, viewNow } from "./autosave.mjs";
import { createPull, pullOn } from "./pull/apply.mjs";
import { watchKit } from "./kit.mjs";
import { SOLO, connectWorkbench, unrunPage } from "./session.mjs";
import { carryKeyOf, carryTyped, createFollow, placeAfter, roleGiven, takeCarried } from "./split-follow.mjs";
import { changeBetween } from "./text-view/line-edits.mjs";
import { OUTLINE_OPEN_KEY, onOutlineOpen, outlineOpen, setOutlineOpen } from "../../shared/preferences.mjs";
import { lookOfElement } from "../../shared/document-look.mjs";
import { receiptFor } from "../../shared/save-receipt.mjs";
import { belowTargets, convertBlock, convertGroup, groupParents, groupTargets, headingShifts, noTextToCarry, shiftHeadings, targetsOf, touchedBy, turnInto, turnParents, turnUnit, typeOf } from "./convert.mjs";
import { joinCode, rangeAt, rangeOffsets } from "./marks.mjs";
import { SURFACE_MARK, addStyle, copyAddress, element, layer, ownElement, textButton } from "./ui.mjs";
import { PROVISIONAL } from "../../shared/provisional.mjs";
import { isTypeCatch } from "../../shared/type-catch.mjs";
import { createClipboard } from "./clipboard/index.mjs";
import { createRichCopy } from "./clipboard/rich.mjs";
import { createDropIn } from "./drop-in/index.mjs";
import { createPageDrop } from "./page-drop/index.mjs";
import { serveFiles } from "./served.mjs";
import { followFiles, stampedUrl } from "./assets-live.mjs";
import { followPictures } from "./pictures-live.mjs";
import { createFormatting } from "./format-bar/index.mjs";
import { connectHints, hideHint, readOnlyReason, scheduleHint, trackPointer } from "./hints/index.mjs";
import { createInsert } from "./insert/index.mjs";
import { createAfter } from "./after/index.mjs";
import { connectLinks, dismissLink, drawPasted, followLink, leadsToPage, linkBoxNode, linkHolds, linkNodes, linkOf, linkPending, openLink, pageLinkOf } from "./links/index.mjs";
import { bookmarkItems, connectViews, linkTitle, offerViews } from "./links/views.mjs";
import { connectChipFills } from "./chip-fills.mjs";
import { connectFormula, dismissFormula, formulaBoxNode, loadKatex, openFormula } from "./formula/index.mjs";
import { settlePads } from "./pads.mjs";
import { followLongRuns, judgeLongRuns } from "./long-runs.mjs";
import { beforeDelete, codeArrow, codeClick, codePress, deletedBack, deletingBack, settleCodeEdge, takeEntry } from "./typing/code-edges.mjs";
import { breaksAfter, breaksBefore, takeBreak } from "./typing/chip-breaks.mjs";
import { createMarkdown } from "./markdown/index.mjs";
import { createResize } from "./resize/index.mjs";
import { connectPages, fieldOpen, keptByComponent, menuRow, modalOps, pageAt, pageIcon, pageObjects, pageOf, pageOfHost, pageOfType, pageOfUnit, panelOpen, setPageIcon, typedAsIs } from "./page-objects.mjs";
import { preloading } from "./type-grid.mjs";
import { createColumnGaps } from "./columns/index.mjs";
import { viewFrames } from "./table/binding.mjs";
import { createTableEditing } from "./table/index.mjs";
import { createAtMenu } from "./at-menu/index.mjs";
import { createSlashMenu } from "./slash-menu/index.mjs";
import { STRAY_SPLIT, createTyping } from "./typing/index.mjs";
import { createLeaving } from "./typing/leave.mjs";
import { createTextSelection } from "./text-select/index.mjs";
import { createSelectAll, topStep } from "./select-all/index.mjs";
import { revealText } from "./find/index.mjs";
import { folderLinkFollower, followFolderLinks, followWikiAtoms, paintFolderLinks } from "./folder-links.mjs";
import { showFolderPictures } from "./folder-pictures.mjs";
import { showFolderEmbeds } from "./folder-embeds.mjs";
import { folderAssetUrl, noteUpload, ownIcon, renameByTitle } from "./folder-doc.mjs";
import { createOutline } from "./outline/index.mjs";
import { createAnnotate } from "./annotate/index.mjs";
import { watchFocus } from "./focus.mjs";
import { createResting } from "./resting.mjs";
import { onceOpened, tellOpened } from "./ahead.mjs";
import { createChanges as createAgentChanges } from "./changes/index.mjs";
import { BLOCK_TYPES, HOSTS, PLAIN_TEXT, TYPE_INFO, accepts, blankSaysOf, boxOwner, texOnly, textFilters } from "../components/registry.mjs";
import { createPages } from "../components/pages.mjs";
import { openMediaPicker, warmPicker } from "./emoji-picker/index.mjs";
import { connectPicker, popupOpen } from "./emoji-picker/support.mjs";
import { createMenu, menuOpen } from "./menu.mjs";
import { DEFAULT_TAB_ICON, iconKind, iconUrl } from "../../shared/emoji/icon-value.mjs";
import { mediaUrl } from "../../shared/media.mjs";
import { decoded, fileLink, fullAddress, isFileLink } from "../../shared/page-address.mjs";
import { recordPlace, recordPlaceOf } from "../../shared/record-place.mjs";
import { databaseByKey, databaseList, fullKey, onFullChange, setFull, setFullRoom } from "./database-full.mjs";
import { goBackTo, onReaderMove, placeIn, unmoved } from "../../shared/reading-place.mjs";
import { leaveView } from "../../shared/kept-view.mjs";
import { copiedPage, heldList, holdPages, readPages } from "./links/pages.mjs";
import { hideBlocks } from "./offered.mjs";
import { setProfile } from "./profile.mjs";
import { setRefs, toldRefs } from "../../shared/document-refs.mjs";
import { said, setOutside } from "./outside.mjs";
import { storageOf } from "./storage.mjs";
import { startViewState } from "./view-state.mjs";
import { documentGate } from "./drafts.mjs";
import { createKeptRoom, openTextPages } from "./text-view/kept.mjs";
import { createTodoWrites } from "./todo-writes.mjs";
import { listenAsked } from "./cards-asked.mjs";
import { bindCheckRepair } from "./check-repair.mjs";
import { createFrontBar } from "./front-bar/index.mjs";
import { t } from "../../shared/i18n/index.mjs";
import { provide } from "./overlays.mjs";
import { unpackMap } from "../../shared/edit-map.mjs";

// In-place editing for the live preview (`npm run dev:local` only; never exported).
// Each editable block is its own contenteditable host, so a selection never spans blocks and
// every block maps to one source range (a list item's text; the lists it holds are blocks of their
// own, never part of its content). Plain typing and IME composition stay with the browser.
//
// This module starts the editor and routes the page's events to the editing tools, each in a
// folder of its own (docs/editor.md, "Where the editing tools live"):
//
//   typing/       Enter, Backspace/Delete at block edges, auto spacing, placeholders
//   insert/       new blocks: below a block (its menu), a click below the last block, a paragraph before or after
//   after/        the caret after a block of no text (a click right of it): Backspace deletes it, Enter or a key a paragraph after it
//   format-bar/   the bar over selected text and its keys (marks.mjs does the marks)
//   links/        the link box (Ctrl+K), following links; hints/: why something is read-only
//   formula/      the formula box: selected text made an inline formula (Ctrl+Shift+E)
//   slash-menu/   the "/" menu; at-menu/: the "@" menu; markdown/: Markdown shortcuts as the reader types
//   page-drop/    a page of the workbench's sidebar dragged into the text: a page block where it is let go (the "@" menu's)
//   clipboard/    copying, cutting and pasting blocks and text
//   resize/       dragging the edges of cards, tables and code blocks
//   columns/      the gaps between columns (分栏) and between a flowchart's nodes in a row: resizing the two beside one, a column added at its pin
//   table/        a table's rows and columns: their grips and menus, + to put one in, the bars that add them
//   select-all/   Ctrl+A: the block's text, then its container's blocks, one level a press, then the page
//   outline/      目录: the page's headings at its right (the room there is margin.mjs's)
//   annotate/     批注: started from the format bar, a block's button or Ctrl+Alt+M; cards in the margin, with no room markers in the gutter and the card by the words
//   changes/      the Agent's changes (设置 › 显示变更): what an Agent wrote since the reader last kept or reverted it, marked; the bar at the bottom
//   blocks.mjs    the block tools: handle/, block-menu/, selection/, drag/
//
// and the components' own editing (src/editor/components/<name>/page.mjs). Undo and redo are
// history.mjs; turning blocks into other types goes through convert.mjs (convertHost, convertUnit
// below). A report's page is always editing and saves by itself (autosave.mjs, commit.mjs).

// The page's map: the one of Gallery's, carrying the page's own nonce (ui.mjs ownElement: a document's element of that id,
// which the server's view renames besides, is never it: docs/render.md "The trusted page"). None: the editor does not start.
const mapElement = ownElement("script#doc-edit-map");
if (!mapElement) throw new Error("[gallery] the page holds no map of Gallery's own: the editor does not start");
const MAP = unpackMap(JSON.parse(mapElement.textContent)); // sent packed (shared/edit-map.mjs, docs/editor.md "The map sent packed")
mapElement.remove();
// What the page may make (its map's profile: a local folder's Markdown document's, profile.mjs), before any tool is made.
setProfile(MAP.profile ?? null, MAP.dialect ?? null);
// Whose writes someone else's are, as the page says them (outside.mjs: a local folder's 外部修改).
setOutside(MAP.outside === true);
// What its references may name (shared/document-refs.mjs: its map's `rule`, the server's of its place, "markdown" a Markdown document's;
// none, the old layout's), before any tool is made.
setRefs(toldRefs(MAP.rule ?? null));

const keys = { tab: "gallery-edit:tab" };
const units = new Map((MAP.units ?? []).map((unit) => [unit.id, unit]));
const boxes = new Map((MAP.boxes ?? []).map((box) => [box.id, box]));
const baselines = new Map();
let layout = null; // the page's units as the last commit left them (captureLayout, commit.mjs)
let blocks = null; // block handles, selection and deleting (blocks.mjs)
let resize = null; // resizing cards and tables (resize/)
let gaps = null; // the gaps between columns (columns/)
let tables = null; // a table's rows and columns (table/)
let formatting = null; // the bar over selected text (format-bar/)
let slash = null; // the "/" menu (slash-menu/)
let atMenu = null; // the "@" menu (at-menu/)
let pageDrop = null; // a page of the workbench's sidebar dropped into the document, a paragraph holding its page block (page-drop/)
let markdown = null; // Markdown shortcuts as the reader types (markdown/)
let selectAll = null; // Ctrl+A widening step by step (select-all/)
let outline = null; // the page's headings at its right (outline/), not on a page opened on its own (?solo)
let annotate = null; // 批注 (annotate/), on every page of a session
let agentChanges = null; // what an Agent changed, under review (changes/), on every page of a session
let editing = false;
let viewState = null; // what the reader keeps of reading this document in this browser (view-state.mjs)
let composing = false; // an input method is composing
let composedIn = null; // the text block the composition under way began in (compositionstart)
let composedText = ""; // what it held last (compositionupdate)
// A composition ends with compositionend, which a browser does not always send (Chrome, for a paste
// over the text being composed): an input, a press or a paste that is no part of one ends it too, so
// that saving and the format bar never wait on a composition that is over. So does a key the browser
// says is no part of one (its keydown or keyup not composing), whatever its key code: 229, a key an
// input method saw, comes outside a composition too (the first key of the next one; a key whose
// characters an input method put in at once). A key that ends it so ends it as compositionend would
// have (endComposition): what it put in is recorded, the page waits to save it, a code block draws it.
const compositionOver = (event) => {
  if (!composing || event.isComposing) return;
  composing = false;
  const host = composedIn;
  composedIn = null;
  if (event.type === "keydown" || event.type === "keyup") endComposition(editing && host?.isConnected ? host : null, composedText);
};
let pressing = false; // the main button is down on the page (a click or a drag under way)
let pressedText = null; // the text block a press of the main button came down in (onPointerDown), for the click that ends it
let commits = null; // the page's commits (commit.mjs)
let autosave = null; // when they go (autosave.mjs)
let conflicts = null; // what the file refused, for the reader to decide (conflicts.mjs)
let unsaveable = { blank: 0, unplaced: 0, strays: 0, adrift: 0 }; // blocks the page cannot save as they are
let notice = null; // { text, time }: what a commit just said, to say again if the page reloads by itself
// Whether a merge (or a manifest given up) was said a moment ago: 已保存 and 已重新连上 say less and do not say over it,
// a page that takes someone else's write in where it stands (pull/) having no load to say it again.
const mergeTold = () => Boolean(notice) && Date.now() - notice.time < 5000;

const storageScope = { prefix: workspaceStoragePrefix() };
const local = storageOf(() => localStorage, storageScope);
const session = storageOf(() => sessionStorage, storageScope);
// Room for the crash buffer when the origin's storage is full: the plain text pages' kept words of pages long closed go first
// (text-view/kept.mjs, told to their files; the recheck of MF-3, its second round's #5). The open text pages asked now and after.
const keptRoom = createKeptRoom({ storage: storageOf(() => localStorage), liveness: () => openTextPages() });
void keptRoom.refresh();

// This tab, kept over reloads (sessionStorage). Each tab keeps what waits to be saved (the crash
// buffer, autosave.mjs) under its own id, so two tabs of a report never overwrite each other's; the
// open tabs answer with their ids (a BroadcastChannel), so a page only sends what tabs that are gone
// left there.
const newTab = () => Math.random().toString(36).slice(2, 10);
let TAB = session.get(keys.tab) ?? newTab();
session.set(keys.tab, TAB);
const channel = (() => { try { return new BroadcastChannel(`gallery-edit:${documentKey(MAP.slug)}`); } catch { return null; } })();
// A split window's pane beside the file's source (split-live, ./split-follow.mjs; docs/workbench.md "Split view, the writer follows the
// focus"): while the source writes, the focus there, this page follows: it commits nothing of its own (autosave's `writes`), shows the
// file as each write leaves it (someone else's write, taken in as ever), and answers on its channel as one that follows (`follows`:
// open, its crash buffers its own, but no editor tab that holds the source read only: text-view/gate.mjs). Its first role the
// workbench's, on its iframe; then the session's split-role.
let following = roleGiven() === "follow";
let atRest = false; // kept out of sight by the workbench (./resting.mjs): it holds nothing unsent, and answers as one that follows
let goingAway = false; // the page is being shown anew (its reloader ran): it writes nothing more
let loadingAgain = false; // alone in its tab, asked to load again before it took its reloads over (start, handOff): the next page starts where it is as it goes
const hereSaid = (fresh = false) => ({ type: "here", tab: TAB, ...(fresh ? { fresh: true } : {}), ...(following || atRest ? { follows: true } : {}), ...(goingAway ? { going: true } : {}) });
channel?.addEventListener("message", (event) => {
  if (event.data?.type === "who") channel.postMessage(hereSaid());
});
// Said unasked as the page opens and as it goes (the split view's SV7), and as it starts or stops following: a source view of the file
// (text-view/gate.mjs listenEditorTabs) asks its gate again at once, rather than at its next round of 2 s.
try {
  channel?.postMessage(hereSaid(true));
  addEventListener("pagehide", () => { try { channel?.postMessage({ type: "gone", tab: TAB }); } catch {} });
} catch {}

// { open: the ids of the tabs open, twin: whether a page that stays has this one's id (a duplicated tab) }. In a workbench the page
// this one was loaded for (shown again) is still there, going (`going`), and has the id with every right: taken for a twin's until
// 0.5.5, this page went on under another id, and what its reader typed in that moment stayed in the crash buffer of the old one,
// which the next page sent over what they had typed since and listed as not put back.
function openTabs(wait = 150) {
  const open = new Set();
  let twin = false;
  if (!channel) return Promise.resolve({ open, twin });
  const listen = (event) => {
    if (event.data?.type !== "here") return;
    open.add(event.data.tab);
    if (event.data.tab === TAB && !event.data.going) twin = true;
  };
  channel.addEventListener("message", listen);
  channel.postMessage({ type: "who" });
  return new Promise((resolve) => setTimeout(() => {
    channel.removeEventListener("message", listen);
    resolve({ open, twin });
  }, wait));
}

const STYLE = `
  /* The page painted as one group (a stacking context: isolation does nothing else), under the editor's layers as it was: a drawing over it changing (a fill, a drop's line, the box of a box selection, the copy a drag moves: overlay-layer.mjs) repaints the root's few children, the page one of them, its paint kept whole, never again each of the positioned boxes of a page of formulas that stood in the root's own lists (KaTeX's struts and lists: some 10,000 for 750 formulas, two thirds of each frame of a box selection or a drag, the user's of 2026-12-07). From the start, before any layer is made. Not while a database stands over the whole page (the root's doc-database-full, the kit's full.js): its drawing is at the level named full, over all the editor draws in its layers (the handle, the 批注 buttons, the outline), which counts only in the root's group, not in the page's (the handle stood over its head, 2026-12-14); the page under it is still meanwhile, nothing drawn over it. */
  html[data-ge-editing]:not(.doc-database-full) main { isolation: isolate; }
  /* A frame shows only around what is being edited: the text with the caret, or the component
     whose text it is, drawn in the editor's layer (frame.mjs) with the corners given here, never
     as the element's own outline. Selected blocks get a fill instead (selection/). */
  /* Editable text has a text block's corners and, framed, a light fill under the pointer, unless its
     component declares others: --ge-text-radius, and --ge-text-tint (none: plain; a cell, a code
     block and its title, a disclosure's title, a media block's
     caption, a card's title and caption). */
  [data-ge-editing] [contenteditable="true"] { border-radius: var(--ge-text-radius, 3px); }
  [data-ge-editing] [contenteditable="true"]:focus { outline: none; }
  [data-ge-editing] [data-ge-round="box"] { border-radius: 8px; }
  [data-ge-editing] [data-ge-round="text"] { border-radius: 3px; } /* as a text block's */
  /* Text inside a component: the component carries the frame, the text lights up under the pointer. */
  [data-ge-editing] [data-ge-framed][contenteditable="true"]:is(:hover, :focus) { box-shadow: var(--ge-text-tint, inset 0 0 0 100vmax color-mix(in srgb, var(--doc-accent, #2678d8) 9%, transparent)); }
  /* An inline element of the report's own kept whole (data-ge-own) looks as the report draws it. */
  [data-ge-editing] [data-ge-atom]:not([data-ge-own]) { border-radius: 4px; }
  /* A chip of the text is one character to a selection (user-select: all): a drag that reaches it takes all of it. */
  [data-ge-editing] [data-ge-atom] { user-select: all; }
  /* An empty block under the caret says what it takes; out of the flow, so the caret stays at its start. */
  [data-ge-editing] [data-ge-placeholder]::before { content: attr(data-ge-placeholder); position: absolute; color: var(--doc-muted, #716e69); opacity: .7; white-space: nowrap; pointer-events: none; }
  [data-ge-editing] :is(h1, h2, h3, h4, h5, h6)[data-ge-placeholder]::before { opacity: .35; }
  /* 输入以筛选… while the handle's "+" menu is open (typing/ updatePlaceholder): the tertiary text on --ge-hover, as typed-field.mjs draws it: no outline round it (it reached over the lines beside it), its corners 6px round, 6px of room either side of the words (a box tight round them looked cramped, the user's of 2026-12-04): the block stands 6px in meanwhile, the caret with it, and the box starts at the block's edge, never past it (the user's of 2026-12-04), the words where the caret is. */
  [data-ge-editing] [data-ge-adding][data-ge-placeholder] { text-indent: 6px; }
  [data-ge-editing] [data-ge-adding][data-ge-placeholder]::before { color: var(--ge-tx3); opacity: 1; background: var(--ge-hover); border-radius: 6px; padding: 0 6px; margin-left: -6px; text-indent: 0; }
  /* An empty block one is typing in is a line high, yet Chrome lets the margin above it pass
     through it as through an empty box, and counts it again below it: a new paragraph made a
     quote's bar, a panel, a paragraph gap longer until it got a character. A trace of padding
     keeps the margin where it is (a minimum height does not). It weighs nothing: a text with
     padding of its own keeps it (a new code block's empty title lost its 8px below, standing 4px
     off its fold arrow until a character came). */
  :where([data-ge-editing]) :where([contenteditable="true"]:empty) { padding-bottom: .1px; }
`;

// ---------- state ----------

// What the editor says when the preview server cannot be reached.
const OFFLINE = t("连不上 Gallery 的服务（它还在运行吗？gallery open 会启动它）");

// Where saving stands: what the workbench session (session.mjs) reports and data-ge-save says.
const IDLE_STATE = { waiting: 0, syncing: false, offline: false, stopped: null, foreign: false, reloading: false, held: 0, drafts: 0, unstored: false };
// A change made in the last moment, not counted yet (checkChanges), waits too.
const view = () => {
  const state = autosave?.state ?? IDLE_STATE;
  return {
    editing, ...state, waiting: state.waiting + (checkPending ? 1 : 0) + (heldBack() ? 1 : 0), ...unsaveable,
  };
};

// The editor's state changed: data-ge-save, the workbench session, and a word when commits stop
// getting through or get through again. While editing, the preview's live reload leaves
// reloading to the page (autosave.mjs: once nothing waits).
let lastState = "saved";
let reconnecting = false; // back from offline, what it held on its way: said to be saved once it is
function refresh() {
  window.__galleryEditBusy = editing;
  const state = saveState(view());
  document.documentElement.setAttribute("data-ge-save", state);
  document.documentElement.toggleAttribute("data-ge-drafts", view().drafts > 0); // blocks not finished, not written (tests read it)
  document.documentElement.toggleAttribute("data-ge-behind", Boolean(view().foreign)); // someone else's write not shown yet (tests read it)
  if (autosave) {
    if (state === "offline" && lastState !== "offline") say(t("{0}：修改暂存在浏览器里，连上后自动保存。", OFFLINE), "error");
    else if (state === "saved" && reconnecting && !mergeTold()) say(t("已重新连上，修改已保存。"));
    reconnecting = state !== "held" && state !== "saved" && (reconnecting || state === "offline");
    lastState = state;
  }
  workbench?.update();
  showTabIcon();
}

// The browser tab shows the page's icon (the server's link in the head, render/emoji.mjs), changed
// with it: a new icon, one taken away, an undo. A page with none shows the default document icon
// (DEFAULT_TAB_ICON: a tab whose link is taken away keeps the image it showed), its link the
// preview's own (data-doc-dev: an export of the view leaves it out, as the file has no icon).
let tabIcon;
function showTabIcon() {
  const value = pageIcon();
  if (value === tabIcon) return;
  tabIcon = value;
  let link = document.head.querySelector("link[data-doc-tab-icon]");
  if (!link) {
    link = element("link", { rel: "icon", "data-doc-tab-icon": "" });
    document.head.append(link);
  }
  link.toggleAttribute("data-doc-dev", !value);
  const href = value ? iconUrl(value, MAP.slug, { tab: true }) : DEFAULT_TAB_ICON;
  if (link.getAttribute("href") !== href) link.setAttribute("href", href);
}

// Where saving stands, in one word (on the page's root as data-ge-save, for styles and tests). A block
// holding structure its words cannot (`strays`, checkChanges) is held as a refusal is: the file keeps
// what it had, the page shows more.
const saveState = ({ waiting, syncing, offline, stopped, reloading, held, strays = 0 }) => stopped ? "stopped" : reloading ? "reloading" : offline ? "offline"
  : syncing ? "syncing" : waiting > 0 ? "waiting" : held > 0 || strays > 0 ? "held" : "saved";

// ---------- undo, the components, typing ----------

// What a block's drawing holds back unwritten (a database's: database/page.mjs), which the page counts as
// unsaved (`view`'s waiting), keeps from being shown again (autosave's holding) and has written first
// (flushHeld) before undo and redo, before it closes (prepare-close) and as it is hidden (pagehide).
const heldBack = () => pageObjects().some((page) => page.holding?.());
const flushHeld = () => { for (const page of pageObjects()) page.flush?.(); };

const history = createHistory({
  changed: markChanged, beforeUndo: () => { closeTyped(); flushHeld(); }, blocks: () => blocks, show: showLanded, tidy: () => [...pageObjects().flatMap((page) => page.tidy ?? []), tidyEmptied],
  afterText: (element) => pageOf(element)?.afterText?.(element), // what follows a text step undone or redone
  refuse: (why) => say(why === "pulled" ? said(t("Agent 拿走或改动了这一步改过的块：没有撤销，可以直接改。"), t("外部修改拿走或改动了这一步改过的块：没有撤销，可以直接改。")) : said(t("这里合并进了 Agent 同时写的字，撤销会把它们一起撤掉：没有撤销，可以直接改。"), t("这里合并进了外部同时写的字，撤销会把它们一起撤掉：没有撤销，可以直接改。")), "error"),
  mergedOff: (hosts) => commits?.unseen(hosts), // what undo took off the page with someone else's words in it: the file asks first
  // A change about to be recorded in a box the file has not got yet (a record's body before its first word): the
  // page object whose box it is makes it the file's first, its own step (database/page.mjs).
  realize: (node) => { if (node?.closest?.(`[${PROVISIONAL}]`)) for (const page of pageObjects()) page.realize?.(node); },
});
const { lastKnown, recordText, recordStep, sourceStep, closeTyping, struct, finish: finishStep, lookStep, sideStep, undo: undoNow, redo: redoNow } = history;
// A local folder's Markdown page's front matter's property table (front-bar/): its changes steps of this undo, what the
// review marks on it (changes/). A change of it on its way (stage P2f): undo and redo wait for it, so that the step they
// take is the one its answer records, not the one before it.
let frontBar = null;
const undo = () => (frontBar?.busy ? frontBar.settled().then(() => undoNow()) : undoNow());
const redo = () => (frontBar?.busy ? frontBar.settled().then(() => redoNow()) : redoNow());

// Where undo or redo landed shown: the Sheet panels out of sight around it, from the outside in (a
// click on a panel's tab switches to it), and the detail card it is in.
function showLanded(node) {
  const panels = [];
  for (let at = node?.nodeType === 1 ? node : node?.parentElement; at; at = at.parentElement) if (at.hidden) panels.unshift(at);
  panels.forEach((panel) => boxOwner(panel)?.click());
  modalOps().show(node);
}

// The caret after a block of no text, where a click right of one puts it (insert/ clickBlank).
const after = createAfter({ struct, blocks: () => blocks, keepText: (node) => blocks.keepText(node), removeBlocks: (units) => blocks.remove(units), say, undo: () => undo(), redo: () => redo() });
const insert = createInsert({ struct, blocks: () => blocks, after });
const { newParagraph } = insert;

// What a component does on the page beyond what every block does is its own page module
// (src/editor/components/<name>/page.mjs, listed in components/pages.mjs); the editor calls it where
// that happens (Enter, Backspace, Tab, typing, a press, undo) and gives them all one `ctx`.

// The icon picker's images go into the report's folder (editor/media-store.mjs), where the server serves them,
// each by the stamp the page heard last of it (assets-live.mjs: a file written again is a new address).
// (A local folder's Markdown page: its pictures where the file names them, through the folder's media route, a picture
// icon from Gallery's data folder: folder-doc.mjs.)
const MARKDOWN = MAP.profile === "markdown";
const assetUrl = MARKDOWN ? (file) => folderAssetUrl(MAP.slug, file) : (file) => stampedUrl(mediaUrl("asset", MAP.slug, file), file);
serveFiles(assetUrl); // a table cell's pictures (单元格里的图片) show where the server serves them
connectPicker({ slug: MAP.slug, token: MAP.token, notify: say });
// A file of the folder written again while the page is open (an Agent's picture copied over one of the same name): shown where it
// stands, and wherever what the page held before the write comes back (an undo, a pull's units, a block brought back: assets-live.mjs).
followFiles({ slug: MAP.slug });
// Its local pictures, asked about: one that was not there as the page asked for it, one of a folder no news comes of (pictures-live.mjs).
const pictures = followPictures({ slug: MAP.slug });
// A block of the page checking a to-do of a document (context.workspace.setTodo: ./todo-writes.mjs): written
// by the workspace's service, this one's too as any write it did not make, which the page merges; no step of
// its undo (only a custom page keeps one: board/).
createTodoWrites({ token: MAP.token }).listen();
// What the page's blocks asked of the cards, said to its folder for its export (./cards-asked.mjs: the query itself keeps nothing).
if (MAP.token) listenAsked({ slug: MAP.slug, token: MAP.token });
// Whether a block tool may act: the page edits, no reload is on its way and no field of a component is being edited.
const active = () => editing && !autosave?.state.reloading && !fieldOpen();
// A picture or file sent to the report's folder (kind: "image", "file" or "embed"): the server's answer.
async function uploadTo(kind, body) {
  const answer = await post("/__gallery/edit/upload", { slug: MAP.slug, kind, ...body });
  if (!answer.ok) throw new Error(failure(answer, t("上传失败")));
  return MARKDOWN ? noteUpload(answer) : answer; // a Markdown page's: an embed of Obsidian's remembered (folder-doc.mjs)
}
// A web page as the server reads it (parts: "all" for a bookmark, "icon" or "title" for a link's
// views: links/views.mjs), its images kept in the report's folder.
async function readPage(url, parts = "all") {
  const answer = await post("/__gallery/edit/unfurl", { slug: MAP.slug, url, parts });
  if (!answer.ok) throw new Error(failure(answer, t("打不开这个网页")));
  return answer;
}
// The one `ctx` of the components' page modules, each taking what it uses of it (docs/editor.md,
// "Component definitions"); createPages adds `pages`, what they have of each other. What is made
// only in boot() (the block tools, the format bar, the "/" menu) is asked for when it is used.
connectPages(createPages({
  // the page's file and undo: the edit map, the baselines, the last recorded content of each block, an undo step of each kind
  map: MAP, baselines, lastKnown, recordText, closeTyping, struct, finishStep, look: lookStep, sourceStep, sideStep,
  // a local folder's Markdown page's icon kept beside its file, never in it (folder-doc.mjs ownIcon: meta.json); none elsewhere
  ownIcon: MARKDOWN ? ownIcon({ slug: MAP.slug, token: MAP.token, say }) : null,
  // a box made on the page that the file holds once a block goes in (a record's body: commit.mjs madeBox)
  madeBox: (node, kind, key) => commits?.madeBox(node, kind, key) ?? null,
  // the editor's state, and what it does for a component
  say, isEditing: () => editing, isComposing: () => composing, active, closeTools, refreshState: () => refresh(),
  hideFormatBar: () => formatting.hide(),
  // the words selected across blocks (text-select/, made after the page objects: read when a key is pressed), or null
  crossTexts: () => crossText.texts(),
  // text blocks and their types
  limitText, caretAtOffset, selectionContext, typeOf, targetsOf, convertHost, newParagraph,
  // the block tools, and a table's tools (table/); a key that is the "/" or "@" menu's, standing on text a component takes keys of (their key())
  blocks: () => blocks, tables: () => tables,
  typedKey,
  // the report's folder: pictures, files, embedded files and a bookmark's images go there (editor/media-store.mjs)
  assetUrl, upload: uploadTo,
  // 复制链接 of a database's record (its menu: the kit's database/app.js, doc-database-link)
  copyRecordLink: (host, record) => copyRecordLink(host, record),
  // what a box holds made anew, as a paste of it here makes it (a database's record template copied into a record's body: clipboard/)
  copiesOf: (box) => clipboard.copiesOf(box),
  // 复制图片: an image's picture on the system clipboard as a PNG, with the clipboard's own data (clipboard/picture.mjs)
  copyPicture: (unit) => clipboard.copyPicture(unit),
  fileUrl: (path) => stampedUrl(mediaUrl("file", MAP.slug, path), path),
  embedUrl: (path) => stampedUrl(mediaUrl("embed", MAP.slug, path), path),
  async importEmoji(library) {
    const answer = await post("/__gallery/edit/upload", { slug: MAP.slug, library });
    if (!answer.ok) throw new Error(failure(answer, t("无法使用这个自定义表情")));
    return answer.path;
  },
  // the web, through the server: a bookmark's page, whether a page lets frames show it
  unfurl: (url) => readPage(url),
  frameable: (url) => post("/__gallery/edit/frameable", { slug: MAP.slug, url }),
  // tools of the page's: the icon picker, a link's 显示为 › rows (links/views.mjs), KaTeX
  openMediaPicker, warmPicker, showAs: (figure, link) => bookmarkItems(figure, link), loadKatex,
})); // what the engines ask of a component (page-objects.mjs)

const typing = createTyping({
  struct, say, keepText: (node) => blocks.keepText(node), paragraphBefore: insert.paragraphBefore, removeBlocks: (units) => blocks.remove(units), selectBlock: (unit) => blocks.select(unit),
  adding: () => slash?.adding ?? null,
  leave: createLeaving({ struct, touchedBy, convertHost, typeOf, targetsOf }),
  showHidden: (node) => blocks?.folds.showAround(node), // a folded heading's section opened before a join takes in its words (fold/)
  look: lookStep, // a block's alignment and indent taken off by Backspace (align.mjs)
  afterAbove: (host) => after.back(host), // Backspace right after a block of no text: the caret after it (after/)
});
// Selecting text across blocks: its listeners go before the editor's own keys and clipboard.
const crossText = createTextSelection({
  isEditing: () => editing, struct, say, keepText: (node) => blocks.keepText(node), selectUnits: (list) => blocks.select(list), markUnits: (list) => blocks.mark(list), split: (host) => typing.split(host),
  copy: (data, range, pieces, cut) => clipboard.copyAcross(data, range, pieces, cut), // its blocks, each of its type (clipboard/)
  claims: (from, to) => tables?.claims(from, to) ?? false, // a drag between cells of a table selects them (table/)
  selectAll: (event, touched) => selectAll?.across(event, touched) ?? false, // Ctrl+A: the first container holding its blocks (select-all/)
  // The format bar: shown for it, its keys and buttons formatting it (format-bar/).
  keeps: (node) => formatting?.holds(node) ?? false, formatKey: (event) => formatting?.key(event) ?? false, changed: () => formatting?.schedule(),
});
// A key that is the "/" or "@" menu's, standing on what is typed: it comes before anything of the text's.
function typedKey(event) {
  return slash.key(event) || atMenu.key(event);
}

// What stands on what is being typed goes, the text staying: the "/" menu and the "@" menu, which
// hold commits back while they stand.
function closeTyped() {
  slash?.close();
  atMenu?.close();
}

// The box of a formula in the text closes, and what stands open over the page as a component's editor
// (`panel`), what is in them kept: commits wait while one stands.
function keepPanels() {
  if (formulaBoxNode()) dismissFormula();
  panelOpen()?.dismiss();
}

// What a press that edits something closes first: what opens over the page.
function closeTools() {
  formatting.hide();
  closeTyped();
  blocks.closeMenu();
  if (linkBoxNode()) dismissLink();
  keepPanels();
}
const clipboard = createClipboard({
  editing: () => editing, blocks: () => blocks, struct, recordText, say,
  loadKatex,
  // A link shown with its icon pasted: its icon kept where it is a file of this report's folder
  // (served from it, or a copy of this report's own blocks), else a globe; a page block as it is, its
  // address good in any document, but for one to a block of the page it was copied from, and shown
  // as its document is now.
  mention(parts, same, from) {
    // A local folder's document (3e): one copied from another document is the page "@" lists here (5a-N: links/pages.mjs
    // copiedPage, the list held before the paste, mentionsReady), its path from this document and its Native ID; a block of the
    // page it was copied from so too (a chip to that page's block). Not found there: a block of that page has no path here that
    // a page knows (that page's id is the computer's, never written into a file), so it is pasted as its words; one to a
    // document keeps its path and target (a path from the other document's folder where copied across folders: the target finds it again).
    const folder = MAP.rule === "relative";
    const page = folder && !same ? copiedPage(heldList(), parts.href, parts.target ?? null, from, MAP.slug) : null;
    if (folder && !page && parts.href.startsWith("#") && !same) return null;
    const href = page ? fileLink(page, MAP.slug) : parts.href;
    const chip = newMention(document, { href: !folder && href.startsWith("#") && !same && from ? `../${from}/doc.html${href}` : href, title: isFileLink(href) || (folder && !/^https?:/i.test(href)) ? parts.title : linkTitle(parts.title, href), icon: (parts.slug ? parts.slug === MAP.slug : same) ? parts.icon : null, drawn: parts.drawn, target: folder ? (page ? page.target ?? null : parts.target ?? null) : null }, assetUrl);
    drawPasted(chip);
    return chip;
  },
  // A local folder's document: "@"'s list held before blocks copied from another document are pasted (their page blocks are
  // written by it: mention above), read again where it holds not the document they came from.
  mentionsReady: async (from) => {
    if (MAP.rule === "relative" && from && from !== MAP.slug && !heldList().pages.some(({ slug }) => slug === from)) await readPages(thisPage());
  },
  linkPasted: (link, page) => offerViews(link, { pasted: true, page }),
  pageLink: pageLinkOf,
  titleBold: () => formatting?.armed ?? false, // a node's empty title: what is pasted there bold, as typed
  spaced: (host) => typing.spaces.after(host, "paste"), // a space what is pasted strands goes in its step (typing/spaces.mjs)
  showCaret,
  pictures: () => tables?.pictures ?? null, // a table cell's (table/pictures.mjs)
  // Another document's media blocks pasted: their files sent to this document's folder, and shown where the server serves them.
  upload: (kind, body) => uploadTo(kind, body),
  served: (route, path) => (route === "asset" ? assetUrl(path) : stampedUrl(mediaUrl(route, MAP.slug, path), path)),
});

// ---------- editing ----------

// The text blocks of `list` ({ entry, element }: the map's block and its element, in the map's order) prepared for editing, in two passes: every one made
// editable (or not, its words changed by a script: locked) as the page stands, then every one rebuilt from the file (core.mjs
// editableAhead: a contenteditable set after blocks were rebuilt lays the page out again). `closed`: the code blocks besides
// (enter(): all of them, in the map's order with the rest, as the page opens). The blocks rebuilt look as the page drew them:
// the kit's components hear it quietly (DocKit.quietly: its tables lay themselves out again once the page is idle, not in the
// frame editing starts in, which the outline's first drawing and a workbench's ready wait for). Returns { hosts, locked }: the
// text blocks made editable, and those locked.
function prepareTexts(list, closed = false) {
  const ready = new Set();
  const locked = [];
  for (const { entry: block, element: node } of list) {
    if (HOSTS[block.kind]?.tex) node.setAttribute("contenteditable", "true"); // a display formula (components/math/)
    else if (!matchesSource(node, block.inner)) {
      node.setAttribute("data-ge-lock", "script");
      locked.push(node);
      continue;
    } else editableAhead(node, block);
    ready.add(block);
  }
  const nodes = new Map(list.map(({ entry, element }) => [entry, element]));
  const hosts = [];
  const quietly = globalThis.DocKit?.quietly ?? ((rebuild) => rebuild());
  quietly(() => {
    let unitOf = null; // the page's units by id, the first of each as a search finds it: made for the first closed block (core.mjs unitsOnPage)
    for (const block of closed ? MAP.blocks : list.map(({ entry }) => entry)) {
      if (HOSTS[block.kind]?.closed) {
        unitOf ??= unitsOnPage(document);
        const baseline = pageOfHost(block.kind).prepare(block, unitOf(block.unit));
        if (baseline !== undefined) baselines.set(block.id, baseline);
        continue;
      }
      if (!ready.has(block)) continue;
      const node = nodes.get(block);
      if (HOSTS[block.kind]?.tex) { // a display formula: the kit's drawing as its chip (components/math/)
        baselines.set(block.id, pageOfHost(block.kind).prepare(block, node));
        lastKnown.set(node, ownHTML(node));
        hosts.push(node);
        continue;
      }
      baselines.set(block.id, prepareBlock(node, block));
      const host = node.hasAttribute("data-ge-block") ? node : node.firstElementChild; // a Sheet tab's name span
      lastKnown.set(host, ownHTML(host));
      hosts.push(host);
    }
  });
  return { hosts, locked };
}

// A long page prepares its text blocks near the window as it starts and the rest while it is idle (later.mjs, docs/editor.md
// "Preparing later"): from LATER_FROM text blocks on, those within LATER_BAND windows above and below the window's (and the
// title, and a Sheet tab's name, which moves its block's mark: always at once). A page's storage may say otherwise for the
// tests ("gallery-edit:prepare": "late", every block that may wait waits, whatever the page's length; "guards", so too and
// none is prepared while the page is idle, only by what reaches it, later.mjs; "now", none waits).
const LATER_FROM = 1000;
const LATER_BAND = 1.5;
const LATER_PAST = 400;
const prepareMode = () => {
  try {
    return localStorage.getItem("gallery-edit:prepare");
  } catch {
    return null;
  }
};
const preparedFirst = (block) => block.kind === "title" || Boolean(HOSTS[block.kind]?.wrapped);

// The text blocks of `items` (in the page's order) enter() prepares at once: all of them on a short page; on a long one those
// near the window (their box within LATER_BAND windows of it, a hidden one beside one that is), and those always prepared
// first. The page's layout is clean as it reads it (readCorners has just read it).
function preparedNow(items) {
  const mode = prepareMode();
  const late = mode === "late" || mode === "guards";
  if (mode === "now" || (!late && items.length < LATER_FROM)) return items;
  const height = innerHeight;
  const top = late ? Infinity : -LATER_BAND * height;
  const bottom = late ? -Infinity : (1 + LATER_BAND) * height;
  let near = false; // whether the last block with a box was near the window
  let past = 0; // how many blocks with a box in a row stood below it: past LATER_PAST, the rest of the page is taken for below too
  const taken = items.map(({ entry: block, element: node }) => {
    if (preparedFirst(block)) return true;
    if (past > LATER_PAST) return false;
    const box = node.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) return near; // hidden (a folded section, a closed card): as the block before it
    near = box.bottom >= top && box.top <= bottom;
    past = box.top > bottom ? past + 1 : 0;
    return near;
  });
  // The rest of a unit some blocks inside which are taken (a table's cells), with them (the kit lays a table out again for
  // each time its cells are rebuilt: later.mjs startLater). A unit's blocks stand together in the page's order.
  for (let index = 0; index < items.length; index++) {
    if (!taken[index] || (index > 0 && taken[index - 1] && index + 1 < items.length && taken[index + 1])) continue;
    const unit = ownerOf(items[index].element);
    if (!unit) continue;
    for (let at = index - 1; at >= 0 && !taken[at] && unit.contains(items[at].element); at--) taken[at] = true;
    for (let at = index + 1; at < items.length && unit.contains(items[at].element); at++) taken[at] = true;
  }
  return items.filter((_, index) => taken[index]);
}

// The page edits from the start: its blocks prepared (a long page's near the window, the rest while it is idle: prepareLater),
// the layout and the commits set up.
function enter() {
  if (editing) return;
  // The corners of what may be framed, read while the page is as the kit laid it out (core.mjs readCorners).
  const corners = readCorners(document);
  // The text blocks found in one scan; a query for each block repeatedly walks a long page.
  const marked = firstByAttribute(document, "data-ge-block");
  const items = [];
  for (const block of MAP.blocks) {
    if (HOSTS[block.kind]?.closed) continue;
    const node = marked.get(String(block.id));
    if (node) items.push({ entry: block, element: node });
  }
  const now = preparedNow(items);
  const first = new Set(now);
  const waits = now.length === items.length ? [] : items.filter((item) => !first.has(item));
  const { hosts } = prepareTexts(now, true);
  layout = captureLayout(document, MAP);
  const waiting = new Set(waits.map(({ element }) => element));
  markFrames(document, layout, hosts, corners, waiting);
  // A text block holding a long run (a path, a URL) breaks anywhere, judged now and as its text changes (long-runs.mjs).
  followLongRuns(document.querySelector("main") ?? document.body);
  commits = createCommits({ root: document, map: MAP, baselines, units, boxes, getLayout: () => layout, setLayout: (next) => (layout = next), arrived: (element) => viewState?.arrived(element) });
  // Commits wait while an input method composes, a formula is being edited (formula/), the "/" menu
  // or the "@" menu stands on what is typed for it (half of it is no text of the file's) or a gap
  // between a flowchart's nodes is dragged (columns/: the row is shown at the weights being dragged,
  // written on its nodes, until letting go makes them one undo step or Esc puts them back); the page
  // is not shown again (someone else's write) while the pointer is down, a 批注 is being written
  // (annotate/) or 仍然调整 has just written over someone else's change, its undo the reader's to take
  // (keepsOverwrite), unless the page asked to be shown again itself.
  autosave = createAutosave({
    map: MAP, commits, blocked: () => composing || formulaBoxNode() !== null || panelOpen() !== null || linkPending() || Boolean(gaps?.dragging || slash?.host || atMenu?.host), writes: () => !following, changedAt: () => lastChange, holding: (asked) => pressing || Boolean(annotate?.writing()) || keepsOverwrite(asked) || heldBack(), refresh, applied: committed, failed: refused, storage: local, tab: () => TAB,
    before: () => annotate?.sync() ?? null, // where the words of 批注 went with the edit, told before it is written (annotate/)
    // "lost": a card's words the reader wrote after it could not be listed, the card left standing (autosave giveUp,
    // decideAll, keepUnshown: 用文件里的, 接受外部的, 接受删除, 撤销这一块, 撤销这处改动 alike). Said a moment later, over the card's own 没能完成 (conflicts.mjs), which would say nothing of why.
    warn: (kind) => kind === "lost"
      ? setTimeout(() => say(t("浏览器存储写不进去（空间满了，或被禁用），卡片之后写的字没地方另存：卡片先留着，复制你的版本保存好再选。"), "error"), 0)
      : say(t("浏览器存储写不进去（空间满了，或被禁用）：没保存的修改只在这个页面上，先不要关掉它。"), "error"),
    makeRoom: (key, value) => {
      const was = local.get(key);
      return keptRoom.make(() => local.set(key, value), was === null ? storageScope.prefix.length + key.length + value.length : value.length - was.length);
    },
    notice: () => notice && Date.now() - notice.time < 10000 ? notice.text : null,
    session,
    reverted: (entries) => {
      conflicts.add(entries.map((entry) => ({ ...entry, key: `r:${entry.key}`, revert: entry.key, kind: entry.written ? "reverted-source" : entry.unit === undefined ? "reverted" : "reverted-unit" })));
      say(said(t("Agent 的写入把你之前保存的 {0} 处修改改回去了：在左下方选择保留哪一边。", entries.length), t("外部修改把你之前保存的 {0} 处修改改回去了：在左下方选择保留哪一边。", entries.length)), "error");
    },
    lapsed: (keys) => keys.forEach((key) => conflicts.remove(`r:${key}`)), // a block's card a later write settled (its own blocks where it stood)
    listed: () => showLost(), // a block the page before this one made, which someone else's write took out
    // Someone else's write shown where the page stands (pull/): the words of the blocks it changed put in, their
    // undo steps undoing three ways, the Agent's changes read again; off (pullOn), every write shows by a swap.
    pull: pullOn() ? createPull({
      commits: () => commits,
      merged: (host) => history.merged(host),
      holding: () => viewState?.hold() ?? (() => {}), // a visual block's code shown, on the block put in its place
      rebased: (moved) => {
        history.pulled(moved); // undo steps recorded before go by the units as the pull left them
        blocks?.folds.pulled(); // what is folded stays so, what the write put under a folded heading hidden with it (fold/)
        // Blocks selected (Esc) that the write took out: no longer selected (the others stay).
        if (blocks?.picked.some((node) => !node.isConnected)) blocks.select(blocks.picked.filter((node) => node.isConnected), { quiet: true });
      },
      after: () => {
        pictures?.ask(); // (one that does not show, though the write left its block alone)
        agentChanges?.pulled();
        typing.untitled();
        refresh();
      },
    }) : null,
  });
  conflicts = createConflicts({ act: decide, actMany: decideMany, nodeOf: conflictNode, restorable, copyBlock: (node) => clipboard.copyBlocks([node]), say, heldWith: (collected) => commits?.heldSplits(collected) ?? [], ownerOf: (node) => commits?.partOwner(node) ?? null });
  editing = true;
  document.documentElement.setAttribute("data-ge-editing", "");
  typing.untitled(); // an empty title says 未命名文档 from the start
  blocks?.folds.start(); // what was folded, folded again in this task: no frame shows it open (fold/)
  refresh();
  for (const page of pageObjects()) page.entered?.();
  if (waits.length > 0) prepareLater(waits);
}

// The text blocks enter() left (`waits`, { entry, element } in the page's order) prepared while the page is idle, a batch at a
// time, or at once where something may reach them (later.mjs): each batch as enter() prepares hers (prepareTexts), framed as
// markFrames would have (core.mjs framedLater) and judged for long runs (long-runs.mjs: its observer would mark them a moment
// later, which the commits would take for a change), unseen by the commits (what they would collect is what they collected:
// a block prepared as the file has it is no change).
provide("later", () => ({ left: waitingToPrepare() })); // how many wait (the tests and the probes wait for none)
function prepareLater(waits) {
  const opened = new Set(layout.elements.values()); // the page's units as it opened
  startLater(waits.map(({ element }) => element), (indices) => {
    commits.unobserved(() => {
      const { hosts, locked } = prepareTexts(indices.map((index) => waits[index]));
      framedLater(hosts, locked, opened);
      hosts.forEach(judgeLongRuns);
    });
  }, { idle: prepareMode() !== "guards" });
  // The tests' (a page told how to prepare, prepareMode): their caret put in a block by a script, not by a press, has the
  // blocks around it prepared first as a press would have (tests/browser/harness.mjs caret).
  if (prepareMode()) globalThis.__galleryPrepareNear = (node) => prepareNear(node);
}

// What the page says when what a component wrote went by a manifest that changed: given up, the page shown again.
const outdatedNotice = () => t("自定义块刚刚变了，这次改动没有保存，页面已按新的块重新显示。");

// What 仍然调整 wrote over someone else's change of what a component writes, by page unit: the step that
// gives theirs back (installed/ overwrite), and when its write went in, all of it (commit.mjs `forced`).
// Refused again (someone wrote it again since the reader was shown it), the step stands for nothing and
// goes; gone in, no undo goes below it (history fold), and the page is not shown again for someone else's
// write before the reader's next change (that undo among them) or KEEP_OVERWRITE: shown again, the page has
// no undo steps, and theirs would be gone from it. A showing the page asks for itself (保留 Agent 的, a
// package changed) is not held: `asked`.
const overwrites = new Map(); // unit -> { step, landed }
let groups = 0; // the groups of cards refused together (committed)
const KEEP_OVERWRITE = 30000;
const keepsOverwrite = (asked) => !asked && [...overwrites.values()].some(({ landed }) => landed > lastChange && Date.now() - landed < KEEP_OVERWRITE);

// A commit was taken in (commit.mjs): a block merged with someone else's words shows the merge;
// what the file refused is flagged and held back, the rest goes on.
function committed({ conflicts: held, merged, outdated, forced = [], rekeyed = [], asked = false }, receipt) {
  if (asked) countSoon(); // a text block nothing sends, asked of the file: saved now, or framed and said
  agentChanges?.committed(receipt);
  for (const host of merged) history.merged(host);
  history.rekeyed(rekeyed); // the keys of tables the file gave otherwise, in the steps that recorded them
  for (const unit of forced) {
    const written = overwrites.get(unit);
    if (!written || written.landed > 0) continue;
    history.fold(written.step);
    written.landed = Date.now();
  }
  for (const entry of held) {
    const written = entry.kind === "unit" && entry.again && entry.change?.source ? overwrites.get(entry.unit) : null; // that write, refused again
    if (!written || written.landed > 0) continue;
    history.drop(written.step);
    overwrites.delete(entry.unit);
  }
  if (outdated) autosave.reloadSoon(); // what a component wrote by a manifest that changed: the page goes by the new one, shown again
  // What a local folder's Markdown could not say (or a Gallery HTML file take in place), refused by one answer, is one change of the reader's (a Backspace that
  // took a task out of its list: the item turned into text, moved out, the items after it a list of their own): its
  // cards a group (`group`), which 撤销这处改动 settles together (decide).
  const refusedTogether = held.filter((entry) => entry.reason === "markdown" || entry.reason === "html");
  if (refusedTogether.length > 1) {
    groups += 1;
    for (const entry of refusedTogether) entry.group = groups;
  }
  if (held.length > 0) {
    conflicts.add(held);
    const conflicted = held.filter((entry) => !unfit(entry) && !packageChanged(entry)).length;
    const packaged = held.filter(packageChanged).length;
    say(conflicted > 0 ? t("{0} 处修改和文件的最新版本冲突，没有保存：在左下方选择怎么处理。", conflicted) : packaged > 0 ? t("自定义块刚刚变了，{0} 处修改没有保存：在左下方选择怎么处理。", packaged) : t("{0} 处内容文档存不下，没有保存：在左下方选择怎么处理。", held.length), "error", undefined, {
      // Where the reader has left for another document meanwhile (the answer of the last commit, as the page goes), "at the lower left"
      // is nowhere: the workbench says which document it was and, where there are words to list (`mine`: recover, showLost), that they are kept.
      unsaved: { count: held.length, clash: conflicted > 0, words: held.some((entry) => Boolean(entry.mine)) },
    });
  }
  // (A block the file read the reader's own words of otherwise, `own`: no one's change but theirs, and nothing said of it: a vault's
  // #tag of words typed, `#新标签` the pill.)
  else if (outdated || receipt.texts?.some((entry) => entry.status === "merged" && !entry.own)) {
    const count = receipt.texts.filter((entry) => entry.status === "merged" && !entry.own).length;
    notice = { text: outdated ? outdatedNotice() : said(t("已自动合并 {0} 段 Agent 同时做的修改。", count), t("已自动合并 {0} 段外部同时做的修改。", count)), time: Date.now() };
    say(notice.text, "note", 5000);
  }
  // What the server says besides (service.mjs retitle, reicon: "标题已更新", what did not follow it),
  // each note in the UI's language, as one sentence.
  else if (receipt.notes?.length) say(receipt.notes.length === 1 ? t(receipt.notes[0]) : t("{0}。", receipt.notes.map((note) => t(note)).join(t("；"))), "note", receipt.notes.length > 1 ? 6000 : undefined);
}

// ---------- conflicts ----------

// The block a conflict is about, on the page.
function conflictNode(entry) {
  if (entry.kind === "property") return entry.node?.() ?? null; // the property table's bar as it stands now (front-bar/)
  if (entry.kind === "text") return document.querySelector(`[data-ge-block="${entry.block}"]`);
  if (entry.kind === "unit" || entry.kind === "reverted-unit" || entry.kind === "reverted-source") return document.querySelector(`[data-ge-unit="${entry.unit}"]`);
  if (entry.kind === "insert") return entry.element?.isConnected ? entry.element : null;
  // Someone else put a committed text back: found by what names it (it may be from an earlier load).
  if (entry.block?.title) return document.querySelector('[data-ge-kind="title"]');
  const unit = entry.block?.unit?.id ? document.querySelector(`[data-block-id="${CSS.escape(entry.block.unit.id)}"]`) : null;
  return entry.block?.self ? unit : null;
}

// Whether a key types or edits text: a character or an input method's (229), Enter, Backspace, Delete
// or Tab, with no Ctrl, Alt or ⌘.
const EDIT_KEYS = new Set(["Enter", "Backspace", "Delete", "Tab"]);
const editsText = (event) => !event.ctrlKey && !event.metaKey && !event.altKey && (event.key.length === 1 || event.keyCode === 229 || EDIT_KEYS.has(event.key));

// A text the file no longer has can be made again as a new block when it is a plain one.
// The keys that only modify others: pressed alone, nothing is typed.
const MODIFIER_KEYS = new Set(["Alt", "AltGraph", "Control", "Shift", "Meta", "OS", "CapsLock", "Fn"]);

function restorable(entry) {
  const host = entry.kind === "text" && entry.reason === "missing" ? conflictNode(entry) : null;
  return Boolean(host && MAP.blocks[entry.block]?.self && PLAIN_TEXT.has(typeOf(host)));
}

// Whether a held entry is about nothing the page still changes: a block made on the page that is off
// it, a text or a block's change the file cannot hold, which the page no longer asks for, or a block's
// change refused for someone else's change of it (`changed`) when the page makes no change of that kind
// any more (the deletion undone, the conversion undone or the block deleted since): what the reader does
// to it then goes, or asks, as any change does. What a component wrote stays on its card through undo and
// redo, as the reader's version of the block.
function undoneRefusal(entry, { edits, units }) {
  if (entry.kind === "insert") return Boolean(entry.element) && !entry.element.isConnected;
  if (entry.kind === "unit" && entry.reason === "changed" && !entry.change?.source) return !units.some((change) => change.id === entry.unit && kindOf(change) === kindOf(entry.change));
  if (!unfit(entry)) return false;
  return entry.kind === "text" ? !edits.some((edit) => edit.id === entry.block) : entry.kind === "unit" && !units.some((change) => change.id === entry.unit);
}

/**
 * What the reader chose for many conflicts at once (conflicts.mjs, 全部恢复我的 and 全部接受 Agent 的): [{ entry, action }].
 * What someone else's write put back is decided together (autosave decideAll: the reader's texts written again in one
 * commit, the page shown the file once); the others one by one. Resolves with the keys of the cards settled.
 */
async function decideMany(list) {
  const done = new Set();
  const back = list.filter(({ entry }) => wasPutBack(entry));
  for (const mine of [true, false]) {
    const part = back.filter(({ action }) => (action === "mine") === mine);
    if (part.length === 0) continue;
    const settled = await autosave.decideAll(part.map(({ entry }) => entry.revert), mine);
    for (const { entry } of part) if (settled.has(entry.revert)) done.add(entry.key);
  }
  // One an answer before it here settled (a card about a block in a unit given up or taken off the page with it: the
  // `keys` of commits givenWith and takenWith) is done, not answered again (用文件里的 would list its words a second time).
  const held = new Set(commits.issues.keys());
  for (const { entry, action } of list) {
    if (wasPutBack(entry)) continue;
    if ((held.has(entry.key) && !commits.issues.has(entry.key)) || (await decide(entry, action).catch(() => false))) done.add(entry.key);
  }
  return done;
}

// Whether a block made on the page holds blocks of the file (units moved into it: a list split off another, a quote
// made around a paragraph), which it never takes off the page with it.
const holdsFileUnits = (element) => Boolean(element.querySelector("[data-ge-unit]"));

// Words the reader typed in a held block after its card came, which the card did not show (commits `unshown`; of what
// 接受删除 takes off the page with it, `takenWith`), listed as
// not saved before an answer takes them off the page or gives them up: 接受删除, 撤销这一块, 撤销这处改动 on a group, as
// 用文件里的 lists them (autosave giveUp); and what a unit's change given up gives up with it (保留 Agent 的 or 用文件里的
// on a table's operation: its cells' words, commits `givenWith`). They went without a word (S1-1c of the cross-check of
// 2026-12-13; a table's, the page-held review's follow-up). False where the list could not be written: the answer is then
// not done, its card stays, and the page says why (warn "lost", as giveUp).
const unkept = (text, why) => autosave.keepUnshown(text, why);

/** Do what the reader chose for a conflict (conflicts.mjs); true when it is settled. */
async function decide(entry, action) {
  if (entry.kind === "property") return Boolean(await entry.decide?.(action)); // the property table's own (front-bar/)
  if (entry.kind.startsWith("reverted")) return autosave.decide(entry.revert, action === "mine");
  const key = entry.key; // as commit.mjs holds it: "b<block>", "u<unit>" or "i<id>"
  const node = conflictNode(entry);
  // 撤销这处改动 on a card of a group the Markdown writer refused together (committed): every change of it given up,
  // the others' cards gone with this one, and the page shown as the file has it once nothing else waits (nothing of
  // them was written, so that is the page as it was before them). One by one, what is left of the group would be sent
  // again without the rest and refused for its place (a paragraph where an item stood), as if the file had changed.
  if (entry.group !== undefined && (action === "theirs" || action === "undo")) {
    // What the reader typed in any of them after the cards came, listed as not saved first (unkept); of a unit's change,
    // what it gives up with it of the blocks in it (commits givenWith: a table's cells' words; a conversion's go again
    // where the reader changed them since, commit.mjs givenUp, refused again with them), the cards about those blocks
    // going with these.
    const members = [entry, ...[...commits.issues.values()].filter((other) => other.key !== key && other.group === entry.group)];
    const given = members.filter((each) => each.kind === "unit").map((each) => commits.givenWith(each));
    const words = [...members.filter((each) => each.kind !== "unit").map((each) => commits.unshown(each)), ...given.map((each) => each.text)];
    if (!unkept(words.filter(Boolean).join("\n"), "refused")) return false;
    const together = conflicts.drop((other) => other.key !== key && (other.group === entry.group || given.some((each) => each.keys.includes(other.key))));
    for (const each of [entry, ...together]) {
      if (each.kind === "insert" && each.element?.isConnected && !holdsFileUnits(each.element)) withLeads(each.element).forEach((part) => part.remove());
      commits.resolve(each.key, "discard");
    }
    autosave.reloadSoon();
    markChanged(true);
    return true;
  }
  if (action === "mine" || action === "force") {
    commits.resolve(key, action);
    // Written over what someone else wrote of what its component writes (`theirs`, by part, as the reader
    // was shown it): one undo gives the file's back.
    const step = action === "force" && entry.theirs && typeof entry.theirs === "object" && node ? pageOfUnit(node)?.overwrite?.(node, entry.theirs) : null;
    if (step) overwrites.set(entry.unit, { step, landed: 0 });
  } else if (action === "theirs") {
    // Words: given up for the file's (what the card did not show listed), shown as the file has them where the page
    // stands (pull/) or the page shown anew; a block's change: the page shown anew once nothing else waits.
    if (entry.kind === "text") return autosave.giveUp(entry); // false: what the card did not show could not be listed, the card stays
    // What it gives up with it of the blocks in it (commits givenWith: a table's operation its cells' words, typed before
    // its card came or after, which the card shows none of), listed as not saved first, the cards about blocks in it going
    // with this one; the list not written, nothing done (the page-held review's follow-up: those words went without a word).
    const given = commits.givenWith(entry);
    if (!unkept(given.text, entry.reason === "changed" ? "changed" : "refused")) return false;
    for (const other of conflicts.drop((each) => given.keys.includes(each.key))) commits.resolve(other.key, "discard");
    commits.resolve(key, "discard");
    autosave.reloadSoon();
    return true;
  } else if (action === "accept") { // the file deleted it: so does the page
    // Its block's unit, with its leads and every block in it (a table's other cells, the items under an item): what of
    // them the reader has nowhere else listed as not saved first (commits takenWith: the words typed after this card came,
    // all the words of another block in it a card holds, those of one typed in since), the list not written, nothing
    // done; the cards about the other blocks in it go with this one.
    const unit = entry.kind === "text" ? node?.closest("[data-ge-unit]") : node;
    const parts = unit ? withLeads(unit) : [];
    const taken = commits.takenWith(entry, parts);
    if (!unkept(taken.text, "missing")) return false;
    parts.forEach((part) => part.remove());
    for (const other of conflicts.drop((each) => taken.keys.includes(each.key))) commits.resolve(other.key, other.kind === "text" ? "forget" : "discard");
    commits.resolve(key, entry.kind === "text" ? "forget" : "discard");
  } else if (action === "restore") { // made again, as a new block where it was
    const next = newHost(document, typeOf(node), node);
    next.innerHTML = ownHTML(node);
    node.replaceWith(next);
    commits.resolve(key, "forget");
  } else if (action === "undo" && entry.element && !unkept(commits.unshown(entry), unfit(entry) ? "refused" : "insert")) {
    return false; // what was typed in it after its card came, listed first: the list not written, nothing done
  } else if (action === "undo" && entry.element && holdsFileUnits(entry.element)) {
    // A block made on the page holding blocks of the file (a list split off another, its items moved into it): never
    // taken off the page with them (the next commit would delete them from the file); given up, the page shown as the
    // file has it, those blocks where the file has them.
    commits.resolve(key, "discard");
    autosave.reloadSoon();
    return true;
  } else if (action === "undo" && entry.element) { // the block made on the page goes
    withLeads(entry.element).forEach((part) => part.remove());
    commits.resolve(key, "discard");
  } else if (action === "nearby" && entry.element?.isConnected) {
    // Where the file surely takes it: right after the block it stands in, in the page's own flow,
    // or at the end of that flow when it stands there already. An undoable move; then written anew.
    const block = entry.element;
    const flow = block.closest("main");
    let top = block;
    while (top.parentElement && top.parentElement !== flow) top = top.parentElement;
    if (!flow || !top.parentElement) return false;
    const moved = struct([block.parentElement, flow], [], () => {
      if (top === block) flow.append(block);
      else top.after(block);
      return { touched: [], focus: null, select: block };
    });
    if (!moved) return false;
    commits.resolve(key, "retry");
  } else return false;
  markChanged(true);
  return true;
}

// A commit the server refuses whatever the page does: saving stops, and the page says why (the
// server's message, a whole one, in the UI's language).
function refused(reason, message) {
  if (reason === "token" || reason === "origin" || reason === "host") {
    say(t("预览服务器不认得这个页面了（重启过？），正在刷新；没保存的修改会自动放回。"), "prompt");
    autosave.store();
    setTimeout(() => {
      autosave?.store(); // what was typed since: in a workbench the page stores nothing more once it goes
      reloadView(MAP.slug);
    }, 600);
    return;
  }
  say(reason === "missing" ? t("这份文档的文件不见了（被移动或删除了？）。修改暂存在浏览器里，没有保存。") : t("没有保存：{0}", message ? t(message) : reason), "error");
}

// ---------- change tracking ----------

// Comparing every block with its baseline is cheap but not free, so batch bursts of input.
// A timer, not requestAnimationFrame: animation frames pause while the page is not painted.
// `now`: a discrete change (not typing), committed without waiting for a pause.
// The check after typing waits CHECK_SOON, as ever, while the last check took less than CHECK_SLOW (commits.collect(),
// a walk of the whole page: a few ms on most pages, ~60 ms on a 145 KB Markdown page): one that short, run after each
// pause, holds a key back no more than a reader notices. Once it takes longer (~400 ms on a 704 KB Markdown page), a
// check after each key would keep the page busy throughout. Let the next run of keys use five times that
// duration, at most CHECK_LATEST, so the walk and recovery buffer leave time for typing. A discrete change
// is checked CHECK_SOON after it, a later check already waiting brought forward.
const CHECK_SOON = 60; // ms
const CHECK_SLOW = 100; // ms
const CHECK_LATEST = 1000; // ms
let checkPending = false;
let checkTimer = 0;
let checkDue = 0; // when the waiting check runs (performance.now())
let lastCheck = 0; // ms the last check took
let discrete = false;
let lastChange = 0; // when the reader last changed anything (the page reloads by itself only in a pause)
function markChanged(now = false) {
  if (now) {
    // A structural change (undo among them): blocks it brought back are marked from what the file
    // has, and a conflict's flag is on the block it is about now.
    commits?.marks();
    conflicts?.reflag();
  }
  if (messageKind() === "error") settle(); // the reader is dealing with it
  typing.untitled(); // a title emptied (or filled) by any change says 未命名文档 (or nothing) at once
  lastChange = Date.now();
  discrete ||= now;
  const counting = checkPending;
  checkPending = true; // counts as waiting until counted
  refresh();
  const wait = now || lastCheck < CHECK_SLOW ? CHECK_SOON : Math.min(CHECK_LATEST, 5 * lastCheck);
  if (counting && performance.now() + wait >= checkDue) return;
  clearTimeout(checkTimer);
  checkDue = performance.now() + wait;
  checkTimer = setTimeout(checkChanges, wait);
}

// Counted again though nothing was typed: what a commit's answer says of blocks the page could not save.
function countSoon() {
  checkPending = true;
  clearTimeout(checkTimer);
  checkDue = performance.now() + CHECK_SOON;
  checkTimer = setTimeout(checkChanges, CHECK_SOON);
}

// Also run at once when the page goes away, so the last keystrokes are counted.
function checkChanges() {
  if (!checkPending || !autosave) return;
  checkPending = false;
  clearTimeout(checkTimer);
  const now = discrete;
  discrete = false;
  document.querySelectorAll('[data-ge-flag="check"]').forEach((node) => node.removeAttribute("data-ge-flag"));
  const started = performance.now();
  const collected = commits.collect();
  lastCheck = performance.now() - started;
  // What the file refused and the reader has undone: nothing is held for it any more.
  const lapsed = conflicts.drop((entry) => undoneRefusal(entry, collected));
  lapsed.forEach((entry) => commits.resolve(entry.key, "retry"));
  if (lapsed.length > 0 && messageKind() === "error") settle();
  // A block split off one a card holds (Enter in a flagged block), or merged back into it: flagged with it, or no more.
  conflicts.reflag(collected);
  // A new block with no place, or one that must keep some text: left out until the reader fixes it.
  // So is a block holding structure its words cannot (core.mjs strayIn): never written emptied.
  collected.unplaced.forEach((node) => node.setAttribute("data-ge-flag", "check"));
  collected.strays.forEach((node) => node.setAttribute("data-ge-flag", "check"));
  // And a text block no commit sends that the file, asked, has none of (commit.mjs unsent): what is typed there would be lost.
  const unsent = commits.unsent(collected);
  unsent.forEach((node) => node.setAttribute("data-ge-flag", "check"));
  const before = unsaveable;
  unsaveable = { blank: collected.blank.length, unplaced: collected.unplaced.length, strays: collected.strays.length, adrift: unsent.length };
  if (unsaveable.unplaced > before.unplaced) say(t("红框里的新段落所在的位置放不下段落，没有保存：请并入相邻段落，或拖到别处。"), "error");
  else if (unsaveable.strays > (before.strays ?? 0)) say(t("红框里的块混进了文档存不下的结构，没有保存，文件里还是原来的内容：请撤销刚才的操作。"), "error");
  else if (unsaveable.adrift > before.adrift) say(t("红框里的块和文件对不上了，里面写的没有保存：请复制出来，粘贴成新的段落。"), "error");
  else if (unsaveable.blank > before.blank && !messageKind()) {
    say(collected.blank.map(blankSaysOf).find(Boolean) ?? t("这里还空着：写上内容后才会保存。")); // what its component says
  }
  autosave.changed(now, collected);
  refresh();
}

// ---------- block types ----------
// Turning blocks into other types (convert.mjs) as undo steps: from the "/" menu (slash-menu/),
// Markdown typed at a block's start (markdown/), the block menu (block-menu/) and the components.

// Turn a text block into another type as one undo step; the caret goes to the start of the block
// that holds its text now. `typed`: a range of what the reader typed to ask for it ("/…", "# "),
// taken away first (the block it leaves empty stands for a new highlight block or disclosure:
// convertBlock's `fresh`).
// `after(focus)`: what else the same undo step does to the converted block (a list made by "3. "
// beginning at 3), returning the containers it made.
function convertHost(host, type, typed = null, after = null) {
  const result = struct(touchedBy(host), [host], () => {
    typed?.deleteContents();
    const { focus, created } = convertBlock(host, type, { fresh: typed !== null });
    if (!focus && !typed) return null;
    const more = focus && after ? after(focus) : [];
    return { touched: [focus ?? host], focus: focus ?? host, created: [...created, ...more] };
  }, { attributes: viewFrames(type) });
  if (result) afterConvert(result.focus, type, result.focus !== host ? t("已转换为{0}", menuRow(type).label) : null);
}

// What the component of a type does with a new block of it (`onCreated`, registry.mjs): true when
// what comes next is its own.
const onCreated = (type, block) => pageOfType(type)?.onCreated?.(block, type);

// What a block turned or made into a type needs next: its component's (a media block's picture,
// file, link or page chosen, a formula block's formula typed), else the caret goes in it, on the
// words it came with where those are a sample, which typing takes the place of (`sample`); `said`,
// what the status line says of it.
function afterConvert(focus, type, said) {
  if (onCreated(type, focus)) return;
  caretAt(focus, "start");
  if (menuRow(type)?.sample && isHost(focus)) {
    const words = document.createRange();
    words.selectNodeContents(focus);
    select(words);
  }
  if (said) say(t("{0} · Ctrl+Z 撤销", said));
}

/**
 * A block of `type` below `target` (a text block or any other block), as the "/" menu makes one in a
 * block with text and the block menu's 在下方新建: the typed "/…" (`typed`) taken away; a
 * text block splits at its end (as Enter there would: an item after an item, a paragraph after a
 * heading) and the new block turns into the type; below any other block, an empty paragraph of its
 * box does (the first box out that takes one). One undo step.
 */
// A view of a table (a custom block that reads tables) is bound to the table above it as it is made
// (installed/page.mjs create), the tables' keys recorded in the same step (viewFrames).
function insertBelow(target, type, typed = null) {
  const splits = isHost(target) && can(target, "split");
  let after = target;
  while (!splits && after && !accepts(after.parentElement?.getAttribute("data-ge-box-kind"), "paragraph")) after = after.parentElement?.closest(OUTER);
  if (!splits && !after) return say(t("这里不能新建块。"));
  const result = struct(splits ? touchedBy(target) : [after.parentElement], splits ? [target] : [], () => {
    typed?.deleteContents();
    let fresh;
    if (splits) {
      const end = document.createRange();
      end.selectNodeContents(target);
      end.collapse(false);
      fresh = splitBlock(target, end);
    } else {
      fresh = newHost(document, "paragraph");
      after.after(fresh);
    }
    if (!fresh) return null;
    const turned = type === "paragraph" && fresh.localName === "p" ? { focus: null, created: [] } : convertBlock(fresh, type, { fresh: true });
    const focus = turned.focus ?? fresh;
    return { touched: splits ? [target, focus] : [focus], focus, created: turned.created };
  }, { attributes: viewFrames(type) });
  if (result) afterConvert(result.focus, type, t("已插入{0}", menuRow(type).label));
}

// The block handle's "+" (handle/): an empty block at the block's
// level below it (`where` "above": Alt, before it), the caret in it and the "/" menu open there
// unfiltered (slash-menu/ add: what is typed then filters it, as after a "/"), one undo step taking
// the block away again. A flowchart's node gets a node beside it (flowchart/ addAfter: its title the
// menu's, whose blocks go below the title, as a "/" typed there), any other block an empty paragraph
// or list item (insert/ addNear).
function addNear(unit, where) {
  const above = where === "above";
  const own = pageOfUnit(unit)?.addNear?.(unit, above);
  const host = own === undefined ? insert.addNear(unit, above ? "above" : "below") : own;
  if (!host) return say(t("这里不能新建块。"));
  if (slash.add(host)) typing.updatePlaceholder(host); // 输入以筛选… while nothing is typed
}

// 公式, 链接 and 页面 from the "/" menu: the typed "/…" goes (as typing), then a formula, a link or a
// page block where it was, its field open (formula/, links/).
const inlineInsert = {
  formula(host, typed) {
    typed.deleteContents();
    recordText(host);
    select(typed);
    openFormula(host, { fresh: true });
  },
  link(host, typed) {
    typed.deleteContents();
    recordText(host);
    select(typed);
    openLink(host, { fresh: true });
  },
  page(host, typed) {
    typed.deleteContents();
    recordText(host);
    select(typed);
    openLink(host, { fresh: true, page: true });
  },
  // 子页面 (a local folder's Markdown page's: notesHere): a gray 子页面 where the "/" was, its card asking the new note's title.
  subpage(host, typed) {
    typed.deleteContents();
    recordText(host);
    select(typed);
    openLink(host, { fresh: true, subpage: true });
  },
  subpages: () => notesHere(),
};

// The block menu: a block (its handle) turned into a type, as one undo step (convert.mjs turnInto,
// turnUnit). What the type draws as it is made (`preload`) comes first when the block has text, the
// grid's preload (type-grid.mjs) not having brought it yet: what undo and redo put back is what was made.
function convertUnit(unit, type, { loaded = false } = {}) {
  const made = noTextToCarry(unit); // with no text to carry it is a new block, whose component says what follows (`onCreated`)
  const waits = !loaded && !made ? preloading(type) : null;
  if (waits) return void waits.then(() => unit.isConnected && convertUnit(unit, type, { loaded: true }));
  let emptied = false; // no block left to select: an empty one to write in
  const result = struct(turnParents(unit), [], () => {
    const turned = turnUnit(unit, type);
    emptied = Boolean(turned.emptied);
    return turned.focus ? { touched: [turned.focus], focus: turned.focus, created: turned.created, select: emptied ? null : unit } : null;
  }, { attributes: viewFrames(type) });
  if (!result) return;
  if (!made || !onCreated(type, result.focus)) {
    if (emptied && isHost(result.focus)) caretAt(result.focus, "start");
    else {
      // What it is now: the new highlight block or callout a block went into, as a disclosure (the
      // container is selected), the flowchart a block or a list went into (a container
      // of a type that takes a block as it is, no `wraps`), else the block holding the text.
      const { container, wraps } = BLOCK_TYPES[type];
      const target = container && !wraps ? result.focus.closest(container) : unitElement(result.focus);
      if (target) blocks.select(target, { quiet: true });
    }
  }
  say(t("已转换为{0} · Ctrl+Z 撤销", TYPE_INFO[type].label));
}

/**
 * Several blocks turned into one type at once (convert.mjs convertGroup: the block menu of a group
 * of selected blocks, the format bar over text across
 * blocks), one undo step. `select`: what they are now is selected (the block menu: undo selects what
 * they were, redo again what they are now); the format bar keeps its text selection itself. Returns
 * convertGroup's outcome (`hosts`: where each text block's text is now), or null when nothing changed.
 */
function convertAll(group, type, { select = true } = {}) {
  let outcome = null;
  const result = struct(groupParents(group, type), group.filter(isHost), () => {
    outcome = convertGroup(group, type);
    if (!outcome.changed) return null;
    const texts = [...outcome.hosts.values()].filter((host) => host?.isConnected && isHost(host));
    return { touched: texts, focus: texts[0] ?? null, created: outcome.created, ...(select ? { select: [...group], selectAfter: outcome.units } : {}) };
  });
  if (!result) return null;
  if (select) blocks.select(outcome.units, { quiet: true });
  preloading(type)?.then(() => pageOfType(type).redraw?.(outcome.units)); // what the type draws, come after the blocks did
  say(t("已转换为{0} · Ctrl+Z 撤销", TYPE_INFO[type].label));
  return outcome;
}

/**
 * 所有标题增大一级 ("up") and 所有标题减小一级 ("down"), the menu of a heading's level badge (fold/): every
 * heading of the document a level larger or smaller (convert.mjs headingShifts and shiftHeadings: 标题 1
 * stays, the last level becomes a paragraph bold throughout), one undo step, which puts the caret back where it
 * was; with none to turn, nothing changes and nothing is written. The caret, or a text selection, in a
 * heading turned stays where it was in its words; selected blocks stay selected, a heading turned as what
 * it is now.
 */
function shiftAllHeadings(way, only = null) {
  const root = document.querySelector("main");
  // `only`: one heading (its level badge's 增大一级, 减小一级), turned by the same rule as all of them.
  const shifts = root ? headingShifts(root, way).filter(({ host }) => !only || host === only) : [];
  if (shifts.length === 0) {
    if (only) return void say(way === "up" ? t("这个标题不能再增大一级") : t("这个标题不能再减小一级"));
    return void say(way === "up" ? t("没有可以增大一级的标题") : t("没有可以减小一级的标题"));
  }
  const hosts = shifts.map(({ host }) => host);
  const text = getSelection();
  const range = text?.rangeCount ? text.getRangeAt(0) : null;
  const start = range && editable(range.startContainer);
  const end = range && editable(range.endContainer);
  const kept = start && end ? { start, end, from: rangeOffsets(start, range)[0], to: rangeOffsets(end, range)[1] } : null;
  const picked = blocks.picked;
  let outcome = null;
  const result = struct([...new Set(hosts.flatMap(touchedBy))], hosts, () => {
    outcome = shiftHeadings(shifts);
    if (!outcome.changed) return null;
    const texts = [...outcome.hosts.values()];
    return { touched: texts, focus: (kept && outcome.hosts.get(kept.start)) ?? texts[0], created: outcome.created };
  }, { caret: true });
  if (!result) return;
  const now = (node) => outcome.hosts.get(node) ?? node;
  if (kept && (outcome.hosts.has(kept.start) || outcome.hosts.has(kept.end)) && now(kept.start).isConnected && now(kept.end).isConnected) {
    const from = rangeAt(now(kept.start), [kept.from, kept.from]);
    const to = rangeAt(now(kept.end), [kept.to, kept.to]);
    const next = document.createRange();
    next.setStart(from.startContainer, from.startOffset);
    next.setEnd(to.startContainer, to.startOffset);
    now(kept.start).focus({ preventScroll: true });
    select(next);
  }
  if (picked.some((node) => outcome.hosts.has(node))) blocks.select(picked.map(now).filter((node) => node.isConnected), { quiet: true });
  if (only) say(way === "up" ? t("已将这个标题增大一级 · Ctrl+Z 撤销") : t("已将这个标题减小一级 · Ctrl+Z 撤销"));
  else say(way === "up" ? t("已将 {0} 个标题增大一级 · Ctrl+Z 撤销", outcome.hosts.size) : t("已将 {0} 个标题减小一级 · Ctrl+Z 撤销", outcome.hosts.size));
}

// A text block of the page left without its marks (contenteditable and its kind, no data-ge-block or
// data-ge-new: what the commits' table names no more): hostOf finds no block there, and the browser's
// own Enter would split it its own way (a division its item's text leaves out, no commit writing
// it), so Enter there says so and does nothing (typing/ STRAY_SPLIT). What is typed there is a change of the
// page's all the same (onInput, onCompositionEnd): counted, for the commits to ask the file about the block (commit.mjs adriftIn).
function unmarkedText(target) {
  const start = target?.nodeType === 1 ? target : target?.parentElement;
  const root = start?.closest?.('[contenteditable="true"]');
  return Boolean(root?.closest("main")) && root.hasAttribute("data-ge-kind") && !isHost(root);
}

function onKeydown(event) {
  compositionOver(event);
  if (!editing) return;
  if (after.key(event)) return; // the caret after a block: its keys are its own (after/)
  // A 批注's card is a field of its own: its keys are its own, but for Ctrl+S, which saves it and the report.
  if (annotate?.holds(event.target)) {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s") {
      event.preventDefault();
      saveNow();
    }
    return;
  }
  if (keptByComponent(event.target, event)) return; // the field of a code block's language menu keeps its keys, and all that stands in an instance of a component package
  followEnd(); // the caret it takes into a detail card's last block: the content to its end (caret.mjs)
  if (annotate?.key(event)) return; // Ctrl+Alt+M: what is selected or the caret's block annotated, or the marked words' card
  if (event.target?.closest?.(".ge-pop") && event.target.localName === "input") return; // so does any field of a menu card (a list number's)
  if (event.target?.closest?.(".ge-popup-layer")) return; // and the icon picker (emoji-picker/), which keeps its own
  if (typedKey(event)) return;
  const mod = event.ctrlKey || event.metaKey;
  if ((event.key !== "ArrowUp" && event.key !== "ArrowDown") || mod || event.altKey || event.shiftKey) endArrowRun();
  const key = event.key.toLowerCase();
  if (mod && !event.altKey && !event.shiftKey && key === "s") {
    event.preventDefault();
    saveNow();
    return;
  }
  if (pageAt(event.target)?.key?.(event)) return; // F2 on a tab, Enter or Esc in a tab being renamed
  // The outline keeps its own keys (outline/list.mjs); undo and redo work there as on the page itself.
  if (outline?.holds(event.target)) {
    if (mod && !event.altKey && (key === "z" || key === "y")) {
      event.preventDefault();
      key === "y" || event.shiftKey ? redo() : undo();
    }
    return;
  }
  const renamed = fieldOpen() === event.target;
  // Undo and redo also work with the focus on the page itself (a table's own field with its cells selected: table/cells.mjs),
  // or where a component says.
  if ((pageAt(event.target)?.undoHere?.(event.target) || event.target === document.body || isTypeCatch(event.target)) && mod && !event.altKey && (key === "z" || key === "y")) {
    event.preventDefault();
    key === "y" || event.shiftKey ? redo() : undo();
    return;
  }
  const host = hostOf(event);
  // A formula block has no text the keys go into, its TeX changing in its editor alone (its
  // keys are those of a selected block). With the caret on one (a right click puts it
  // there), Enter opens its editor, as on it selected (blocks.mjs), and any other key that types or
  // edits selects it, saying so, and does nothing more, the focus staying on the page: the next key is
  // the selected block's (Backspace and Delete delete it), as Backspace selects a block above that holds
  // no text before it deletes it (typing/).
  if (texOnly(host) && editsText(event)) {
    const enter = event.key === "Enter";
    blocks.select(unitElement(host), { quiet: enter });
    if (!enter || !blocks.onKeydown(event)) event.preventDefault();
    return;
  }
  if (!host && !renamed && blocks.onKeydown(event)) return; // a selected block (keys wait while blocks are dragged)
  // Ctrl+A: the block's text, then its container's blocks, one level a press, then the page; a tab
  // being renamed keeps the browser's (its name).
  if (!renamed && selectAll.key(event, host)) return;
  if (!host && event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && unmarkedText(event.target)) {
    event.preventDefault();
    say(STRAY_SPLIT());
    return;
  }
  if (!host || event.isComposing || event.keyCode === 229) return;
  // A modifier pressed alone types nothing: the handle and a hint stay (Alt held over the handle's
  // "+" adds above, handle/).
  if (!MODIFIER_KEYS.has(event.key)) {
    hideHint();
    blocks.typing();
  }
  if (formatting.key(event)) return; // Esc hides the format bar, its keys format the selected text
  // Backspace and Delete never stop at a pad by inline code (typing/code-edges.mjs); beside a
  // component's entry, outside it, they take the whole entry away, one undo step. Backspace at the start
  // of a chip's line takes the line break before it (typing/chip-breaks.mjs), one undo step.
  // A deletion a component makes itself (a Markdown footnote's last reference: its footnote goes with it, one step).
  if ((event.key === "Backspace" || event.key === "Delete") && !mod && !event.altKey && pageObjects().some((page) => page.deletes?.(host, event.key))) {
    event.preventDefault();
    return;
  }
  if ((event.key === "Backspace" || event.key === "Delete") && !mod && !event.altKey && textFilters(host)) {
    const before = ownHTML(host);
    if (event.key === "Backspace" && takeBreak(host)) {
      event.preventDefault();
      recordStep(host, before);
      return;
    }
    const removed = beforeDelete(host, event.key);
    if (removed) {
      event.preventDefault();
      recordStep(host, before);
      say(removed);
      return;
    }
  }
  const unit = event.key === "Escape" && !typing.escape(host) ? unitElement(host) : null;
  if (unit) {
    event.preventDefault(); // Esc in text selects the block around it, where no component keeps it
    blocks.select(unit);
  } else if (mod && !event.altKey && (key === "z" || key === "y")) {
    event.preventDefault();
    key === "y" || event.shiftKey ? redo() : undo();
  } else if (mod && !event.altKey && key === "k") {
    event.preventDefault();
    openLink(host);
  } else if (event.key === "Tab" && !mod && !event.altKey) {
    if (typing.tab(host, event.shiftKey)) event.preventDefault();
    else tabFrom(host, event.shiftKey); // the browser's, which passes over a formula block (passTab)
  } else if (event.key === "Enter" && mod && !event.altKey && !event.shiftKey && typing.commandEnter(host)) {
    event.preventDefault();
  } else if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    typing.split(host);
  } else if (event.key === "Enter") {
    if (typing.shiftEnter(host)) event.preventDefault();
  } else if (event.key === "Backspace" && !mod && !event.altKey && atEdge(host, false)) {
    if (typing.backspace(host)) event.preventDefault();
  } else if (event.key === "Delete" && !mod && !event.altKey && atEdge(host, true)) {
    if (typing.forwardDelete(host)) event.preventDefault();
  } else if (mod && event.shiftKey && !event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown") && !renamed) {
    event.preventDefault();
    moveHostBlock(host, event.key === "ArrowUp" ? -1 : 1);
  } else if (event.key.startsWith("Arrow") && !mod && !event.altKey && !event.shiftKey && !renamed) {
    // ←/→ stop on both sides of inline code's edges (typing/code-edges.mjs); a tab's caret stays in its name.
    // ← or ↑ at the start of the text right after a block of no text: the caret after that block (after/).
    if ((textFilters(host) && codeArrow(host, event.key)) || after.up(host, event.key) || arrow(host, event.key)) event.preventDefault();
  }
}

// The browser's Tab or Shift+Tab from a text block while it moves the focus (tabFrom): the block, which
// way, and where the caret was in it; null once the focus has moved, or left the page.
let tabbing = null;
function tabFrom(host, back) {
  const selection = getSelection();
  tabbing = { host, back, range: selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null };
  setTimeout(() => { tabbing = null; });
}

// A formula block is no stop of the browser's Tab, having no text to type in, as the arrow keys pass
// over it (caret.mjs places): the focus Tab puts on one goes on to the text block beyond it that way,
// the caret at its start, or, with none there, back to where it was.
function passTab(event) {
  const tab = tabbing;
  tabbing = null;
  const formula = tab ? editable(event.target) : null;
  if (!texOnly(formula)) return;
  const beyond = textNear(formula, tab.back ? -1 : 1);
  if (beyond) return void caretAt(beyond, "start");
  if (!tab.host.isConnected || !tab.range) return;
  tab.host.focus({ preventScroll: true });
  select(tab.range);
}

function onBeforeInput(event) {
  if (!editing) return;
  endArrowRun();
  const host = hostOf(event);
  const type = event.inputType;
  if (!host) {
    // An input method's Enter (its keydown's keyCode 229) in a text block left without its marks, as onKeydown's.
    if ((type === "insertParagraph" || type === "insertLineBreak") && !event.isComposing && unmarkedText(event.target)) {
      event.preventDefault();
      say(STRAY_SPLIT());
    }
    return;
  }
  // The text as the browser's edit begins, for the spaces it may strand (typing/spaces.mjs): a composition's is
  // taken as it starts (compositionstart), and an undo, a redo, formatting or a menu's query is no edit of the rule's.
  if (!event.isComposing) {
    if (!/^(history|format)/.test(type) && textFilters(host) && !typedFor(host)) typing.spaces.before(host);
    else typing.spaces.forget();
  }
  if (type === "historyUndo" || type === "historyRedo") {
    event.preventDefault();
    // Chrome has one undo stack for a page: past what a field of a component or a 批注's card can undo,
    // its Ctrl+Z lands on the last text block typed in, and with the focus there it is no undo of the page's.
    if (keptByComponent(document.activeElement) || annotate?.holds(document.activeElement)) return;
    type === "historyUndo" ? undo() : redo();
  } else if (type === "insertParagraph" && !event.isComposing) {
    event.preventDefault();
    typing.split(host);
  } else if (type === "insertLineBreak" && typedAsIs(host, "\n")) {
    event.preventDefault();
  } else if (type === "insertLineBreak" && can(host, "plain")) {
    event.preventDefault();
    say(limitText(host, "split"));
  } else if (/^delete[A-Za-z]+(Backward|Forward)$/.test(type) && !event.isComposing && textFilters(host)) {
    // Backspace or Delete beside a component's entry whose keydown onKeydown passed by (an input
    // method's, keyCode 229): the whole entry, as there (typing/code-edges.mjs takeEntry). A
    // deletion backward the browser does: the caret kept outside inline code it comes to (deletedBack).
    const back = type.endsWith("Backward");
    const before = type === "deleteContentBackward" || type === "deleteContentForward" ? ownHTML(host) : null;
    const removed = before !== null ? takeEntry(host, back) : undefined;
    if (removed) {
      event.preventDefault();
      recordStep(host, before);
      say(removed);
    } else if (back) deletingBack(host);
  } else if (type.startsWith("format")) {
    event.preventDefault(); // formatting goes through format-bar/: the kit's markup only
  } else if (type === "insertFromDrop" || type === "deleteByDrag") {
    event.preventDefault(); // no drag-moves between blocks
  }
  // The line breaks the browser's own deletion or line break may add before a chip (typing/chip-breaks.mjs).
  if (!event.defaultPrevented && !event.isComposing && (type.startsWith("delete") || type === "insertLineBreak")) breaksBefore(host);
}

// Whether what is typed in `host` is a menu's to look for.
const typedFor = (host) => slash.host === host || atMenu.host === host;

// The text as an edit the browser makes for the editor begins (a cut's deletion, a paste), for the spaces
// it may strand (typing/spaces.mjs; the browser's own edits: onBeforeInput).
function spacesBefore(event, kind) {
  const host = editing ? hostOf(event) : null;
  if (host && textFilters(host) && !typedFor(host)) typing.spaces.before(host, kind);
  else typing.spaces.forget();
}

// A "、", "／" or "＠" typed beside a space between Chinese and a Latin word waits for the menu it may have
// opened: once none is open there, what is left of it is looked at (typing/spaces.mjs settle), a change
// recorded with the typing it came with.
function settleMenu() {
  const host = typing.spaces.parkedHost();
  if (editing && host && !typedFor(host) && typing.spaces.settle(host)) recordText(host);
}

function onInput(event) {
  compositionOver(event);
  const host = editing && hostOf(event);
  if (!host) {
    if (editing && !event.isComposing && unmarkedText(event.target)) markChanged();
    return;
  }
  if (event.isComposing) {
    if (slash.host === host) slash.update(); // the "/" menu filters on the pinyin being typed too (its letters)
    if (atMenu.host === host) atMenu.update(); // and so does the "@" menu
    return;
  }
  settlePads();
  // A line break the browser added right before a chip, past what its edit asked for, goes (typing/chip-breaks.mjs).
  if (event.inputType.startsWith("delete") || event.inputType === "insertLineBreak") breaksAfter(host, event.inputType);
  // What is typed after a "/" or an "@" while its menu is open is the menu's (what it looks for), no
  // words: no space goes beside it, to stay in the text once the menu has put something there.
  if ((event.inputType === "insertText" || event.inputType === "insertCompositionText") && !typedFor(host)) {
    formatting.typed(host, event.data); // the formats the caret kept (Ctrl+B with nothing selected)
    typing.autoSpace(host, event.data);
  }
  // A space between Chinese and a Latin word that what was typed or deleted left with no such pair beside
  // it goes, in the same step (typing/spaces.mjs); what a menu's query is has none (typedFor).
  if (/^(insert|delete)/.test(event.inputType) && textFilters(host) && !typedFor(host)) typing.spaces.after(host, "input", event.data ?? "");
  else typing.spaces.forget();
  // What stood between two pieces of inline code deleted: they are one (marks.mjs joinCode).
  if (event.inputType.startsWith("delete") && textFilters(host)) joinCode(host);
  if (event.inputType.startsWith("delete") && event.inputType.endsWith("Backward") && textFilters(host)) deletedBack(host);
  pageOf(host)?.typed?.(host);
  recordText(host);
  markdown.typed(host, event.data);
  settleMenu(); // a "、" that opened no menu
  typing.updatePlaceholder(host);
  if (event.inputType === "insertText" || event.inputType === "insertCompositionText") showCaret(); // what an input method put in without composing ("、")
}

function onCompositionEnd(event) {
  composing = false;
  composedIn = null;
  if (editing && unmarkedText(event.target)) markChanged();
  endComposition(editing ? hostOf(event) : null, event.data);
}

// A composition over in `host` (compositionend, or a key that is no part of it: compositionOver), which
// put `data` in. A component that draws its text again (a code block's colors) does so once the browser
// is done with the composition (its `typed`, `composed`): some put the words in after compositionend.
function endComposition(host, data) {
  settlePads();
  if (host) {
    if (!typedFor(host)) {
      formatting.typed(host, data);
      typing.autoSpace(host, data); // a menu's query: no space beside it (onInput)
      if (textFilters(host)) typing.spaces.after(host, "composition", data ?? ""); // what the composition stranded, now that it is over
    } else typing.spaces.forget();
    pageOf(host)?.typed?.(host, { composed: true });
    // Typed text as a key's is: committed after the reader's pause, not at once. Each phrase put in
    // was once a commit of its own (a file written and a version announced per phrase, about 100ms
    // of the server's and 200–400ms of the page's each); the commit still waits out a composition
    // under way (autosave.mjs blocked()), and the crash buffer still takes the first change at once.
    recordText(host);
    markdown.typed(host, data);
    settleMenu();
    typing.updatePlaceholder(host);
    showCaret(); // the browser followed the composition, not the text put in for it (caret.mjs)
  }
  formatting.schedule();
}

// The page asked to go (prepare-close) while an input method composes: the workbench's tab switched or closed by a key the app's
// menu took first (Ctrl+Tab, Ctrl+W: the page heard nothing of it), a window closing. The composition ends as the browser ends it
// when the focus leaves (what it shows is put in: a press outside the frame does the same), so that it is saved with the rest and
// not left waiting (a commit waits while composing) or kept in the crash buffer alone; where the browser sends no compositionend
// for it, ended as compositionOver ends one.
function finishComposing() {
  if (!composing) return;
  const host = composedIn;
  const focused = document.activeElement;
  if (focused && focused !== document.body) focused.blur();
  if (!composing) return;
  composing = false;
  composedIn = null;
  endComposition(editing && host?.isConnected ? host : null, composedText);
}

function onPointerDown(event) {
  compositionOver(event);
  // A press on the editor's own controls (the handle, its menu, the format bar) keeps the caret
  // where it is, so it moves no focus: in a workbench, where the focus may still be outside the
  // report's frame, the page takes it here, or the keys after it (Ctrl+Z) would go to the workbench.
  if (editing && !document.hasFocus()) window.focus();
  hideHint();
  endArrowRun();
  if (event.button === 0) pressing = true;
  pressedText = event.button === 0 && editing ? editable(event.target) : null;
  // What the press came down on may take it, by its component's `press`: code opens for editing, a
  // display formula goes into the formula editor, and no caret goes in.
  if (editing && event.button === 0 && pageAt(event.target)?.press?.(event)) return;
  if (!editing || annotate?.holds(event.target) || formatting.holds(event.target) || linkHolds(event.target) || formulaBoxNode()?.contains(event.target) || panelOpen()?.holds(event.target) || slash.contains(event.target) || atMenu.contains(event.target)) return;
  if (event.target.closest?.('[data-ge-flag="conflict"]')) conflicts?.show(event.target);
  closeTyped();
  formatting.pressed(event.button === 0, keptByComponent(event.target));
  if (messageKind() === "note" && editable(event.target)) settle(); // an old note never outlives a click into the text
  if (linkBoxNode()) dismissLink(); // a press elsewhere keeps what the link card says
  keepPanels();
  const reason = readOnlyReason(event.target);
  if (reason) say(reason, "hint"); // what its hover hint says (hints/)
}

// ---------- the block under the caret ----------

function onSelectionChange() {
  if (!editing) return;
  formatting.schedule();
  if (!composing) formatting.moved();
  const selection = getSelection();
  // The caret, or an end of a text selection, in what a folded heading hides (undo put it back there):
  // the fold opens (fold/).
  for (const end of [selection.anchorNode, selection.focusNode]) if (end && hiddenByFold(end)) blocks?.folds.showAround(end);
  const host = selection.rangeCount ? editable(selection.anchorNode) : null;
  // A text block no step named, one a block made on the page came with: what the caret finds there is
  // what the first change of it undoes to, as a change is only seen once made.
  if (host && !lastKnown.has(host)) lastKnown.set(host, ownHTML(host));
  if (slash.host && host !== slash.host) slash.close();
  else if (slash.host) slash.update(); // the caret before the "/": it closes
  if (atMenu.host && host !== atMenu.host) atMenu.close();
  else atMenu.moved();
  // A caret after the lists a list item holds (a click below them) goes to the end of its text.
  if (host && selection.isCollapsed && selection.anchorNode === host && selection.anchorOffset > textEnd(host)) {
    caretAt(host, "end");
    return;
  }
  settlePads(true);
  if (host && !pressing && outOfAtom()) return; // never a caret inside a formula (a click settles on pointerup)
  if (host && !pressing && textFilters(host)) settleCodeEdge(host); // a click settles on pointerup
  typing.updatePlaceholder(host);
}

// ---------- moving the block under the caret, Enter on a selected block ----------

// Ctrl+Shift+↑/↓ in text moves the block around it; the caret stays where it was.
function moveHostBlock(host, delta) {
  const unit = unitElement(host);
  if (!unit) return;
  const selection = getSelection();
  const offsets = selection.rangeCount ? rangeOffsets(host, selection.getRangeAt(0)) : null;
  if (!blocks.moveBy(unit, delta, { keepFocus: true })) return;
  host.focus({ preventScroll: true });
  if (offsets) select(rangeAt(host, offsets));
}

// Enter on a selected block (the first of those selected, when it is text: blocks.mjs): what the
// page object it is the block of does with it (its `activate`: a formula block, which has no text,
// its editor open), each testing the element itself, else the caret at the end of its first
// editable text.
function editBlock(unit) {
  if (pageObjects().some((page) => page.activate?.(unit))) return;
  const host = isHost(unit) ? unit : firstHost(unit);
  if (host) caretAt(host, "end");
  else say(t("这一块里没有可以直接修改的文字。"));
}

// ---------- the parts, and a workbench around the page ----------

// How many of what is held the file cannot hold (conflicts.mjs unfit), no conflicts with a newer version.
const unfitCount = () => [...(commits?.issues.values() ?? [])].filter(unfit).length;

// Ctrl+S: whatever waits goes now.
async function saveNow() {
  checkAll();
  await annotate?.flush();
  const outcome = await autosave?.flush();
  const { held, drafts } = view();
  const unfitHeld = unfitCount();
  const told = mergeTold() && held === 0 && drafts === 0;
  if ((outcome === "saved" || outcome === "nothing") && !told) say(unfitHeld === 0 && held > 0 ? t("其余修改已保存；红框处的冲突还没有保存。") : held > unfitHeld ? t("其余修改已保存；红框处的内容还没有保存。") : held > 0 ? t("其余修改已保存；红框处的内容文档存不下，没有保存。") : drafts > 0 ? t("其余修改已保存；还没写完的块（红框或空标题）没有保存。") : t("已保存"));
  else if (outcome === "offline") say(t("{0}：修改暂存在浏览器里，连上后自动保存。", OFFLINE), "error");
  return outcome;
}

// The last keystrokes, counted now (not after the pause): what is typed for a menu is text now.
function checkNow() {
  if (!autosave) return;
  closeTyped();
  checkPending = true;
  checkChanges();
}

// All the page holds, as it is saved or left: the last keystrokes, and what is in a formula's box or a component's editor.
function checkAll() {
  keepPanels();
  checkNow();
}

// The report built from the saved source, once whatever waits is saved.
async function exportNow() {
  await saveNow();
  return exportReport(MAP, { folder: folderGallery(), markdown: MARKDOWN });
}

function post(route, body) {
  return postAnswer(route, MAP.token, body);
}

// A write of the file the reader asked for elsewhere (历史版本's 恢复 and its 撤销: POST /__gallery/edit/history,
// `body` its action), as 撤回 of the Agent's changes goes (changes/): what waits is saved first, and nothing may
// wait for the reader (a text not saved, a conflict, offline: `pending`, nothing done); then the server writes it
// and the page is shown again as after a write of its own (autosave showOwn: no question of what that write put
// back of the reader's, who asked for it). Answers the server's answer (`undo` for a restore) as soon as it
// comes, before the page goes (the workbench takes a page's reload for its end, and a reply after it for none).
async function writeOwn(body, route = "/__gallery/edit/history") {
  if (!editing || !autosave) return { ok: false, reason: "editing" };
  const repairing = route === "/__gallery/workspace/check-repair";
  if (repairing) {
    if (following || released) return { ok: false, reason: "pending" };
    finishComposing();
    flushHeld();
  }
  checkAll();
  await annotate?.flush();
  await autosave.flush();
  // showOwn can replace the page. The last edit might only have become a draft
  // during checkAll, or a component might have received more input while saving.
  const state = repairing ? view() : autosave.state;
  const unsafeToRefresh = s => following || released || autosave.holdsPage || s.drafts || s.stopped || s.unstored ||
    s.blank || s.unplaced || s.strays || s.waiting || s.syncing || s.held || s.offline;
  if (repairing && (unsafeToRefresh(state) || state.reloading)) return { ok: false, reason: "pending" };
  if (state.waiting > 0 || state.syncing || state.held > 0 || state.offline) return { ok: false, reason: "pending" };
  return new Promise((resolve) => {
    let answered = false;
    autosave.showOwn(async () => {
      const answer = await post(route, { slug: MAP.slug, ...body });
      if (repairing && answer.ok) {
        notice = { text: answer.notes?.length ? answer.notes.map(item => t(item)).join(t("；")) : t("已修复"), time: Date.now() };
      }
      answered = true;
      const { id: _, ...said } = answer; // the reply's own id is the command's
      resolve(said);
      await new Promise((sent) => setTimeout(sent, 0)); // the reply posted first
      // Don't discard input that arrived while the file was being written. Resume
      // autosave and let its normal change notification refresh the preview safely.
      if (repairing && answer.ok && unsafeToRefresh(view())) {
        if (messageKind() !== "error") say(notice.text, "note");
        return false;
      }
      return answer.ok && !answer.same ? answer.version || true : false;
    }, { replaceHead: repairing }).then(() => { if (!answered) resolve({ ok: false, reason: "pending" }); }, () => { if (!answered) resolve({ ok: false, reason: "pending" }); });
  });
}

let workbench = null; // the session with a workbench embedding the page (session.mjs), if any
let released = false; // the workbench closes the page: what does not get saved in time stays in the crash buffer

// A new page under this one (a page block's box given words that name no document: links/ enterPage), the page staying as it
// is: POST folder/new { under: this page, title } (S4 of the subpages' plan, docs/folders.md "Subpages"), a Gallery document in
// this page's subpages' folder (方案.html's 方案/, made first where it is not there yet), named by the words; what the block
// leads to is the answer's `ref` (its path from this page's folder, its Native ID: links/views.mjs pageChip). The workbench's
// sidebar opens this page's row on it (session.mjs subpage). Throws what stopped it.
async function newSubpage(title) {
  const words = title.replace(/\s+/g, " ").trim();
  const answer = await post("/__gallery/folder/new", { under: MAP.slug, format: "gallery-html", title: words });
  if (!answer.ok || !answer.doc?.id || typeof answer.ref?.href !== "string") throw new Error(failure(answer, t("没能新建页面")));
  workbench?.subpage({ doc: answer.doc.id, dir: answer.doc.dir ?? "" });
  return { slug: answer.doc.id, title: words, href: answer.ref.href, ...(answer.ref.target ? { target: answer.ref.target } : {}), icon: null };
}

// A new note under this Markdown page (the "/" menu's 子页面: links/ enterSubpage; S4b of the subpages' plan): POST folder/new
// { under, format: markdown, title }, 笔记.md's 笔记/<title>.md (its title its heading), the page staying as it is; what goes where
// the "/" was is the answer's `ref`, the link as the folder writes one (a Markdown link's address; a vault's wikilink by its
// app.json: src/server/subpage-link.mjs). The sidebar opens this page's row on it. Resolves to { title, ref }; throws what stopped it.
async function newNote(title) {
  const words = title.replace(/\s+/g, " ").trim();
  const answer = await post("/__gallery/folder/new", { under: MAP.slug, format: "markdown", title: words });
  const ref = answer.ref;
  if (!answer.ok || !answer.doc?.id || !(typeof ref?.href === "string" || (typeof ref?.wiki === "string" && typeof ref?.atom === "string"))) throw new Error(failure(answer, t("没能新建页面")));
  workbench?.subpage({ doc: answer.doc.id, dir: answer.doc.dir ?? "" });
  return { title: words, ref };
}
// Whether this page makes subpages from its "/" menu (子页面): a local folder's Markdown page (its profile's: no other page has it),
// not 写作偏好. A file opened by itself has none: its server says so as it is asked (folder/new's "off"), the card staying.
const notesHere = () => MARKDOWN && !SOLO;

// The report's title as the reader sees it now (while editing, the title block's text).
const titleNode = () => document.querySelector('[data-ge-kind="title"]') ?? document.querySelector("h1.doc-title, .doc-header h1");
const currentTitle = () => titleNode()?.textContent.replace(/\s+/g, " ").trim() ?? "";
// What names the page to the workbench (its tab, its top bar): its title, or for a local folder's Markdown page whose title
// is empty its file's name (data-ge-untitled, which the empty title says in grey: folder-doc.mjs), never 未命名文档.
const namedTitle = () => currentTitle() || (MARKDOWN ? titleNode()?.getAttribute("data-ge-untitled") ?? "" : "");
// A new local folder's Markdown document's file renamed by its first title (folder-doc.mjs renameByTitle): asked as the page closes too.
let renaming = null;
// A local folder's Gallery document (2b): its page's main carries data-doc-file (its file id), which no other page's has.
const folderGallery = () => !MARKDOWN && Boolean(document.querySelector("main[data-doc-file]"));
// The project this page is of (a local folder's fp-<id>, another workspace's ws-<id>; "" the home workspace's) and a project's base of addresses.
const currentFolder = () => projectOfPath(location.pathname) ?? "";
const baseOf = (folder) => (folder ? projectBase(folder) : "");
// A folder's document's link to another document of its folder followed (folder-links.mjs folderLinkFollower: 2b's Gallery page),
// made at its first use: a heading of this page brought to the top, another document opened by the workbench at its heading.
let folderFollower = null;
const folderFollow = (query, anchor = null, tab = false) => (folderFollower ??= folderLinkFollower({
  slug: MAP.slug, say,
  show: async (block) => {
    if (block !== "top") return (await jumpTo(block))?.ok === true;
    scrollTo(0, 0);
    return true;
  },
  open: ({ target, block, folder }, tab = false) => goTo({ slug: target, block, folder }, folder !== undefined ? `${baseOf(folder)}/generated/${target}.html` : workspaceAddress(`/generated/${target}.html`), tab),
  openFile: openFolderFile,
  choose: chooseCandidate,
}))(query, anchor, tab);
// A picture, a PDF, a sound or a video of the folder a link names (the media plan's P7): the workbench's file view of it, when the
// page is in the workbench (folder-links.mjs openFile); else the follower opens a picture in a tab of its own.
// After going back, the document can already be visible while the editor restores
// the view. Keep the latest link until the session has sent its ready message.
let earlyLink = null;
function openInWorkbench(place, tab = false) {
  if (workbench) workbench.open(place, tab);
  else earlyLink = { place, tab };
}
const openFolderFile = !SOLO && window.parent !== window ? openInWorkbench : null;
// A page block whose document cannot be told for sure (3e: copies of it in several folders): the documents it may be, in a
// card under it (its title, its folder and path in gray), the one chosen opened.
let candidatesMenu = null;
function chooseCandidate(candidates, { block, anchor }) {
  candidatesMenu ??= createMenu();
  const box = anchor?.getBoundingClientRect?.() ?? { left: innerWidth / 2, top: innerHeight / 3, bottom: innerHeight / 3 };
  const items = [
    { title: t("可能是这几篇中的一篇") },
    ...candidates.map((candidate) => ({ label: candidate.title, hint: [candidate.place, candidate.path].filter(Boolean).join(" / "), long: true, run: () => goTo({ slug: candidate.id, block, folder: candidate.folder }, `${baseOf(candidate.folder)}/generated/${candidate.id}.html`) })),
  ];
  candidatesMenu.open(items, { left: box.left, top: box.top, bottom: box.bottom }, { label: t("选择文档"), width: 320 });
}

// This page, as the list of pages takes it (links/pages.mjs).
const thisPage = () => ({ slug: MAP.slug, title: currentTitle() });

// What the page tells the workbench of its state (session.mjs). A block with nothing in it but the "/…" the reader looks for a block by
// holds no words of theirs (the menu takes that out again), and nothing is written while the menu stands (`blocked`): where that block
// alone waits nothing is pending, or 已保存 would become 待保存 for as long as they read the menu.
const sessionState = () => {
  const state = view();
  return { editing, pending: state.waiting > (slash?.bare ? 1 : 0) || state.syncing, saving: state.syncing, offline: state.offline, conflicts: state.held, unfit: unfitCount(), changed: state.foreign };
};

// The page put away by the workbench once the reader left it, shown again as it stands (./resting.mjs; docs/workbench.md "Kept
// pages"). It rests only with nothing of the reader's waiting, on a card, or being written.
const resting = SOLO ? null : createResting({
  slug: MAP.slug, token: MAP.token,
  version: () => autosave?.state.version ?? null,
  waits() {
    const state = autosave?.state;
    return !editing || !state || following || goingAway || composing || Boolean(follow?.claiming()) || state.waiting > 0 || state.syncing || state.drafts > 0 || state.held > 0
      || state.offline || state.foreign || state.reloading || Boolean(state.pulling) || Boolean(state.stopped) || Boolean(state.unstored) || heldBack() || Boolean(annotate?.writing());
  },
  reads() {
    const kinds = new Set();
    window.dispatchEvent(new CustomEvent("doc-kinds-read", { detail: kinds }));
    return [...kinds];
  },
  notes: () => annotate?.version() ?? null,
  // As a page opened again has it (restoreView): no block selected, the caret where what was selected began. A source view of the file,
  // here or in another window, may edit from now on (text-view/gate.mjs): this page is asked again before it is shown.
  rests() {
    blocks?.clear();
    const selection = getSelection();
    if (selection.rangeCount && !selection.isCollapsed) selection.collapse(selection.anchorNode, selection.anchorOffset);
    atRest = true;
    tellHere();
  },
  woken() {
    released = false;
    atRest = false;
    tellHere();
    caretAgain();
  },
});
// The focus back in the block the caret is in: put away, the frame was inert, which takes it off. At once where the workbench gave the
// frame the focus; else as it comes to the page by anything but a press (restoreView has it so).
function caretAgain() {
  const { anchorNode, anchorOffset } = getSelection();
  const host = (anchorNode?.nodeType === 1 ? anchorNode : anchorNode?.parentElement)?.closest?.("[contenteditable='true']") ?? null;
  if (!host || !isHost(host)) return;
  const back = () => {
    if (pressing || !host.isConnected || document.activeElement !== document.body) return;
    host.focus({ preventScroll: true });
    if (anchorNode.isConnected) getSelection().collapse(anchorNode, anchorOffset);
  };
  if (window.frameElement?.ownerDocument.activeElement === window.frameElement) back();
  else addEventListener("focus", back, { once: true });
}

// What the workbench can ask of the page (session.mjs).
const COMMANDS = {
  ...(resting ? { rest: () => resting.rest(), rested: () => resting.rested(), wake: () => resting.wake() } : {}),
  // A split window's role for this page (split-live, ./split-follow.mjs; docs/workbench.md "Split view, the writer follows the focus"):
  // `follow` (the file's source beside writes, the focus there; this page handed in what waited first, the workbench's prepare-close):
  // no commit of its own from now on, the file shown as each write leaves it; `write` (the focus here, the source following by now):
  // the file as `version` (the source's last write, its receipt's) shown first (the pull of that write, 3 s at most), then this page
  // writes again, what the reader typed meanwhile put in at the caret. `written`: the source wrote as it handed in (a write waiting
  // or on its way when asked), or just before (its last batch sent within 3 s: the receipt's `sent`), that write sent at `since` (the
  // workbench's clock, this window's; the swap's start where the source said none): the news of it may still be on its way (the
  // stream tells it a moment after the source's answer, the swap faster), so the page waits for news heard since then first (1 s at
  // most) and then for its pull: put in the paragraph as it was, the reader's words met the source's last ones there as a write of
  // someone else's, on a card.
  // The page shown anew meanwhile (going: the other pane's write changed its blocks): it writes nothing more, and answers so at once
  // (`reloading`), its field taking the keys on (the next page is told to write and takes them: carried). Told to follow while it
  // already does (the swap refused: the other pane kept the right): a claim of its own going on is given up, what was typed said.
  async "split-role"({ role = null, version = null, written = false, since = 0 } = {}) {
    if (role === "follow") {
      follow?.follow();
      if (!following) {
        following = true;
        tellHere();
      }
      return { ok: true, role };
    }
    if (role !== "write") return { ok: false, reason: "role" };
    if (goingAway) return { ok: false, reason: "reloading" };
    if (following) {
      // (news of a write not its own: the news of its last commit may come after the swap began)
      if (written && since) await heardSince(since, 1000, autosave?.state.version ?? null);
      await caughtUp(3000);
      if (goingAway) return { ok: false, reason: "reloading" };
    }
    // Words a page of the document that went since this one started carried (taken first: typed before what this one took meanwhile).
    await follow?.adopt(carriedHere());
    following = false;
    tellHere();
    await follow?.write();
    return { ok: true, role, version: autosave?.state.version ?? null };
  },
  // As Ctrl+S.
  async save() {
    const outcome = await saveNow();
    return { ok: outcome === "saved" || outcome === "nothing", outcome };
  },
  // The page may always be closed: it saves what waits first (for a moment), and what does not get
  // saved in time stays in the crash buffer, for the next page of this report to send.
  // The workbench swaps this page in for the one it showed (the same document shown again), where the
  // reader has scrolled that one to meanwhile (`place`: reading-place.mjs placeIn of it): the page put
  // there, and kept there when charts drawn later lay it out again (restoreView).
  async place({ place = null }) {
    if (!place || typeof place !== "object" || !Number.isFinite(place.y)) return { ok: false, reason: "place" };
    restoring = { x: Number(place.x) || 0, y: place.y, top: place.top && typeof place.top === "object" ? place.top : null };
    putBack();
    return { ok: true };
  },
  // `ending` (the desktop app, the system ending the session: docs/desktop.md "Closing, quitting, shutting down"): the crash buffer
  // written first, before the commit is tried: the app's pages end with the session a moment later, whatever they were doing.
  // `hold` (a handover's, B2: the workbench's handOver as the reader changes views): the same, the page not readied to go: where the
  // workbench keeps it (a card standing, words kept nowhere) it goes on as it was.
  async "prepare-close"({ ending = false, hold = false } = {}) {
    finishComposing();
    flushHeld();
    checkAll();
    // What waited as it was asked (counted now: what flushHeld and checkAll found counted with it): written, or nothing.
    const waited = savedState(autosave?.state).left;
    if (ending) autosave?.store();
    annotate?.flush();
    await Promise.race([autosave?.flush(), new Promise((resolve) => setTimeout(resolve, 1000))]);
    await Promise.race([renaming?.leave(), new Promise((resolve) => setTimeout(resolve, 1000))]);
    autosave?.store();
    if (!hold) released = true;
    // The answer (shared/save-receipt.mjs): its outcome, and the version the page last knew (a commit's answer, the one it opened
    // on). `stored`: the crash buffer holds what is not in the file (false: the browser would not keep it, its storage full or
    // off): the desktop app's close asks the reader then before the words go (src/workbench/app/session/guard.ts closeReport).
    // What is still on its way goes on after the answer (the workbench's close waits for it).
    const now = autosave?.state;
    return receiptFor({ waited, ...savedState(now) }, now?.version ?? null, { canClose: true });
  },
  // The report built from its saved source (once whatever waits is saved), or with `copy` the view
  // copy with the reading state (the kit's "导出当前视图副本").
  async export({ copy = false }) {
    if (copy) {
      const control = document.querySelector("[data-doc-export-copy]");
      if (!control) return { ok: false, reason: "unavailable" };
      if (control.disabled) return { ok: false, reason: "busy" };
      const done = new Promise((resolve) => addEventListener("doc-export-copy-done", (event) => resolve(event.detail), { once: true }));
      control.click();
      return done;
    }
    return exportNow();
  },
  // 历史版本's 恢复 of a version and the 撤销 of one (the workbench's: features/history/), the reader's own writes.
  async "restore-version"({ version }) {
    return writeOwn({ action: "restore", version });
  },
  async "undo-version"({ undo }) {
    return writeOwn({ action: "undo", undo });
  },
  // 搜索文档 opened the report at a hit: its words scrolled into view and marked for a moment (find/).
  async reveal(message) {
    return revealText(message, (node) => {
      blocks?.folds.showAround(node); // a folded heading's section opened (fold/)
      return modalOps().show(node);
    });
  },
  // A link or an address opened the report at a block.
  async "reveal-block"({ block }) {
    return revealBlock(block);
  },
  // The way back or forth to a place a link to a block of the page left (jump).
  async "show-place"({ place }) {
    return showPlace(place);
  },
  // A database of the page over the whole of it (整页打开), or back in it (`open` false): the workbench's sidebar lists the
  // page's databases under its row (`databases` of the state) and a press on one asks for it by its `key`. The page may not
  // have drawn it yet (the kit draws as it starts): asked again for a moment. Answers with the key now over the page.
  async "database-full"({ key, open = true }) {
    if (typeof key !== "string" || typeof open !== "boolean") return { ok: false, reason: "key" };
    if (!databaseByKey(key)) return { ok: false, reason: "none", full: fullKey() };
    const until = Date.now() + 2000;
    let took = setFull(key, open);
    while (!took && Date.now() < until && databaseByKey(key)) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      took = setFull(key, open);
    }
    return { ok: took, ...(took ? {} : { reason: "drawing" }), full: fullKey() };
  },
  // Over the whole page a database's head is the bar at the frame's top, the workbench's own top bar given way to it: how far in
  // from the frame's left the workbench keeps its controls there (`left`, px: its sidebar's button while the sidebar is shut,
  // and in the desktop app's window back and forward, 0 for none), which the head starts past, and from its right (`right`,
  // px: the desktop app's window buttons over the bar's right end and a strip that drags the window, 0 or left out for none),
  // which its tools end before (database-full.mjs setFullRoom). Said as the page connects and as that changes.
  async "full-room"({ left = 0, right = 0 }) {
    if (!Number.isFinite(left) || left < 0 || left > 400) return { ok: false, reason: "left" };
    if (!Number.isFinite(right) || right < 0 || right > 400) return { ok: false, reason: "right" };
    setFullRoom(left, right);
    return { ok: true };
  },
  // A page of the workbench's sidebar dragged over the page and let go there: a paragraph holding its page block where the line shows (page-drop/).
  async "drop-page"(message) {
    return pageDrop ? pageDrop.command(message) : { ok: false, reason: "editing" };
  },
  // 批注 (annotate/): what there is read and drawn ({ refresh }), and the workbench's list, 复制批注, 全部删除 and 撤销.
  async annotate(message) {
    if (!editing || !annotate) return { ok: false, reason: "editing" };
    return annotate.command(message);
  },
  async annotations(message) {
    if (!editing || !annotate) return { ok: false, reason: "editing" };
    return annotate.action(message);
  },
  // The outline (目录) switched by the workbench's 更多: a draft of another workspace is shown from that workspace's own origin,
  // whose storage the workbench cannot write (the switch is kept per origin: shared/preferences.mjs outlineOpen), so it asks and
  // this page keeps it, shown as another tab's change is (the storage event the outline listens for). Answers the switch as kept.
  async outline({ open }) {
    if (typeof open !== "boolean") return { ok: false, reason: "open" };
    setOutlineOpen(MAP.slug, open);
    dispatchEvent(new StorageEvent("storage", { key: OUTLINE_OPEN_KEY }));
    return { ok: true, outline: outlineOpen(MAP.slug) };
  },
  // Rename the report: its title, selected for typing (saving it updates <title> and report.json).
  async "edit-title"() {
    const title = document.querySelector('[data-ge-kind="title"]');
    if (!editing || !title || !isHost(title)) return { ok: false, reason: "no-title" };
    title.focus({ preventScroll: true });
    const range = document.createRange();
    range.selectNodeContents(title);
    select(range);
    title.scrollIntoView({ block: "nearest" });
    return { ok: true };
  },
  // Rename the report from outside the page (the workbench's sidebar): the title block takes the new
  // text as a step of its own, undone like one and saved at once (with <title> and report.json).
  async "set-title"({ title: text }) {
    const title = document.querySelector('[data-ge-kind="title"]');
    if (!editing || !title || !isHost(title)) return { ok: false, reason: "no-title" };
    const name = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
    if (!name) return { ok: false, reason: "title" };
    if (title.textContent === name) return { ok: true };
    const before = ownHTML(title);
    title.textContent = name;
    recordStep(title, before);
    typing.updatePlaceholder(title);
    return { ok: true };
  },
  // The page's icon set from outside the page (the workbench's sidebar, its row's icon): `icon` an icon value
  // (an emoji, an icon of the 图标 tab, a picture of the document's assets/) or null for none, as a pick of the
  // header's own picker: a step of its own, undone like one, said on the status line and saved at once (the
  // header's div.doc-icon and doc.json's icon).
  async "set-icon"({ icon = null }) {
    if (!editing) return { ok: false, reason: "editing" };
    if (icon !== null && (typeof icon !== "string" || !iconKind(icon))) return { ok: false, reason: "value" };
    return (await setPageIcon(icon)) ? { ok: true } : { ok: false, reason: "no-title" };
  },
};
// What the workbench asks of a long page reaches its text blocks only once every one is prepared (later.mjs); but going away
// (prepare-close: what waits saved, which reads no block that waits), saying where it is (place, outline), going to a
// block or a place (reveal-block, show-place: those around it prepared, revealBlock and showPlace) and resting (rest, rested, wake).
for (const [name, run] of Object.entries(COMMANDS)) {
  if (!["prepare-close", "place", "outline", "reveal-block", "show-place", "rest", "rested", "wake"].includes(name)) {
    COMMANDS[name] = (message) => {
      prepareAll();
      return run(message);
    };
  }
}

// ---------- links to blocks and documents ----------

// The block of this id, once the page is drawn (what its charts move is moved by then), or an element
// of this id (an address may name a heading's): what hides it opened (a folded heading's section,
// folded.mjs reveal, then the kit's DocKit.reveal: a detail card that does not hold it closed, a
// disclosure, a tab, the card it is in), in the middle of the window and selected,
// and the keys are the page's. What was just shown lays itself out in the frames after (a
// tab's tables) and a card closed gives the focus back then, so it is brought there again before it is
// selected. A block that is gone is said, unless
// `quiet`, the page staying as it is; #top with no such element is the top of the page, as for a browser.
// A later step (a link, the way back or forth, an address) started past its waits leaves it there.
async function revealBlock(id, { quiet = false } = {}) {
  const step = ++stepping;
  await reached("data-doc-drawn");
  if (step !== stepping) return { ok: false, reason: "moved" };
  const place = placeOf(id);
  const block = place?.element ?? null;
  if (!block) {
    if (id === "top") scrollTo(0, 0);
    else if (!quiet) say(t("这个块已经不在了。"));
    return { ok: false, reason: "missing" };
  }
  // A database standing over the whole page puts the page back first, but for a record of its own.
  const over = fullKey();
  if (over && !databaseByKey(over)?.contains(block)) setFull(over, false);
  reveal(block); // a fold over it too (fold/)
  block.scrollIntoView({ block: "center" });
  await painted();
  await painted();
  if (step !== stepping) return { ok: false, reason: "moved" };
  block.scrollIntoView({ block: "center" });
  prepareNear(block); // a long page's text blocks around it, where they wait (later.mjs)
  if (place.record !== null) return openRecord(block, place.record, quiet);
  if (block.hasAttribute("data-block-id")) blocks.select(block, { quiet: true });
  window.focus();
  return { ok: true };
}

// What a place of the page names (an address's or a link's, what stands after its #): the block or the element whose id
// it is; else, written <block id>/<record id> (shared/record-place.mjs: a link to a record of a database), that database
// and the record. { element, record } (record null for a block's), or null for nothing of the page. The whole is looked for
// first, so that an element whose own id holds a "/" stays that element's (page-address.mjs reads no record of an address).
function placeOf(id) {
  const element = document.querySelector(`[data-block-id="${CSS.escape(id)}"]`) ?? document.getElementById(id);
  if (element) return { element, record: null };
  const named = recordPlace(id);
  const host = named ? document.querySelector(`[data-block-id="${CSS.escape(named.block)}"]`) : null;
  return host ? { element: host, record: named.record } : null;
}

// Record `record` of the database `host` opened as its view opens a record (the kit's database: doc-database-reveal), the
// details at the side or in the middle, whether its view shows it or not; one it has no row for is said, unless `quiet`,
// the page staying at the database.
function openRecord(host, record, quiet) {
  const asked = new CustomEvent("doc-database-reveal", { cancelable: true, detail: { record } });
  host.dispatchEvent(asked);
  if (asked.defaultPrevented) return { ok: true };
  if (!quiet) say(t("这条记录已经不在了。"));
  return { ok: false, reason: "missing" };
}

let stepping = 0; // the newest step to a block or a place (revealBlock, showPlace): one a later step started past does nothing more

// A link to a block of this page (links/, goTo), a step of the history as a browser's jump to an
// anchor is, so that the way back comes to where the reader was: in a workbench the workbench's
// (`jump`, its address staying the page's), a page alone in a tab its own, the address as it is
// (`docPlace` kept in the entry left, `docBlock` the one made, as the kit's for a reader); a page
// opened in a frame on its own (?solo) makes none, nor a link to a block that is not there, nor one to
// the block the page has just gone to (its entry the one made), as the browser makes none for the
// address it is at.
function jumpTo(id) {
  const there = Boolean(placeOf(id) ?? (id === "top" || null));
  if (there && !SOLO) {
    const place = { ...viewNow(), ...placeIn(window) };
    if (workbench) workbench.jump({ block: id, place });
    else if (window.parent === window && window.history.state?.docBlock !== id) { // the browser's history: `history` is the page's undo
      const state = window.history.state;
      try {
        window.history.replaceState({ ...(state && typeof state === "object" ? state : {}), docPlace: place }, "");
        window.history.pushState({ docBlock: id }, "");
      } catch { /* no history to write */ }
    }
  }
  return revealBlock(id);
}

// Back where a jump to a block left the reader (the way back, `show-place` in a workbench): the
// detail cards that were open open again and those the jump opened close, the block that stood at the
// top of the window stands there again (what the jump opened above it moving the rest) and the caret
// is back in the block it was in, else no block is selected (the jump selected its target).
async function showPlace(place) {
  if (!place || typeof place !== "object") return { ok: false, reason: "place" };
  const step = ++stepping;
  await reached("data-doc-drawn");
  if (step !== stepping) return { ok: false, reason: "moved" };
  const cards = modalOps();
  const kept = Array.isArray(place.modals) ? place.modals : Array.isArray(place.cards) ? place.cards.filter((card) => typeof card?.id === "string") : []; // the kit's entry (runtime/reveal.js), a jump taken before the page edited
  const keep = new Set(kept.map((card) => card.id));
  while (cards.open().some((card) => !keep.has(card.id)) && cards.closeTop()) { /* the cards opened since */ }
  const open = new Set(cards.open().map((card) => card.id));
  cards.reopen(kept.filter((card) => !open.has(card.id)));
  blocks.clear();
  const unit = typeof place.unit === "string" ? document.querySelector(`[data-block-id="${CSS.escape(place.unit)}"]`) : null;
  if (unit) prepareNear(unit); // a long page's text blocks around it, where they wait (later.mjs)
  const host = caretHost(unit, place);
  if (host && isHost(host) && Number.isInteger(place.offset)) {
    host.focus({ preventScroll: true });
    caretAtOffset(host, place.offset);
  }
  goBackTo(window, place);
  prepareNear(); // and around where the window is now
  const put = [scrollX, scrollY];
  await painted();
  if (step !== stepping) return { ok: false, reason: "moved" };
  if (unmoved(window, place, put)) goBackTo(window, place); // what was laid out since, or a browser putting the entry's scroll position back (a page alone), moved it; the reader scrolling meanwhile did not
  window.focus();
  return { ok: true };
}

// What an address's hash asks of a page alone in a tab, on load and as it changes (in a workbench the
// workbench asks: reveal-block). One that changes while the page is open may be no block's, a report's
// script keeping its state there, and what it finds nothing for is `quiet`.
function followHash(options) {
  if (location.hash.length > 1) revealBlock(decoded(location.hash.slice(1)), options);
}

// The id `element` has in the file, or is given now, by a commit that goes at once (commit.mjs idFor),
// so that asking for it is what writes it; null for what cannot be named yet.
function blockId(element) {
  const named = element.getAttribute("data-block-id");
  const id = commits?.idFor(element) ?? null;
  if (!named) markChanged(true);
  return id;
}

// 复制块链接 (the block menu): the block's address, which opens it in a workbench from anywhere, by
// the link the address bar shows for this page, the title it shows counted; in the click on the row,
// the clipboard's own rule, so by the list held ready (links/pages.mjs).
function copyBlockLink(unit) {
  const id = blockId(unit);
  if (id) copyAddress(fullAddress(location.origin, { slug: MAP.slug, block: id }, heldList().named), say);
  else say(t("这一块还没有保存，保存后才能复制它的链接。"));
}

// 复制链接 of a record of the database `host` (its record's menu: the kit's database/app.js, which named the record first):
// its address as 复制块链接 makes a block's, the database's block and the record's id after it (shared/record-place.mjs), the
// database given an id as a block is where it has none; in the click itself.
function copyRecordLink(host, record) {
  const id = blockId(host);
  if (id) copyAddress(fullAddress(location.origin, { slug: MAP.slug, block: recordPlaceOf(id, record) }, heldList().named), say);
  else say(t("这一块还没有保存，保存后才能复制它的链接。"));
}

// Where a link leads when that is a document of the workspace (links/, shared/page-address.mjs): a
// block of this one is gone to where it stands; another opens in the workbench around the page, which
// has this page save what waits, as for a click in its sidebar, and reads a workbench's address
// (`hash`) on its own list. A page alone in a tab goes there itself, once what waits is saved
// (prepare-close), so that nothing holds it back on beforeunload, and to a workbench's address only
// when the list holds it, as a page in a workbench stays where a link leads nowhere; a page opened on
// its own in a frame (?solo: the 写作偏好 dialog's) opens it in a new tab, the dialog staying.
// `folder`: the project id of the folder a document of another registered folder is in (3e; "" the home workspace's), its
// page's address that one's. `tab`: the reader asked for a tab of its own (Ctrl, ⌘, the middle button) in a window that opens
// documents in tabs (the desktop app's: the workbench's keys said so, session.mjs tabs; TB3): the workbench's open says so.
async function goTo({ slug = null, block = null, hash = null, folder = undefined }, href, tab = false) {
  if (slug === MAP.slug && folder === undefined) {
    if (block) jumpTo(block);
  } else if (SOLO) window.open(href, "_blank", "noopener");
  else if (window.parent !== window) openInWorkbench(hash === null ? { target: slug, block, ...(folder !== undefined ? { folder } : {}) } : { hash }, tab);
  else if (hash === null || (await leadsToPage(hash))) COMMANDS["prepare-close"]().then(() => location.assign(hash === null ? (folder !== undefined ? `${baseOf(folder)}/generated/${slug}.html${block ? `#${encodeURIComponent(block)}` : ""}` : workspaceAddress( `/generated/${slug}.html${block ? `#${encodeURIComponent(block)}` : ""}` )) : href));
}

// The property table of this page (front-bar/): a local folder's Markdown file's front matter, a Gallery document's properties.
const propertyTable = () => createFrontBar({
  slug: MAP.slug, token: MAP.token, say, clearBlocks: () => blocks?.clear(), isEditing: () => editing,
  history: { sideStep, undo: () => undoNow(), redo: () => redoNow() }, // (in its own queue, after what is on its way)
  conflicts: { add: (entry) => conflicts?.add([entry]), remove: (key) => conflicts?.remove(key), show: (node) => conflicts?.show(node) },
  wrote: () => agentChanges?.propertyWrote(),
});

function connectParts() {
  holdPages(thisPage);
  addEventListener("focus", () => holdPages(thisPage));
  connectLinks({
    say, recordStep, hideFormatBar: () => formatting.hide(), active: () => editing && !composing,
    served: (file) => mediaUrl("file", MAP.slug, file), // a link to a file of the folder: where the preview hands it out
    closing: () => menuOpen() || popupOpen() || Boolean(formulaBoxNode() || panelOpen()),
    slug: MAP.slug, own: thisPage, reveal: jumpTo, go: goTo,
    // Typed words that name no document make a subpage of a local folder's Gallery document (S4 of the subpages' plan: in its
    // subpages' folder); 写作偏好 (?solo) and a page of no folder's make none, said so (3e).
    subpage: !SOLO && folderGallery() ? newSubpage : null,
    // The "/" menu's 子页面 on a local folder's Markdown page (S4b): a note made under it, its link put in (links/ enterSubpage).
    note: notesHere() ? newNote : null,
    // A local folder's Gallery document (2b: its main's data-doc-file): a relative link to another document of the folder (.md,
    // .html, .csv…) opened in Gallery, as the folder's Markdown page follows one (folder-links.mjs folderLinkFollower).
    folderLink: folderGallery() ? (href, target = null, link = null, tab = false) => folderFollow({ href, ...(target ? { target } : {}) }, link, tab) : null,
    tabs: () => Boolean(workbench?.tabs?.()),
  });
  // A local folder's Markdown document (its map's profile, docs/folders.md "Editing"): a relative link, an anchor and a
  // wikilink go where the folder's runtime says, as on its read-only page (folder-links.mjs), until links/ knows them.
  // Its read-only atoms' pictures (a badge, a picture amid words), built again from the file as a block opens, shown
  // through the folder's media route as the server shows them (folder-pictures.mjs).
  if (MAP.profile === "markdown") {
    followFolderLinks({
      slug: MAP.slug, say, editing: true,
      show: async (block) => {
        if (block !== "top") return (await jumpTo(block))?.ok === true;
        scrollTo(0, 0);
        return true;
      },
      // A document of another registered folder (`folder`, its project id: the runtime's answer to a link out of this one's) is opened there;
      // without it the workbench looked for it in this page's folder and said 找不到这份文档 (052-across-read).
      open: ({ target, block, folder }, tab = false) => goTo({ slug: target, block, folder }, folder !== undefined ? `${baseOf(folder)}/generated/${target}.html` : workspaceAddress(`/generated/${target}.html`), tab),
      openFile: openFolderFile,
      tabs: () => Boolean(workbench?.tabs?.()),
    });
    // A vault's page (served so: its <html> data-ge-obsidian): its internal links in Obsidian's look (the kit's obsidian.css), those
    // that lead to nothing paler, as the folder's runtime says, the sheet it served kept as the page changes (folder-links.mjs paintFolderLinks).
    paintFolderLinks({ slug: MAP.slug });
    const main = document.querySelector("main");
    if (main) showFolderPictures(main, MAP.slug);
    // A vault's embeds of notes shown opened, read only, as Obsidian's reading view shows them (folder-embeds.mjs).
    showFolderEmbeds({ slug: MAP.slug });
    // Its front matter's property table (front-bar/, docs/folders.md "The properties"): a small editor of its own, whose
    // events stop at the window before the editor's handlers; each change it writes a step of the page's undo, a change the
    // file refused a card of the page's conflict panel, what someone else changed of it marked under review (stage P2f).
    frontBar = propertyTable();
    // A new document's file renamed once by its first title (stage P2c, folder-doc.mjs): the workbench reads its name again
    // as the folder's column does (the server tells it); what the page says of an empty title follows.
    renaming = renameByTitle({ slug: MAP.slug, token: MAP.token, told: () => workbench?.update() });
  }
  // A local folder's Gallery document (2b: its page's main carries data-doc-file, its file id): a new one's file renamed once by
  // its first title too, while it has the name 新建 gave it (data-md-placeholder on its title, served so; folder-doc.mjs). Its
  // properties (the script in its head, their bar served under its big title) the same property table as a Markdown file's
  // front matter (docs/folders.md "The properties"): 添加属性 beside 添加图标, each change written into its head alone.
  if (folderGallery()) {
    if (MAP.token) bindCheckRepair(base => writeOwn({ base }, "/__gallery/workspace/check-repair"));
    renaming = renameByTitle({ slug: MAP.slug, token: MAP.token, told: () => workbench?.update() });
    frontBar = propertyTable();
  }
  // Its wikilinks (a vault's note made a Gallery document keeps [[笔记#标题]] as a read-only atom): followed as a Markdown page's are.
  if (folderGallery()) followWikiAtoms((query, anchor, tab) => folderFollow(query, anchor, tab), () => Boolean(workbench?.tabs?.()));
  // A vault's Gallery document (served so: data-ge-obsidian="gallery"): its wikilinks that lead to nothing paler, as a vault's Markdown
  // page draws them (its own links are Gallery's).
  if (folderGallery()) paintFolderLinks({ slug: MAP.slug });
  connectViews({
    say, recordStep, struct, assetUrl, slug: MAP.slug, unfurl: readPage,
    blocksAt: (host, range, made, kinds) => clipboard.blocksAt(host, range, made, kinds),
  });
  connectFormula({ say, recordStep, active: () => editing && !composing });
  connectChipFills(() => editing);
  connectHints({ editing: () => editing });
}

// Opening: first what this tab left unsaved when it reloaded or crashed (the crash buffer), then
// editing, where the reader was when the page reloaded by itself; what pages that are gone left
// comes after, once the open tabs have answered.
// The kit holds the page's first paint until the report is set up (the kit's styles/base.css; ui.js sets
// data-doc-ready on a frame after DOMContentLoaded, which may come after the editor starts).
// Until then nothing on the page can take the focus, so a workbench hears the page is ready only
// once it shows (else "edit-title" would select the title of a hidden page and keys would go
// nowhere). The kit shows it after 1.2s whatever happens; so does this.
// The kit also says when its drawing is done (data-doc-drawn: charts drawn, nothing left to move).
function reached(attribute) {
  const root = document.documentElement;
  if (root.hasAttribute(attribute)) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      observer.disconnect();
      clearTimeout(timer);
      resolve();
    };
    const observer = new MutationObserver(() => { if (root.hasAttribute(attribute)) done(); });
    observer.observe(root, { attributes: true, attributeFilter: [attribute] });
    const timer = setTimeout(done, 1300);
  });
}

// A frame drawn (the outline shown before enter(): start), or 200ms gone by: a page put out of sight
// meanwhile draws no frame, and its editor does not wait for one.
function painted() {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 200);
    requestAnimationFrame(() => setTimeout(() => {
      clearTimeout(timer);
      resolve();
    }, 0));
  });
}

// In a workbench, showing the report again is the workbench's: this page stops (it commits and
// stores nothing more) and asks; the workbench swaps in a page it loaded out of sight meanwhile, so
// the reader never sees a reload (session.mjs reload). The preview's live reload asks the same way
// when the page does not edit (src/server/routes.mjs).
function handOff() {
  window.__galleryEditReload = () => reloadView(MAP.slug);
  // 整页打开 too (database-full.mjs), as the page is shown again (a write someone else made, the server back): never as the
  // reader opens the document again (__galleryViewNow leaves it out). `caret`: the caret by its words, where its block has no id.
  keepWith(() => ({ modals: modalOps().kept(), databaseFull: fullKey(), caret: caretWords() }));
  // The page stays usable as it goes (`live`, `keys`): the reader's press there and the keys after it go to its field (nothing of the
  // page's own acting on them: ./split-follow.mjs going), carried to the next page. It asks to be shown again as the reader pauses,
  // and they may go on typing at that very moment: until 0.5.5 the workbench made it inert then, 0.3 to 2 s, and a page alone loaded
  // itself over the keys; what was typed meanwhile was gone, nothing said (docs/editor.md "Typed as the page is shown again").
  // `live`: a page that follows in a split window (or asks for the right); the next one waits to be told to write.
  window.__galleryComposing = () => Boolean(follow?.composing()); // the workbench waits for the word an input method composes in the field
  setReloader(() => {
    const live = following || Boolean(follow?.claiming());
    if (workbench) autosave?.close();
    goingAway = true;
    follow?.going();
    if (workbench) workbench.reload(live ? { live: true } : { keys: true });
    else location.reload();
  });
}

// A split window's two views of the file side by side (split-live, ./split-follow.mjs): while the source beside writes, this page
// follows (`following`), and asks for the edit right (the session's edit-here) at the reader's first press, key or focus here, what
// they type meanwhile kept in a field over the caret and put in where the caret was once it writes (the block found again by its text
// around the caret: the source's last words may have changed it); words typed as the page went (shown anew: a write that changed its
// blocks) carried in this tab to the next page of the document (as the page goes: pagehide), which takes them as it starts, as it is
// told to write, and as they come (the storage event: the next page starts before this one goes), put in where it writes, kept
// first of what it puts in where it follows. Words the right never came for are said with 下载成文件 (the document's title the
// file's name), the notice taken away where they were put in after all.
let follow = null;
const carryKey = () => `${MAP.slug}:document`;
function tellHere() {
  try {
    channel?.postMessage(hereSaid(true));
  } catch {}
}
const typedName = () => `${(titleNode() && namedTitle()) || "text"}.txt`;
// Words typed as a page was shown again (`list`, texts) that no page has a place for: listed with what could not be put back (lostKey,
// showLost), once each, until the reader is done with them; said, with 下载成文件, where this browser keeps no such list.
function listUnplaced(list) {
  const listed = new Set(readLost(local, MAP.slug).filter((item) => item.why === "shown").map((item) => item.text));
  const more = list.filter((text) => text && !listed.has(text));
  if (more.length && !keepLost(local, MAP.slug, more.map((text) => ({ why: "shown", text })))) {
    const text = more.join("\n");
    say(t("页面重新显示时打的、没能放回去的字：{0}", text), "error", 30000, { download: { text, name: typedName() } });
  }
}
// This page goes: what was typed in its field carried to the next (split-follow.mjs carryTyped). Shown again, it is listed too until
// that page takes it (carriedHere), so that a reader who closes the tab, or goes to another document, at that very moment finds it
// as the document is next opened.
function carryOn() {
  const typed = follow?.typed();
  if (!typed) return;
  carryTyped(carryKey(), typed);
  if (goingAway) listUnplaced(typed.map((one) => one.text));
}
// What a page of the document that went carried here, taken once; what went too long ago to be put in unasked is listed.
function carriedHere() {
  const list = takeCarried(carryKey(), undefined, (late) => listUnplaced(late.map((one) => one.text)));
  if (list) dropLost(local, MAP.slug, (item) => item.why === "shown" && list.some((one) => one.text === item.text));
  return list;
}
function startFollow() {
  follow = createFollow({
    following,
    ask: () => workbench?.editHere(),
    mark: (role) => { if (workbench) document.documentElement.dataset.splitRole = role; },
    keep: keepCaret,
    put: async (text, kept, back, { focused = false } = {}) => putTyped(text, kept, back, focused),
    say: (text) => say(t("另一栏还没交出编辑，这里打的字没有写进去：{0}", text), "error", 30000, { download: { text, name: typedName() } }),
    unsay: () => settle(),
  });
  addEventListener("pagehide", carryOn, { once: true });
  const adopt = () => { if (!goingAway) void follow?.adopt(carriedHere()); };
  adopt();
  // As the page before this one goes: told by the storage event, a moment later; at once as the keyboard comes here (the workbench gives
  // it as it swaps this page in) and before the first key, so that what is typed next stands after those words.
  addEventListener("storage", (event) => {
    if (event.key === carryKeyOf(carryKey()) && event.newValue !== null) adopt();
  });
  addEventListener("focus", adopt, { once: true });
  addEventListener("keydown", adopt, { capture: true, once: true });
}
// The file shown as the source's last write left it: every write the page's stream told taken in (autosave's known the version told
// last, nothing heard waiting, no pull on its way), waited for up to `ms`. (The source's receipt names the file's version as the
// DocumentService does, the stream as the edit engine does: the two are not compared.) A page shown anew meanwhile carries what the
// reader typed to the next (startFollow).
let reported = null; // the version the page's stream told last (doc-source-changed)
let reportedAt = 0; // when
// News of a write heard at `since` or after (the swap's written: split-role), of a version not `mine` (the page's own last commit:
// its news may come a moment after the swap began, and then it is not the other pane's), waited for up to `ms`.
async function heardSince(since, ms, mine = null) {
  const until = Date.now() + ms;
  const heard = () => reportedAt >= since && (mine === null || reported !== mine);
  while (!heard() && !goingAway && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 15));
  return heard();
}
async function caughtUp(ms) {
  const until = Date.now() + ms;
  const done = () => {
    if (goingAway) return true; // (shown anew: what it shows is no longer the file's)
    const state = autosave?.state;
    return !state || (!state.foreign && !state.pulling && !state.reloading && (reported === null || state.version === reported));
  };
  while (!done() && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 30));
  return done();
}
function keepCaret() {
  const selection = getSelection();
  const range = selection.rangeCount ? selection.getRangeAt(0) : null;
  const host = range ? innerHost(editable(range.startContainer)) : null;
  if (!host) return null;
  const head = document.createRange();
  head.setStart(host, 0);
  head.setEnd(range.startContainer, range.startOffset);
  const offset = head.toString().length;
  const text = host.textContent;
  const box = caretRect(range);
  return { host, index: textHosts().indexOf(host), offset, text, before: text.slice(Math.max(0, offset - 40), offset), after: text.slice(offset, offset + 40), unit: host.closest("[data-block-id]")?.getAttribute("data-block-id") ?? null, rect: box ? { left: box.left, top: box.top, height: box.height } : null };
}
// Where caret `kept` stands in the page as it is now: its text block (changed meanwhile, by the other pane's last write: the caret
// after what that put in at it, placeAfter), or the one holding the same words around it.
function foundCaret(kept) {
  const list = textHosts();
  const both = kept.before + kept.after;
  const unit = kept.unit ? document.querySelector(`[data-block-id="${CSS.escape(kept.unit)}"]`) : null;
  const inUnit = unit ? list.filter((host) => unit.contains(host)) : [];
  const own = kept.host?.isConnected ? kept.host : inUnit.length === 1 ? inUnit[0] : null;
  const text = own?.textContent ?? "";
  // (Still the block it was: the words on one side of the caret in it, or it was empty.)
  if (own && typeof kept.text === "string" && (!kept.text || (kept.before && text.includes(kept.before)) || (kept.after && text.includes(kept.after)))) {
    const change = changeBetween(kept.text, text);
    return { host: own, offset: change ? placeAfter([change], kept.offset) : kept.offset };
  }
  const tries = [own, ...inUnit, list[kept.index], ...list].filter(Boolean);
  for (const host of tries) {
    const text = host.textContent;
    if (text === kept.text) return { host, offset: kept.offset };
    const at = both ? text.indexOf(both) : -1;
    if (at >= 0) return { host, offset: at + kept.before.length };
  }
  const near = tries[0];
  if (!near) return null;
  const at = kept.before ? near.textContent.lastIndexOf(kept.before) : -1;
  return { host: near, offset: at >= 0 ? at + kept.before.length : Math.min(kept.offset, near.textContent.length) };
}
// What the reader typed while the right was on its way, put in as typed (the page's own input: its spaces, its Markdown shortcuts).
// The keyboard taken only where it is in this page now or the caret is to stay here (`focused`): words carried in, or put in once the
// reader went on to the pane beside, go in where the caret was, the keyboard left where the reader is (the editor's input works on
// the selection of a page without the focus; a focus taken would move the workbench's focus pane here, ReportView fromPage).
async function putTyped(text, kept, back, focused = true) {
  if (!text && !back && !focused) return;
  const unplaced = () => {
    if (!text) return;
    listUnplaced([text]);
    showLost();
  };
  if (following) {
    if (text) say(t("另一栏还没交出编辑，这里打的字没有写进去：{0}", text), "error", 30000, { download: { text, name: typedName() } });
    return;
  }
  if (!editing) return void unplaced();
  const at = kept ? foundCaret(kept) : null;
  if (at) {
    if (focused || document.hasFocus()) at.host.focus({ preventScroll: true });
    caretAtOffset(at.host, at.offset);
  }
  if (!text && !back) return;
  const here = () => {
    const selection = getSelection();
    return selection.rangeCount ? innerHost(editable(selection.anchorNode)) : null;
  };
  if (!here()) return void unplaced(); // the block the caret was in is gone, and none is near it
  for (let left = back; left > 0; left--) {
    const host = here();
    if (!host) break;
    if (!(atEdge(host, false) && typing.backspace(host))) document.execCommand("delete");
  }
  text.split("\n").forEach((part, index) => {
    const host = here();
    if (index > 0 && host) typing.split(host);
    if (part) document.execCommand("insertText", false, part);
  });
  showCaret();
}

// The workbench around the page, if any: it hears the page's state and notices, and asks it to save,
// close and show the report again.
function connect() {
  // The look the page shows (字体与布局: its <html>'s, src/shared/document-look.mjs), which the workbench's
  // 更多 marks as chosen; told again when it changes (the kit's ui.js, doc-look-change).
  // `title`: null for a page with no title at all (the workbench names it by its doc.json); "" an untitled one (未命名文档).
  workbench = connectWorkbench({ slug: MAP.slug, snapshot: () => ({ title: titleNode() ? namedTitle() : null, icon: pageIcon(), look: lookOfElement(document.documentElement), state: sessionState(), annotations: annotate?.count(), outline: outlineOpen(MAP.slug), databases: databaseList(), full: fullKey(), unrun: unrunPage() }), commands: COMMANDS, modals: modalOps() });
  if (earlyLink) {
    workbench?.open(earlyLink.place, earlyLink.tab);
    earlyLink = null;
  }
  addEventListener("doc-look-change", () => workbench?.update());
  onFullChange(() => workbench?.update()); // a database over the whole page or back: the workbench's sidebar marks which of the page's rows is the open one
  onOutlineOpen(() => workbench?.update()); // the switch changed in another tab of this origin: the workbench's 目录 follows it (a draft's)
  // A block's context.workspace.open (the kit's runtime/workspace.js): a document, or a block of one, goes
  // where a link to it goes (goTo: in the workbench, its address; on its own, the page once saved); a custom
  // page, the workbench's #@<slug>, or /pages/<slug> once saved.
  addEventListener("doc-open-request", (event) => {
    const { slug = null, block = null, page = null, folder = undefined } = event.detail ?? {};
    event.preventDefault();
    if (page) {
      if (window.parent !== window && !SOLO) workbench?.open({ hash: `@${page}` });
      else COMMANDS["prepare-close"]().then(() => location.assign(workspaceAddress(`/pages/${page}`)));
    } else {
      // A card's row of a registered folder's document (3e: `folder` its folder's project id, "" the home workspace's).
      const there = typeof folder === "string" && folder !== currentFolder() ? folder : undefined;
      goTo({ slug, block, folder: there }, `${there !== undefined ? baseOf(there) : ""}/generated/${slug}.html${block ? `#${encodeURIComponent(block)}` : ""}`);
    }
  });
  relayTo(workbench ? workbench.notice : null, workbench ? workbench.noticeRoom : null); // the workbench shows the page's notices, above the page's bottom panels
  handOff();
  // A page on its own in a frame (?solo: the 写作偏好 dialog's, which no session asks to save) is saved
  // by the frame's owner through this, quietly (the dialog's 保存, which writes its file once the page
  // has saved): what waits goes now; the outcome as Ctrl+S's.
  window.__galleryEditFlush = async () => {
    checkAll();
    return (await autosave?.flush()) ?? "nothing";
  };
}

// The texts of the page's blocks, for checkLeft to look for what a page it recovered showed among (asked only when there is
// something to look for): every block of a long page prepared first, a block that waits being no text the commits know
// (commits.texts() reads the editable ones); the words of one that waits read off the page would not be what the file has
// either (a formula the kit drew, not its TeX).
const shownTexts = () => {
  prepareAll();
  return commits.texts();
};

async function start() {
  hideBlocks(MAP.hidden);
  const view = takeView(MAP.slug);
  given = view;
  // A write heard from here on until handOff (the live script's): what this page was given would be gone with it, its caret too.
  if (window.parent === window) window.__galleryEditReload = () => {
    loadingAgain = true;
    location.reload();
  };
  // Where the reader is, for the workbench as it leaves the page (its state/recall.ts, which hands it back when the
  // reader comes back): the view the page was given while it is not there yet, else viewNow (the caret's block too).
  if (!SOLO) window.__galleryViewNow = () => {
    const now = given && !readerMoved ? given : viewNow();
    return now?.databaseFull ? { ...now, databaseFull: null } : now; // a database over the whole page is not where a reader comes back to
  };
  // Words a source view no longer open left of this document in this browser (B2: its text page's kept words; ./drafts.mjs
  // documentGate): this page writes nothing over them; the read-only document page shows the file instead (?hold=source: the
  // server's, ./folder-page.mjs), those words on its card, until the source view writes them or the reader drops them. Where the
  // editor left words of it too (its crash buffers), this page goes first (`first`): it puts them back as ever, saying the source
  // view's wait (shown again once its own are written, it is held for them). Two sets of the reader's words that do not agree never
  // both wait to be written at once, and neither view's button sends the reader back to the other (shared/handover.mjs draftsGate).
  const gate = await documentGate(MAP.slug, { own: local });
  if (gate.grant === "read" && /^\/~fp-/.test(location.pathname)) return void location.replace(`${location.pathname}?hold=source&why=drafts`);
  const own = await recover({ map: MAP, storage: local, keys: [pendingKey(MAP.slug, TAB)] }); // what this tab left unsaved, put back first
  const notice = own.outdated ? outdatedNotice() : view?.notice; // what a component wrote by a manifest that changed, given up
  const note = (words) => say(words, "note", 6000);
  if (own.sent) return reloadView(MAP.slug, view, own.outdated ? notice : null); // show what was put back
  // What this tab left that could not be put back (the server busy or unreachable, the browser's storage refusing the list
  // of what the file did not take, or another page writing it meanwhile: a duplicated tab's original) stays where it is, for a later page: this
  // page keeps what it does under an id of its own from now on. Under the tab's, a page with nothing to keep took the buffer
  // away (a store, the page left), and its first word typed wrote over it (GPT S1-5a). Not sent again by this page as one a
  // gone tab left, a moment later (below): the next page of the tab, or of the document in another, sends it.
  const keptBack = local.get(pendingKey(MAP.slug, TAB)) !== null ? pendingKey(MAP.slug, TAB) : null;
  if (keptBack) {
    TAB = newTab();
    session.set(keys.tab, TAB);
  }
  // The outline (目录) comes with the page, before its blocks are made editable: it reads the headings
  // by their units' kinds, which enter() marks (captureLayout), marked here first from the map (the same
  // marks); drawn at once while the page's layout is still clean (after enter() its first reading of
  // the window's width and the headings' places laid the whole page out: 24-128 ms), and shown in a
  // frame of its own before enter() holds the main thread (100 ms to 1.5 s on a long report). What
  // enter() changes in the headings its observer sees: it reads them again on the next frame. Where the
  // reader was (a page shown again, a page the workbench came back to) is scrolled to first, by the element that
  // was at the top of the window (the scroll position where it gave none), so that frame has the page and the
  // outline's current row there (restoreView puts it there again once the page edits). A page the workbench came
  // back to may be shown already (it put it there as it swapped it in): this moves nothing then.
  // What the reader keeps of reading this document in this browser (view-state.mjs: a code block folded, wrapped or of a
  // height of their own, a disclosure or a callout opened or closed), drawn over what the file says before the page is scrolled
  // to where the reader was: never written to the file.
  viewState = startViewState({ slug: MAP.slug });
  if (!SOLO) {
    if (view && !readerMoved) (view.top ? goBackTo(window, view) : scrollTo(view.x, view.y));
    markKinds(document, MAP);
    outline = createOutline({ slug: MAP.slug });
    if (outline.shown && !document.hidden) await painted();
  }
  // A press that came before the page could be edited: the caret where it landed (early-start.mjs), over the place it had.
  // Where Chrome took the focus from the page just after it, the focus first back (shared/keep-focus.mjs: by a timer set before this one).
  if (!document.hasFocus() && getSelection().rangeCount > 0) await new Promise((resolve) => setTimeout(resolve));
  const typed = await typedEarly(); // typed in this page before then (one alone, loading itself again: early-keys.mjs), put in below
  const pressed = pressedEarly();
  const clicked = clickedEarly(); // a link clicked before then: followed once the page edits
  enter();
  const restored = view ? restoreView(view) : null;
  // What was typed as the page was shown again: in the page that went first, each where its caret was, then here, at the caret put
  // back, then what followed a press here, at that press.
  if (window.parent === window) for (const one of carriedHere() ?? []) await putTyped(one.text, one.kept ?? null, one.back ?? 0);
  for (const one of typed.filter((one) => !one.pressed)) await putTyped(one.text, null, one.back);
  pressed?.();
  for (const one of typed.filter((one) => one.pressed)) await putTyped(one.text, null, one.back);
  if (clicked && !clicked.keyed) clicked.follow();
  if (notice) note(notice);
  if (gate.why === "first") note(t("源码视图也留下了没写进文件的字，先放回这边的修改；那些字还留在这台电脑上，之后再处理。"));
  checkLeft(local, MAP.slug, shownTexts); // words a page it recovered showed that this one does not
  showLost(); // what could not be put back, at every opening until the reader is done with it
  if (own.offline) say(t("有上次没保存的修改，但现在连不上预览服务器；连上后刷新页面即可放回。"), "error");
  else if (own.left) say(t("有上次没保存的修改还没能放回（文件正在被修改，或预览服务器出错）；稍后刷新页面会再试。"), "error");
  await reached("data-doc-ready");
  await restored; // ready (a workbench may show it now) once where the reader was
  if (view?.databaseFull && !readerMoved) setFull(view.databaseFull, true); // a database over the whole page shown so again
  given = null;
  connect();
  if (clicked?.keyed) void Promise.race([workbench?.keysTold, new Promise((resolve) => setTimeout(resolve, 1000))]).then(clicked.follow); // (in a tab, on the other side: as the workbench says)
  startFollow();
  // The "/" menu laid out once out of sight while the page is idle (slash-menu/ warm): what its first
  // opening paid only then (its words' fonts, its rows' styles) is paid before the reader types a "/".
  (window.requestIdleCallback ?? ((run) => setTimeout(run, 200)))(() => editing && slash?.warm(), { timeout: 2000 });
  if (!view) followHash(); // a page shown again stays where the reader was
  addEventListener("hashchange", () => followHash({ quiet: true }));
  // The way back or forth over a page alone's jumps (jumpTo), its address the same all along.
  addEventListener("popstate", (event) => {
    const state = event.state;
    if (workbench || SOLO || !state || typeof state !== "object") return;
    if (state.docPlace && typeof state.docPlace === "object") showPlace(state.docPlace);
    else if (typeof state.docBlock === "string") revealBlock(state.docBlock, { quiet: true });
  });
  annotate?.start();
  agentChanges?.start();
  const { open, twin } = await openTabs();
  if (twin) { // a duplicated tab: its own id from now on
    TAB = newTab();
    session.set(keys.tab, TAB);
  }
  // What earlier pages of the document committed, made and wrote (this tab's, and those of tabs no longer
  // open), asked of at once where this page opened on another version of the file than they last knew
  // (its cards and list said through the workbench).
  autosave?.opened(open);
  const prefix = pendingKey(MAP.slug, "");
  const left = local.keys().filter((key) => key.startsWith(prefix) && key !== pendingKey(MAP.slug, TAB) && key !== keptBack && !open.has(key.slice(prefix.length)));
  if (left.length === 0) return;
  const others = await recover({ map: MAP, storage: local, keys: left });
  if (others.outdated) note(outdatedNotice());
  if (others.sent) autosave.heard(null, true); // shown once nothing waits here (checked then)
  else checkLeft(local, MAP.slug, shownTexts);
  if (readLost(local, MAP.slug).length > 0) showLost();
}

// Back where the reader was: the scroll position, the detail cards open and the caret in the block
// it was in. Done once the kit has drawn (its charts, which may have moved things) and the scroll
// position is put again. Where the page before this one did not hold the focus (`data-no-focus`, the
// workbench's: a dialog stands open over it, a field holds it) what holds it keeps it, and the keys;
// the caret comes back when the focus does, by anything but a press, which puts it where it lands.
// Where restoreView puts the page, and puts it again once charts are drawn: the view it was given, or
// the place the workbench gives the page as it swaps it in (the `place` command: the reader scrolled
// the page it replaces meanwhile).
// The reader moving the page themselves meanwhile (a wheel, a key, a touch, a press: reading-place.mjs
// onReaderMove, heard from the module's start, before the page shows) stops it: theirs wins.
let restoring = null;
const putBack = () => restoring && (restoring.top ? goBackTo(window, restoring) : scrollTo(restoring.x, restoring.y));
let readerMoved = false;
onReaderMove(window, () => {
  readerMoved = true;
  restoring = null;
});
// The view this page was given (takeView) until it stands there: what it leaves as it goes before then
// (pagehide), rather than where it stands while it is not back yet.
let given = null;

// The editable text a kept view's caret was in (autosave.mjs viewNow), in its block `unit`: the block itself,
// else the how-manieth of its editable texts it was (a table's cell: not the first), else its first (a view
// kept before it said which).
function caretHost(unit, { self, nth }) {
  if (!unit) return null;
  if (self) return unit;
  const hosts = [...unit.querySelectorAll("[contenteditable='true']")];
  const there = Number.isInteger(nth) ? hosts[nth] : null;
  return there && isHost(there) ? there : hosts.find(isHost) ?? null;
}

// The caret by the words around it, for a view kept (viewNow, which says it by its block's id) where its block has none: a document
// nobody has edited in Gallery. Without it the page shown again had no caret, and what the reader typed on went nowhere (0.5.4 too;
// 2026-12-29). A long block's own words are left out: those around the caret find it (foundCaret).
function caretWords() {
  const at = keepCaret();
  if (!at || at.unit !== null) return null;
  return { index: at.index, offset: at.offset, text: at.text.length > 4000 ? null : at.text, before: at.before, after: at.after };
}
// The view for the next page where this one, alone in its tab, is loaded again before it stands where it was put back (loadingAgain):
// the view it was given, the caret where it is by now.
function givenOn(view) {
  const { unit, self, nth, offset } = viewNow();
  const caret = offset === null ? caretWords() : null;
  return editing && (offset !== null || caret) ? { ...view, unit, self, nth, offset, caret } : view;
}

function restoreView({ x, y, top = null, unit, self, nth = null, offset, modals = [], caret = null }) {
  restoring = readerMoved ? null : { x, y, top }; // the way back from another document: by the place the workbench kept (reading-place.mjs)
  const put = putBack;
  put();
  // (The frame itself holding the workbench's focus is no such element: the workbench gave it the focus, coming back to the page.)
  const held = window.frameElement?.hasAttribute("data-no-focus") ? window.frameElement.ownerDocument.activeElement : null;
  const outside = held === window.frameElement ? null : held;
  modalOps().reopen(modals);
  if (outside && outside.ownerDocument.activeElement !== outside) outside.focus(); // taken by a card opened again; asked of a frame that has it still (the page beside), Chrome empties the focus inside it
  const block = unit ? document.querySelector(`[data-block-id="${CSS.escape(unit)}"]`) : null;
  // A long page's text blocks where it is put back and around the caret, where they wait (later.mjs).
  prepareNear();
  if (block) prepareNear(block);
  let host = caretHost(block, { self, nth });
  const found = !host && caret ? foundCaret(caret) : null;
  if (found) [host, offset] = [found.host, found.offset];
  if (host && isHost(host) && offset !== null) {
    const caretBack = () => {
      host.focus({ preventScroll: true });
      caretAtOffset(host, offset);
    };
    if (outside) addEventListener("focus", () => { if (!pressing && host.isConnected && document.activeElement === document.body) caretBack(); }, { once: true });
    else caretBack();
  }
  return reached("data-doc-drawn").then(put); // charts drawn since may have moved things
}

// What pages of this report could not put back into the file (recover: lostKey), the reader's
// words, listed at every opening until the reader says they are dealt with; closing the panel only
// hides it.
const LOST = {
  changed: t("文件里的这一段已被修改，你的版本如下："),
  missing: t("文件里的这一块已被删除，你的版本如下："),
  insert: t("新建的这一块放不进文件（周围的块已被改动或删除）："),
  draft: t("还没写完、没能保存的块："),
  reverted: said(t("被 Agent 的写入改回去的修改，你的版本如下："), t("被外部修改改回去的修改，你的版本如下：")),
  rebase: t("上次没等到保存结果的新块里，后来写的内容："),
  refused: t("没能保存的修改："),
  shown: t("页面重新显示时打的、没能放回去的字："),
  unreadable: t("读不出来的暂存内容："),
};
function showLost() {
  const lost = readLost(local, MAP.slug);
  if (lost.length === 0) return;
  showPanel(t("{0} 处修改没能放回", lost.length));
  for (const item of lost) {
    // What a component wrote, where its block stands on the page: that block holding it, to copy and paste
    // back, as a conflict's card offers it; its parts' insides are no text to read.
    const instance = typeof item.unit === "string" && item.parts ? document.querySelector(`main [data-block-id="${CSS.escape(item.unit)}"]`) : null;
    const block = instance ? pageOfUnit(instance)?.withData?.(instance, item.parts) ?? null : null;
    if (block) {
      panelItem(
        element("p", { text: t("文件里的这一块已被修改：复制你的版本，再粘贴到页面上。") }),
        element("div", { class: "ge-actions" }, textButton(t("复制这一块"), () => { if (!clipboard.copyBlocks([block])) say(t("没能完成，请再试一次。"), "error"); })),
      );
      continue;
    }
    const text = item.text ?? String(item.html ?? "").split(/\n/).map((line) => plainText(line)).filter(Boolean).join("\n");
    panelItem(
      element("p", { text: LOST[item.why] ?? LOST.refused }),
      element("div", { class: "ge-version", text }),
      element("div", { class: "ge-actions" }, textButton(t("复制文字"), () => navigator.clipboard?.writeText(text).then(() => say(t("已复制"))))),
    );
  }
  panelItem(element("div", { class: "ge-actions" }, textButton(t("都处理好了，不再保留"), () => {
    local.remove(lostKey(MAP.slug));
    closePanel();
  }, { primary: true })));
  say(t("有 {0} 处修改没能放回文件，列在右下方：复制保存好再标记处理完。", lost.length), "error"); // said over the panel, which stands first
}

function boot() {
  tellOpened({ slug: MAP.slug, token: MAP.token });
  connectParts();
  addStyle(STYLE);
  // A pointer over the paragraph being edited causes another hit test at every
  // frame. Test that one ordinary paragraph before thousands of following boxes.
  // Its place in the flow and its text rendering stay the same. The isolated main
  // still stands below every overlay. Leave media, links and nested markup alone.
  if (largeMarkdown(MAP)) addStyle(`
    @media screen {
      html[data-ge-editing] main > p[contenteditable="true"]:focus:not(:has(*)) { position: relative; z-index: 1; }
    }
  `);
  // What waits saved first, as for 批注's ids: 下载为图片 and 复制为富文本 read the document's file.
  const flushed = async () => {
    checkAll();
    return (await autosave?.flush()) ?? "nothing";
  };
  // 复制为富文本 (the block menu's, the format bar's, Ctrl+Shift+C over selected words): what is selected as other programs paste it (clipboard/rich.mjs); none on
  // what ?solo shows (写作偏好: no document of a folder).
  const copyRich = SOLO ? null : createRichCopy({ map: MAP, units, say, flush: flushed, kindOf: createBlockInfo({ units, boxes }).kindOf });
  const richBlocks = copyRich && ((targets) => copyRich(clipboard.selectionData({ picked: targets, rich: true })));
  const richText = copyRich && (() => {
    const across = crossText.selected();
    const selection = getSelection();
    return copyRich(across ? clipboard.selectionData({ ...across, rich: true }) : selection.rangeCount > 0 && !selection.isCollapsed ? clipboard.selectionData({ range: selection.getRangeAt(0) }) : null);
  });
  formatting = createFormatting({
    active: () => editing && !composing, say, recordStep, struct, convert: convertHost, cross: crossText,
    turnIntoAll: groupTargets, convertAll: (hosts, type) => convertAll(hosts, type, { select: false }), selectBlocks: (list) => blocks.select(list, { quiet: true }),
    annotates: () => Boolean(annotate?.canSelection()), annotate: () => annotate?.annotateSelection(), notes: !SOLO, // the bar's 批注 (none on ?solo: below)
    richCopy: richText, // 更多's 复制为富文本 and Ctrl+Shift+C
  });
  slash = createSlashMenu({
    convert: convertHost, insertBelow, inline: inlineInsert, composing: () => composing,
    // The "+"'s menu closed: its block's hint is its own again (where it still shows one).
    closed: (host) => { if (host.hasAttribute("data-ge-placeholder")) typing.updatePlaceholder(host); },
    over: () => setTimeout(settleMenu), // after what a row chosen does with the "、" and its query
    stands: () => workbench?.update(), // (what waits is told otherwise while it stands: sessionState)
  });
  atMenu = createAtMenu({
    composing: () => composing, page: thisPage, recordText, recordStep, over: () => setTimeout(settleMenu), say,
    // Its 新建「…」 (0.5.2): a local folder's Gallery document's new page under it, as a page block's box makes one; a Markdown page's
    // note under it, as the "/" menu's 子页面 makes one (a vault's none: its note is made as the pale link is clicked).
    subpage: !SOLO && folderGallery() ? newSubpage : null,
    note: notesHere() ? newNote : null,
  });
  markdown = createMarkdown({ slash, at: atMenu, convert: convertHost, recordStep });
  pageDrop = createPageDrop({ editing: () => editing, active, blocks: () => blocks, page: thisPage, closeTyped, typed: (host) => typing.updatePlaceholder(host) });
  blocks = createBlocks({
    slug: MAP.slug, units, boxes, active, struct, look: lookStep, say, edit: editBlock, turnInto, convert: convertUnit, turnIntoAll: groupTargets, convertAll, add: insert.addAfter, after: insert.paragraphAfter,
    below: insertBelow, belowTypes: belowTargets,
    blank: insert.clickBlank, nest: (units, delta) => pageObjects().some((page) => page.nestBlocks?.(units, delta)),
    keepsHandle: (node) => tables?.holds(node) ?? false,
    addNear,
    // 批注 on blocks: the button beside one (annotate/).
    notes: { can: (units) => annotate?.canBlocks(units) ?? false, at: (unit) => annotate?.markerSpot(unit) ?? null, write: (units) => annotate?.annotateBlocks(units) },
    copyLink: SOLO ? null : copyBlockLink, // what ?solo shows (写作偏好) only its dialog opens: no address leads there
    linkAhead: () => holdPages(thisPage),
    picture: createBlockPicture({ map: MAP, units, say, flush: flushed }), // 下载为图片 (a figure's, a whole block's)
    rich: richBlocks,
    shiftHeadings: shiftAllHeadings, // a heading's level badge: 所有标题增大一级, 所有标题减小一级 (fold/)
  });
  resize = createResize({ units, active, look: lookStep, say, settle, owns: (node) => tables?.owns(node) ?? false });
  gaps = createColumnGaps({ active, struct, look: lookStep, say, settle });
  for (const page of pageObjects()) page.install?.(); // the round "+" at a flowchart node's right, renaming Sheet tabs
  watchKit(MAP.kit); // what comes onto the page from now on brings the files of the kit it uses that the page lacks (kit.mjs)
  tables = createTableEditing({
    active, struct, look: lookStep, selectBlock: (unit) => blocks.select(unit), resizeTable: (event, unit, axis) => resize.startTable(event, unit, axis), say, settle, cellsOf: (data) => clipboard.cellsOf(data), upload: uploadTo, typedKey,
    recordStep,
  });
  selectAll = createSelectAll({ blocks, say, cells: { table: () => tables.selectedTable, clear: () => tables.clear() } });
  createFrame(() => editing);
  createFlags(() => editing);
  // A page of its own in a frame (?solo) has no session, and so no 批注: nothing would show them. A Markdown page's are a Gallery
  // document's (docs/folders.md "Notes on a Markdown file"), its words looked for in the whole page where its blocks no longer hold
  // them, as the server does (searchAll: its blocks' ids are worked out by their words).
  if (!SOLO) annotate = createAnnotate({
    slug: MAP.slug, token: MAP.token, isEditing: () => editing, say, searchAll: MARKDOWN,
    picked: () => blocks?.picked ?? [], wholePage: () => topStep(document).units, crossTexts: () => crossText.texts(),
    unpick() {
      crossText.letGo();
      if (blocks?.picked.length > 0) blocks.clear();
      if (messageKind() === "note") settle();
    },
    // Whether the file holds a block's id (commit.mjs idWritten), and the commit that names it, now (a new one waits for it).
    idWritten: (element) => commits?.idWritten(element) ?? null,
    commitNow: () => autosave?.flush() ?? "nothing",
    // The blocks it is about are named with the next commit (commit.mjs idFor), at once; never one for a block the file has an id of
    // already (every block of a Markdown page: the shadow ids of its view, never in the .md), so that a 批注 alone changes nothing there.
    idFor(element) {
      const named = element.getAttribute("data-block-id") || commits?.idWritten(element);
      const id = commits?.idFor(element) ?? null;
      if (!named) markChanged(true); // a commit names it now
      return id;
    },
    changed: () => workbench?.update(),
    removed: (items) => workbench?.annotationsRemoved(items),
  });
  // Where the reader is (the caret's block, the words and blocks selected), told to the workbench for gallery status.
  if (!SOLO) watchFocus({ picked: () => blocks?.picked ?? [], crossTexts: () => crossText.texts(), tell: (where) => workbench?.focus(where) });
  // Read at once, drawn once the page is ready; commits and autosave are made as the page edits (enter).
  if (!SOLO) agentChanges = createAgentChanges({
    slug: MAP.slug, token: MAP.token, commits: () => commits, autosave: () => autosave, say, session,
    front: () => frontBar, // a local folder's Markdown page's property table, marked too (front-bar/)
    across: crossText, // a selection across blocks, kept on its words as the marks go and come
    flush: async () => {
      checkAll();
      return (await autosave?.flush()) ?? "nothing";
    },
  });
  document.addEventListener("pointerup", (event) => {
    pressing = false;
    formatting.released();
    // A click at an edge of inline code or an entry: the caret on the side it was made on, when the
    // press came down on that text; a press elsewhere that put the caret there (a card's backdrop,
    // which closed it and put the caret at its entry; the page's empty space) leaves it at the stop
    // it is at.
    const selection = getSelection();
    const host = editing && event.button === 0 && selection.rangeCount && selection.isCollapsed ? editable(selection.anchorNode) : null;
    const pressed = pressedText;
    pressedText = null;
    if (host && outOfAtom(event.clientX)) return; // a click beside a formula that put the caret in it
    if (!host || !textFilters(host)) return;
    if (pressed && (pressed === host || pressed.contains(host))) codeClick(host, event.clientX);
    else settleCodeEdge(host);
  }, true);
  document.addEventListener("focusin", passTab, true);
  document.addEventListener("compositionstart", (event) => {
    // On an empty formula block (an input method that sends no key before it): the block selected, as a
    // key there selects it (onKeydown), and the composition has no text to go into. On one drawn, whose
    // chip is all it holds, the browser begins none, and what it puts in is refused as anything typed
    // there is (components/math/page.mjs).
    const host = editing ? hostOf(event) : null;
    if (texOnly(host)) return void blocks.select(unitElement(host));
    // The text before anything is composed (what is selected still there), for the spaces the commit strands
    // (typing/spaces.mjs): nothing is taken out while it is composed.
    if (host && textFilters(host) && !typedFor(host)) typing.spaces.before(host, "composition");
    else typing.spaces.forget();
    composing = true;
    composedIn = host;
    composedText = "";
    formatting.hide();
    atMenu.follow(); // its hint goes
  }, true);
  document.addEventListener("compositionupdate", (event) => { composedText = event.data ?? ""; }, true);
  document.addEventListener("keyup", compositionOver, true); // a composition no compositionend ended: the key after it (compositionOver)
  addEventListener("resize", () => {
    formatting.schedule();
    atMenu.follow();
  });
  // The workbench took the focus: no menu stays, holding commits back, where no press reaches it, and a
  // formula's box goes as for a press elsewhere. Another window taking it leaves the box, for what is copied there.
  addEventListener("blur", () => {
    closeTyped();
    if (window.frameElement?.ownerDocument.hasFocus()) keepPanels();
  });
  document.addEventListener("keydown", onKeydown, true);
  document.addEventListener("beforeinput", onBeforeInput, true);
  document.addEventListener("input", onInput, true);
  document.addEventListener("compositionend", onCompositionEnd, true);
  document.addEventListener("paste", (event) => {
    compositionOver(event);
    if (annotate?.holds(event.target) || keptByComponent(event.target)) return; // a 批注's card is a field of its own, and so is what a component keeps
    spacesBefore(event, "paste"); // what the paste replaces may strand a space (clipboard/ insertNodes, typing/spaces.mjs)
    if (!atMenu.paste(event)) clipboard.paste(event);
  }, true);
  const copied = (event) => {
    if (annotate?.holds(event.target) || keptByComponent(event.target)) return;
    if (event.type === "cut") {
      spacesBefore(event, "input"); // the cut deletes as typing does (execCommand: no beforeinput)
      const host = editing ? hostOf(event) : null;
      if (host) breaksBefore(host); // and may leave a line break before a chip (typing/chip-breaks.mjs)
    }
    clipboard.copy(event);
  };
  document.addEventListener("copy", copied, true);
  document.addEventListener("cut", copied, true);
  document.addEventListener("selectionchange", onSelectionChange);
  document.addEventListener("mouseover", scheduleHint, true);
  document.documentElement.addEventListener("mouseleave", hideHint); // a pointer gone into a workbench moves nothing here
  document.addEventListener("mousemove", (event) => {
    trackPointer(event);
  }, { passive: true, capture: true });
  document.addEventListener("pointerdown", onPointerDown, true);
  // A press beside a line of text on its block's empty space puts the caret where that line is
  // nearest, where the browser would put it elsewhere (caret.mjs besideLine); one at an edge of
  // inline code, on the side of the edge it was made on at once (typing/code-edges.mjs codePress);
  // one in a block holding chips of the text, for a drag to go by whole chips (chipsPress). The press
  // is the editor's then, and so is a drag from it (followPress). A triple click in such a block selects
  // its paragraph (chipsParagraph), where Chrome's selected one chip's pieces.
  document.addEventListener("mousedown", (event) => {
    if (editing && event.button === 0 && !event.shiftKey && event.detail >= 3) {
      const host = editable(event.target);
      const paragraph = host && chipsParagraph(host, event.clientX, event.clientY);
      if (!paragraph) return;
      event.preventDefault();
      host.focus({ preventScroll: true });
      select(paragraph);
      return;
    }
    const host = editing && event.button === 0 && !event.shiftKey && event.detail < 2 ? editable(event.target) : null;
    if (!host) return;
    const place = besideLine(host, event.clientX, event.clientY) ?? chipsPress(host, event.clientX, event.clientY);
    if (place) {
      event.preventDefault();
      host.focus({ preventScroll: true });
      selectAt(place, event.clientY);
      followPress(host, place);
      return;
    }
    const stop = textFilters(host) && codePress(host, event.clientX, event.clientY);
    if (!stop) return;
    event.preventDefault();
    followPress(host, stop);
  }, true);
  addEventListener("scroll", (event) => {
    hideHint();
    if (formatting.visible) formatting.schedule();
    if (slash.host && !slash.contains(event.target)) slash.update(); // it follows its block
    if (atMenu.host && !atMenu.contains(event.target)) atMenu.follow();
  }, { passive: true, capture: true });
  // Files and pictures dragged in from outside the page: blocks where the line shows (drop-in/); anything
  // else let go in a block's text goes nowhere, as before.
  createDropIn({ editing: () => editing, active, blocks: () => blocks, say });
  // A click goes first to the component of what it came down on: a code block's fold arrow or wrap
  // button (an edit), a disclosure's title being typed in, a tab being renamed.
  document.addEventListener("click", (event) => {
    if (editing && pageAt(event.target)?.click?.(event)) return;
    const link = editing ? linkOf(event.target) : null;
    if (link) followLink(event, link);
  }, true);
  // Keep the editor UI usable while a modal dialog is open.
  // What stands at the page's bottom beside its content (the notices, the panel of lost texts, the cards of conflicts) is
  // the page's beside details at its side (ui.mjs layer's beside).
  new MutationObserver(() => {
    const target = layer();
    const beside = layer({ beside: true });
    for (const node of [noticeNode(), panelNode(), conflicts?.node()]) if (node && node.parentNode !== beside) beside.append(node);
    for (const node of [formatting.node, ...linkNodes(), formulaBoxNode(), panelOpen()?.panel, ...slash.nodes, ...atMenu.nodes, ...blocks.nodes, ...resize.nodes, ...gaps.nodes, ...tables.nodes, ...pageObjects().flatMap((page) => page.nodes ?? [])]) if (node && node.parentNode !== target) target.append(node);
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open", SURFACE_MARK] }); // a dialog opened, a surface of the document's shown (ui.mjs layer)
  // `other`: the server says the text is no write of its own (someone else's), whatever version the page wrote a moment ago;
  // `early`: told while its writer writes on (src/server/announce.mjs), which the page takes in only as far as it can without
  // committing first (autosave.mjs heardEarly).
  // `source`: the reader's write of the file's source (B3: its source view, in another window or on another computer): no step of
  // this page's undo knows what it changed, so none is kept (Q13 of the workbench plan: undo is never carried across the views).
  window.addEventListener("doc-source-changed", (event) => {
    if (event.detail?.version) {
      reported = event.detail.version; // (split-live: caughtUp, heardSince)
      reportedAt = Date.now();
    }
    if (event.detail?.source === true) history.clear();
    autosave?.heard(event.detail?.version ?? null, false, Date.now(), event.detail?.other === true, undefined, event.detail?.early === true);
  });
  window.addEventListener("doc-assets-changed", () => say(t("页面的样式或编辑器已更新，刷新页面即可看到。"), "note", 6000));
  // A component package the page holds an instance of changed: what it runs of it is another page's.
  window.addEventListener("doc-components-changed", () => autosave?.reloadSoon());
  // What the reader's settings offer changed: the menus follow, and no page is shown again for it.
  window.addEventListener("doc-settings-changed", (event) => hideBlocks(event.detail.hidden));
  // Only while something waits: it is in the crash buffer too, so this is a courtesy. None as the page loads itself again (the
  // reloader, handOff), which takes no more edits by then: staying would leave the reader a page that does nothing.
  window.addEventListener("beforeunload", (event) => {
    const state = autosave?.state;
    if ((goingAway || loadingAgain) && !state?.unstored) return;
    if (((state && (state.waiting > 0 || state.syncing) && !state.reloading) || heldBack()) && !released) event.preventDefault();
  });
  // Closing the page: keep what waits and try a last commit. Hiding it: commit now.
  window.addEventListener("pagehide", () => {
    // Where the reader is, for the page the workbench shows again when it loads anew (shared/kept-view.mjs).
    if (!SOLO) leaveView(MAP.slug, given ?? viewNow());
    if (loadingAgain && !goingAway) keepView(MAP.slug, given ? givenOn(given) : viewNow());
    flushHeld();
    checkAll();
    autosave?.leave();
    annotate?.leave();
    agentChanges?.leave();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden || !autosave) return;
    checkNow();
    autosave.flush();
  });
  // Once the shared kit has rendered formulas.
  setTimeout(start, 0);
}

if (document.readyState === "complete") onceOpened(boot);
else window.addEventListener("load", () => onceOpened(boot), { once: true });
