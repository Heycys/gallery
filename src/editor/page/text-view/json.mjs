import { t, told } from "../../../shared/i18n/index.mjs";
import { jsonDepthOf, jsonLevel, jsonLevelOf, levelOpens } from "../../../shared/json-level.mjs";
import { invertJsonOp, jsonOpUnits, leafNode, placeOf, planAgain, sameNode, wireOp } from "../../../shared/json-edits.mjs";
import { jsonPathSaid } from "../../../shared/line-reference.mjs";
import { bigInteger, compactOf, editWords, keysAt, nodeAt, parseJson, typedNode } from "../../../shared/json-tree.mjs";
import { textDigest, textLayout, withUnits } from "../../../shared/text-units.mjs";
import { closeMenu, openMenu } from "../data-view/cards.mjs";
import { editedWords, valueField } from "../data-view/editors.mjs";
import { ICONS } from "../data-view/icons.mjs";
import { countSaid } from "../data-view/model.mjs";
import { el } from "../data-view/tree.mjs";
import { onPanels, panelGone, panelMoved, panelShown } from "../panel.mjs";
import { copyText } from "./cards.mjs";
import { brokenSaid, tooLarge, treeRefusalSaid } from "./json-said.mjs";

// A .json's tree (docs/folders.md "Plain text"), the JSON page's view beside
// its text (the text surface, ./index.mjs: CodeMirror, MF-3's saver): the top bar's 树 and 文本 switch them (the session's views).
//   - The tree: the file's value (shared/json-tree.mjs: a number its own text, a key written twice there twice, marked 重复的键) a
//     row an entry, the root's entries first, each object or array opened and closed by its arrow; the root and each one opened
//     show TREE_PAGE entries, 再显示 100 项 the next, up to TREE_LEVEL_MOST of a level (D5: past it, the text view).
//   - Edited where it shows (a value's, a key's words themselves the field: data-view/editors.mjs valueField; the row's ⋯ menu:
//     加一个键 / 在下面加一项, 类型 ›, 复制, 在文本里看, 删除): each edit one operation (shared/json-edits.mjs) shown at once and sent
//     on its own (POST /__gallery/folder/text-edit { version, request, base, tree }: the server reads the file again as JSON, holds
//     it to the keys and the value the page saw, and writes the units it works out itself), one at a time, in order; a key
//     empty or one its object has already refused here first, said, its field open again with the words typed. An edit names the
//     keys on its way and the value it changes as the field or the menu opened (MF-7's review #7). Ctrl+Z, Ctrl+Shift+Z take an
//     edit back and do it again, while the file is what it left: the units that put its bytes back where the text edits (sent as
//     the text's are), else (a line past 100 KB: its text read only) the edit that undoes it (a value its old one, a key its name,
//     an entry put in taken out, one taken out put in again: review #2, #12).
//   - Refused (someone else wrote the file since, a place gone…): the tree shows the file as it is now, and the card (the panel
//     the editor's conflicts stand in) says what was not written: 再写一次 reads the file again and puts each edit where its keys
//     lead now, never where an array or an object of a key written twice on its way changed, nor over a value changed since (review
//     #0, #8, #9: those missed, the text all the edits made kept first); 放弃 keeps that text in this browser first (./index.mjs:
//     the kept card finds it again). A field open meanwhile keeps its words: its edit put with those on the card (review #15).
//   - The text view: MF-3's editor and saver as a .txt's; a text that does not read as JSON marked where its reading stops (the
//     line and column, CodeMirror's diagnostic) in a bar over it, a nesting past DEPTH_MOST said apart (no error: the tree cannot
//     show it). A file that does not read as JSON opens in its text, and there it is mended.
//   - Switching: the tree to the text once nothing of the tree's waits (else said, the tree kept), the editor given the file's
//     text; the text to the tree once its batches are in the file (else said: nothing of the reader's is dropped) and it reads as
//     JSON, the tree opened down to where the caret was.
//   - 展开层级 (0.5.2; ../../../shared/json-level.mjs): the tree opens to a level (the root's entries the first, "all" every one),
//     the top bar's 更多 › 展开层级 choosing it (the page's bar says it, `levels`; the command json-level), kept for the file in Gallery's
//     data folder (POST /__gallery/folder/json-level, never the file) and its other tabs told ("json-level <level>"), 应用到全部 making it
//     every JSON's (POST /__gallery/folder/json-levels). Three things apart (03 §4): the level (which objects and arrays open, the
//     reader's arrows over it until the level is chosen again), each one's batches (TREE_PAGE at a time, TREE_LEVEL_MOST at most,
//     as before), and how many rows a level opens before it stops (LEVEL_ROWS, then 继续展开): 全部展开 of a large file never
//     draws tens of thousands of rows at once.

/** How many entries of an object or array the tree shows at first, and each 再显示 adds (D5). */
export const TREE_PAGE = 100;
/** How many entries of one level the tree shows at most (D5): past them, the text view. */
export const TREE_LEVEL_MOST = 10_000;
/**
 * How many rows a level opens objects and arrays into, at most, before it stops (a row saying so, 继续展开 for as many again): the
 * tree draws every row it shows, so that a level of a large file (全部展开 of a hundred records each of a hundred points) is never
 * tens of thousands of rows at once. The reader's own arrows are not counted against it.
 */
export const LEVEL_ROWS = 2000;
const RETRY = [400, 800, 1600, 3200, 5000];
// A refusal of the version the page holds (a rename since, the folder's grant): its text read again, sent again if the same.
const STALE = new Set(["moved", "interpretation", "grant"]);
const UNDO_MOST = 100;
// What the tree's undo and redo steps hold of whole texts together (UTF-16 units, each text once: one edit's `after` the next
// one's `before`), at most: past it the oldest steps go (trimSteps; the size tiers of 2026-12-12: a hundred steps of a 10 MB file
// were two gigabytes of texts). The last step is always kept.
export const UNDO_TEXT_MOST = 40_000_000;
// A text this long (UTF-16 units) is read for where it does not parse as JSON only after the reader has stopped typing a while
// (check: a whole parse of megabytes, a fifth of a second at 20 MB), never a moment after each key.
const CHECK_LONG = 1_000_000;
const CHECK_WAIT = 300;
const CHECK_WAIT_LONG = 1500;
const STRING_SHOWN = 2000;

/**
 * Steps of undo `undos` and redo `redos` (each holding whole texts: before, after, left) within `most` UTF-16 units of texts
 * together, each text counted once: past it the oldest dropped, undo's first, the last step always kept. Returns { undos, redos }.
 */
export function trimmedSteps(undos, redos, most = UNDO_TEXT_MOST) {
  const total = () => {
    const texts = new Set();
    for (const step of [...undos, ...redos]) for (const text of [step.before, step.after, step.left]) if (typeof text === "string") texts.add(text);
    let sum = 0;
    for (const text of texts) sum += text.length;
    return sum;
  };
  while (undos.length + redos.length > 1 && total() > most) {
    if (undos.length > 1 || !redos.length) undos = undos.slice(1);
    else redos = redos.slice(1);
  }
  return { undos, redos };
}
// The hashes of texts the tree wrote over, kept (the saver not told of its writes yet: never taken back), at most.
const SUPERSEDED_MOST = 64;
// Words a field would not give back as they are (it shows a CR as a line break, data-view/editors.mjs valueField, keeping words
// unchanged and CRLF throughout as they were): a lone CR, CRLF and LF both. Such a value or key is edited in the text (review #1).
const fieldUnsafe = (words) => /\r(?!\n)/.test(words) || (/\r\n/.test(words) && /(?<!\r)\n/.test(words));

