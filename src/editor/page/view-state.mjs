import { documentKey } from "../../shared/workspace-address.mjs";
import { READING } from "../components/registry.mjs";
import { local } from "./storage.mjs";

// What a reader does to read a document, kept in this browser (0.5.2; 03 §4: 阅读时的折叠、临时换行、代码区域高度…本机文档视图状态，
// 按文件身份与稳定块键关联，不触发保存): a code block folded to its header, its long lines wrapped or scrolled, the lines whose
// structure is folded, its frame's height; a disclosure (折叠列表) opened or closed; an Obsidian callout that folds, folded or
// opened. None of it is an undo step, a commit or a notice to the server, none of it goes in the file: what the file writes
// of them (an Agent's doc-code--folded, data-folded-lines, --doc-code-height, <details open>, `[!tip]-`) is where each starts,
// and what the reader did is drawn over it, for this document on this browser alone.
//
// Which blocks have it, and what it is of each, is each component's (its definition's `reading`, registry READING: docs/editor.md
// "Component definitions"): `match` (its blocks), `says(element)` (what its key is made of: a code block's title or the hash of its
// code, a disclosure's title, a callout's type and title), `file(element)` (what its file says of each part: { fold, wrap, lines,
// height }, { open }), `own(element)` (the reader's, where it is not the file's, or null), `apply(element, state)` (what is kept of
// it drawn, what does not fit passed over), `note(element)` (its file's state marked as it first shows, where the page cannot read
// it again later: a disclosure's open), `attributes` (the page's attributes a change of it is seen by), `toggles` (seen by its
// toggle event: a disclosure), `carry` (what of its look is of this opening alone, for the block someone else's write puts in its
// place: a visual block's code shown).
//
// Kept under one key of localStorage, VIEW_STATE_KEY: { v: 1, docs: { [documentKey(slug)]: { [block key]: state } } }, the
// document by its file's identity (documentKey: the folder and the file id, which a rename or a move keeps; the outline's and
// the headings' folds are kept by it too, outline/folds.mjs), at most DOCS_MOST documents and KEYS_MOST blocks of each, the
// oldest going first (the document written last is the newest). A block is keyed by blockKeysOf: its block id where it has one,
// else by what it says and its place among those that say the same. A key no block of the page has stays as it is (a block
// deleted may come back by undo; a block's key goes with it when what it says changes, as the page goes: persist). What a key
// holds that does not fit (a hand-edited store) is passed over: the block is as its file says.
//
// Its state: the component's parts ({ fold, wrap, lines, height } of a code block, { open } of a disclosure or a callout) and
// `file`, what its file said of each as the reader changed it. One the file says another thing of by the time the block is shown
// again (an Agent folded it, opened it, gave it a height: on this page by a write it takes in, or while it was closed) is the
// file's: what an Agent writes of a block takes effect, as where the reader starts.
// Not the JSON tree's levels (展开层级: text-view/json.mjs, kept in Gallery's data folder per file, meta.json's jsonLevel, and
// appearance.json's json for every JSON), nor the headings' folds (fold/: gallery-edit:heading-folds), each under its own key.

/** The key of localStorage the reading state is kept under. */
export const VIEW_STATE_KEY = "gallery-edit:view-state";
/** At most this many documents (the oldest written first to go) and blocks of each (the same). */
export const DOCS_MOST = 200;
export const KEYS_MOST = 500;

/** The blocks that have reading state (each component's `reading`). */
export const VIEW_BLOCKS = READING.map((spec) => spec.match).join(", ");
const WATCHED = [...new Set(READING.flatMap((spec) => spec.attributes ?? []))];
const specOf = (element) => READING.find((spec) => element.matches(spec.match)) ?? null;

function readAll(storage) {
  try {
    const value = JSON.parse(storage.get(VIEW_STATE_KEY) ?? "null");
    if (value && value.v === 1 && value.docs && typeof value.docs === "object" && !Array.isArray(value.docs)) return value;
  } catch {}
  return { v: 1, docs: {} };
}

/** The entries of a document's record that are objects (a store edited by hand may hold anything). */
function entriesOf(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return {};
  return Object.fromEntries(Object.entries(record).filter(([, state]) => state && typeof state === "object" && !Array.isArray(state)));
}

/**
 * The reading state of document `slug` (`storage`: { get, set }, page/storage.mjs): get(key) (the state kept for a block, or null),
 * all() (every block's), set(key, patch) (`patch` merged into what it has, a field of null or undefined taken off; null takes the
 * block's off), replace(entries) (every block's at once). Each write keeps the document the newest, and the limits.
 */
