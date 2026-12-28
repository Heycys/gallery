import { OLD_PROTOCOL, PROTOCOL, PROTOCOLS, VERSION, keyCombo } from "../../shared/session.mjs";
import { lookOf, lookOfElement } from "../../shared/document-look.mjs";
import { keepFocus } from "../../shared/keep-focus.mjs";
import { still } from "./ui.mjs";
import { muted } from "./quiet.mjs";

// The report page inside a workbench (an iframe of the same origin): it answers a few commands and
// tells the workbench its state, never the report's content. Nothing happens when the page is not
// embedded. The protocol is src/shared/session.mjs; how a workbench uses it, docs/workbench.md.
//
// A message counts only from the parent window, of this exact origin and protocol. A command names the
// report it is meant for: one for another report (the iframe went to another page meanwhile) is
// refused. Every command gets exactly one reply, once it is done. Besides the editor's commands the
// session itself answers six: `theme` (show the report light or dark, or as the reader chose, without
// storing it), `look` (show the document in a look, 字体与布局: { look }, src/shared/document-look.mjs; the
// workbench writes it into doc.json), `keys` (key combinations to hand to the workbench when the page does not use them),
// `scroll-top` (back to the top when scrolled down), `record-tool` and `record-edge` (below) and `close-card` (the detail card on top closes as a
// press on its backdrop closes it: the workbench asks on a press on its own bars, or Esc there, while
// the page says a card is open, `card` in what it sends). A card stands in the middle of the
// workbench's window, not of the frame (centreCards, below). A block's 允许访问 (doc-net-consent, the kit's)
// is sent as `consent`. The bar of a database's record details at the side is handed to the workbench's top
// bar (doc-record-band, below), a press on its tools coming back as `record-tool`, the pointer on its edge there as `record-edge`.

/**
 * Whether the document has what Gallery does not run on its page (a script that is no chart's, an inline handler, a javascript: link): the
 * server's judgement (src/server/trusted-page.mjs trustView), which it marks the page with (<meta name="gallery-unrun">). The workbench's 隔离预览
 * is offered only then (`unrun` of the state it is told).
 */
export const unrunPage = () => [...document.getElementsByTagName("meta")].some((meta) => meta.matches('meta[name="gallery-unrun"]'));

/** A page opened in a frame on its own (?solo), not as the workbench's report: no session, its own notices. */
export const SOLO = new URLSearchParams(location.search).has("solo");
/**
 * slug: the report's; snapshot(): { title, state } (state: STATE_FLAGS of src/shared/session.mjs);
 * commands: name -> async (message) => result ({ ok, … }); modals: what stands open over the page
 * (`modalOps`, page-objects.mjs: open(), listen(listener), closeTop()).
 * Returns { update() (call it when the state may have changed), notice({ text, tone, hold, room }) (the
 * workbench shows it: a toast, `room` px above the frame's bottom, what the page's bottom panels take;
 * text "" takes it away), noticeRoom(room) (that room changed: the workbench's toasts stand above it),
 * reload() (the workbench shows the report
 * again in a new page, swapped in once drawn), focus({ caret, selection }) (where the reader is: the block the caret is in, the
 * words or blocks selected; the workbench reports it to the server, gallery status), annotationsRemoved(items) (批注 deleted in the page:
 * the workbench says so and offers them back), open({ target, block } or { hash }) (the workbench
 * goes to another document), jump({ block, place }) (a link goes to a block of this page: the
 * workbench adds a history entry, `place` where the reader was, for the way back: `show-place`),
 * subpage({ doc, dir }) (a subpage was made under this one, a page block's box or a Markdown page's "/" 子页面: `doc` its file id,
 * `dir` its folder, this page's subpages'; the sidebar opens this page's row and reads that folder again) }, or null when not
 * embedded, or opened on its own in a frame of the
 * workbench (?solo: the 写作偏好 dialog's page, which talks to no session).
 */
