import { t } from "../../../shared/i18n/index.mjs";
import { Z } from "../../../shared/layers.mjs";
import { said as whose } from "../outside.mjs";
import { addStyle, element } from "../ui.mjs";
import { editsBy } from "./gone-words.mjs";

// The page of a document under review as it was before the Agent's changes (docs/editor.md "Agent's changes"): what the
// bar's +N switch off shows. The server renders the review's baseline as a recent version's page is rendered (the kit,
// the same styles and fonts, its scripts, no editor, frozen, nothing written: the preview's ?present&review=<key>,
// editor/service.mjs reviewShown), what the Agent took out of it marked for the −N switch (version.mjs, in red), and the
// page shows it in a frame of its own over itself, in the window's size, under the bar and the other panels: every block
// as the page draws one (a table, a chart, a list, a Sheet), nothing of it in the document, so nothing of it is ever
// committed, undone, copied as the page's or searched. The page under it stays as it is, its document untouched.
//
// The reader stays where they were: every block of the baseline that stands in the file now carries how the page finds
// it (`data-ge-pair`: source/changes.mjs markedBefore), and as the frame comes in it is scrolled so that the block at the
// window's top stands where the page's own does; while it shows, the page under it is kept scrolled to what the frame
// shows (its scrollbar away meanwhile: only the frame's shows), so that going back, a page shown anew in its place (a
// write of someone else's, 撤回) and the workbench's reading place all start where the reader was; and the frame follows
// the page when something else moves that (the workbench's search revealing a block). A frame of a newer review (the
// Agent wrote more, a commit of another tab) is loaded out of sight and swapped in once drawn, at the same scroll. It is
// read-only: a key, a paste or a drop that would edit, in it or on the page under it, does nothing but say so (once
// every few seconds); in it, the keys that move, scroll, select and copy do what they do on any page. It follows the
// page's theme, and the page's room (mirrorMargin): its column as wide and as far in as the page's at every width.
// Opened on a page starting with the switch off, the page's blocks are hidden from its first draw until it is drawn, so
// they do not flash in between. Printed, the page as the file has it.

const STYLE = `
  /* The window's size whether or not the page under it has its scrollbar (100vw, 100vh): taking that away does not lay it out again. */
  .ge-changes-before { position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; border: 0; margin: 0; padding: 0; z-index: ${Z.before}; background: transparent; display: block; }
  .ge-changes-before[data-pending] { opacity: 0; pointer-events: none; }
  @media print { .ge-changes-before { display: none; } }
`;
// While the frame shows, the page under it does not scroll by itself and has no scrollbar of its own, the room its scrollbar
// took its padding on the right meanwhile, as when a detail card holds it still (the kit's dialog.css, --doc-page-bar): it is
// not laid out again, and the bar, the notices and the panels stay where they were, the frame's own scrollbar where its was.
// Starting under it, its blocks are not shown until it is drawn. Both !important: over whatever the kit says of the root
// and of main.
const hold = (room) => `@media screen { :root { overflow: hidden !important;${room > 0 ? ` padding-right: ${room}px !important; --doc-page-bar: ${room}px;` : ""} } }`;
const COVER = "@media screen { main { visibility: hidden !important; } }";
const DRAWN_MOST = 15000; // ms a frame is waited for before the page says it could not show it
const LOOK_EVERY = 40; // ms between two looks at whether it is drawn
const SAID_EVERY = 4000; // ms between two notes that it cannot be edited
// What would edit the page under it, or would be taken for an edit of the frame's page.
const EDITS = ["keydown", "beforeinput", "paste", "drop"];

