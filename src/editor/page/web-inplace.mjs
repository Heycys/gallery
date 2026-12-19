import { t } from "../../shared/i18n/index.mjs";
import { webAround, webHint, webMark } from "../../shared/web-locate.mjs";
import { RETEXT_MOST, cleanPick, webGlyphs } from "../../shared/web-notes.mjs";
import { RUN_BOUNDS, runHidden, runStructureOk, runWritten, webRun } from "../../shared/web-run.mjs";
import { addStyle, element } from "./ui.mjs";
import { muted } from "./quiet.mjs";
import { PICTURE_MOST, editReason, linkReason, pictureReason, targetReason } from "./web-reasons.mjs";

// A plain page's words edited where they stand, the host's part (docs/folders.md "Words edited where they stand"; the frame's
// part is src/server/web-inplace-frame.mjs). The frame reads the page and changes it; this page decides what reaches the file:
//   - A private channel: a MessageChannel made at each hello of the frame (the page shown, or another page in it), its port
//     handed to the frame's script; while words are being edited or saved, a hello is checked first by the old port (a page that
//     forges one never takes the edit away); after a real one the edit counts as cut short, its words offered to copy.
//   - The frame's first press on words (`ask`) hands their paragraph's raw data: the tree of the element round them (its texts,
//     its inline elements whole), which text was pressed and where, its element's path, the page's words (once for each change
//     of the page). Here the paragraph is worked out (../../shared/web-run.mjs webRun over that tree, the server's own reading),
//     its anchor (the words of the text pressed, their context, the hint of where they are among the page's: web-locate's), and
//     the server asked (POST /__gallery/folder/web-edit { action: "target" }, src/formats/web-html/target.mjs) which text of the
//     file they are. Its answer is cached for the version shown; it says the frame may edit only where the page shows those
//     words as the file has them: the paragraph's every text (card "paragraph", the same structure and marks) or the one text
//     pressed (card "text"), its words the file's.
//   - The words handed back when editing ends are matched to the paragraph's structure as it was (each element where it stood
//     by its tag, adjacent texts joined, an emptied text ""; an element the browser took out whose texts are all "" dropped, a
//     <br> taken out dropped; anything added, or an element taken out with words, refused): one write, text or paragraph (with
//     its `drop`), held to the version asked, its own `request`; 重试 sends the same again. Its answer is taken as the page's
//     own write only where the stream's version of the file is that write's (`own`, as 改字 did); a version of someone else's,
//     while the paragraph is being edited, is held: asked again, the paragraph unchanged in it, the edit goes on, else it ends.
//   - The notices at the bottom (Gallery's toast): 已保存 · 撤销, 已放弃 · 恢复, why not, 复制我改的字, 重试, 载入新版本.
//   - 换图 (W5; hi-pick, 80 of the user's 2026-12-18): a picture double-clicked (the frame's picture, never while words are
//     edited) asks the server which of the file's it is (its element target: src/formats/web-html/target.mjs webElementTarget) and
//     opens the file picker; one that does not change says why at the bottom. 改链接 (hi-pick, same): while words are edited and
//     the caret is in a link (the frame's link), one line of its address in the file (the server's, never the page's) right under
//     it: Enter writes it, Esc puts it away, the caret leaving the link puts it away. Written, the address is put in place on the
//     page's element through the channel (D34: the page not loaded again, its scripts and scroll as they were).
//   - A double-click on words while the reader notes (批注, D21): the frame's, edited as any; begun, 批注 ends (`onEditing`'s
//     `pick`). A double-click on words that do not change selects nothing either (83 of the user's 2026-12-18): why, said each
//     time at the bottom.
// Its state for the workbench (`state()`): editing while the frame edits or the words are not in the file yet (`pending`: a save
// that failed, its words still on the page), saving while a write is on its way.

const ROUTE = "/__gallery/folder/web-edit";
const PASSING = new Set(["busy", "unsure", "changed", "offline"]);
// The reasons of a write's answer that say the file is another version than the one written to (asked again: D16).
const CONFLICTS = new Set(["changed", "before"]);
const ASK_TRIES = 3;
/** How long 已保存 · 撤销 and 已放弃 · 恢复 stand (ms). */
const UNDO_FOR = 8000;
/** How long the frame has to answer the old port at a hello while words are edited (ms): none, the page in it is another. */
const PING_WITHIN = 300;
const LINK_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M8.7 11.3a3 3 0 0 0 4.24 0l2.47-2.47a3 3 0 0 0-4.24-4.24l-1.06 1.06"/><path d="M11.3 8.7a3 3 0 0 0-4.24 0l-2.47 2.47a3 3 0 0 0 4.24 4.24l1.06-1.06"/></svg>';
/** How long a double-clicked picture waits for the server's word before the file picker opens anyway (ms: its activation lasts). */
const PICTURE_ASK_WITHIN = 1200;
const STYLE = `
  .web-live-toast { position: fixed; left: 0; right: 0; bottom: 24px; z-index: 22; display: flex; align-items: center; gap: 10px; box-sizing: border-box; width: fit-content; max-width: min(640px, calc(100vw - 32px));
    margin: 0 auto; padding: 8px 14px; border-radius: 8px; background: var(--ge-toast-bg); color: #f0efed; box-shadow: var(--ge-shadow); font: 14px/1.45 ui-sans-serif, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    opacity: 0; transform: translateY(10px); pointer-events: none; transition: opacity .18s, transform .18s; }
  .web-live-toast[data-show] { opacity: 1; transform: none; pointer-events: auto; }
  .web-live-toast[data-tone="error"]::before { content: ""; flex: none; width: 6px; height: 6px; border-radius: 50%; background: #ff6b6b; }
  .web-live-toast button { flex: none; height: auto; margin: 0 -6px 0 0; padding: 2px 6px; border: 0; border-radius: 4px; background: transparent; color: #5ea8f2; font: inherit; font-weight: 500; cursor: pointer; }
  .web-live-toast button:is(:hover, :focus-visible) { outline: none; background: rgba(255, 255, 255, .08); }
  .web-live-toast button:active { background: rgba(255, 255, 255, .14); }
  .web-live-toast button[hidden] { display: none; }
  @media (prefers-reduced-motion: reduce) { .web-live-toast { transform: none; transition: none; } }
  /* 改链接 (hi-pick): one line of the link's address under it while the caret is in it (nothing selected: a press in it to change
     it), the reason under it where the file does not take what is written; where the address does not change, why in its place. */
  .web-live-linkbar { position: fixed; left: 0; top: 0; z-index: 21; box-sizing: border-box; max-width: min(440px, calc(100vw - 16px)); padding: 3px 4px 3px 2px; border-radius: var(--ge-r-card);
    background: var(--ge-bg); box-shadow: var(--ge-shadow-bar); color: var(--ge-tx); font: 13px/1.45 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
  .web-live-linkbar[hidden] { display: none; }
  .web-live-linkbar-row { display: flex; align-items: center; gap: 2px; }
  .web-live-linkbar-icon { flex: none; display: flex; align-items: center; justify-content: center; width: 24px; height: 26px; color: var(--ge-tx3); }
  .web-live-linkbar-icon svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
  .web-live-address { field-sizing: content; min-width: 120px; max-width: min(400px, calc(100vw - 56px)); height: 26px; box-sizing: border-box; margin: 0; padding: 0 6px; border: 0; border-radius: var(--ge-r-ctl);
    background: transparent; color: var(--ge-tx2, #787774); font: 12.5px/26px ui-monospace, "Cascadia Mono", Consolas, monospace; outline: none; text-overflow: ellipsis; }
  .web-live-address:hover { background: var(--ge-hover); }
  .web-live-address:focus { background: var(--ge-hover); color: var(--ge-tx); text-overflow: clip; }
  .web-live-address:focus-visible { box-shadow: 0 0 0 2px var(--ge-focus); }
  .web-live-linkbar[data-said] .web-live-address { font: 13px/26px system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: var(--ge-tx3); background: transparent; cursor: default; }
  .web-live-address-why { max-width: min(400px, calc(100vw - 48px)); padding: 0 6px 2px 30px; color: var(--ge-danger, #d44c47); font-size: 12px; line-height: 1.45; white-space: normal; }
  .web-live-address-why[hidden] { display: none; }
`;

const requestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
const validVersion = (version) => Boolean(version) && typeof version === "object" && !Array.isArray(version) && typeof version.source === "string";
const whole = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high;
const blank = (code) => code === 32 || (code >= 9 && code <= 13) || code === 160;

// ---------- the paragraph: the frame's tree read as the server reads the file ----------

/**
 * The frame's tree (web-inplace-frame.mjs treeOf: its base's children, a text its words, an inline element [tag, html, attrs,
 * ...children], another element [tag, html, attrs], anything else 0) as nodes: { nodes (numbered as the frame numbered them, the
 * base 0), read (web-run's reader of them) }.
 */
export function replicaOf(tree) {
  const nodes = [];
  const base = { kind: "element", tag: "#base", html: true, attrs: [], kids: [], parent: null, n: 0 };
  nodes.push(base);
  const walk = (items, parent) => {
    for (const item of Array.isArray(items) ? items : []) {
      let node;
      if (typeof item === "string") node = { kind: "text", data: item, parent };
      else if (Array.isArray(item) && typeof item[0] === "string") {
        const attrs = Array.isArray(item[2]) ? item[2].filter((pair) => Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string").map(([name, value]) => [name.toLowerCase(), value]) : [];
        node = { kind: "element", tag: item[0].toLowerCase(), html: item[1] === true, attrs, kids: [], parent };
      } else node = { kind: "other", parent };
      node.n = nodes.length;
      nodes.push(node);
      parent.kids.push(node);
      if (node.kind === "element" && Array.isArray(item)) walk(item.slice(3), node);
    }
  };
  walk(tree, base);
  return { nodes, base };
}
export const REPLICA_READ = Object.freeze({
  tag: (node) => (node?.kind === "element" ? node.tag : null),
  text: (node) => (node?.kind === "text" ? node.data : null),
  html: (node) => Boolean(node) && node.kind === "element" && node.html,
  attributes: (node) => node?.attrs ?? [],
  children: (node) => node?.kids ?? [],
  parent: (node) => node?.parent ?? null,
});
const inlineOf = (node) => node?.kind === "element" && node.html && Object.hasOwn(RUN_BOUNDS.tags, node.tag) && !runHidden(node.attrs);
/**
 * The paragraph text `node` stands in (webRun over the replica) and where it is: { run, parent (the node its items are children
 * of), tops (those children, in order) } or null: webRun's own climb (through inline parents of nothing else) and its siblings.
 */
export function paragraphAt(node) {
  const run = webRun(node, REPLICA_READ, RUN_BOUNDS);
  if (!run) return null;
  const pure = (start) => {
    const stack = [start];
    while (stack.length) {
      const each = stack.pop();
      if (each.kind === "text") continue;
      if (!inlineOf(each)) return false;
      stack.push(...each.kids);
    }
    return true;
  };
  let top = node;
  let parent = node.parent;
  while (parent && inlineOf(parent) && pure(parent)) {
    top = parent;
    parent = parent.parent;
  }
  if (!parent) return null;
  const kids = parent.kids;
  let from = kids.indexOf(top);
  let to = from;
  if (from < 0) return null;
  while (from > 0 && pure(kids[from - 1])) from--;
  while (to < kids.length - 1 && pure(kids[to + 1])) to++;
  return { run, parent, tops: kids.slice(from, to + 1) };
}

/** The elements of paragraph `paragraph` (paragraphAt's) in its structure's order (document order: each top, then what is in it). */
export function elementsOf(paragraph) {
  const out = [];
  const order = (node) => {
    for (const kid of node.kids ?? []) {
      if (kid.kind === "element") out.push(kid);
      order(kid);
    }
  };
  for (const top of paragraph?.tops ?? []) {
    if (top.kind === "element") out.push(top);
    order(top);
  }
  return out;
}

/**
 * The words of a paragraph's texts as the frame hands them back (`now`: web-inplace-frame.mjs nowOf, each child [number, kind,
 * words | tag, children]) held to its structure (`structure`, its texts the replica's `texts`, its elements numbered in document
 * order): { after, drop } (each text's words, adjacent texts joined, a text not there ""; the places of the elements taken out
 * whose texts are all "" now, and of a <br> taken out), or { lost: tag } (an element taken out with words in it), { changed: true }
 * (anything added or moved). `region` the numbers of the nodes of the paragraph's top items (what of the parent's children is the
 * paragraph's: the others, such as a list item's sublist, are left out; nodes the browser added count as the paragraph's).
 * `numbers` the frame's number of each element of the structure (elementsOf's, in that order): an element on the page is the
 * structure's only where its number is that one (two links side by side, the first taken out, never the second taken for it); one
 * of another number, or the browser's own (-1), is one added. (Without `numbers`, an element of the same tag is taken for it.)
 */
export function paragraphWords(now, structure, region, numbers) {
  const after = [];
  const drop = [];
  let elementAt = 0;
  let problem = null;
  const tidy = (children) => {
    const out = [];
    for (const child of children) {
      if (!Array.isArray(child)) continue;
      if (child[1] === 0) {
        if (typeof child[2] !== "string" || child[2] === "") continue;
        const last = out[out.length - 1];
        if (last && last[1] === 0) out[out.length - 1] = [last[0], 0, last[2] + child[2]];
        else out.push(child);
      } else out.push(child);
    }
    return out;
  };
  // The texts and elements of a structure item not there: its texts "", its elements dropped (those with words: lost).
  const gone = (item) => {
    if (typeof item === "number") {
      after[item] = after[item] ?? "";
      return true;
    }
    drop.push(elementAt++);
    const stack = item.slice(1);
    while (stack.length) {
      const each = stack.shift();
      if (typeof each === "number") after[each] = "";
      else {
        elementAt++;
        stack.unshift(...each.slice(1));
      }
    }
    return true;
  };
  const walk = (items, children) => {
    const nodes = tidy(children);
    let at = 0;
    for (const item of items) {
      const node = nodes[at];
      if (typeof item === "number") {
        if (node && node[1] === 0) {
          after[item] = node[2];
          at++;
        } else after[item] = "";
        continue;
      }
      if (node && node[1] === 1 && node[2] === item[0] && (!numbers || node[0] >= 0 && node[0] === numbers[elementAt])) {
        elementAt++;
        at++;
        if (!walk(item.slice(1), node[3] ?? [])) return false;
        continue;
      }
      // Taken out by the browser: dropped only where none of its words is left on the page.
      gone(item);
    }
    if (at !== nodes.length) {
      problem = { changed: true };
      return false;
    }
    return true;
  };
  const inside = (now ?? []).filter((child) => !Array.isArray(child) || child[0] < 0 || region.has(child[0]));
  if (!walk(structure, inside)) return problem;
  const count = Math.max(0, ...structure.flat(Infinity).filter((item) => typeof item === "number").map((item) => item + 1));
  for (let index = 0; index < count; index++) if (after[index] === undefined) after[index] = "";
  return { after, drop };
}
/**
 * The U+00A0 the browser typed (D19): in the words changed (between what `before` and `after` share at their start and at their
 * end: the page's own U+00A0 there, an &nbsp; of the file, kept as they are), where a plain space would not be collapsed (a
 * character not white on either side), a plain space; else kept (at a line's end, beside another white space).
 */
export function spacesOf(before, after) {
  if (!after.includes("\u00a0")) return after;
  let from = 0;
  while (from < before.length && from < after.length && before.charCodeAt(from) === after.charCodeAt(from)) from++;
  let tail = 0;
  while (tail < before.length - from && tail < after.length - from && before.charCodeAt(before.length - 1 - tail) === after.charCodeAt(after.length - 1 - tail)) tail++;
  let out = "";
  for (let index = 0; index < after.length; index++) {
    const code = after.charCodeAt(index);
    if (code !== 160 || index < from || index >= after.length - tail) {
      out += after[index];
      continue;
    }
    const left = index > 0 ? after.charCodeAt(index - 1) : 32;
    const right = index + 1 < after.length ? after.charCodeAt(index + 1) : 32;
    out += !blank(left) && !blank(right) ? " " : "\u00a0";
  }
  return out;
}

/**
 * The anchor of the words of text `start`..`start + length` of the page's words `text` (the text pressed: the frame's `start`),
 * pressed at `offset`: the text's words, white space at their ends left out, or (past the server's bounds) those round the press;
 * their context and the hint of where they are among the page's (`glyphs`: webGlyphs of `text`). Or null (no words).
 */
export function anchorAt(text, glyphs, start, length, offset, { path = null, index = null, most = 2000 } = {}) {
  let from = start;
  let to = start + length;
  while (from < to && blank(text.charCodeAt(from))) from++;
  while (to > from && blank(text.charCodeAt(to - 1))) to--;
  if (to <= from) return null;
  if (to - from > most) {
    const at = start + Math.min(Math.max(offset, 0), length);
    from = Math.max(from, at - Math.floor(most / 4));
    to = Math.min(to, from + Math.floor(most / 2));
    while (from < to && blank(text.charCodeAt(from))) from++;
    while (to > from && blank(text.charCodeAt(to - 1))) to--;
  }
  const quote = text.slice(from, to);
  const around = webAround(text, from, to);
  const hint = webHint(glyphs, from, quote, around.prefix, around.suffix);
  if (hint) {
    if (Array.isArray(path)) hint.path = path;
    if (Number.isSafeInteger(index) && index >= 0) hint.text = index;
  }
  return { quote, prefix: around.prefix, suffix: around.suffix, ...(hint ? { hint } : {}) };
}

/**
 * The frame's edit of plain page `slug` (above). `base` its folder's address, `token` the server's; `editable` whether its file
 * may be edited (2 MB at most); `shown` the version it was served at; `frame()` its iframe; `origin` the content source's;
 * `onOwn({ sse, source })` its own write shown in place; `onEditing(on)` editing starts or ends (a card opened by the first
 * press put away); `reload()` the page shown again; `changed()` its state or the top bar's tools changed; `notice` the bottom's
 * toast; `copy(text)`. Returns { hello(), picture(pick), scrolling(on), state(), holds(version), saveNow(), picking(on),
 * prepareClose({ hold }), wrote, shownAt(source), shownNow() (the page's own write of its <title>) }.
 */
export function createInplace({ slug, base, token, editable = true, shown: shownAt = "", frame, origin, onOwn = () => {}, onEditing = () => {}, onGesture = () => {}, reload, changed = () => {}, say = () => {}, redraw = () => {} }) {
  addStyle(STYLE);
  let shown = shownAt;
  const address = element("input", { type: "text", class: "web-live-address", spellcheck: "false", autocomplete: "off", "aria-label": t("链接地址") });
  const addressWhy = element("div", { class: "web-live-address-why", role: "status", hidden: "" });
  const picker = element("input", { type: "file", accept: "image/*", hidden: "" });
  const toast = element("div", { class: "web-live-toast", role: "status", "aria-live": "polite" });
  const toastText = element("span");
  const toastButtons = element("span", { style: "display:contents" });
  toast.append(toastText, toastButtons);
  document.body.append(toast, picker);

  let port = null;
  let portKey = null; // the frame's key on this channel (openPort)
  let first = true; // the frame's script ran first (D30): else no edit
  let dead = false; // the page called document.open(): no edit from now on
  let page = { gen: -1, text: "", glyphs: null };
  const asks = new Map(); // id -> { replica, paragraph, anchor, answer, ready }
  const answers = new Map(); // key -> the server's answer, for the version shown
  let editing = null; // { id, ask }
  let saving = null; // { id, operation, request, words } while a write is on its way, or failed (`failed`)
  let failedWords = null; // the reader's words not in the file (pending), or null
  let unsaved = null; // the reader's words a write left out (refused, a conflict, the page's own change), while the notice offers them: given back if the page goes now
  let rechecking = null; // D16: the paragraph being edited asked again of the file as it is now (a version written outside), or null
  let held = null; // the stream's reports while a write of ours is on its way, or while editing
  let wrote = false;
  let lastSaved = null; // { operation, version, id, at }
  let lastAbandoned = null;
  let pictureFor = null;
  let changing = false;
  let toastTimer = 0;
  let stated = "";
  const stateChanged = (force = false) => {
    const now = JSON.stringify(state());
    if (now === stated && !force) return;
    stated = now;
    changed();
  };
  const post = (fields) => fetch(`${base}${ROUTE}`, { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug, ...fields }) })
    .then((response) => response.json())
    .catch(() => ({ ok: false, reason: "offline" }));
  const send = (message) => {
    try {
      port?.postMessage(message);
    } catch {}
  };

  // ---------- the channel ----------
  function openPort() {
    try {
      port?.close();
    } catch {}
    closeLink(false); // the page shown anew: its link gone with it
    const channel = new MessageChannel();
    port = channel.port1;
    // The frame's key (its first message's, "port", sent the moment it takes the port): every later message carries it, or is
    // not the frame's (a port that got out to the page: hi-inplace review R1).
    portKey = null;
    port.onmessage = (event) => {
      const message = event.data;
      if (!message || typeof message !== "object" || typeof message.key !== "string" || message.key.length < 16) return;
      if (portKey === null && message.type === "port") portKey = message.key;
      if (message.key !== portKey) return;
      heard(message);
    };
    dead = false;
    page = { gen: -1, text: "", glyphs: null };
    answers.clear();
    try {
      frame().contentWindow?.postMessage({ gallery: "web-host", type: "port" }, origin, [channel.port2]);
    } catch {}
  }
  /**
   * The frame's hello (the page shown, or another one in it): a new channel, the old one asked first (6.2 #1): a frame that still
   * answers it is the page shown, and the hello one its page forged (the channel it has kept, an edit going on as it was).
   */
  function hello() {
    if (!port) return openPort();
    const old = port;
    const oldKey = portKey;
    let answered = false;
    const listen = (event) => {
      if (event.data?.type === "pong" && oldKey && event.data.key === oldKey) answered = true;
    };
    old?.addEventListener("message", listen);
    try {
      old?.postMessage({ type: "ping" });
    } catch {}
    setTimeout(() => {
      old?.removeEventListener("message", listen);
      if (answered) return; // a hello of the page's own: nothing changes
      const words = editing ? null : saving?.after?.join("") || null;
      const was = Boolean(editing);
      editing = null;
      if (was) editingOff();
      openPort();
      if (words) notice(t("页面换了，这段字还没有存进文件"), { tone: "error", copy: words });
      stateChanged();
    }, PING_WITHIN);
  }

  // ---------- asked at the first press ----------
  function heard(message) {
    if (!message || typeof message !== "object") return;
    switch (message.type) {
      case "port":
        first = message.first !== false;
        return;
      case "gesture":
        return onGesture(message.data);
      case "dead":
        dead = true;
        // The page wrote itself anew while words were edited, the frame unable to hand them over: the edit over, why said.
        if (editing) {
          editing = null;
          editingOff();
          notice(t("这个网页重写了自己，你改的没有存"), { tone: "error" });
          release();
          stateChanged();
        }
        return;
      case "ask":
        return void ask(message);
      case "refused":
      case "slow": {
        const one = asks.get(message.id);
        const reason = message.type === "slow" ? "slow" : message.reason ?? one?.reason ?? "page";
        // Said each time (83 of the user's 2026-12-18: a double-click that puts no caret says why; 批注 and its pick as they were).
        notice(reasonText(reason, one?.count));
        return;
      }
      case "entered":
        if (!asks.has(message.id)) return;
        editing = { id: message.id, ask: asks.get(message.id), typed: false };
        // What it took (the frame's clock): the first press to the answer, the double-click to the caret; for the tests' numbers.
        if (Number.isFinite(message.ms) && Number.isFinite(message.asked)) document.documentElement.dataset.inplaceMs = `${Math.round(message.asked * 10) / 10},${Math.round(message.ms * 10) / 10}`;
        lastAbandoned = null;
        hideNotice();
        unsaved = null;
        onEditing(true, { pick: message.pick === true });
        stateChanged();
        return;
      case "typed":
        if (editing?.id === message.id && !editing.typed) {
          editing.typed = true;
          stateChanged();
        }
        return;
      case "words":
        return void ended(message, "save");
      case "abandon":
        return void ended(message, "abandon");
      case "broken":
        return void ended(message, "broken");
      case "blur":
        // The frame lost the focus: to Gallery's own interface (this page, the workbench), saved; to another window, kept.
        requestAnimationFrame(() => {
          if (editing?.id !== message.id) return;
          let ours;
          try {
            ours = window.top.document.hasFocus();
          } catch {
            ours = document.hasFocus() && document.visibilityState === "visible";
          }
          if (ours) send({ type: "save", id: message.id });
        });
        return;
      case "undo-key": {
        // D18: nothing typed, within UNDO_FOR of the last save, in the paragraph it wrote (the same text or paragraph of the file at
        // the version that save made): that save undone.
        const one = asks.get(message.id);
        const last = lastSaved;
        if (last && Date.now() - last.at < UNDO_FOR && one?.ready && one.version?.source === last.version.source && one.ready.ordinal === last.operation.ordinal && (one.ready.mode === "run" ? last.operation.op === "paragraph" && one.ready.signature === last.operation.signature : last.operation.op === "text")) void undo();
        return;
      }
      case "shown":
        return;
      case "link":
        // The caret in a link while words are edited, or out of one (id 0); or one said again as asked (describe: `again`).
        heardLink(message);
        return;
      case "attr-set":
        // An address written could not be put in place (the element picked gone, or changed meanwhile): the page shown again.
        if (message.ok !== true) reload();
        return;
    }
  }
  const keyOf = (anchor, run) => JSON.stringify([shown, anchor.quote, anchor.prefix, anchor.suffix, anchor.hint?.path ?? null, anchor.hint?.occurrence ?? null, anchor.hint?.marks ?? null, run?.signature ?? null, run?.words ?? null]);
  async function ask(message) {
    const id = message.id;
    if (!whole(id, 1, 1e9) || !Array.isArray(message.tree)) return;
    const refuse = (reason, count) => {
      asks.set(id, { reason, count });
      send({ type: "answer", id, editable: false });
    };
    if (!editable) return refuse("large");
    if (!first) return refuse("first");
    if (dead) return refuse("dead");
    if (typeof message.page === "string") page = { gen: message.gen, text: message.page, glyphs: null };
    if (message.gen !== page.gen) return refuse("page");
    if (!page.glyphs) page.glyphs = webGlyphs(page.text);
    const { nodes } = replicaOf(message.tree);
    const node = nodes[message.at];
    if (!node || node.kind !== "text" || !whole(message.start, 0, page.text.length) || page.text.slice(message.start, message.start + node.data.length) !== node.data) return refuse("page");
    const anchor = anchorAt(page.text, page.glyphs, message.start, node.data.length, message.offset, { path: Array.isArray(message.path) ? message.path : null, index: message.text });
    if (!anchor) return refuse("page");
    // A navigation link can repeat its section heading. Give sameElement the link's mark only
    // when the private frame supplied the complete, single-text link. Never infer it from the URL.
    const parent = node.parent;
    if (!message.cut && anchor.hint?.of > 1 && parent?.html && parent.tag === "a" && parent.kids.length === 1 && parent.attrs.length < 64) {
      anchor.hint.marks = [webMark(parent, REPLICA_READ, {}, true)];
    }
    const paragraph = message.cut ? null : paragraphAt(node);
    const run = paragraph ? { signature: paragraph.run.signature, marks: paragraph.run.marks, words: paragraph.run.words } : null;
    const key = keyOf(anchor, run);
    let answer = answers.get(key);
    if (!answer) {
      for (let attempt = 0; ; attempt++) {
        answer = await post({ action: "target", shown, anchor, ...(run ? { run } : {}) });
        const reason = answer?.ok ? (answer.target?.editable ? null : answer.target?.reason) : answer?.reason;
        if (!PASSING.has(reason) || attempt >= ASK_TRIES) break;
        await new Promise((resolve) => setTimeout(resolve, 60 * (attempt + 1)));
      }
      if (answer?.ok) answers.set(key, answer);
    }
    const ready = readyOf(answer, node, paragraph);
    if (!ready) {
      const reason = answer?.ok && answer.target?.editable === true ? "long" : typeof answer?.target?.reason === "string" ? answer.target.reason : typeof answer?.reason === "string" ? answer.reason : "offline";
      return refuse(reason, whole(answer?.target?.count, 2, 5000) ? answer.target.count : 2);
    }
    asks.set(id, { key, anchor, node, paragraph, ready, version: answer.version });
    send({ type: "answer", id, editable: true, mode: ready.mode, texts: ready.texts.map((text) => text.n), tops: ready.mode === "run" ? paragraph.tops.map((top) => top.n) : [], parent: ready.mode === "run" ? paragraph.parent.n : -1 });
  }
  // What the server's answer lets the frame edit: the paragraph whole (card "paragraph", every text of it the file's words, the
  // same structure: `same`) or the one text pressed (its words the file's), or null.
  function readyOf(answer, node, paragraph) {
    const target = answer?.target;
    if (!answer?.ok || !target || target.editable !== true || !validVersion(answer.version) || typeof target.words !== "string" || !whole(target.ordinal, 0, 1e7)) return null;
    const found = target.card === "paragraph" ? target.paragraph : null;
    if (found && paragraph && target.same === true && found.whole === true && found.editable === true && whole(found.ordinal, 0, 1e7) && Array.isArray(found.texts) && found.signature === paragraph.run.signature) {
      const words = found.texts.map((text) => text?.words);
      const texts = paragraph.run.texts;
      const fits = words.length === texts.length && words.every((each, index) => typeof each === "string" && each === texts[index].data && found.texts[index].ordinal === found.ordinal + index);
      if (fits && runStructureOk(found.structure, words.length, found.signature) && words.reduce((sum, each) => sum + each.length, 0) <= RETEXT_MOST) {
        return { mode: "run", ordinal: found.ordinal, signature: found.signature, structure: found.structure, words, texts };
      }
    }
    // The one text pressed: the file's words exactly the page's (hi-put's check: a text whose words differ is not edited).
    if (target.words !== node.data || target.across === true) return null;
    return { mode: "node", ordinal: target.ordinal, words: [target.words], texts: [node] };
  }
  // Editing ended: the link's line with it (none the reader is writing in: Enter or Esc puts it away).
  function editingOff() {
    onEditing(false);
    if (link && !inLink()) closeLink(false);
  }
  function reasonText(reason, count) {
    return reason === "slow" ? t("Gallery 还没答这段能不能改，稍后再双击")
      : reason === "shift" ? t("这段在页面上改会挪动版面，只能批注")
      : reason === "clipped" ? t("这一行有一截被页面收起来了，改的时候会露出来，只能批注")
      : reason === "moved" ? t("双击的时候页面改动或挪动了这段字，没有进编辑")
      : reason === "first" ? t("这个网页的脚本在 Gallery 之前运行，只能批注")
      : reason === "dead" ? t("这个网页重写了自己，只能批注")
      : reason === "large" ? t("超过 2 MB 的网页只能看和批注，Gallery 不改它的字")
      : reason === "here" ? t("这里的字不能在原地改，只能批注")
      : reason === "press" ? t("这是网页自己的链接或按钮，单击会触发它；点顶栏的「批注」后再双击就能改字")
      : targetReason(reason, count);
  }

  // ---------- editing ends ----------
  function ended(message, how) {
    const one = asks.get(message.id);
    if (!one?.ready || editing?.id !== message.id) return;
    const typed = editing.typed;
    const stale = editing.stale;
    editing = null;
    rechecking = null;
    editingOff();
    const read = readWords(one, message.now);
    if (stale && how === "save") {
      // The paragraph changed in the file while it was edited (D16), the edit ended by the host: words typed put back, offered to
      // copy, never written over (载入新版本 shows the file's); none typed, the page shown again at once.
      send({ type: "revert", id: message.id });
      const words = read.after ? read.after.join("") : read.words ?? "";
      const lost = read.after ? read.after.some((each, index) => spacesOf(one.ready.words[index], each) !== one.ready.words[index]) : true;
      held = null;
      if (lost) notice(t("文件在外面改了这段，你改的没有存"), { tone: "error", copy: words, actions: [[t("载入新版本"), () => reload()]], long: true });
      else {
        say(t("文件在外面改了这段，页面已经换成新的"));
        reload();
      }
      return stateChanged();
    }
    if (how === "abandon") {
      const lost = read.after ? read.after.some((words, index) => words !== one.ready.words[index]) : false;
      // 已放弃 · 恢复 only where more than a word was typed (D14).
      if (lost && typed && changedMore(one.ready.words, read.after)) {
        lastAbandoned = { id: message.id, words: read.after };
        // 恢复: the words put back and saved (no edit starts but by the reader's own double-click).
        const job = jobOf(message.id, one, read);
        notice(t("已放弃"), { actions: job ? [[t("恢复"), () => { hideNotice(); if (!editing && !saving) void save(job); }]] : [], tone: "note", long: true });
      }
      release();
      return stateChanged();
    }
    if (how === "broken") {
      notice(t("页面自己改了这段字，你改的没有存"), { tone: "error", copy: read.after ? read.after.join("") : "" });
      release();
      return stateChanged();
    }
    if (!read.after) {
      send({ type: "revert", id: message.id });
      notice(read.lost ? t("带格式的字不能整个删掉，要删就交给 Agent，或者在批注里说") : t("这段字的格式变了，没有存；改格式要交给 Agent，或者在批注里说"), { tone: "error", copy: read.words });
      release();
      return stateChanged();
    }
    const job = jobOf(message.id, one, read);
    if (!job) {
      // Nothing to write: the nodes put back as they were all the same (a text the browser split, a <br> it added).
      send({ type: "revert", id: message.id });
      release();
      return stateChanged();
    }
    void save(job);
  }
  // The write of words `read` (readWords') of the paragraph asked as `one`, or null (nothing changed).
  function jobOf(id, one, read) {
    const after = read.after.map((words, index) => spacesOf(one.ready.words[index], words));
    if (after.every((words, index) => words === one.ready.words[index])) return null;
    const operation = one.ready.mode === "run"
      ? { op: "paragraph", ordinal: one.ready.ordinal, signature: one.ready.signature, before: one.ready.words, after, ...(read.drop.length ? { drop: read.drop } : {}) }
      : { op: "text", ordinal: one.ready.ordinal, before: one.ready.words[0], after: after[0] };
    return { id, one, operation, after, drop: read.drop, request: requestId(), version: one.version };
  }
  const changedMore = (before, after) => {
    const a = before.join("");
    const b = after.join("");
    let from = 0;
    while (from < a.length && from < b.length && a[from] === b[from]) from++;
    let ta = a.length;
    let tb = b.length;
    while (ta > from && tb > from && a[ta - 1] === b[tb - 1]) { ta--; tb--; }
    const gone = a.slice(from, ta);
    const typed = b.slice(from, tb);
    const words = (text) => [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)].filter((part) => part.isWordLike).length;
    return words(gone) + words(typed) > 1;
  };
  // The frame's words held to what was edited: { after, drop } or { lost, words } / { changed, words }.
  function readWords(one, now) {
    const flat = (items) => (items ?? []).map((item) => (item?.[1] === 0 ? item[2] : item?.[1] === 1 ? flat(item[3]) : "")).join("");
    if (one.ready.mode === "node") {
      const item = Array.isArray(now) ? now[0] : null;
      if (!item || item[1] !== 0 || item[0] !== one.ready.texts[0].n) return { changed: true, words: flat(now) };
      return { after: [item[2]], drop: [] };
    }
    const region = new Set();
    const mark = (node) => {
      region.add(node.n);
      for (const kid of node.kids ?? []) mark(kid);
    };
    for (const top of one.paragraph.tops) mark(top);
    // The structure's elements by their node numbers: the frame names them so.
    const read = paragraphWords(now, one.ready.structure, region, elementsOf(one.paragraph).map((node) => node.n));
    if (!read?.after) return { ...read, words: flat(now) };
    // A <br> or an element of no text taken out is dropped; one with words in it is lost (hi-put: the server refuses it anyway).
    const written = read.drop.length ? runWritten(one.ready.structure, read.after, read.drop) : null;
    if (read.drop.length && !written) return { lost: true, words: flat(now) };
    return read;
  }

  // ---------- saving ----------
  async function save(job) {
    saving = job;
    failedWords = null;
    held = held ?? [];
    stateChanged();
    let answer = await post({ action: "write", version: job.version, request: job.request, edits: [job.operation] });
    // A conflict (the file another version, or these words not the file's at it: D16) asked again; a refusal of what the edit
    // does (a character reference it touches, a structure the server reads otherwise...) is no conflict: said as it is.
    if (answer?.ok && answer.wrote === false && answer.conflicts?.length && answer.conflicts.every((each) => CONFLICTS.has(each?.reason ?? "changed"))) answer = await again(job, answer);
    const reports = held ?? [];
    if (!(answer?.ok && answer.wrote === true && validVersion(answer.version))) {
      const reason = answer?.ok ? answer.conflicts?.[0]?.reason ?? "changed" : answer?.refused?.[0]?.reason ?? answer?.reason ?? "operation";
      if (reason === "offline") {
        // Not sent, or no answer: the words stay on the page, 重试 sends the same write again.
        saving = { ...job, failed: true };
        failedWords = job.after.join("");
        held = null;
        stateChanged();
        notice(t("没有存上：{0}", editReason("offline")), { tone: "error", actions: [[t("重试"), () => void retry()]], copy: failedWords, long: true });
        if (reports.length) reload();
        return;
      }
      saving = null;
      held = null;
      send({ type: "revert", id: job.id });
      stateChanged();
      if (reason === "changed" || reports.length) notice(t("文件在外面改了，这段字没有存"), { tone: "error", copy: job.after.join(""), actions: [[t("载入新版本"), () => reload()]], long: true });
      else notice(t("没有存上：{0}", editReason(reason)), { tone: "error", copy: job.after.join(""), long: true });
      return;
    }
    saving = null;
    // The frame puts the nodes back as they were and each text its words (those emptied of a drop gone).
    const words = {};
    job.one.ready.texts.forEach((text, index) => { words[text.n] = job.after[index]; });
    const drop = [];
    if (job.drop?.length) {
      const elements = elementsOf(job.one.paragraph);
      for (const place of job.drop) if (elements[place]) drop.push(elements[place].n);
    }
    send({ type: "saved", id: job.id, words, drop });
    const undoable = !job.drop?.length && !job.after.some((each, index) => each === "" && job.one.ready.words[index] !== "");
    lastSaved = undoable ? { operation: job.operation, version: answer.version, id: job.id, at: Date.now(), words: job.one.ready.words } : null;
    if (own(answer, reports)) notice(t("已保存"), { actions: undoable ? [[t("撤销"), () => void undo()]] : [], long: undoable });
  }
  // A conflict (D16): the paragraph asked again of the file as it is now; still the words before, written at that version; already
  // the words written (a write that went through, its answer lost: 重试), taken as saved.
  async function again(job, answer) {
    const current = answer.version && validVersion(answer.version) ? answer.version : null;
    const fresh = await post({ action: "target", shown: current?.source ?? shown, anchor: job.one.anchor, ...(job.one.paragraph ? { run: { signature: job.one.paragraph.run.signature, marks: job.one.paragraph.run.marks, words: job.one.paragraph.run.words } } : {}) });
    const target = fresh?.ok && fresh.target?.editable === true && validVersion(fresh.version) ? fresh.target : null;
    if (!target) {
      // The words before are no longer the file's: perhaps they are the reader's (written already, its answer lost). Taken so only
      // where the file's words there are these very ones, the whole text or paragraph (never words that only start the same).
      const run = job.one.paragraph ? { run: { signature: job.one.paragraph.run.signature, marks: job.one.paragraph.run.marks, words: job.after.join("") } } : {};
      const mine = await post({ action: "target", shown: current?.source ?? shown, anchor: { ...job.one.anchor, quote: job.after.join("").trim().slice(0, 2000) || job.one.anchor.quote }, ...run });
      if (mine?.ok && mine.target?.editable === true && validVersion(mine.version) && written(job, mine.target)) return { ok: true, wrote: true, version: mine.version, sse: null, already: true };
      return answer;
    }
    const words = target.card === "paragraph" && Array.isArray(target.paragraph?.texts) ? target.paragraph.texts.map((text) => text.words) : [target.words];
    const before = job.operation.op === "paragraph" ? job.operation.before : [job.operation.before];
    if (words.length === job.after.length && words.every((each, index) => each === job.after[index])) return { ok: true, wrote: true, version: fresh.version, sse: null, already: true };
    if (words.length !== before.length || !words.every((each, index) => each === before[index])) return answer;
    const ordinal = job.operation.op === "paragraph" ? target.paragraph?.ordinal : target.ordinal;
    if (!whole(ordinal, 0, 1e7)) return answer;
    job.operation = { ...job.operation, ordinal };
    job.version = fresh.version;
    return post({ action: "write", version: fresh.version, request: requestId(), edits: [job.operation] });
  }
  // D16: a version written outside while words are edited (held, the page not shown again): the paragraph asked again of the file
  // as it is now. Its words there the same as when it was asked (the same structure): the edit goes on, its write made at that
  // version; else the edit ends (ended: words typed put back and offered to copy, none typed the page shown again). An answer
  // that says nothing (busy, unsure, offline) leaves it to the save (again()). One asking at a time; a version that comes meanwhile
  // has it asked once more.
  async function recheck() {
    if (rechecking) {
      rechecking.more = true;
      return;
    }
    const e = editing;
    if (!e?.ask?.ready) return;
    rechecking = { more: false };
    try {
      for (;;) {
        rechecking.more = false;
        const one = e.ask;
        const run = one.paragraph ? { signature: one.paragraph.run.signature, marks: one.paragraph.run.marks, words: one.paragraph.run.words } : null;
        let answer = null;
        let at = shown;
        for (let attempt = 0; attempt < ASK_TRIES + 2; attempt++) {
          answer = await post({ action: "target", shown: at, anchor: one.anchor, ...(run ? { run } : {}) });
          if (editing !== e) return;
          const reason = answer?.ok ? (answer.target?.editable ? null : answer.target?.reason) : answer?.reason;
          if (reason === "changed" && validVersion(answer.version) && answer.version.source !== at) {
            at = answer.version.source;
            continue;
          }
          if (!PASSING.has(reason)) break;
          await new Promise((resolve) => setTimeout(resolve, 60 * (attempt + 1)));
        }
        const target = answer?.ok && validVersion(answer.version) ? answer.target : null;
        if (target?.editable === true) {
          const ready = one.ready;
          const found = target.card === "paragraph" ? target.paragraph : null;
          const words = ready.mode === "run" ? (found && found.whole === true && found.signature === ready.signature && Array.isArray(found.texts) ? found.texts.map((text) => text?.words) : null) : target.across === true ? null : [target.words];
          const ordinal = ready.mode === "run" ? found?.ordinal : target.ordinal;
          if (words && words.length === ready.words.length && words.every((each, index) => each === ready.words[index]) && whole(ordinal, 0, 1e7)) {
            // The same words, perhaps at another place among the file's texts: written there, at that version.
            e.ask = { ...one, ready: { ...ready, ordinal }, version: answer.version };
            asks.set(e.id, e.ask);
          } else e.stale = true;
        } else if (target && !PASSING.has(target.reason)) e.stale = true;
        if (e.stale) {
          send({ type: "save", id: e.id });
          return;
        }
        if (!rechecking.more) return;
      }
    } finally {
      rechecking = null;
    }
  }
  // Whether target `target` (the server's answer for the words written) is the very words of write `job`: its text's words those
  // written (a text's), or its paragraph's texts each those written, its signature the same (one that dropped elements: its
  // words joined the same, the elements dropped read as none).
  function written(job, target) {
    if (job.operation.op === "text") return target.across !== true && target.words === job.after[0];
    const found = target.paragraph?.whole === true && Array.isArray(target.paragraph.texts) ? target.paragraph : null;
    if (!found) return false;
    const words = found.texts.map((text) => text?.words);
    if (job.drop?.length) return words.every((each) => typeof each === "string") && words.join("") === job.after.join("");
    return found.signature === job.operation.signature && words.length === job.after.length && words.every((each, index) => each === job.after[index]);
  }
  async function retry() {
    const job = saving;
    if (!job?.failed) return;
    hideNotice();
    await save({ ...job, failed: false });
  }
  /** 撤销: the words of the last write written back, shown where they stand. */
  async function undo() {
    const last = lastSaved;
    lastSaved = null;
    hideNotice();
    if (!last || held || editing || saving) return;
    held = [];
    stateChanged();
    const back = { ...last.operation, before: last.operation.after, after: last.operation.before };
    const answer = await post({ action: "write", version: last.version, request: requestId(), edits: [back] });
    const reports = held ?? [];
    if (!(answer?.ok && answer.wrote === true && validVersion(answer.version))) {
      held = null;
      stateChanged();
      const reason = answer?.ok ? answer.conflicts?.[0]?.reason ?? "changed" : answer?.refused?.[0]?.reason ?? answer?.reason ?? "operation";
      notice(t("没能撤销：{0}", editReason(reason)), { tone: "error" });
      if (reports.length) reload();
      return;
    }
    const one = asks.get(last.id);
    const words = {};
    one?.ready.texts.forEach((text, index) => { words[text.n] = last.words[index]; });
    send({ type: "set", id: last.id, words });
    if (own(answer, reports)) notice(t("已撤销"));
  }
  /**
   * A write of ours answered: the page goes on as it is only where the stream's version of the file is that write's and every
   * report held meanwhile was it; else it is shown again. True when it goes on.
   */
  function own(answer, reports, { keep = false } = {}) {
    held = null;
    wrote = true;
    answers.clear();
    stateChanged(true);
    const sse = typeof answer.sse === "string" && answer.sse ? answer.sse : null;
    if (answer.already) {
      shown = answer.version.source;
      if (reports.length) reload();
      return !reports.length;
    }
    if (!sse || reports.some((version) => version !== sse)) {
      reload();
      return false;
    }
    shown = answer.version.source;
    onOwn({ sse, source: answer.version.source, keep });
    return true;
  }
  // Editing over: versions held for it let go (the page shown again where one came that was not ours).
  function release() {
    const reports = held;
    held = null;
    if (reports?.length) reload();
  }
  async function copyWords(text) {
    try {
      await navigator.clipboard.writeText(text);
      notice(t("已复制"));
    } catch {
      notice(t("复制不了：{0}", text.slice(0, 120)), { tone: "error" });
    }
  }

  // ---------- 换图 (W5; hi-pick: a double-click on a picture, 80 of the user's 2026-12-18: “换图挪到双击图片直接选新图”) ----------
  /**
   * A picture double-clicked (the frame's picture: a pick of its own): the server asked which of the file's it is (a moment at
   * most: the double-click's activation lasts), then the file picker (none where it does not change: why, at the bottom); a
   * picture chosen is put beside the page and written into its src, put in place on the page's picture.
   */
  async function picture(pick) {
    if (!pick?.anchor || !pick.image || !whole(pick.id, 1, 1e9) || editing || held || changing || pictureFor) return;
    if (!editable) return void notice(pictureReason("large"));
    const at = { id: pick.id, anchor: pick.anchor, kind: "image", shown: null, asking: null, answer: null };
    pictureFor = at;
    const known = await Promise.race([answerOf(at), new Promise((resolve) => setTimeout(() => resolve(null), PICTURE_ASK_WITHIN))]);
    if (pictureFor !== at) return;
    if (known && !known.found) {
      pictureFor = null;
      return void notice(pictureReason(known.reason, known.count));
    }
    picker.value = "";
    try {
      picker.click();
    } catch {
      pictureFor = null;
    }
  }
  picker.addEventListener("change", () => {
    const at = pictureFor;
    const file = picker.files?.[0];
    pictureFor = null;
    if (at && file) void changePicture(at, file);
  });
  picker.addEventListener("cancel", () => { pictureFor = null; });
  // A picker the browser never opened (no activation left), or closed without its cancel: let go once the window has the keys again.
  addEventListener("focus", () => setTimeout(() => { if (pictureFor && !picker.files?.length) pictureFor = null; }, 400));
  const readData = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  async function changePicture(at, file) {
    if (changing || held) return;
    if (file.size > PICTURE_MOST) return notice(t("图片太大（最多 {0} MB）", PICTURE_MOST / 1024 / 1024), { tone: "error" });
    changing = true;
    try {
      notice(t("正在换图…"));
      const known = await answerOf(at);
      if (!known.found) return notice(pictureReason(known.reason, known.count), { tone: "error" });
      const answer = { version: known.version };
      const found = known.found;
      let put;
      try {
        const response = await fetch(`${base}/__gallery/edit/upload`, { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug, kind: "image", live: true, name: file.name, data: await readData(file) }) });
        put = await response.json().catch(() => ({ ok: false }));
      } catch {
        put = { ok: false, reason: "offline" };
      }
      if (!put?.ok || typeof put.address !== "string") return notice(typeof put?.message === "string" ? put.message : put?.reason === "offline" ? editReason("offline") : t("图片没有上传"), { tone: "error" });
      await placePicture(at, put, answer.version, found);
    } finally {
      changing = false;
    }
  }
  // The picture put beside the page (`put`) written into `at`'s src: written, put in place on the page's picture (D34: no reload,
  // its scripts and scroll as they were) where the stream's version is this write's (own), else the page shown again; not
  // written, kept beside the page and offered again (重试: asked again, the same picture, nothing put again).
  async function placePicture(at, put, version, found) {
    held = [];
    stateChanged();
    const wroteNow = await post({ action: "write", version, request: requestId(), edits: [{ op: "attribute", kind: "image", ordinal: found.ordinal, before: found.value, after: put.address }] });
    const reports = held ?? [];
    held = null;
    stateChanged();
    if (!(wroteNow?.ok && wroteNow.wrote === true && validVersion(wroteNow.version))) {
      const reason = wroteNow?.ok ? wroteNow.conflicts?.[0]?.reason ?? "changed" : wroteNow?.refused?.[0]?.reason ?? wroteNow?.reason ?? "operation";
      if (reports.length) {
        notice(t("图片已放进 {0}，没有换上：{1}", typeof put.path === "string" ? put.path : put.address, pictureReason(reason)), { tone: "error" });
        reload();
        return;
      }
      const again = async () => {
        if (changing || held) return;
        changing = true;
        try {
          at.asking = null; // asked again: the file may be at another version
          const known = await answerOf(at);
          if (!known.found) return notice(pictureReason(known.reason, known.count), { tone: "error" });
          await placePicture(at, put, known.version, known.found);
        } finally {
          changing = false;
        }
      };
      notice(t("图片已放进 {0}，没有换上：{1}", typeof put.path === "string" ? put.path : put.address, pictureReason(reason)), { tone: "error", actions: [[t("重试"), () => void again()]], long: true });
      return;
    }
    if (own(wroteNow, reports, { keep: true })) {
      send({ type: "attr", pick: at.id, name: "src", value: put.address, before: found.value });
      at.answer = { found: { ...found, value: put.address }, version: wroteNow.version };
      at.asking = Promise.resolve(at.answer);
      at.shown = shown;
    }
    notice(t("已换图"));
  }

  // ---------- the element of a pick: which of the file's it is ----------
  /** The element target of `one` (a picture or a link): { found, version } or { reason, count }; asked once for the version shown. */
  function answerOf(one) {
    if (one.shown !== shown || !one.asking) {
      one.shown = shown;
      one.answer = null;
      one.asking = (async () => {
        let answer = null;
        for (let attempt = 0; ; attempt++) {
          answer = await post({ action: "target", shown: one.shown, anchor: one.anchor });
          const reason = answer?.ok ? (answer.target?.editable ? null : answer.target?.reason) : answer?.reason;
          if (!PASSING.has(reason) || attempt >= ASK_TRIES) break;
          await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
        }
        const target = answer?.ok ? answer.target : null;
        const found = target?.editable === true && target.kind === one.kind && validVersion(answer.version) && whole(target.ordinal, 0, 1e7) && typeof target.value === "string" ? target : null;
        one.answer = found ? { found, version: answer.version } : { reason: typeof target?.reason === "string" ? target.reason : typeof answer?.reason === "string" ? answer.reason : "offline", count: whole(target?.count, 2, 5000) ? target.count : 2 };
        return one.answer;
      })();
    }
    return one.asking;
  }

  // ---------- 改链接 (hi-pick: the caret in a link, 80 of the user's 2026-12-18: “光标在链接里时链接下面贴一行地址”) ----------
  // While words are edited and the caret is in a link (the frame's link: a pick of its own, its box), one line of its address in
  // the file (the server's, never the page's) right under it, nothing selected: a press in it to change it, Enter writes it, Esc
  // puts it away; the caret leaving the link puts it away (none while the reader is in it), and so does a scroll (back where the
  // link is once it stopped). One that does not change says why in its place.
  const linkBar = element("div", { class: "web-live-linkbar", hidden: "" }, element("div", { class: "web-live-linkbar-row" }, element("span", { class: "web-live-linkbar-icon", html: LINK_ICON }), address), addressWhy);
  document.body.append(linkBar);
  let link = null; // { id, anchor, kind, rect, shown, asking, answer }
  let linkAway = false; // put away while the page scrolls
  const describing = new Map(); // a pick's id -> its resolve: the link said again, as it is now
  function heardLink(message) {
    const again = whole(message.again, 1, 1e9) ? message.again : 0;
    const pick = message.id === 0 ? null : cleanPick(message);
    if (again) {
      // Said again as asked (writeLink's, a scroll stopped): its anchor and box as they are now.
      const resolve = describing.get(again);
      describing.delete(again);
      if (resolve) resolve(pick?.link ? pick : null);
      if (pick?.link && link?.id === again) Object.assign(link, { id: pick.id, anchor: pick.anchor, rect: pick.rect });
      else if (!pick && link?.id === again && !inLink()) closeLink(false);
      return placeLink();
    }
    if (!pick?.link || !editable) {
      if (link && !inLink()) closeLink(false);
      return;
    }
    if (link && link.id !== pick.id && inLink()) return; // the reader writes in the bar: it stays on its own link
    const same = link && link.anchor.element.selector === pick.anchor.element.selector && link.anchor.quote === pick.anchor.quote;
    if (same) {
      link.id = pick.id;
      link.rect = pick.rect;
      return placeLink();
    }
    link = { id: pick.id, anchor: pick.anchor, kind: "link", rect: pick.rect, shown: null, asking: null, answer: null };
    address.value = "";
    address.readOnly = true;
    addressWhy.hidden = true;
    linkBar.removeAttribute("data-said");
    const one = link;
    void answerOf(one).then((answer) => {
      if (link !== one) return;
      if (answer.found) {
        address.value = answer.found.value;
        address.readOnly = false;
      } else {
        address.value = linkReason(answer.reason, answer.count);
        linkBar.setAttribute("data-said", "");
      }
      placeLink();
    });
    placeLink();
  }
  const inLink = () => linkBar.contains(document.activeElement) && document.hasFocus();
  function placeLink() {
    const box = frame()?.getBoundingClientRect();
    if (!link || !box || linkAway || !address.value) {
      linkBar.hidden = true;
      return;
    }
    linkBar.hidden = false;
    const { x, y, h } = link.rect;
    const width = linkBar.offsetWidth;
    const left = Math.max(box.left + 4, Math.min(box.left + x, box.right - width - 4));
    let top = box.top + y + h + 6;
    if (top + linkBar.offsetHeight > box.bottom - 4) top = box.top + y - linkBar.offsetHeight - 6; // no room under it: over it
    linkBar.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }
  function closeLink(toPage) {
    const had = link && inLink();
    link = null;
    linkBar.hidden = true;
    addressWhy.hidden = true;
    if (toPage && had) frame()?.focus();
  }
  linkBar.addEventListener("pointerdown", (event) => {
    if (event.target !== address) event.preventDefault();
  });
  address.addEventListener("keydown", (event) => {
    if (!event.isTrusted || event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeLink(true);
    } else if (event.key === "Enter") {
      event.preventDefault();
      void writeLink(link);
    }
  });
  address.addEventListener("input", () => {
    if (addressWhy.hidden) return;
    addressWhy.hidden = true;
    placeLink();
  });
  // The keys gone elsewhere (another window aside), the caret out of the link meanwhile (editing over): put away.
  address.addEventListener("blur", () => setTimeout(() => { if (link && !inLink() && !editing && document.hasFocus()) closeLink(false); }, 0));
  async function writeLink(one) {
    if (!one || link !== one || changing || held || address.readOnly) return;
    // The words being edited first (the press in the bar saved them): the link said again as it stands after them, asked anew.
    const until = Date.now() + 4000;
    while ((editing || (saving && !saving.failed)) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
    if (link !== one || editing || saving || changing || held) return;
    const id = one.id;
    const fresh = await new Promise((resolve) => {
      describing.set(id, resolve);
      send({ type: "describe", pick: one.id });
      setTimeout(() => { if (describing.delete(id)) resolve(null); }, 1000);
    });
    if (link !== one) return;
    if (!fresh?.link) {
      closeLink(true);
      return notice(t("链接没有改：{0}", linkReason("altered")), { tone: "error" });
    }
    // The caret may have been in words saved just before the address. Check the link as it stands now.
    one.asking = null;
    const answer = await answerOf(one);
    if (link !== one) return;
    if (!answer.found) {
      addressWhy.textContent = linkReason(answer.reason, answer.count);
      addressWhy.hidden = false;
      return placeLink();
    }
    const { found } = answer;
    const after = address.value;
    if (after === found.value) return closeLink(true);
    changing = true;
    held = [];
    stateChanged();
    let wroteNow;
    try {
      wroteNow = await post({ action: "write", version: answer.version, request: requestId(), edits: [{ op: "attribute", kind: "link", ordinal: found.ordinal, before: found.value, after }] });
    } finally {
      changing = false;
    }
    const reports = held ?? [];
    held = null;
    stateChanged();
    if (!(wroteNow?.ok && wroteNow.wrote === true && validVersion(wroteNow.version))) {
      const reason = wroteNow?.ok ? wroteNow.conflicts?.[0]?.reason ?? "changed" : wroteNow?.refused?.[0]?.reason ?? wroteNow?.reason ?? "operation";
      if (reports.length) reload();
      // An address the file does not take (javascript:, out of the folder, …): why under the field, the field kept to change it.
      if (link === one && (reason === "address" || reason === "scheme" || reason === "outside" || reason === "scripted")) {
        addressWhy.textContent = linkReason(reason);
        addressWhy.hidden = false;
        placeLink();
        address.focus({ preventScroll: true });
        return;
      }
      closeLink(true);
      return notice(t("链接没有改：{0}", linkReason(reason)), { tone: "error" });
    }
    if (own(wroteNow, reports, { keep: true })) {
      send({ type: "attr", pick: one.id, name: "href", value: after, before: found.value });
      one.answer = { found: { ...found, value: after }, version: wroteNow.version };
      one.asking = Promise.resolve(one.answer);
      one.shown = shown;
    }
    closeLink(true);
    notice(t("已改链接"));
  }

  // ---------- the notice at the bottom ----------
  function notice(text, { actions = [], tone = "note", copy = null, long = false } = {}) {
    if (!actions.length && !copy && muted(text, tone)) return;
    clearTimeout(toastTimer);
    // Words offered to copy are the reader's not in the file: given back as well if the page goes while they are offered.
    unsaved = typeof copy === "string" && copy ? copy : null;
    toastText.textContent = text;
    toast.dataset.tone = tone;
    const all = [...actions];
    if (typeof copy === "string" && copy) all.push([t("复制我改的字"), () => void copyWords(copy)]);
    toastButtons.replaceChildren(...all.map(([label, run]) => {
      const button = element("button", { type: "button", text: label });
      button.addEventListener("pointerdown", (event) => event.preventDefault());
      button.addEventListener("click", (event) => {
        if (event.isTrusted) run();
      });
      return button;
    }));
    toast.inert = false;
    toast.setAttribute("data-show", "");
    toastTimer = setTimeout(hideNotice, long || all.length ? UNDO_FOR : 3000);
  }
  function hideNotice() {
    clearTimeout(toastTimer);
    unsaved = null;
    toast.removeAttribute("data-show");
    if (toast.contains(document.activeElement)) frame()?.focus();
    toast.inert = true;
  }

  function state() {
    return { editing: Boolean(editing) || Boolean(saving), pending: Boolean(saving?.failed), saving: Boolean(saving) && !saving.failed };
  }
  return {
    hello,
    /** A picture double-clicked (the frame's picture, checked: cleanPick's): 换图. */
    picture: (pick) => void picture(pick),
    /** The page scrolls (true) or stopped (false): the link's line put away meanwhile, back where the link then is. */
    scrolling(on) {
      linkAway = Boolean(on);
      if (!linkAway && link) send({ type: "describe", pick: link.id });
      placeLink();
    },
    state,
    /** 批注 on or off: the frame edits nothing while it is on. */
    picking(on) {
      send({ type: "mode", picking: Boolean(on) });
    },
    /**
     * The stream's report of another version than the page's: held while a write of ours is on its way or the frame edits
     * (D16: let go once editing ends, the page shown again then), false for the page to be shown again now.
     */
    holds(version) {
      if (held) {
        held.push(version);
        if (editing) void recheck();
        return true;
      }
      if (editing) {
        held = [version];
        void recheck();
        return true;
      }
      return false;
    },
    /** The words being edited saved (the workbench leaves the page, or switches its view): true once they are in the file. */
    async saveNow({ within = 4000 } = {}) {
      if (editing) send({ type: "save", id: editing.id });
      const until = Date.now() + within;
      while ((editing || (saving && !saving.failed)) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
      // What this save came to: in the file (`written`), or the reader's words left out (a write not answered: `failedWords`; one
      // refused, a conflict, the page's own change: `unsaved`, the words its notice offers), or not known yet (`unsure`).
      if (saving?.failed) return { written: false, unstored: failedWords ?? "", unsure: false };
      if (editing || saving) return { written: false, unstored: null, unsure: true };
      if (unsaved) return { written: false, unstored: unsaved, unsure: false };
      return { written: true, unstored: null, unsure: false };
    },
    /** The reader's words a write left out, still offered (refused, a conflict, the page's own change), or null. */
    unsaved: () => unsaved,
    /** 已放弃 · 恢复's words (the last abandoned), or null. */
    abandoned: () => lastAbandoned,
    /**
     * Gallery's own write of another part of the file than words edited here (hi-title: its <title>, ./web-page.mjs retitle), the
     * page not shown again for it: the version the page shows is that write's now (`source`), what was asked of the one before forgotten.
     */
    shownAt(source) {
      if (typeof source !== "string" || !source || source === shown) return;
      shown = source;
      answers.clear();
    },
    /** The version (its source) the page shows: the one it was served at, or its own last write's. */
    shownNow: () => shown,
    get wrote() {
      return wrote;
    },
  };
}