export function connectWorkbench({ slug, snapshot, commands, modals }) {
  if (window.parent === window || SOLO) return null;
  keepFocus(window); // a document's page has it from its start (page-pipeline.mjs); a second one finds nothing left to do
  centreCards(modals);
  const parentOrigin = location.origin;
  // The id the workbench speaks (src/shared/session.mjs, OLD_PROTOCOL): null until its first command,
  // and meanwhile every message goes under both, so that a workbench of either version hears it.
  let spoken = null;
  const send = (type, fields, protocols = spoken ? [spoken] : [PROTOCOL, OLD_PROTOCOL]) => {
    for (const protocol of protocols) window.parent.postMessage({ protocol, v: VERSION, type, slug, ...fields }, parentOrigin);
  };
  // The states told are numbered (`turn`): one handed over at once comes before those posted earlier that are still on their way,
  // which say what is past (the workbench drops them).
  let turn = 0;
  let asked = 0; // when the page last asked for the top bar's field to have the focus (its bar's `find.focus`)
  const sendState = (fields) => {
    const said = { ...fields, turn: ++turn };
    const focus = fields.bar?.find?.focus ?? 0;
    if (focus > asked) {
      asked = focus;
      atOnce({ type: "state", ...said });
    }
    send("state", said);
  };
  // Ctrl+F in a table: its field, which stands in the workbench's top bar, has the focus before the next key comes. Told as an
  // event on this frame's element (gallery-session), as the record band below, there and then: a message is heard after the keys
  // already pressed, and those went to no field (a quick hand's first letters, a slow machine's; 2026-12-28), an input method's
  // first among them. The message goes too, for a workbench that does not know the event.
  function atOnce(fields) {
    try {
      const frame = window.frameElement;
      const outer = frame?.ownerDocument.defaultView;
      if (!outer) return;
      frame.dispatchEvent(new outer.CustomEvent("gallery-session", { detail: outer.JSON.parse(JSON.stringify({ protocol: spoken ?? PROTOCOL, v: VERSION, slug, ...fields })) }));
    } catch { /* a frame of another origin's page, or one taken away: the message says it */ }
  }
  let last = null;
  let told = null; // the state last sent
  // A card opened, or the last one closed, is told at once, as any change of the state (the workbench covers
  // its bars, takes Esc and a press for it); and again once its fade (the kit's dialog.css: the card and its
  // backdrop, in one) has started, with the time it started (`cardAt`, on the clock the pages of a browser
  // share: performance.timeOrigin + startTime, ms since the epoch), from which the workbench's underlay fades,
  // on the same curve, not from when it heard. A browser starts an animation as the frame that shows it is
  // drawn, and a card's first frame takes a while: the workbench's own fade started a frame or three after the
  // backdrop's, and the window dimmed, and lit again, in two steps (2026-11-17). Not told where the cards came
  // or went again meanwhile. A card with no fade: the time of the next frame drawn.
  let shown = modals.open();
  const update = () => {
    const open = modals.open();
    const now = { ...snapshot(), card: open.length > 0 };
    if (now.card !== shown.length > 0) {
      const changed = [...open.filter((one) => !shown.includes(one)), ...shown.filter((one) => !open.includes(one))];
      fadeStart(changed, (cardAt) => {
        if (told?.card === now.card) sendState({ ...told, cardAt });
      });
    }
    shown = open;
    const key = JSON.stringify(now);
    if (key === last) return;
    last = key;
    told = now;
    sendState(now);
  };
  modals.listen(update);

  // A key combination the workbench asked for goes to it when nothing on the page took it (the
  // editor's own keys, Ctrl+K for a link among them, are handled and prevented before this).
  let keys = new Set();
  // The workbench's window opens documents in tabs of its own (keys's `tabs`: the desktop app's, and from 0.5.2 the browser's too): a
  // link clicked with Ctrl or ⌘, or the middle button, asks it for a tab (open's `tab`) rather than the page opening a window
  // (links/index.mjs follow), one clicked with Alt for the split's other side (open's `side`).
  let tabs = false;
  let toldKeys;
  const keysTold = new Promise((resolve) => (toldKeys = resolve));
  addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || keys.size === 0) return;
    const key = keyCombo(event);
    if (!keys.has(key)) return;
    event.preventDefault();
    send("key", { key });
  });
  // A block's card asks the reader to let it online (its 允许访问 button: the kit's net.js): the workbench
  // opens its consent dialog, the one 设置 › 组件列表 opens, and writes what the reader says; the page
  // hears it on its event stream, and the kit starts the instance again.
  addEventListener("doc-net-consent", (event) => {
    const { block, hosts } = event.detail ?? {};
    if (typeof block !== "string") return;
    event.preventDefault();
    send("consent", { block, hosts: Array.isArray(hosts) ? hosts : [] });
  });
  // A database's record details at the side lend their bar (the kit's peek.js, doc-record-band, as they come,
  // change and go): handed to the workbench as an event on this frame's element (gallery-record-band, its detail
  // a copy of the workbench's own), there and then, not as a message, so that the workbench's part of the bar
  // slides in, grows as the details are dragged wider and goes in the same frame as the details do; cancelled
  // where the workbench cancelled it (it draws the bar in its top bar, and the details leave theirs out). A press
  // on a tool there comes back as the command `record-tool`.
  addEventListener("doc-record-band", (event) => {
    try {
      const frame = window.frameElement;
      const outer = frame?.ownerDocument.defaultView;
      if (!outer) return;
      const detail = outer.JSON.parse(JSON.stringify(event.detail ?? {}));
      if (!frame.dispatchEvent(new outer.CustomEvent("gallery-record-band", { bubbles: true, cancelable: true, detail }))) event.preventDefault();
    } catch { /* a frame of another origin's page, or one taken away: the details keep their bar */ }
  });
  const own = {
    async theme({ theme = null }) {
      if (theme !== null && theme !== "light" && theme !== "dark") return { ok: false, reason: "theme" };
      dispatchEvent(new CustomEvent("doc-theme-request", { detail: { theme } })); // the kit's ui.js
      return { ok: true };
    },
    // The document's look shown at once (the kit's ui.js puts it on <html> and lays out again), never
    // stored here: the workbench writes doc.json. Answers with the look the page shows then. `follow`: the
    // kinds of block ("tables", "databases") the reader's flip of the page's 宽表格 or 宽多维表格 sets every one of,
    // their own words taken away in the file (doc-wide-follow: the editor's, one undo step).
    async look({ look = null, follow = null }) {
      if (look !== null && (typeof look !== "object" || Array.isArray(look))) return { ok: false, reason: "look" };
      dispatchEvent(new CustomEvent("doc-look-request", { detail: { look: lookOf(look) } }));
      const kinds = Array.isArray(follow) ? follow.filter((kind) => kind === "tables" || kind === "databases") : [];
      if (kinds.length > 0) dispatchEvent(new CustomEvent("doc-wide-follow", { detail: { kinds } }));
      return { ok: true, look: lookOfElement(document.documentElement) };
    },
    async keys({ keys: list, tabs: inTabs = false }) {
      if (!Array.isArray(list) || !list.every((key) => typeof key === "string")) return { ok: false, reason: "keys" };
      keys = new Set(list);
      tabs = inTabs === true;
      toldKeys();
      return { ok: true };
    },
    // Scrolled down (10px or more), the page glides back to its top: the top bar's current page, clicked.
    // Less than that, it answers `scrolled: false` and the top bar opens its menu instead.
    async "scroll-top"() {
      if (Math.abs(scrollY) < 10) return { ok: true, scrolled: false };
      scrollTo({ top: 0, behavior: still() ? "instant" : "smooth" });
      return { ok: true, scrolled: true };
    },
    // A press on the workbench's own bars, or Esc there, while a detail card is open.
    async "close-card"() {
      return { ok: true, closed: modals.closeTop() };
    },
    // A press on a tool of a record's details' bar the workbench draws (gallery-record-band above): `key` says
    // whose details, `tool` which, `anchor` the workbench's button in this frame's coordinates (a card opened from it).
    async "record-tool"({ key, tool, anchor = null }) {
      if (typeof key !== "string" || typeof tool !== "string") return { ok: false, reason: "tool" };
      const box = anchor && ["left", "top", "right", "bottom"].every((side) => Number.isFinite(anchor[side])) ? { left: anchor.left, top: anchor.top, right: anchor.right, bottom: anchor.bottom } : null;
      dispatchEvent(new CustomEvent("doc-record-tool", { detail: { key, tool, anchor: box } }));
      return { ok: true };
    },
    // The pointer on the part of a record's details' edge the workbench draws over its top bar (gallery-record-band's
    // `edge`): `hover` (`on`: it came onto it or left it), `press`, `move` (`dx`: px right of where it was pressed)
    // and `release`, the details' edge lit and dragged as by the page's own pointer on it.
    async "record-edge"({ key, phase, on = false, dx = 0 }) {
      if (typeof key !== "string" || !["hover", "press", "move", "release"].includes(phase) || !Number.isFinite(dx)) return { ok: false, reason: "edge" };
      dispatchEvent(new CustomEvent("doc-record-edge", { detail: { key, phase, on: Boolean(on), dx } }));
      return { ok: true };
    },
  };
  const all = { ...commands, ...own };

  addEventListener("message", async (event) => {
    const message = event.data;
    if (event.source !== window.parent || event.origin !== parentOrigin) return;
    if (!PROTOCOLS.includes(message?.protocol) || message.v !== VERSION || message.type !== "command") return;
    spoken = message.protocol;
    const run = Object.hasOwn(all, message.name) ? all[message.name] : null;
    let result;
    try {
      result = message.slug !== slug ? { ok: false, reason: "slug" } : run ? await run(message) : { ok: false, reason: "unknown" };
    } catch (error) {
      result = { ok: false, reason: "error", message: String(error?.message ?? error) };
    }
    send("reply", { id: message.id, ...result }, [message.protocol]);
    update();
  });
  const first = { ...snapshot(), card: modals.open().length > 0 };
  last = JSON.stringify(first);
  send("ready", { commands: Object.keys(all), ...first });
  return {
    update,
    notice: (fields) => {
      // Text, source and table views can notify the workbench without going through say().
      if (!fields.download && muted(fields.text, fields.tone)) return;
      send("notice", fields);
    },
    noticeRoom: (room) => send("noticeRoom", { room }),
    // Show the report again (the file changed): the workbench loads it out of sight and puts it in
    // this page's place once drawn; this page does nothing more meanwhile.
    // `live`: the page stays usable meanwhile (a split window's page that follows: its field takes the keys, carried to the next page;
    // split-follow.mjs going), the workbench not making it inert. `keys`: the same for a page that writes, the next one writing from its
    // start (a workbench of before 0.5.5 does not know it, and makes the page inert).
    reload: ({ live = false, keys = false } = {}) => send("reload", { ...(live ? { live: true } : {}), ...(keys ? { keys: true } : {}) }),
    annotationsRemoved: (items) => send("annotations-removed", { items }),
    // Where the reader is, for gallery status (focus.mjs): { caret, selection }, told when it changed.
    focus: (where) => send("focus", where),
    // `tab`: the reader asked for a tab of its own (Ctrl, ⌘, the middle button: true) or the split's other side (Alt: "side"), sent
    // only to a workbench that said tabs (`tab: true`, `side: true`); a plain open elsewhere.
    open: (place, tab = false) => send("open", !tabs || !tab ? place : tab === "side" ? { ...place, side: true } : { ...place, tab: true }),
    // The workbench opens a document in a tab of its own (its keys said so): a link's Ctrl, ⌘ or middle click is its.
    tabs: () => tabs,
    keysTold, // once it said so, or that it does not
    jump: (fields) => send("jump", fields),
    subpage: ({ doc, dir }) => send("subpage", { doc, dir }),
    // The bar of a plain page that wants the network (web-page.mjs): its 文件夹设置 pressed, the workbench opens that folder's card: { focus: "allow-net", at: { x, y } (where it was pressed, in this frame) }.
    folderSettings: (fields) => send("folder-settings", fields),
    // A thing for this file the page asks the workbench to do (an Excel workbook's page that does not open: its three buttons):
    // "copy-path", "reveal" (在文件夹中显示), "external" (在外部编辑器中打开), as the top bar's 更多 does them.
    fileAction: (action) => send("file-action", { action }),
    // Another view of this file asked for (B2): "source", "raw", or null for the document view; the workbench hands the file over first.
    face: (face) => send("face", { face: face ?? null }),
    // The edit right of this file asked for this page (split-live: a page that follows its file's other view beside it in a split
    // window, the reader pressing, typing or focusing here: ./split-follow.mjs); the workbench hands it over (the other pane's page
    // handing in what waits there, then following) and tells this page to write (split-role), or says why not.
    editHere: () => send("edit-here", {}),
  };
}