// The page's rules of its room (page/margin.mjs: MARGIN_STYLE, the editor's gutters, the block handle's room either side of the
// column in place of the kit's narrow ones; the room sheet, the outline's and the cards' room while they take some, by the root's
// data-ge-margin), which the frame's page, served with no editor, has none of: copied into it and kept so, so that its column
// stands where the page's does at every width (the feedback of 2026-12-04 on 0.4.1: on a narrow window the page as it was
// before came in nearly the window's width, the kit's 16 to 24px gutters, the page's own 64).
const MARGIN_SHEETS = "style[data-ge-margin-style], style[data-ge-margin-room]";
function mirrorMargin(frame) {
  let doc = null;
  try { doc = frame.contentDocument; } catch {}
  if (!doc?.head || !doc.documentElement || doc.URL === "about:blank") return;
  const css = [...document.head.querySelectorAll(MARGIN_SHEETS)].map((node) => node.textContent).join("\n");
  let sheet = doc.head.querySelector("style[data-ge-before-margin]");
  if (!sheet) {
    sheet = doc.createElement("style");
    sheet.setAttribute("data-doc-dev", "");
    sheet.setAttribute("data-ge-before-margin", "");
  }
  if (sheet.textContent !== css) sheet.textContent = css;
  if (!sheet.isConnected) doc.head.append(sheet); // after the kit's: its gutters over the kit's, as on the page
  const on = document.documentElement.hasAttribute("data-ge-margin");
  if (doc.documentElement.hasAttribute("data-ge-margin") !== on) doc.documentElement.toggleAttribute("data-ge-margin", on);
}

// Whether a frame's page is there to look at: drawn by the kit (data-doc-ready), or loaded and no kit's page at all (the server's answer of a review gone).
function loaded(frame) {
  try {
    const doc = frame.contentDocument;
    if (!doc || doc.URL === "about:blank" || !doc.documentElement) return null;
    if (doc.documentElement.hasAttribute("data-doc-ready")) return doc.querySelector(".doc-page") ? "drawn" : "failed";
    return doc.readyState === "complete" && !doc.querySelector(".doc-page") ? "failed" : null;
  } catch {
    return "failed";
  }
}
const shows = (node) => node.isConnected && node.getClientRects().length > 0;

/**
 * resolve(): a function that finds the page's block a `data-ge-pair` names (made anew for each use: the page's blocks as they
 * are then); say(text, kind): a notice; failed(address): the frame of `address` could not be shown. Returns { show(address,
 * { red, cover }), marks(red), reveal(id), hide(), leave(), shown, state }.
 */