export function viewStateOf(slug, storage = local) {
  const doc = documentKey(slug);
  const write = (entries) => {
    const all = readAll(storage);
    const before = JSON.stringify(all.docs[doc] ?? null);
    const keys = Object.keys(entries);
    for (const old of keys.slice(0, Math.max(0, keys.length - KEYS_MOST))) delete entries[old];
    const after = Object.keys(entries).length ? entries : null;
    if (after === null && before === "null") return true; // none kept, none to keep
    if (JSON.stringify(after) === before && Object.keys(all.docs).at(-1) === doc) return true; // the same, the newest already
    delete all.docs[doc]; // put back last: the document written last
    if (after) all.docs[doc] = after;
    const docs = Object.keys(all.docs);
    for (const old of docs.slice(0, Math.max(0, docs.length - DOCS_MOST))) delete all.docs[old];
    return storage.set(VIEW_STATE_KEY, JSON.stringify(all));
  };
  return {
    get: (key) => entriesOf(readAll(storage).docs[doc])[key] ?? null,
    all: () => entriesOf(readAll(storage).docs[doc]),
    set(key, patch) {
      const entries = entriesOf(readAll(storage).docs[doc]);
      const state = patch === null ? {} : { ...entries[key], ...patch };
      for (const [name, value] of Object.entries(state)) if (value === null || value === undefined) delete state[name];
      delete entries[key]; // put back last: the block changed last
      if (Object.keys(state).length) entries[key] = state;
      return write(entries);
    },
    replace: (entries) => write({ ...entries }),
  };
}

/**
 * The keys of `elements` (the page's blocks of reading state, in its order), a Map: `b:<block id>`; with none, what it says (its
 * component's `says`: `c:<title>`, `c:~<hash of its code>`, `d:<title>`, `q:<type>:<title>`) and `#<n>`, its place among those of
 * `elements` that say the same (whether they have an id or not, so that one given its id by a save is found again by what it says).
 */
export function blockKeysOf(elements) {
  const keys = new Map();
  const counts = new Map();
  for (const element of elements) {
    const says = specOf(element)?.says(element) ?? `x:${element.localName}`;
    const n = counts.get(says) ?? 0;
    counts.set(says, n + 1);
    const id = element.getAttribute("data-block-id");
    keys.set(element, id ? `b:${id}` : `${says}#${n}`);
  }
  return keys;
}

/** The key of one block among `all` (blockKeysOf). */
export const blockKeyOf = (element, all) => blockKeysOf(all.includes(element) ? all : [...all, element]).get(element);

/**
 * The reading state of the page of document `slug`, in `root` (its main): applied as it starts (the file's first, then what this
 * browser keeps), kept as the reader changes it (each change seen, written a moment later and as the page goes), applied to the
 * blocks someone else's write put in (arrived), and what is of this opening alone carried to the blocks it puts in place of
 * others (hold). Returns { arrived(element), hold(), persist(), stop() }.
 */