// `then(at)` once the fade of `cards` (those just opened or closed) has started, `at` the time it did, ms
// since the epoch; without a fade, after the next frame the page draws, then. At most 100ms on (a hidden
// tab draws no frame).
function fadeStart(cards, then) {
  let done = false;
  const run = (at = performance.timeOrigin + performance.now()) => {
    if (done) return;
    done = true;
    then(at);
  };
  const fades = cards.flatMap((card) => card.getAnimations?.() ?? []);
  if (fades.length) {
    Promise.race(fades.map((fade) => fade.ready)).then((fade) => {
      const start = Number(fade.startTime);
      run(Number.isFinite(start) ? performance.timeOrigin + start : undefined);
    }, () => run());
  } else requestAnimationFrame(() => setTimeout(run, 0));
  setTimeout(run, 100);
}

// A detail card stands in the middle of the workbench's window, as the workbench's own dialogs do
// (组件列表, 写作偏好), not in the middle of this frame right of its sidebar and under its top bar;
// the workbench covers its bars while the page says a card is open (`card`), the card's backdrop
// the rest. The kit's dialog.css puts the card's middle at --doc-dialog-centre-x and -y, as far as
// the frame lets it stay clear of its sides, and makes it 80% as high as --doc-dialog-window-height.
// They are read from the frame's place in the workbench's window (of this origin, as every message
// of the session is), and said in a sheet the document adopts, which is in no markup (a copy of the
// view, the file); again as a card opens or closes, and as the frame changes size (the window resized)
// while a card is open. A new rule on the root is a style recalculation of the whole page (every element
// inherits its custom properties: some 40ms on a page of 8,000 elements), so while no card is open the
// frame changing size writes nothing: the sidebar dragged wider or sliding changes the frame's place every
// frame, and the page would be recalculated on each (the user's 2026-11-23: dragging the sidebar's width
// lagged behind the pointer and went on after the release). The card's opening is heard before it is
// drawn (its `open` attribute, a mutation), and the rule written then is in its first frame; a card
// closing keeps the rule it had as it fades.
function centreCards(modals) {
  let sheet;
  try {
    sheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  } catch {
    return; // a browser with no constructed sheets: the card in the middle of the frame
  }
  let said = null;
  const place = () => {
    let rule = "";
    try {
      const frame = window.frameElement;
      const outer = frame?.ownerDocument.documentElement;
      if (outer) {
        const box = frame.getBoundingClientRect();
        const style = frame.ownerDocument.defaultView.getComputedStyle(frame);
        const left = box.left + frame.clientLeft + parseFloat(style.paddingLeft);
        const top = box.top + frame.clientTop + parseFloat(style.paddingTop);
        rule = `:root { --doc-dialog-centre-x: ${outer.clientWidth / 2 - left}px; --doc-dialog-centre-y: ${outer.clientHeight / 2 - top}px; --doc-dialog-window-height: ${outer.clientHeight}px; }`;
      }
    } catch { /* a frame of another origin's page, or one taken away: in the middle of the frame */ }
    if (rule === said) return;
    said = rule;
    sheet.replaceSync(rule);
  };
  place();
  addEventListener("resize", () => {
    if (modals.open().length > 0) place();
  });
  modals.listen(place);
}