const bodyOf = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
// The words a field holds now as it would give them back closed (data-view/editors.mjs valueField: `text` itself when left as it
// showed it, CRLF throughout again where it was): what the page keeps of a field still open as it goes (MF-7's recheck #5).
function fieldWords(field, text) {
  const typed = editedWords(field);
  if (typed === text.replace(/\r\n?/g, "\n")) return text;
  return /\r\n/.test(text) && !/\r(?!\n)|(?<!\r)\n/.test(text) ? typed.replace(/\r?\n/g, "\r\n") : typed;
}
const isHolder = (node) => node?.[0] === "o" || node?.[0] === "a";
const spelt = (text) => JSON.stringify(text).slice(1, -1);
const randomId = () => `jv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const keyOf = (path) => path.join("/");
const nodeAtPath = (tree, path) => (path.length ? nodeAt(tree, path) : tree);

// The steps of `path` (places from the root) as a JSON path names them: an object's entry its key, an array's item its index.
function stepsOf(tree, path) {
  const steps = [];
  let here = tree;
  for (const step of path) {
    if (here?.[0] === "o") {
      steps.push(String(here[1][step]?.[0] ?? ""));
      here = here[1][step]?.[1];
    } else {
      steps.push(Number(step));
      here = here?.[1]?.[step];
    }
  }
  return steps;
}
// The row menu's 复制引用给 Agent: angle brackets, code's.
const REF_ICON = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.25 6.25 3.5 10l3.75 3.75M12.75 6.25 16.5 10l-3.75 3.75"/></svg>';

// Where a value is, in the reader's words: its keys and places from the root (› between), 根 for the root.
function whereSaid(tree, path) {
  if (!path.length) return t("根");
  const parts = [];
  let here = tree;
  for (const step of path) {
    if (here?.[0] === "o") {
      parts.push(here[1][step]?.[0] ?? "?");
      here = here[1][step]?.[1];
    } else {
      parts.push(`[${step}]`);
      here = here?.[1]?.[step];
    }
  }
  return parts.join(" › ");
}
// What an edit did, in the reader's words (a card's list of what was not written).
function editSaid(tree, op) {
  const where = whereSaid(tree, op.path);
  if (op.kind === "value") return t("{0} 改成 {1}", where, compactOf(op.node, 60));
  if (op.kind === "key") return t("{0} 的键名改成「{1}」", where, op.words);
  if (op.kind === "delete") return t("删除了 {0}", where);
  return typeof op.key === "string" ? t("在 {0} 加了键「{1}」", where, op.key) : t("在 {0} 加了一项", where);
}

// The path of the deepest value whose text holds place `at` (spans parseJson's).
function pathAt(spans, at) {
  const path = [];
  let here = spans;
  for (;;) {
    const kids = here?.entries ? here.entries.map((entry) => [entry.key[0], entry.value.at[1], entry.value]) : here?.items ? here.items.map((item) => [item.at[0], item.at[1], item]) : null;
    if (!kids) return path;
    let low = 0;
    let high = kids.length - 1;
    let found = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (at < kids[middle][0]) high = middle - 1;
      else if (at > kids[middle][1]) low = middle + 1;
      else {
        found = middle;
        break;
      }
    }
    if (found < 0) return path;
    path.push(found);
    here = kids[found][2];
  }
}

// The value a type of the 类型 menu makes of scalar or empty `node`: the words it is edited as kept where they read as one.
function converted(node, type) {
  const words = isHolder(node) || node[0] === "z" ? "" : editWords(node);
  switch (type) {
    case "s": return ["s", words];
    case "n": {
      const read = parseJson(words.trim());
      return read.value?.[0] === "n" ? read.value : ["n", node[0] === "b" && node[1] ? "1" : "0"];
    }
    case "b": return ["b", !(words.trim() === "" || words.trim() === "false" || words.trim() === "0")];
    case "o": return ["o", []];
    case "a": return ["a", []];
    default: return ["z"];
  }
}
const TYPES = [["s", () => t("字符串")], ["n", () => t("数字")], ["b", () => t("布尔值")], ["z", () => "null"], ["o", () => t("对象")], ["a", () => t("数组")]];

// The tree's look (the text page's variables, ./style.mjs): the code's font, a row an entry indented by its depth, keys grey,
// numbers, true, false and null blue (the data viewer's), the rest flat (no line around a button, a grey under the pointer).
const STYLE = `
  .jv { --jv-key: var(--ge-tx2); --jv-num: light-dark(#1a69bd, #7ab8ff); --jv-row: light-dark(rgb(33 27 23 / 2.5%), rgb(255 255 255 / 3%));
    box-sizing: border-box; min-height: 100vh; padding: 14px var(--tv-pad-side) var(--tv-pad-bottom) 18px; font: 13px/24px var(--tv-font); color: var(--tv-text); }
  .jv[hidden], .tv-editor[hidden], .jv-banner[hidden] { display: none; }
  .jv-head { padding: 0 0 6px 22px; color: var(--ge-tx3); font: 12px/20px var(--tv-ui-font); }
  .jv-row { position: relative; display: flex; align-items: flex-start; min-height: 24px; padding-left: calc(var(--jv-depth, 0) * 20px); border-radius: 4px; }
  .jv-node:hover { background: var(--jv-row); }
  .jv-caret { flex: none; display: grid; place-items: center; width: 20px; height: 24px; margin: 0 2px 0 0; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--ge-tx3); cursor: pointer; }
  .jv-caret:hover { background: var(--ge-hover); color: var(--ge-tx2); }
  .jv-caret svg { width: 14px; height: 14px; transition: transform 120ms ease-out; }
  .jv-caret[aria-expanded="true"] svg { transform: rotate(90deg); }
  .jv-gap { flex: none; width: 22px; }
  .jv-words { flex: 1 1 auto; min-width: 0; padding-right: 32px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .jv-k { color: var(--jv-key); }
  .jv-i, .jv-p, .jv-q { color: var(--ge-tx3); }
  .jv-c { color: var(--ge-tx3); font: 12px/24px var(--tv-ui-font); }
  .jv-v-n, .jv-v-b, .jv-v-z { color: var(--jv-num); }
  .jv [data-edit] { border-radius: 4px; cursor: text; }
  .jv [data-edit]:hover { background: var(--ge-hover); }
  .jv .dv-editing, .jv .dv-editing:hover { background: transparent; border-radius: 0; }
  .jv .dv-value-field { outline: 0; caret-color: var(--tv-caret); }
  .jv-new { display: inline-block; min-width: 3em; }
  .jv-new:empty::before { content: attr(data-placeholder); color: var(--ge-tx3); }
  .jv-tag { display: inline-block; margin-left: 8px; padding: 0 5px; border-radius: 4px; background: light-dark(rgb(217 115 13 / 12%), rgb(255 163 68 / 18%)); color: light-dark(#b25e09, #ffb35c);
    font: 11.5px/18px var(--tv-ui-font); vertical-align: 1px; }
  .jv-menu { position: absolute; top: 2px; right: 4px; display: grid; place-items: center; width: 20px; height: 20px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--ge-tx3); opacity: 0; cursor: pointer; }
  .jv-node:hover > .jv-menu, .jv-menu[aria-expanded="true"] { opacity: 1; }
  .jv-menu:hover { background: var(--ge-hover); color: var(--ge-tx2); }
  .jv-menu svg { width: 16px; height: 16px; }
  .jv-act { display: inline-flex; align-items: center; gap: 4px; height: 24px; margin-left: 22px; padding: 0 6px; border: 0; border-radius: 4px; background: transparent; color: var(--ge-tx3); font: 12.5px/24px var(--tv-ui-font); cursor: pointer; }
  .jv-act:hover { background: var(--ge-hover); color: var(--ge-tx2); }
  .jv-act svg { width: 14px; height: 14px; }
  .jv-note { margin-left: 22px; color: var(--ge-tx3); font: 12.5px/24px var(--tv-ui-font); }
  .jv-note + .jv-act { margin-left: 6px; }
  .jv-hit { background: var(--tv-select-blur); }
  .jv-banner { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 12px; padding: 8px var(--tv-pad-side) 8px 24px; background: light-dark(#fbeeed, #3a2726); color: var(--ge-tx); font: 13px/20px var(--tv-ui-font); }
  .jv-banner.quiet { background: light-dark(#f4f3f1, #262625); }
  .jv-banner span { flex: 1 1 auto; }
  .jv-banner button { flex: none; height: 26px; padding: 0 8px; border: 0; border-radius: var(--ge-r-ctl); background: transparent; color: var(--ge-tx); font: inherit; cursor: pointer; }
  .jv-banner button:hover { background: var(--ge-hover); }
  .jv-conflicts .ge-version { font: 12px/18px var(--tv-font); }
`;

/**
 * The tree of a .json's page (above). `root` the page's element and `host` the text surface's (shown in the text view alone);
 * `config` the page's (text, sse, version); `post(route, body)` its requests; `saver` and `surface`, `surfaceModule` the text's;
 * `writable()` whether its tree edits now (./index.mjs: up to 10 MB, the file editing or only its text not, a line past 1 MB);
 * `textEdits()` whether its text does (an undo then the units that put the bytes back); `notice(text, tone)` the workbench's
 * toast; `tell()` the session's state changed; `onChange()` what it has unsaved or whether it is stuck may have changed (the page
 * keeps it in this browser: MF-7's recheck #6); `keep(entry)` kept in this browser (the kept card: false when the browser would
 * not keep it). Returns { mode, views(), show(view, { path }), sync(), typed(), flags(), settled(ms), unsaved({ field }),
 * unkeptLeft(), locked(said, treeSaid), redraw(), start(handed), now(), levels(), level({ level, apply }), toldLevel(level) }
 * (展开层级: `config.levels` the level it opens at, the server's jsonLevelOfDoc). `copyRef(options)`: 复制引用给 Agent of a node's place in the
 * text (./line-ref.mjs copyRanges), the row menu's; none: no such row.
 */
export function createJsonView({ root, host, config, post, saver, surface, surfaceModule, writable = () => true, textEdits = () => true, notice = () => {}, tell = () => {}, onChange = () => {}, keep = () => false, copyRef = null, id = randomId }) {
  const style = document.createElement("style");
  style.textContent = STYLE;
  document.head.append(style);
  const view = el("div", "jv");
  view.setAttribute("data-jv-tree", "");
  const head = el("div", "jv-head");
  const list = el("div", "jv-list");
  list.setAttribute("role", "tree");
  view.append(head, list);
  const banner = el("div", "jv-banner");
  banner.setAttribute("data-jv-banner", "");
  banner.hidden = true;
  root.prepend(view);
  root.insertBefore(banner, host);

  let mode = "tree";
  // The file as the tree last knew it written (its text, the hash of its bytes, its version), the text its edits make (`local`:
  // the file's with those not yet answered put in) and the tree of that.
  let file = { text: String(config.text ?? ""), hash: config.sse, version: config.version };
  let local = file.text;
  let tree = null;
  // [{ kind: "tree" | "undo" | "redo", op, units, before, after, edits, request, said, origin }] in order, the first one out: `op`
  // the tree's edit of `before`'s tree, `units` (an undo's, a redo's where the text edits: the bytes put back) what is sent in its
  // place, `edits` the units of `before` that make `after`, `origin` the undo entry an undo or a redo is of.
  let queue = [];
  let outgoing = null;
  let paused = null; // { reason, message, entries, text, base }
  let retrying = null; // why the edit out is sent again and again: "offline" (the server away), "busy" (the file changing all the while)
  // The field open: { finish(how), draft(), field } (draft: { op } of the words in it now, or null). finish({ closing: true }): the
  // tree goes on without it (放弃, 再写一次, the text view, the page going, the rows drawn again), its edit put as on closing it,
  // never opened again; finish({ gone: true }): off the page, nothing put (MF-7's recheck #2, #3).
  let editing = null;
  let adding = null; // { path, at, object, words, keys }: a row being put in (`keys` the holder's as it began)
  // 展开层级 (above): the level shown (jsonLevelOf's), what the server said last of it, the choices of this page sent and not answered
  // (one after the other) and the last level told meanwhile; the reader's arrows over the level (path key -> open or not) until it
  // is chosen again; how many entries of each object or array show (path key -> count, TREE_PAGE when none); how many rows the
  // level opens into (LEVEL_ROWS, each 继续展开 as many again).
  let level = jsonLevel(config.levels?.level);
  let levelSending = 0;
  let levelSends = Promise.resolve();
  let toldMeanwhile = null;
  const toggles = new Map();
  const counts = new Map();
  let levelRows = LEVEL_ROWS;
  let rows = [];
  let undos = []; // [{ op, before, after, edits, said }]: an edit written (`op` of `before`'s tree, `edits` the units it made)
  let redos = []; // [{ op, before, after, edits, said, left }]: one taken back, `left` the text its undo left
  let undoStuck = null; // the file's text when a step was dropped as one the tree cannot take back (MF-7's recheck #3)
  let broken = null; // the text view's: brokenSaid's, or null
  let panel = null;
  const waiting = new Set();
  // The hashes of texts the tree wrote over while the saver did not take its write (review #3, #11): the saver's state of one of
  // them is older than the tree's, never taken.
  const superseded = new Set();
  let stale = false; // the file read while a field was open: the rows drawn once it closes (review #15)
  let unkept = false; // the browser would not keep the text the paused edits made: the card says so, its 复制全文
  let securedText = null; // that text, copied by the reader
  let againing = false; // 再写一次 reading the file

  // ---------- the rows ----------
  function rowsOf() {
    const made = [];
    if (!tree) return made;
    if (!isHolder(tree)) {
      made.push({ kind: "node", node: tree, path: [], depth: 0, key: null, index: null, dup: false });
      return made;
    }
    // The level stops opening once its rows reach levelRows (a row saying so, once, after the first it left closed).
    let stopped = false;
    const walk = (node, path, depth) => {
      const count = node[1].length;
      const shown = Math.min(count, counts.get(keyOf(path)) ?? TREE_PAGE, TREE_LEVEL_MOST);
      const object = node[0] === "o";
      const seen = object ? new Set() : null;
      const there = adding && keyOf(adding.path) === keyOf(path) ? adding : null;
      for (let at = 0; at < shown; at++) {
        if (there && there.at === at) made.push({ kind: "adding", path, depth, object });
        const [key, value] = object ? node[1][at] : [null, node[1][at]];
        const child = [...path, at];
        const place = keyOf(child);
        const holder = isHolder(value);
        // Open: the reader's arrow, else the level (one that holds something, while its rows are under levelRows).
        let open = holder ? toggles.get(place) : false;
        let stopsHere = false;
        if (open === undefined) {
          open = false;
          if (value[1].length && levelOpens(level, child.length)) {
            if (made.length < levelRows) open = true;
            else if (!stopped) stopsHere = stopped = true;
          }
        }
        made.push({ kind: "node", node: value, path: child, depth, key, index: object ? null : at, dup: object && seen.has(key), open });
        if (object) seen.add(key);
        if (stopsHere) made.push({ kind: "stop", path: child, depth, rows: levelRows });
        // An empty one walked too while a row is being put into it (its 加一个键).
        if (holder && open && (value[1].length || keyOf(adding?.path ?? [-1]) === place)) walk(value, child, depth + 1);
      }
      if (there && there.at >= shown) made.push({ kind: "adding", path, depth, object, end: there.at > shown });
      if (count > shown) made.push({ kind: shown >= TREE_LEVEL_MOST ? "most" : "more", path, depth, count, shown });
    };
    walk(tree, [], 0);
    if (writable() && !adding) made.push({ kind: "add", path: [], depth: 0, object: tree[0] === "o" });
    return made;
  }
  function headSaid() {
    if (!tree) return "";
    const said = tree[0] === "o" ? t("对象 · {0} 个键", countSaid(tree[1].length)) : tree[0] === "a" ? t("数组 · {0} 项", countSaid(tree[1].length)) : t("一个值");
    return writable() ? said : `${said} · ${t("只读")}`;
  }
  function valueNode(node) {
    switch (node[0]) {
      case "s": {
        const span = el("span", "jv-v jv-v-s");
        const cut = node[1].length > STRING_SHOWN;
        span.append(el("span", "jv-q", '"'), el("span", "dv-s", spelt(cut ? node[1].slice(0, STRING_SHOWN) : node[1])), el("span", "jv-q", cut ? '…"' : '"'));
        if (cut) span.title = t("共 {0} 个字，点一下看全文并修改", countSaid(node[1].length));
        return span;
      }
      case "n": {
        const span = el("span", "jv-v jv-v-n", node[1]);
        if (bigInteger(node[1])) span.title = t("超过 JavaScript 能精确表示的范围，按文件里写的原样显示");
        return span;
      }
      case "b": return el("span", "jv-v jv-v-b", node[1] ? "true" : "false");
      case "z": return el("span", "jv-v jv-v-z", "null");
      default: return el("span", "jv-v jv-p", node[0] === "o" ? "{}" : "[]");
    }
  }
  function rowNode(row, at) {
    const line = el("div", `jv-row jv-${row.kind}`);
    line.dataset.row = String(at);
    line.style.setProperty("--jv-depth", String(row.depth));
    const write = writable() && !paused;
    if (row.kind === "node") {
      line.setAttribute("role", "treeitem");
      const node = row.node;
      if (isHolder(node) && node[1].length) {
        const caret = el("button", "jv-caret");
        caret.type = "button";
        caret.innerHTML = ICONS.caret;
        caret.setAttribute("aria-label", t("展开或收起"));
        caret.setAttribute("aria-expanded", String(Boolean(row.open)));
        line.append(caret);
      } else line.append(el("span", "jv-gap"));
      const words = el("span", "jv-words");
      if (row.key !== null) {
        const key = el("span", "jv-k", row.key);
        if (write) key.dataset.edit = "key";
        words.append(key, el("span", "jv-p", ": "));
      } else if (row.index !== null) words.append(el("span", "jv-i", String(row.index)), el("span", "jv-p", ": "));
      if (isHolder(node) && node[1].length) words.append(el("span", "jv-c", node[0] === "o" ? t("{0} 个键", countSaid(node[1].length)) : t("{0} 项", countSaid(node[1].length))));
      else {
        const value = valueNode(node);
        if (write && !isHolder(node)) value.dataset.edit = "value";
        words.append(value);
      }
      if (row.dup) {
        const tag = el("span", "jv-tag", t("重复的键"));
        tag.title = t("这个键在同一个对象里写了不止一次，Gallery 照文件原样都显示出来");
        words.append(tag);
      }
      line.append(words);
      const more = el("button", "jv-menu");
      more.type = "button";
      more.innerHTML = ICONS.more;
      more.setAttribute("aria-label", t("这一项的菜单"));
      line.append(more);
    } else if (row.kind === "adding") {
      line.append(el("span", "jv-gap"));
      const words = el("span", "jv-words");
      const field = el("span", "jv-new");
      field.dataset.placeholder = row.object ? t("键名") : t("值");
      words.append(field);
      if (row.end) words.append(el("span", "jv-note", t("（加在最后）")));
      line.append(words);
    } else if (row.kind === "more") {
      const button = el("button", "jv-act", t("再显示 {0} 项", Math.min(TREE_PAGE, row.count - row.shown)));
      button.type = "button";
      button.dataset.act = "more";
      line.append(button, el("span", "jv-note", t("已显示 {0} / {1}", countSaid(row.shown), countSaid(row.count))));
    } else if (row.kind === "stop") {
      // The level stopped opening here (LEVEL_ROWS): what follows shows closed, 继续展开 opening as many rows again.
      line.append(el("span", "jv-note", t("展开的行已经超过 {0} 行，后面的先收着。", countSaid(row.rows))));
      const button = el("button", "jv-act", t("继续展开"));
      button.type = "button";
      button.dataset.act = "deeper";
      line.append(button);
    } else if (row.kind === "most") {
      line.append(el("span", "jv-note", t("这一层有 {0} 项，树里最多显示 {1} 项。", countSaid(row.count), countSaid(TREE_LEVEL_MOST))));
      const button = el("button", "jv-act", t("在文本里看其余的"));
      button.type = "button";
      button.dataset.act = "text";
      line.append(button);
    } else if (row.kind === "add") {
      const button = el("button", "jv-act");
      button.type = "button";
      button.dataset.act = "add";
      button.innerHTML = ICONS.plus;
      button.append(row.object ? t("加一个键") : t("加一项"));
      line.append(button);
    }
    return line;
  }
  // Never drawn inside a drawing (MF-7's recheck #2: a field's blur as its rows were replaced wrote its edit and drew the tree,
  // then the outer drawing put the old rows back over it, the rows and the page apart): asked meanwhile, drawn once more after.
  let rendering = false;
  let drawAgain = false;
  function render() {
    if (mode !== "tree") return;
    if (rendering) {
      drawAgain = true;
      return;
    }
    rendering = true;
    try {
      // A field open on the rows about to be replaced ended first (its edit put, never opened again): no blur of it as they go,
      // never a field left open off the page (MF-7's recheck #3: the tree then never followed the file again).
      editing?.finish({ closing: true });
      do {
        drawAgain = false;
        if (mode !== "tree") return;
        stale = false;
        rows = rowsOf();
        head.textContent = headSaid();
        const fragment = document.createDocumentFragment();
        rows.forEach((row, at) => fragment.append(rowNode(row, at)));
        list.replaceChildren(fragment);
      } while (drawAgain);
    } finally {
      rendering = false;
    }
    if (adding) openAdding();
  }
  const rowElement = (find) => {
    const at = rows.findIndex(find);
    return at < 0 ? null : list.querySelector(`[data-row="${at}"]`);
  };
  const nodeRow = (path) => rowElement((row) => row.kind === "node" && keyOf(row.path) === keyOf(path));

  // ---------- the reader's edits ----------
  // An edit `op` done on the tree at once and sent; its refusal here (a key empty or its object's already, a place gone, a value
  // changed since the field opened) said unless `quiet`. Returns null, or the reason it was refused.
  function edit(op, { quiet = false } = {}) {
    if (!writable()) {
      if (!quiet) notice(t("这个文件现在只能看，不能改。"), "error");
      return "format";
    }
    if (paused) {
      if (!quiet) notice(t("先处理左下角没写进文件的修改。"), "error");
      return "paused";
    }
    const refused = enqueue("tree", op, { said: editSaid(tree, op) });
    if (refused && !quiet && refused !== "duplicate-key" && refused !== "empty-key") notice(treeRefusalSaid(refused), "error");
    return refused;
  }
  // Edit `op` of the tree shown now put in the queue (`units`: sent in its place, the bytes an undo or a redo puts back), shown at
  // once. Returns null, or the reason it was refused.
  function enqueue(kind, op, { units = null, said, origin = null }) {
    let after;
    let next;
    let edits;
    if (units) {
      after = withUnits(local, units);
      next = parseJson(bodyOf(after)).value;
      if (!next) return "body";
      edits = units;
    } else {
      const made = jsonOpUnits(local, op);
      if (made.refused) return made.refused;
      if (made.same) return null;
      after = withUnits(local, made.edits);
      next = made.tree;
      edits = made.edits;
    }
    queue.push({ kind, op, units, before: local, after, edits, request: id(), said, origin });
    local = after;
    tree = next;
    if (kind === "tree") redos = [];
    shiftOpened(op);
    render();
    changed();
    pump();
    return null;
  }
  // A field's edit `op` (of tree `base`, the one shown as it opened) once it closes: done, or put with those on the card when the
  // edits wait there (a refusal while it was open: review #15). Returns null, or the reason it was refused.
  function put(op, base) {
    if (!paused) return edit(op);
    const made = jsonOpUnits(paused.text, op);
    if (made.refused) {
      // A key empty or one its object has: the field says so itself (one toast, MF-7's recheck #12).
      if (made.refused !== "duplicate-key" && made.refused !== "empty-key") notice(treeRefusalSaid(made.refused), "error");
      return made.refused;
    }
    if (made.same) return null;
    const after = withUnits(paused.text, made.edits);
    paused.entries = [...paused.entries, { kind: "tree", op, units: null, before: paused.text, after, edits: made.edits, said: editSaid(base, op), origin: null }];
    paused.text = after;
    drawPanel();
    changed();
    return null;
  }
  // A field closed: the rows drawn if the file was read meanwhile, the saver's state looked at.
  function fieldClosed() {
    if (stale) render();
    sync();
  }
  // The reader's arrows and each one's batches kept where they are as an entry is put in or taken out before them.
  function shiftOpened(op) {
    if (op.kind !== "add" && op.kind !== "delete") return;
    const holder = op.kind === "add" ? op.path : op.path.slice(0, -1);
    const place = op.kind === "add" ? op.at ?? Infinity : op.path.at(-1);
    for (const kept of [toggles, counts]) {
      const next = [];
      for (const [key, value] of kept) {
        const path = key === "" ? [] : key.split("/").map(Number);
        if (path.length > holder.length && holder.every((step, at) => path[at] === step)) {
          const step = path[holder.length];
          if (op.kind === "delete" && step === place) continue;
          if (step >= place) path[holder.length] = step + (op.kind === "add" ? 1 : -1);
        }
        next.push([keyOf(path), value]);
      }
      kept.clear();
      for (const [key, value] of next) kept.set(key, value);
    }
  }
  // A field may not open on words it would not give back as they are (review #1): said.
  function unsafeSaid(words) {
    if (!fieldUnsafe(words)) return false;
    notice(t("这里有单独的回车符（\\r），或者两种换行混在一起，在树里改会把它们换掉：请在文本里改。"), "error");
    return true;
  }

  // The value of `row` edited in `span`: its keys and the value as the field opens are the edit's (review #7).
  function startValue(row, span) {
    if (editing || !writable() || paused || isHolder(row.node)) return;
    const node = row.node;
    if (node[0] === "s" && unsafeSaid(node[1])) return;
    const base = tree;
    const keys = keysAt(tree, row.path);
    const text = editWords(node);
    const opOf = (words) => {
      const next = typedNode(words, node);
      return sameNode(next, node) ? null : { kind: "value", path: row.path, keys, was: node, node: next };
    };
    const field = valueField(span, {
      text,
      multi: node[0] === "s",
      shown: node[0] === "s" ? spelt : (words) => words,
      onDone: ({ words, cancelled, gone = false }) => {
        editing = null;
        if (gone) return;
        const op = cancelled ? null : opOf(words);
        if (!op || put(op, base)) render();
        fieldClosed();
      },
    });
    editing = { finish: field.finish, draft: () => ((op) => (op ? { op } : null))(opOf(fieldWords(field.field, text))), field: field.field };
  }
  // The key of `row` edited in `span` (`text` the words it opens with; `how`: the keys and the value as it first opened, `held`:
  // opened again with the words refused while edits wait on the card, MF-7's recheck #12).
  function startKey(row, span, text = row.key, how = null) {
    if (editing || !writable() || (paused && !how?.held)) return;
    if (!how && unsafeSaid(row.key)) return;
    const base = tree;
    const { keys, was } = how ?? { keys: keysAt(tree, row.path), was: row.node };
    const opOf = (words) => (words === row.key || words === "" ? null : { kind: "key", path: row.path, keys, was, words });
    const field = valueField(span, {
      text,
      onDone: ({ words, cancelled, closing = false, gone = false }) => {
        editing = null;
        if (gone) return;
        if (cancelled || words === row.key) {
          render();
          return fieldClosed();
        }
        const refused = put({ kind: "key", path: row.path, keys, was, words }, base);
        if ((refused === "duplicate-key" || refused === "empty-key") && closing) {
          // The tree goes on without the field (MF-7's recheck #2, #3): closed, never opened again, nothing put; its words said
          // unless they are those refused before (a field held open with them).
          if (words !== text) notice(refused === "empty-key" ? t("键名不能为空。") : t("这一层已经有叫「{0}」的键了，键名没有改。", words), "error");
          render();
          return fieldClosed();
        }
        if (refused === "duplicate-key" || refused === "empty-key") {
          notice(refused === "empty-key" ? t("键名不能为空。") : t("这一层已经有叫「{0}」的键了，换一个名字。", words), "error");
          // The field open again with the words typed; while edits wait on the card too (its edit then put with theirs: MF-7's
          // recheck #12), on the very key it was (the rows not drawn again since: the file's tree may have moved it).
          if (paused && span.isConnected) return startKey(row, span, words, { keys, was, held: true });
          render();
          const again = nodeRow(row.path)?.querySelector(".jv-k");
          if (again) startKey(row, again, words, { keys, was, held: Boolean(paused) });
          return;
        }
        if (refused) render();
        fieldClosed();
      },
    });
    editing = { finish: field.finish, draft: () => ((op) => (op ? { op } : null))(opOf(fieldWords(field.field, text))), field: field.field };
  }
  // 加一个键 / 加一项 at place `at` of the object or array at `path` (`keys` its own as asked): a row of its own, its field open; the
  // level opened, never drawn further (review #14: a place past the rows shown is put in at its end, said 加在最后).
  function startAdd(path, at, keys = keysAt(tree, path)) {
    if (editing || !writable() || paused) return;
    const holder = nodeAtPath(tree, path);
    if (!isHolder(holder)) return;
    toggles.set(keyOf(path), true);
    adding = { path, at, object: holder[0] === "o", words: "", keys, base: tree };
    render();
  }
  function openAdding() {
    const element = rowElement((row) => row.kind === "adding")?.querySelector(".jv-new");
    if (!element || editing) return;
    const { path, at, object, words: was, keys, base } = adding;
    const opOf = (words) => (object ? { kind: "add", path, keys, key: words, node: ["z"], at } : { kind: "add", path, keys, node: typedNode(words, ["z"]), at });
    const field = valueField(element, {
      text: was,
      onDone: ({ words, cancelled, closing = false, gone = false }) => {
        editing = null;
        if (gone) return;
        if (cancelled || (words === "" && !object) || (words === "" && object && was === "")) {
          adding = null;
          render();
          return fieldClosed();
        }
        const op = opOf(words);
        adding = null;
        const held = Boolean(paused);
        const refused = put(op, base);
        if ((refused === "duplicate-key" || refused === "empty-key") && closing) {
          // The tree goes on without the field (MF-7's recheck #2, #3): closed, never opened again, nothing put.
          if (words !== was) notice(refused === "empty-key" ? t("键名不能为空。") : t("这一层已经有叫「{0}」的键了，没有加进去。", words), "error");
          render();
          return fieldClosed();
        }
        if (refused === "duplicate-key" || refused === "empty-key") {
          notice(refused === "empty-key" ? t("键名不能为空。") : t("这一层已经有叫「{0}」的键了，换一个名字。", words), "error");
          // Its row and field again with the words typed, also while edits wait on the card (MF-7's recheck #12).
          adding = { path, at, object, words, keys, base };
          render();
          if (editing) return;
          // Its place not drawn (the file's tree, while edits wait, has no such object or array open): closed as it was.
          adding = null;
          render();
          return fieldClosed();
        }
        if (refused || held || closing) {
          render();
          return fieldClosed();
        }
        // A key put in: its value next (null till then), when its row shows.
        if (object) {
          const value = nodeRow([...path, at])?.querySelector("[data-edit='value']");
          const row = rows.find((each) => each.kind === "node" && keyOf(each.path) === keyOf([...path, at]));
          if (value && row) return startValue(row, value);
        }
        fieldClosed();
      },
    });
    editing = { finish: field.finish, draft: () => ((words) => (words === "" ? null : { op: opOf(words) }))(fieldWords(field.field, was)), field: field.field };
  }

  // The row's ⋯ menu: its edits name the keys and the value as it opened (review #7; a file read meanwhile closes it).
  function rowMenu(anchor, row) {
    if (editing) editing.finish();
    const write = writable() && !paused;
    const node = row.node;
    const path = row.path;
    const holderPath = path.slice(0, -1);
    const holder = path.length ? nodeAtPath(tree, holderPath) : null;
    const keys = keysAt(tree, path);
    const holderKeys = path.length ? keysAt(tree, holderPath) : null;
    const items = [{ title: row.key !== null ? row.key : row.index !== null ? t("第 {0} 项", row.index) : t("根") }];
    if (write && isHolder(node)) items.push({ label: node[0] === "o" ? t("加一个键") : t("加一项"), icon: ICONS.plus, run: () => startAdd(path, node[1].length, keys) });
    if (write && holder) items.push({ label: holder[0] === "o" ? t("在下面加一个键") : t("在下面加一项"), icon: ICONS.plus, run: () => startAdd(holderPath, path.at(-1) + 1, holderKeys) });
    if (write && row.key !== null) items.push({ label: t("改键名"), icon: ICONS.rename, run: () => {
      if (unsafeSaid(row.key)) return;
      const key = nodeRow(path)?.querySelector(".jv-k");
      if (key) startKey(row, key, row.key, { keys, was: node });
    } });
    if (write && leafNode(node)) {
      items.push({ label: t("类型"), icon: ICONS.value, submenu: () => TYPES.map(([type, label]) => ({ label: label(), current: node[0] === type, run: () => {
        const next = converted(node, type);
        if (sameNode(next, node)) return;
        if (!edit({ kind: "value", path, keys, was: node, node: next }) && isHolder(next)) {
          toggles.set(keyOf(path), true);
          counts.delete(keyOf(path));
          render();
        }
      } })) });
    }
    items.push({ label: t("复制"), icon: ICONS.copy, run: () => copy(path) });
    if (copyRef) items.push({ label: t("复制引用给 Agent"), icon: REF_ICON, run: () => copyReference(path, anchor) });
    items.push({ label: t("在文本里看"), icon: ICONS.text, run: () => void show("text", { path }) });
    if (write && path.length) {
      items.push({ separator: true });
      items.push({ label: t("删除"), icon: ICONS.trash, danger: true, run: () => void edit({ kind: "delete", path, keys, was: node }) });
    }
    void openMenu(anchor, items, { label: t("这一项的菜单") });
  }
  async function copy(path) {
    const place = placeOf(local, path);
    if (!place) return;
    try {
      await navigator.clipboard.writeText(local.slice(place.from, place.to));
      notice(t("已复制"), "info");
    } catch {}
  }

  // 复制引用给 Agent of the node at `path` (R3; docs/folders.md "Copying a reference"): its lines in the text its edits make (`local`:
  // the file's with those not yet answered put in, the page's draft then), from its key for an object's member, its path after
  // them ($.servers[0]); its cards at its row (or where its menu stood).
  function copyReference(path, anchor) {
    const place = placeOf(local, path);
    if (!place || !copyRef) return;
    const text = bodyOf(local);
    const shift = local.length - text.length; // the byte order mark: no character of the text a reference counts
    const at = () => {
      const box = nodeRow(path)?.getBoundingClientRect() ?? (anchor instanceof Element ? anchor.getBoundingClientRect() : anchor);
      return { left: box.left + 24, right: box.left + 24, top: box.top, bottom: box.bottom };
    };
    void copyRef({ text, from: place.from - shift, to: place.to - shift, extra: jsonPathSaid(stepsOf(tree, path)), at });
  }

  list.addEventListener("click", (event) => {
    const line = event.target.closest?.("[data-row]");
    const row = line ? rows[Number(line.dataset.row)] : null;
    if (!row) return;
    const target = event.target;
    if (target.closest(".jv-caret")) {
      // The reader's arrow, over the level until it is chosen again; closed, its batches shown again from the first.
      const key = keyOf(row.path);
      toggles.set(key, !row.open);
      if (row.open) counts.delete(key);
      return render();
    }
    if (target.closest(".jv-menu")) return rowMenu(target.closest(".jv-menu"), row);
    const act = target.closest("[data-act]")?.dataset.act;
    if (act === "more") {
      counts.set(keyOf(row.path), Math.min(row.shown + TREE_PAGE, TREE_LEVEL_MOST));
      return render();
    }
    if (act === "deeper") {
      levelRows += LEVEL_ROWS;
      return render();
    }
    if (act === "text") return void show("text", { path: [...row.path, row.shown] });
    if (act === "add") return startAdd(row.path, nodeAtPath(tree, row.path)[1].length);
    const edited = target.closest("[data-edit]");
    if (!edited || edited.classList.contains("dv-editing")) return;
    if (edited.dataset.edit === "key") startKey(row, edited);
    else startValue(row, edited);
  });
  list.addEventListener("contextmenu", (event) => {
    const line = event.target.closest?.("[data-row]");
    const row = line ? rows[Number(line.dataset.row)] : null;
    if (!row || row.kind !== "node" || event.target.closest(".dv-editing")) return;
    event.preventDefault();
    rowMenu({ left: event.clientX, right: event.clientX, top: event.clientY, bottom: event.clientY, width: 0, height: 0 }, row);
  });
  // Ctrl+Z and Ctrl+Shift+Z (Ctrl+Y) in the tree: an edit taken back, done again (a field's own keys stay its own).
  addEventListener("keydown", (event) => {
    if (mode !== "tree" || editing || adding || event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    event.preventDefault();
    if (key === "y" || event.shiftKey) redo();
    else undo();
  });

  // ---------- taking back ----------
  // The units that turn text `after` back into `before`, of edits `edits` (of `before`) that made it.
  const backUnits = (before, edits) => {
    let shift = 0;
    return edits.map((unit) => {
      const start = unit.start + shift;
      shift += unit.text.length - (unit.end - unit.start);
      return { start, end: start + unit.text.length, text: before.slice(unit.start, unit.end) };
    });
  };
  // Ctrl+Z: the last edit written taken back while the file is what it left. Sent as the edit that undoes it (review #2, #12: the
  // tree's way, its keys and value held as any edit's), or, where the text edits, as the units that put its bytes back.
  function undo() {
    if (!writable() || paused || queue.length || outgoing || againing) return;
    const last = undos.at(-1);
    if (!last) return;
    if (last.after !== file.text) {
      undos = [];
      redos = [];
      // The step after it could not be taken back (above): the file is what that one left, not what this one did.
      if (undoStuck === file.text) return notice(t("上一步在树里撤销不了，更早的修改也就撤销不了了。"), "error");
      return notice(t("文件在那之后被改过了，这一步撤销不了。"), "error");
    }
    undos.pop();
    // A delete taken back puts its own bytes back (MF-7's recheck #0: never its tree, five times as long for a megabyte of ones
    // and zeros, past the route's body; 再写一次 too, never the file's way of writing it again).
    const refused = enqueue("undo", invertJsonOp(last.op, tree, { text: last.before }), { units: textEdits() ? backUnits(last.before, last.edits) : null, said: t("撤销「{0}」", last.said), origin: last });
    if (refused === "changed") {
      undos = [];
      redos = [];
      notice(t("文件在那之后被改过了，这一步撤销不了。"), "error");
    } else if (refused) {
      // The file is what the edit left, but the edit that takes it back is refused here (a key put back or named again that its
      // object has twice: MF-7's recheck #3): said as it is, this step alone dropped.
      undoStuck = file.text;
      notice(t("这一步在树里撤销不了：{0}", refused === "duplicate-key" ? t("这一层有同名的键。") : treeRefusalSaid(refused)), "error");
    }
  }
  // Ctrl+Shift+Z: the last edit taken back done again, while the file is what its undo left (its bytes again where those were put
  // back exactly and the text edits).
  function redo() {
    if (!writable() || paused || queue.length || outgoing || againing) return;
    const last = redos.at(-1);
    if (!last) return;
    if (last.left !== file.text) {
      redos = [];
      return notice(t("文件在那之后被改过了，这一步重做不了。"), "error");
    }
    redos.pop();
    const exact = textEdits() && last.left === last.before;
    const { left, ...item } = last;
    const refused = enqueue("redo", last.op, { units: exact ? last.edits : null, said: t("重做「{0}」", last.said), origin: item });
    if (refused) {
      redos = [];
      notice(t("文件在那之后被改过了，这一步重做不了。"), "error");
    }
  }

  function trimSteps() {
    ({ undos, redos } = trimmedSteps(undos, redos));
  }

  // ---------- sending ----------
  function pump() {
    if (outgoing || paused || !queue.length) return;
    const entry = queue[0];
    outgoing = entry;
    // The hash of the bytes it would leave, known soon (unsaved() asks it at once as the page goes).
    void textDigest(entry.after).then((digest) => { entry.afterHash = digest; }, () => {});
    void deliver(entry);
  }
  async function deliver(entry) {
    for (let attempt = 0; ; attempt++) {
      // A key's or a delete's value that holds something sent as its digest (MF-7's recheck #1: never the whole subtree).
      const body = { version: file.version, request: entry.request, base: file.hash, ...(entry.units ? { units: entry.units } : { tree: wireOp(entry.op) }) };
      const answer = await post("/__gallery/folder/text-edit", body);
      if (entry !== outgoing) return;
      if (answer?.ok && answer.wrote) return confirmed(entry, answer);
      // Nothing written and nothing in the way: the file was already as the edit leaves it (never expected: the page saw it
      // change). The file read again.
      if (answer?.ok && !answer.conflicts?.length) return refuse(entry, "changed");
      if (answer?.ok) return refuse(entry, answer.conflicts[0]?.reason ?? "changed");
      const reason = answer?.reason ?? "failed";
      if (reason === "offline" || reason === "busy") {
        // Stuck meanwhile: the page keeps what the edits made in this browser at once (MF-7's recheck #6).
        if (retrying !== reason) {
          retrying = reason;
          changed();
        }
        await new Promise((resolve) => setTimeout(resolve, RETRY[Math.min(attempt, RETRY.length - 1)]));
        if (entry !== outgoing) return;
        continue;
      }
      if (STALE.has(reason) && !entry.again) {
        const fresh = await post("/__gallery/folder/text-read", {});
        if (entry !== outgoing) return;
        if (fresh?.ok && !fresh.problem && fresh.sse === file.hash) {
          file = { ...file, version: fresh.version };
          entry.again = true;
          entry.request = id();
          continue;
        }
        return refuse(entry, "changed");
      }
      return refuse(entry, reason, answer?.message);
    }
  }
  async function confirmed(entry, answer) {
    retrying = null;
    // Written, and its version before not kept among the file's versions (Medium 1 of Astra's review): said, never in the way.
    if (Array.isArray(answer.notes) && answer.notes.length) notice(answer.notes.map((note) => t(note)).join(" "), "error");
    const hash = await textDigest(entry.after);
    const source = answer.version?.source ?? "";
    const over = file.hash;
    // The bytes the answer's version is of are not the edit's (someone wrote between): said of the page's own bytes, so that
    // the next edit meets the other write as a conflict.
    file = { text: entry.after, hash, version: source === `h:${hash}` ? answer.version : { ...answer.version, source: `h:${hash}` } };
    queue.shift();
    outgoing = null;
    const done = { op: entry.op, before: entry.before, after: entry.after, edits: entry.edits };
    if (entry.kind === "tree") undos = [...undos, { ...done, said: entry.said }].slice(-UNDO_MOST);
    else if (entry.kind === "undo") redos = [...redos, { ...entry.origin, left: entry.after }];
    else undos = [...undos, { ...done, said: entry.origin.said }].slice(-UNDO_MOST);
    trimSteps();
    // The text's saver told the bytes the tree wrote (review #3, #11: never read again, its older state never taken back), and
    // whether their text edits now as the answer says (recheck #2, #7: a line past 100 KB made or taken away; the page's took());
    // when it would not take them, the hash they replaced is one sync() leaves.
    const tier = "editable" in answer ? { editable: answer.editable, why: answer.why ?? null, ...(typeof answer.size === "number" ? { size: answer.size } : {}) } : {};
    if (!saver.adoptKnown?.({ text: entry.after, sse: hash, version: file.version, ...tier }, over)) {
      superseded.add(over);
      if (superseded.size > SUPERSEDED_MOST) superseded.delete(superseded.values().next().value);
    }
    changed();
    pump();
    if (!queue.length) sync();
  }
  async function refuse(entry, reason, message = null) {
    outgoing = null;
    retrying = null;
    const entries = queue;
    paused = { reason, message, entries, text: local, base: file.hash };
    queue = [];
    unkept = false;
    await reread();
    drawPanel();
    changed();
  }
  // The file read again, the tree shown as it is (a refusal's).
  async function reread() {
    const fresh = await post("/__gallery/folder/text-read", {});
    if (!fresh?.ok) return;
    if (fresh.problem) return window.__galleryEditReload?.();
    adopt(fresh.text, fresh.sse, fresh.version);
    saver.external(fresh.sse);
  }
  // The file as text `text` (its bytes' hash, its version): the tree drawn of it, or the text view when it reads as no JSON. A menu
  // open closed (review #7); a field open kept, the rows drawn once it closes (review #15); nothing drawn again when the tree
  // already shows it (review #14).
  function adopt(text, hash, version) {
    file = { text, hash, version };
    closeMenu();
    if (text === local && tree) return;
    local = text;
    const read = parseJson(bodyOf(text));
    if (!read.value) {
      tree = null;
      if (mode === "tree") {
        editing?.finish({ closing: true });
        adding = null;
        mode = "text";
        // Where the editor's text stops reading marked now (the saver may have taken the file in while the tree showed: no
        // change of the editor's text to come, typed() not called again).
        check();
        layout();
        notice(t("文件现在不是合法的 JSON，已经切到文本。"), "error");
        tell();
      }
      return;
    }
    tree = read.value;
    if (editing) {
      stale = true;
      return;
    }
    adding = null;
    render();
  }

  // ---------- the card ----------
  // Over the text's own panel when it shows too (its cards: a conflict, kept words), placed again whenever a bottom panel comes,
  // changes size or goes (panel.mjs onPanels: MF-7's recheck #10, the text's card coming after the tree's covered it; and back
  // down once that one goes). A moment later: a panel told gone is taken off the page just after.
  function placePanel() {
    if (!panel) return;
    const height = document.querySelector(".tv-conflicts:not(.jv-conflicts):not([hidden])")?.getBoundingClientRect().height ?? 0;
    const bottom = height > 0 ? `${Math.round(height) + 28}px` : "";
    if (panel.style.bottom === bottom) return;
    panel.style.bottom = bottom;
    // Over the text's, never past the top of the frame (MF-7's recheck #5: a low window): what it holds scrolls in it.
    panel.style.maxHeight = bottom ? `min(70vh, 600px, calc(100vh - ${bottom} - 16px))` : "";
    panelMoved(); // the room the panels take (the workbench's toasts stand above it)
  }
  onPanels(() => queueMicrotask(placePanel));
  function drawPanel() {
    if (!paused) {
      if (panel) {
        const gone = panel;
        panel = null;
        gone.remove();
        panelGone(gone);
      }
      return;
    }
    if (!panel) {
      panel = el("div", "ge-conflicts tv-conflicts jv-conflicts");
      panel.setAttribute("role", "alert");
      panel.setAttribute("aria-label", t("冲突"));
      document.body.append(panel);
      panelShown(panel);
    }
    placePanel();
    const { entries } = paused;
    const only = entries.length === 1 && entries[0].origin ? entries[0] : null;
    const headLine = el("div", "ge-conflicts-head");
    const said = !only ? t("{0} 处修改没有写进文件", entries.length) : only.kind === "undo" ? t("撤销「{0}」没有写进去", only.origin.said) : t("重做「{0}」没有写进去", only.origin.said);
    headLine.append(el("span", "", said));
    const card = el("div", "ge-conflict");
    card.setAttribute("data-jv-card", paused.reason);
    if (unkept) card.setAttribute("data-jv-unkept", "");
    card.append(el("p", "", treeRefusalSaid(paused.reason, paused.message)));
    for (const entry of entries.slice(0, 5)) card.append(el("p", "ge-version", entry.said));
    if (entries.length > 5) card.append(el("p", "ge-note", t("还有 {0} 处", entries.length - 5)));
    // A request past the route's body (413) would be one again: no 再写一次 (MF-7's recheck #1).
    const sendable = !tooLarge(paused.reason, paused.message);
    // Too large: the file as it was before (a delete that cannot be taken back) is among its versions (MF-7's recheck #0).
    card.append(el("p", "ge-note", sendable ? t("再写一次：重新读文件，把这些修改依次写回原处；一处改的地方后来又被改过（值变了，或者它所在的数组变了），它和它后面的都不写，改完的全文先留在这个浏览器里。放弃：先把改完的全文留在这个浏览器里，再显示文件现在的内容。") : t("放弃：先把改完的全文留在这个浏览器里，再显示文件现在的内容。文件之前的样子可以在历史版本里恢复。")));
    if (unkept) card.append(el("p", "ge-note tv-unkept", sendable ? t("这个浏览器存不下改完的全文（存储空间满了，或被禁用）：先复制全文，再点「再写一次」或「放弃」。") : t("这个浏览器存不下改完的全文（存储空间满了，或被禁用）：先复制全文，再点「放弃」。")));
    const actions = el("div", "ge-actions");
    const button = (words, run, { primary = false, act = null } = {}) => {
      const made = el("button", "ge-btn", words);
      made.type = "button";
      made.disabled = againing;
      if (primary) made.setAttribute("data-primary", "");
      if (act) made.setAttribute("data-jv-act", act);
      made.addEventListener("click", () => void run(made));
      return made;
    };
    if (sendable) actions.append(button(t("再写一次"), again, { primary: true, act: "again" }));
    actions.append(button(t("放弃"), drop, { primary: !sendable, act: "drop" }));
    if (unkept) {
      actions.append(button(t("复制全文"), async (made) => {
        const text = paused?.text;
        if (text === undefined || !(await copyText(textLayout(text).shown))) return;
        securedText = text;
        made.textContent = t("已复制");
      }, { act: "copy" }));
    }
    card.append(actions);
    panel.replaceChildren(headLine, card);
  }
  // The text the paused edits made, kept in this browser (the kept card: "kept") or copied by the reader ("copied"): null (the card
  // says so, its 复制全文) when neither.
  function secured() {
    if (securedText === paused.text) return "copied";
    if (keep({ base: paused.base, after: null, text: textLayout(paused.text).shown })) return "kept";
    unkept = true;
    drawPanel();
    return null;
  }
  // 再写一次 (review #0, #8, #9): the file read now (never the tree the refusal drew: it may have been written, or mended in the text,
  // since), each edit put where its keys lead in it (shared/json-edits.mjs planAgain, relocateJsonOp: never where an array or an
  // object of a key written twice on its way changed, nor over a value changed since); once one cannot be, it and every one after
  // it missed (recheck #0: those were made on a text that holds it, and where their keys lead without it may be another
  // program's key of that name and value), the text all the edits made kept first. A file that does not read as JSON writes
  // nothing: the card stays.
  async function again() {
    if (!paused || againing) return;
    editing?.finish({ closing: true });
    againing = true;
    drawPanel();
    try {
      if (mode === "text") {
        void saver.flush();
        if (!(await saver.settled(5000)) || saver.state.paused) return void notice(t("文本里还有修改没写进文件，存好以后再写一次。"), "error");
      }
      const fresh = await post("/__gallery/folder/text-read", {});
      if (!paused) return;
      if (!fresh?.ok) return void notice(t("现在读不到这个文件，过一会儿再试一次。"), "error");
      if (fresh.problem) return void window.__galleryEditReload?.();
      // Each edit where it goes now, worked out on the file's text as the ones before it leave it.
      const { tree: read, planned, missed: unplanned } = planAgain(paused.entries, fresh.text);
      if (!read) return void notice(t("文件现在读不成 JSON，先在文本里修好再写一次。"), "error");
      let missed = unplanned;
      let kept = missed ? secured() : null;
      if (missed && !kept) return;
      const made = paused.text;
      const left = { base: paused.base, after: null, text: textLayout(made).shown };
      paused = null;
      unkept = false;
      drawPanel();
      if (mode === "text") {
        mode = "tree";
        layout();
        tell();
      }
      adopt(fresh.text, fresh.sse, fresh.version);
      saver.external(fresh.sse);
      // One refused here after all (never expected: the same text, the same edits) is missed with those after it, the text kept.
      const written = planned.findIndex(({ entry, op }) => enqueue(entry.kind, op, { said: entry.said, origin: entry.origin }));
      if (written >= 0) {
        missed += planned.length - written;
        kept ??= securedText === made ? "copied" : keep(left) ? "kept" : null;
      }
      render();
      if (missed) notice(kept === "kept" ? t("有 {0} 处修改没有写进去：改的地方后来又被改过了。改完的全文留在这个浏览器里，左下角的卡片能找到它。", missed) : t("有 {0} 处修改没有写进去：改的地方后来又被改过了。", missed), "error");
      changed();
    } finally {
      againing = false;
      drawPanel();
    }
  }
  // 放弃: what the edits made kept in this browser (the kept card), the file shown as it is.
  function drop() {
    if (!paused || againing) return;
    editing?.finish({ closing: true });
    if (!secured()) return;
    paused = null;
    unkept = false;
    drawPanel();
    render();
    changed();
    sync();
  }

  // ---------- 展开层级 ----------
  // Level `next` shown (chosen here, another tab's, 应用到全部): the reader's arrows forgotten, each one's batches kept, the rows a
  // level opens into LEVEL_ROWS again; the workbench told (the bar's `levels`).
  function showLevel(next) {
    level = next;
    toggles.clear();
    levelRows = LEVEL_ROWS;
    render();
    tell();
  }
  // A level chosen in the top bar's 更多 › 展开层级 (＋, −, 全部展开, 全部折叠): shown at once, the same one again too (the arrows
  // forgotten), then kept for the file (one request after another). Not kept (the server away…): said, the tree left as chosen.
  function chooseLevel(value) {
    const next = jsonLevelOf(value);
    if (next === null) return { ok: false, reason: "level" };
    showLevel(next);
    levelSending++;
    levelSends = levelSends.then(async () => {
      const answer = await post("/__gallery/folder/json-level", { level: next });
      levelSending--;
      if (!answer?.ok) notice(told(answer) ? t("展开层级没有记住：{0}", told(answer)) : t("展开层级没有记住"), "error");
      // A level told while this page's were on their way: the last one told is the server's newest (its own echoed, or another
      // tab's after it).
      if (!levelSending && toldMeanwhile !== null) {
        const last = toldMeanwhile;
        toldMeanwhile = null;
        if (last !== level) showLevel(last);
      }
    });
    return { ok: true, level: next };
  }
  // 应用到全部: the level shown made every JSON's (the other pages told by the server, the ones opened later given it), after the
  // choices of this page on their way.
  function applyLevels() {
    const chosen = level;
    levelSends = levelSends.then(async () => {
      const answer = await post("/__gallery/folder/json-levels", { level: chosen });
      notice(answer?.ok ? t("所有 JSON 文件都会按这个层级展开") : told(answer) ? t("没有应用到全部：{0}", told(answer)) : t("没有应用到全部"), answer?.ok ? "info" : "error");
    });
    return { ok: true, level: chosen };
  }
  /** The level the server says the file opens to now (its stream's "json-level <level>"): shown unless a choice of this page is on its way. */
  function toldLevel(value) {
    const next = jsonLevelOf(value);
    if (next === null) return;
    if (levelSending) toldMeanwhile = next;
    else if (next !== level) showLevel(next);
  }

  // ---------- the views ----------
  function layout() {
    view.hidden = mode !== "tree";
    host.hidden = mode === "tree";
    banner.hidden = mode !== "text" || !broken;
    if (mode === "text") surface.view.requestMeasure();
  }
  function changed() {
    if (!outgoing && !queue.length) for (const resolve of [...waiting]) resolve(!paused);
    tell();
    onChange();
  }
  const until = (holds, ms) => new Promise((resolve) => {
    const end = Date.now() + ms;
    const look = () => (holds() ? resolve(true) : Date.now() > end ? resolve(false) : setTimeout(look, 40));
    look();
  });
  // The text view's caret at the value at `path` (its key in), shown in the middle.
  function revealText(path) {
    const text = surface.view.state.doc.toString();
    const place = placeOf(text, path) ?? (path.length ? placeOf(text, path.slice(0, -1)) : null);
    if (!place) return;
    const { EditorSelection, EditorView } = surfaceModule;
    surface.view.dispatch({ selection: EditorSelection.single(place.from), effects: EditorView.scrollIntoView(place.from, { y: "center" }) });
    surface.view.focus();
  }
  // The tree opened down to the value at `path` (each level showing it), its row shown in the middle.
  function revealTree(path) {
    for (let depth = 0; depth < path.length; depth++) {
      const step = path[depth];
      const key = keyOf(path.slice(0, depth));
      if (step >= TREE_LEVEL_MOST) return render();
      toggles.set(key, true);
      counts.set(key, Math.max(counts.get(key) ?? TREE_PAGE, Math.ceil((step + 1) / TREE_PAGE) * TREE_PAGE));
    }
    render();
    const line = nodeRow(path);
    if (!line) return;
    line.scrollIntoView({ block: "center" });
    line.classList.add("jv-hit");
    setTimeout(() => line.classList.remove("jv-hit"), 1200);
  }
  /** The view shown now: "tree" or "text" (`path`: the value to show there). */
  async function show(next, { path = null } = {}) {
    if (next === mode) {
      if (path && next === "text") revealText(path);
      return { ok: true };
    }
    if (next === "text") {
      editing?.finish({ closing: true });
      adding = null;
      if (!(await settled(5000)) || paused) {
        notice(t("树里还有修改没写进文件，处理好以后再切到文本。"), "error");
        render();
        return { ok: false, reason: "pending" };
      }
      // The editor given the file's text, as the tree left it (read again: the least change, no step of the reader's undo).
      if (saver.state.hash !== file.hash) {
        const was = saver.state.hash;
        saver.external(file.hash);
        await until(() => saver.state.hash !== was, 3000);
      }
      mode = "text";
      check();
      layout();
      if (path) revealText(path);
      else surface.view.focus();
      tell();
      return { ok: true };
    }
    void saver.flush();
    if (!(await saver.settled(5000)) || saver.state.paused) {
      notice(t("文本里还有修改没写进文件，存好以后再切到树。"), "error");
      return { ok: false, reason: "pending" };
    }
    const state = saver.state;
    const body = bodyOf(state.layout.original);
    const read = parseJson(body, { spans: true });
    if (!read.value) {
      check();
      notice(brokenSaid(state.layout.original, read.error).words, "error");
      return { ok: false, reason: read.error.reason === "deep" ? "deep" : "bad" };
    }
    file = { text: state.layout.original, hash: state.hash, version: state.version };
    local = file.text;
    tree = read.value;
    mode = "tree";
    layout();
    // Down to where the caret was (a place of the editor's text: the file's less its mark and its CRs, the same tree).
    const shown = surface.view.state.doc.toString();
    const at = surface.view.state.selection.main.head;
    const spans = shown === body ? read.spans : parseJson(shown, { spans: true }).spans;
    const caret = spans ? pathAt(spans, at) : [];
    if (caret.length) revealTree(caret);
    else render();
    tell();
    return { ok: true };
  }

  // ---------- the text view: where it does not read ----------
  let checkTimer = null;
  function check() {
    if (checkTimer) clearTimeout(checkTimer);
    checkTimer = null;
    const text = surface.view.state.doc.toString();
    const read = parseJson(text);
    const { setDiagnostics } = surfaceModule;
    if (read.value) {
      broken = null;
      banner.replaceChildren();
      surface.view.dispatch(setDiagnostics(surface.view.state, []));
    } else {
      broken = brokenSaid(text, read.error);
      banner.classList.toggle("quiet", Boolean(broken.deep || broken.empty));
      banner.replaceChildren(el("span", "", broken.words));
      const at = Math.min(read.error.at, text.length);
      if (broken.line) {
        const go = el("button", "", t("跳到那里"));
        go.type = "button";
        go.addEventListener("click", () => {
          const { EditorSelection, EditorView } = surfaceModule;
          surface.view.dispatch({ selection: EditorSelection.single(at), effects: EditorView.scrollIntoView(at, { y: "center" }) });
          surface.view.focus();
        });
        banner.append(go);
      }
      surface.view.dispatch(setDiagnostics(surface.view.state, broken.line ? [{ from: at, to: Math.min(at + 1, text.length), severity: "error", message: broken.words }] : []));
    }
    banner.hidden = mode !== "text" || !broken;
  }

  // ---------- with the page ----------
  /** The saver's state changed (./index.mjs onChange): the file another program or the text wrote, shown when nothing of the tree's waits. */
  function sync() {
    // A field no longer on the page (never expected: render ends it first) ended, nothing put: never one the tree waits on for
    // ever (MF-7's recheck #3).
    if (editing?.field && !editing.field.isConnected) editing.finish({ gone: true });
    if (mode !== "tree" || outgoing || queue.length || paused || editing || adding || againing) return;
    const state = saver.state;
    if (state.pending || state.paused || !state.hash || state.version === null) return;
    if (state.hash === file.hash) return void superseded.clear();
    // Bytes the tree has written over since (its write not yet the saver's: review #3, #11).
    if (superseded.has(state.hash)) return;
    adopt(state.layout.original, state.hash, state.version);
  }
  /**
   * What would be lost were the page to go now (./index.mjs keeps it): { base, after, text } (the editor's text of it), or null.
   * `after`: the hash of the bytes the edit out would leave (null while it is still being worked out). `field`: the words of a
   * field still open put in too, its edit as it would be put on closing (as the page goes: pagehide, a reload; MF-7's recheck #5:
   * F5 with a value typed and no Enter kept nothing), never closing it (nothing sent). At once, never waiting: the page asks it as
   * it goes (pagehide).
   */
  function unsaved({ field = false } = {}) {
    let open = null;
    if (field && editing?.draft) {
      try {
        open = editing.draft()?.op ?? null;
      } catch {}
    }
    if (!outgoing && !queue.length && !paused && !open) return null;
    let text = paused ? paused.text : local;
    if (open) {
      const made = jsonOpUnits(text, open);
      if (made.refused || made.same) {
        if (!outgoing && !queue.length && !paused) return null;
      } else text = withUnits(text, made.edits);
    }
    return { base: paused ? paused.base : file.hash, after: outgoing?.afterHash ?? null, text: textLayout(text).shown };
  }
  function settled(ms = 1400) {
    editing?.finish({ closing: true });
    if (!outgoing && !queue.length) return Promise.resolve(!paused);
    return new Promise((resolve) => {
      const done = (value) => {
        waiting.delete(done);
        clearTimeout(limit);
        resolve(value);
      };
      const limit = setTimeout(() => done(false), ms);
      waiting.add(done);
    });
  }

  return {
    get mode() {
      return mode;
    },
    /** The top bar's views (the session's bar): 树 and 文本. */
    views: () => [
      { id: "tree", label: t("树"), icon: "tree", on: mode === "tree" },
      { id: "text", label: t("文本"), icon: "code", on: mode === "text" },
    ],
    show,
    sync,
    /** The editor's text changed (the text view): where it does not read marked again, a little later. */
    typed() {
      if (mode !== "text") return;
      if (checkTimer) clearTimeout(checkTimer);
      checkTimer = setTimeout(check, surface.view.state.doc.length > CHECK_LONG ? CHECK_WAIT_LONG : CHECK_WAIT);
    },
    /**
     * `stuck`: its edits wait on the card or are sent again and again (the page keeps them in this browser at once: recheck #6);
     * `offline`: sent again and again with the server away (the top bar's 离线：修改暂存在浏览器, as the text's).
     */
    flags: () => ({ pending: Boolean(outgoing) || queue.length > 0 || Boolean(paused), saving: Boolean(outgoing), conflicts: paused ? 1 : 0, stuck: Boolean(paused) || Boolean(retrying), offline: retrying === "offline" }),
    settled,
    unsaved,
    /** Whether the browser would not keep what the paused edits made as the page's "left" (`on`): the card says so, its 复制全文. */
    unkeptLeft(on) {
      if (!paused || unkept === Boolean(on)) return;
      unkept = Boolean(on);
      drawPanel();
    },
    /**
     * Why the page is read only, said for the view shown (`said`: the text's reason; `treeSaid`: the tree's own, past 10 MB): the
     * tree of a file whose text alone is read only edits.
     */
    locked: (said, treeSaid = null) => (mode === "tree" ? (writable() ? null : treeSaid ?? said) : said),
    /** Whether its tree edits changed (./index.mjs took: crossing 10 MB): its rows drawn again. */
    redraw() {
      render();
      tell();
    },
    /**
     * The page opened (`handed`: where the reader was, kept-view's): the tree, or the text for a file that reads as no JSON or one
     * left in it, or that opens in its text (config.opens: past 10 MB, the tree read only, built only when the reader asks for it,
     * and its text read for its problems a moment after the page is up, never before).
     */
    start(handed = null) {
      if ((handed?.view ?? config.opens ?? "tree") === "text") {
        tree = null;
        mode = "text";
        layout();
        checkTimer = setTimeout(check, file.text.length > CHECK_LONG ? CHECK_WAIT_LONG : 0);
        return;
      }
      const read = parseJson(bodyOf(file.text));
      tree = read.value ?? null;
      mode = read.value ? "tree" : "text";
      if (mode === "text") check();
      layout();
      render();
    },
    /** Where the reader is, for the view handed on (kept-view's). */
    now: () => ({ view: mode }),
    /**
     * 展开层级 for the top bar's 更多 (the session's bar): { level (jsonLevelOf's), deepest (the least level that opens every one:
     * json-level.mjs jsonDepthOf) } while the tree shows an object or an array, else null.
     */
    levels: () => (mode === "tree" && isHolder(tree) ? { level, deepest: jsonDepthOf(tree) } : null),
    /** The command json-level: `level` chosen for this file, or (`apply`) the one shown made every JSON's. */
    level: ({ level: value = null, apply = false } = {}) => (apply ? applyLevels() : chooseLevel(value)),
    toldLevel,
  };
}