export function createBefore({ resolve, say, failed }) {
  let shown = null; // { frame, address } the one showing
  let pending = null; // { frame, address, stop } the one loading out of sight
  let red = true; // whether what the Agent took out is marked (the −N switch)
  let said = 0;
  let syncing = 0;
  const sheet = element("style", { "data-doc-dev": "", "data-ge-changes-before": "" });
  const rules = { hold: null, cover: false }; // hold: the page's scrollbar room (px) while the frame shows
  function writeRules() {
    const css = [rules.hold !== null ? hold(rules.hold) : "", rules.cover ? COVER : ""].filter(Boolean).join("\n");
    if (sheet.textContent !== css) sheet.textContent = css;
    if (css && !sheet.isConnected) document.head.append(sheet);
    if (!css && sheet.isConnected) sheet.remove();
  }

  const windowOf = (frame) => {
    try { return frame.contentWindow; } catch { return null; }
  };
  const theme = () => document.documentElement.dataset.docEffectiveTheme ?? null;
  function tell(frame) {
    const view = windowOf(frame);
    try {
      view?.dispatchEvent(new CustomEvent("doc-theme-request", { detail: { theme: theme() } })); // the kit's ui.js
      view?.dispatchEvent(new CustomEvent("doc-history-marks", { detail: { shown: red } })); // version.mjs
    } catch {} // going: nothing to tell
  }
  const themed = () => {
    for (const each of [shown, pending]) if (each) tell(each.frame);
  };
  addEventListener("doc-theme-change", themed);
  // The page's room laid out again (the window resized, the workbench's sidebar dragged, the outline or a card of 批注 coming or
  // going: margin.mjs tells each by a resize): the frames' too.
  const roomed = () => {
    for (const each of [shown, pending]) if (each) mirrorMargin(each.frame);
  };
  addEventListener("resize", roomed);

  // ---------- the same place in both ----------
  // The blocks of the frame's page that stand on the page too, each with the page's own: [[theirs, ours]], in the frame's order;
  // found once for a frame, and again once a block of the page's went (someone else's write taken in where it stands, which
  // brings a frame of its own too).
  let paired = null; // { doc, pairs }
  function pairsOf(doc) {
    if (paired?.doc === doc && paired.pairs.every(([, ours]) => ours.isConnected)) return paired.pairs;
    const find = resolve();
    const pairs = [];
    for (const node of doc.querySelectorAll("[data-ge-pair]")) {
      let ref = null;
      try { ref = JSON.parse(node.getAttribute("data-ge-pair")); } catch {}
      const own = ref ? find(ref) : null;
      if (own) pairs.push([node, own]);
    }
    paired = { doc, pairs };
    return pairs;
  }
  // The pair to hold still: of those both sides show, the one whose top is nearest the top of `side`'s window (0: the frame's,
  // 1: the page's), its block reaching into it; null for none.
  function anchorOf(pairs, side, height) {
    let best = null;
    let nearest = Infinity;
    for (const pair of pairs) {
      const node = pair[side];
      if (!shows(node)) continue;
      const rect = node.getBoundingClientRect();
      if (rect.top > height) break; // the rest are further down
      if (rect.bottom <= 0 || !shows(pair[1 - side])) continue;
      if (Math.abs(rect.top) < nearest) {
        nearest = Math.abs(rect.top);
        best = pair;
      }
    }
    return best;
  }
  // One scrolled so that its block of the pair at the top of the other (`side`: 0, the frame, which the page follows;
  // 1, the page, which the frame follows) stands where that one does.
  function follow(frame, side) {
    const view = windowOf(frame);
    const doc = frame.contentDocument;
    if (!view || !doc) return;
    const pair = anchorOf(pairsOf(doc), side, side === 0 ? view.innerHeight : innerHeight);
    if (!pair) return;
    const [theirs, ours] = pair;
    const shift = side === 0 ? ours.getBoundingClientRect().top - theirs.getBoundingClientRect().top : theirs.getBoundingClientRect().top - ours.getBoundingClientRect().top;
    if (Math.abs(shift) < 0.5) return;
    if (side === 1) return void view.scrollBy(0, shift);
    scrollBy(0, shift);
    steered = scrollY; // the page's scroll event this makes is no move of the reader's
  }
  // While the frame shows, the page under it follows what it shows, a frame after it scrolls; and the frame the page, when the
  // page was moved by something else (the workbench's search revealing a block, a jump to a link's block).
  let steered = null;
  const keepUp = () => {
    if (syncing || !shown) return;
    syncing = requestAnimationFrame(() => {
      syncing = 0;
      if (shown) follow(shown.frame, 0);
    });
  };
  const moved = () => {
    if (!shown) return;
    if (steered !== null && Math.abs(scrollY - steered) < 1) return;
    steered = null;
    follow(shown.frame, 1);
  };
  addEventListener("scroll", moved, { passive: true });

  // ---------- read-only ----------
  const note = () => {
    if (Date.now() - said <= SAID_EVERY) return;
    said = Date.now();
    say(whose(t("这是 Agent 修改前的样子，不能编辑。点绿色的数字回到修改后的样子"), t("这是外部修改前的样子，不能编辑。点绿色的数字回到修改后的样子")), "note");
  };
  // On the page under it: what would edit its blocks does nothing (the bar and the panels are not in them).
  const underneath = (event) => {
    if (!shown) return;
    const target = event.target instanceof Node ? event.target : null;
    if (!target || !document.querySelector("main")?.contains(target)) return;
    if (event.type === "keydown" && !editsBy(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    note();
  };
  for (const type of EDITS) addEventListener(type, underneath, true);
  // In the frame, which edits nothing: a key that would type there (a character, Backspace, Delete, Enter, an input
  // method's), a paste or a drop says so; the keys that move, scroll, select or copy do what they do on any page.
  const TYPES = /^(Backspace|Delete|Enter)$/;
  const typing = (event) => {
    if (event.type === "keydown" && !(((event.key.length === 1 && event.key !== " ") || TYPES.test(event.key) || event.key === "Process") && !event.ctrlKey && !event.metaKey && !event.altKey)) return;
    if (event.type !== "keydown") event.preventDefault();
    note();
  };

  // ---------- coming and going ----------
  function load(address) {
    const frame = element("iframe", { class: "ge-changes-before", "data-doc-dev": "", "data-pending": "", title: whose(t("Agent 修改前的样子"), t("外部修改前的样子")), src: `${address}${red ? "" : "&marks=off"}` });
    addStyle(STYLE);
    document.body.append(frame);
    const entry = { frame, address, stop: () => {} };
    let tick = 0;
    let timer = 0;
    // Looked at every LOOK_EVERY ms (a timer, not a frame: a page out of sight draws none) and as it loads; past DRAWN_MOST
    // given up, but never while the page is out of sight (its frame draws nothing then either).
    const look = () => {
      clearTimeout(tick);
      mirrorMargin(frame); // as soon as its page is there: laid out by the page's room from its first draw
      const state = loaded(frame);
      if (state === "drawn") return void drawn(entry);
      if (state === "failed") return void give(entry);
      tick = setTimeout(look, LOOK_EVERY);
    };
    const wait = () => {
      timer = setTimeout(() => (document.hidden ? wait() : give(entry)), DRAWN_MOST);
    };
    wait();
    frame.addEventListener("load", look);
    tick = setTimeout(look, LOOK_EVERY);
    entry.stop = () => {
      clearTimeout(tick);
      clearTimeout(timer);
      frame.removeEventListener("load", look);
    };
    return entry;
  }
  function give(entry) {
    entry.stop();
    if (pending !== entry) return;
    pending = null;
    entry.frame.remove();
    rules.cover = false;
    writeRules();
    failed(entry.address);
  }
  // Drawn: its theme and marks told, scrolled where the reader is, then, two frames on, swapped in.
  function drawn(entry) {
    entry.stop();
    if (pending !== entry) return;
    const { frame } = entry;
    tell(frame);
    mirrorMargin(frame);
    const view = windowOf(frame);
    for (const type of EDITS) view?.addEventListener(type, typing, true);
    view?.addEventListener("scroll", keepUp, { passive: true });
    view?.addEventListener("resize", keepUp, { passive: true });
    if (shown) view?.scrollTo(0, windowOf(shown.frame)?.scrollY ?? 0); // a newer review of the same page
    else follow(frame, 1);
    const swap = () => {
      if (pending !== entry) return;
      pending = null;
      shown?.frame.remove();
      shown = entry;
      frame.removeAttribute("data-pending");
      if (rules.hold === null) rules.hold = Math.max(0, innerWidth - document.documentElement.clientWidth);
      rules.cover = false;
      writeRules();
      // The page under it has its caret no more: a key goes to nothing there.
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.closest("main")) active.blur();
      keepUp();
    };
    try {
      view.requestAnimationFrame(() => view.requestAnimationFrame(swap));
    } catch {
      requestAnimationFrame(() => requestAnimationFrame(swap));
    }
  }

  return {
    get shown() { return Boolean(shown); },
    /** What shows, for the tests: { shown, pending, address }. */
    get state() { return { shown: Boolean(shown), pending: Boolean(pending), address: shown?.address ?? pending?.address ?? null }; },
    /**
     * The page as it was before shown, of `address` (the review's `before`): loaded unless it shows or loads already; `red`,
     * what the Agent took out marked; `cover`, the page's blocks hidden until it is drawn (the page starting under it).
     */
    show(address, { red: marked = true, cover = false } = {}) {
      if (red !== marked) this.marks(marked);
      if (shown?.address === address || pending?.address === address) return;
      pending?.stop();
      pending?.frame.remove();
      if (cover && !shown) {
        rules.cover = true;
        writeRules();
      }
      pending = load(address);
    },
    /**
     * The block of the frame shown whose id is `id` brought into sight, the page under it following (查看 of the deleted
     * blocks the reader had just written: index.mjs viewMine); nothing where none shows.
     */
    reveal(id, { behavior = "auto" } = {}) {
      let node = null;
      try { node = typeof id === "string" ? shown?.frame.contentDocument?.querySelector(`[data-block-id="${CSS.escape(id)}"]`) : null; } catch {}
      node?.scrollIntoView({ block: "center", behavior });
    },
    /** What the Agent took out marked or not, in what shows and what loads. */
    marks(marked) {
      red = marked;
      themed();
    },
    /** The page's own shown again, where the frame was scrolled to. */
    hide() {
      if (pending) {
        pending.stop();
        pending.frame.remove();
        pending = null;
      }
      cancelAnimationFrame(syncing);
      syncing = 0;
      rules.cover = false;
      if (!shown) return void writeRules();
      rules.hold = null;
      writeRules(); // the page's scrollbar back first, then its place
      follow(shown.frame, 0);
      shown.frame.remove();
      shown = null;
    },
    /** The page goes. */
    leave() {
      removeEventListener("doc-theme-change", themed);
      removeEventListener("resize", roomed);
      removeEventListener("scroll", moved);
      for (const type of EDITS) removeEventListener(type, underneath, true);
      pending?.stop();
    },
  };
}