export function startViewState({ slug, root = document.querySelector("main"), storage = local } = {}) {
  const store = viewStateOf(slug, storage);
  const lastKey = new WeakMap(); // a block -> the key it was kept by last
  const seen = new WeakSet(); // the blocks applied (as the page started, or as a write put them in)
  let timer = null;
  let applying = false;
  if (!root || READING.length === 0) return { arrived() {}, hold: () => () => {}, persist() {}, stop() {} };

  const blocks = () => [...root.querySelectorAll(VIEW_BLOCKS)];

  // What a block's file says of each part, the reader's state kept with it: a part its file says another thing of now is the file's.
  function apply(element, spec, kept) {
    const { file: was, ...parts } = kept;
    const then = was && typeof was === "object" && !Array.isArray(was) ? was : {};
    const now = spec.file(element);
    const state = Object.fromEntries(Object.entries(parts).filter(([name]) => !Object.hasOwn(then, name) || then[name] === now[name]));
    if (Object.keys(state).length > 0) spec.apply(element, state);
  }

  // Each block of `fresh` not applied yet (the file's: never one made on the page), its file noted and what this browser keeps
  // applied, keyed among the page's blocks as they are now (only where this browser keeps something of the document: a page of many
  // code blocks reads none of their code else).
  function applyNew(fresh) {
    fresh = fresh.filter((element) => element.isConnected && element.matches(VIEW_BLOCKS) && !seen.has(element) && !element.hasAttribute("data-ge-new"));
    if (fresh.length === 0) return;
    const kept = store.all();
    const keys = Object.keys(kept).length > 0 ? blockKeysOf(blocks()) : null;
    applying = true;
    try {
      for (const element of fresh) {
        const spec = specOf(element);
        seen.add(element);
        spec.note?.(element);
        if (!keys) continue;
        const key = keys.get(element);
        lastKey.set(element, key);
        if (kept[key]) apply(element, spec, kept[key]);
      }
    } finally {
      observer.takeRecords(); // what applying changed is no change of the reader's
      applying = false;
    }
  }

  /** Write what the page's blocks hold now, each by the key it has now (a key it had before taken off: the same block). */
  function persist() {
    clearTimeout(timer);
    timer = null;
    const elements = blocks();
    const keys = blockKeysOf(elements);
    const now = new Set(keys.values());
    const entries = store.all();
    for (const element of elements) {
      const spec = specOf(element);
      // A block whose file's state is noted as it shows (a disclosure's open): kept once it showed from its file, never one made
      // on the page (its file says nothing yet).
      if (spec.note && !seen.has(element)) continue;
      const key = keys.get(element);
      const was = lastKey.get(element);
      if (was && was !== key && !now.has(was)) delete entries[was];
      lastKey.set(element, key);
      const state = spec.own(element);
      if (!state) {
        delete entries[key];
        continue;
      }
      const file = spec.file(element);
      const entry = { ...state, file: Object.fromEntries(Object.keys(state).map((name) => [name, file[name]])) };
      if (JSON.stringify(entries[key]) === JSON.stringify(entry)) continue;
      delete entries[key]; // put back last: changed last
      entries[key] = entry;
    }
    store.replace(entries);
  }
  const schedule = () => {
    if (timer === null) timer = setTimeout(persist, 200);
  };

  // A change of a block's reading state: the attributes it is drawn by (a code block's of reading state, a callout's fold).
  const observer = new MutationObserver((records) => {
    if (applying) return;
    if (records.some((record) => record.target.matches?.(VIEW_BLOCKS))) schedule();
  });
  if (WATCHED.length > 0) observer.observe(root, { subtree: true, attributes: true, attributeFilter: WATCHED });
  // A block opened or closed by its toggle event (a disclosure: its summary, a key, the editor opening it), which does not bubble.
  const toggled = (event) => {
    if (!applying && event.target?.matches?.(VIEW_BLOCKS) && specOf(event.target)?.toggles && root.contains(event.target)) schedule();
  };
  document.addEventListener("toggle", toggled, true);
  // As the page goes: what is waiting written, and where this browser keeps something of the document, each block's key again (a
  // code block's title or code edited since: its state under the key it has now).
  const gone = () => { if (timer !== null || Object.keys(store.all()).length > 0) persist(); };
  addEventListener("pagehide", gone);

  // Before someone else's write is taken in: what each block's component carries of this opening alone (`carry`). Returns what
  // gives it, once the write is in: a block gone from the page gives its own to the block put in that fits it best, one to one.
  function hold() {
    const were = blocks();
    const taken = [];
    for (const element of were) {
      const carry = specOf(element)?.carry;
      const what = carry?.take(element);
      if (what) taken.push({ element, carry, what });
    }
    if (taken.length === 0) return () => {};
    const before = new Set(were);
    return () => {
      const fresh = blocks().filter((element) => !before.has(element));
      for (const { element, carry, what } of taken) {
        if (element.isConnected) continue; // it stands where it did, what it shows with it
        let heir = null;
        let most = -1;
        for (const each of fresh) {
          const fits = specOf(each)?.carry === carry ? carry.fits(what, each) : -1;
          if (fits > most) [heir, most] = [each, fits];
        }
        if (!heir) continue;
        fresh.splice(fresh.indexOf(heir), 1);
        carry.give(heir, what);
      }
    };
  }

  applyNew(blocks());

  // The units someone else's write put in (page/commit.mjs: those a pull made of the file), applied together once it is done.
  let arrivals = null;
  return {
    /**
     * A unit someone else's write put on the page (pull/, as the components' `arrived`): the blocks of reading state it is or holds
     * applied, as at a load.
     */
    arrived(element) {
      if (!element?.querySelectorAll) return;
      if (arrivals === null) {
        arrivals = [];
        queueMicrotask(() => {
          const list = arrivals;
          arrivals = null;
          applyNew(list);
        });
      }
      arrivals.push(element, ...element.querySelectorAll(VIEW_BLOCKS));
    },
    hold,
    /** Written now (the tests'; the page writes a moment after a change, and as it goes). */
    persist,
    stop() {
      observer.disconnect();
      document.removeEventListener("toggle", toggled, true);
      removeEventListener("pagehide", gone);
      clearTimeout(timer);
    },
  };
}
