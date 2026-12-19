// What a plain text page keeps in this browser of the reader's words that are not in its file (MF-3's review #2, #7, #11, #13,
// #14; docs/folders.md "Plain text"): localStorage, one entry a key, `gallery-text-kept:<doc id>:<page>:<what>`, its value
// { v, slug, page, kind, at, base, after, text, changes?, sent?, typed?, first? } (`changes`: the reader's changes of the text
// `base` is the hash of, as CodeMirror's ChangeSet JSON, so that found again over that text appended to they are put over it:
// saving.mjs keptOver, the recheck's #1; a batch out as it was kept, its changes `sent` and what was typed after it `typed` apart,
// never put back twice when the file holds the batch: the second round's #2; `first`, the saver's readerFirst as told, #6). `page` the page that kept it (one load of the text page: its id, held as a
// Web Lock, `gallery-text-page:<id>`, for as long as it lives, so that the other pages know which are still open); `kind`:
//   - "left": what the page had not got into the file, kept as it goes (prepare-close, pagehide) or as its words are stuck (a
//     conflict, a refusal, the server away: kept at once and again as they change), one a page (its key `…:left`), taken away
//     once that page has its words in the file (MF-3's review #13: a page that stayed after it kept one); a JSON page's tree
//     (json.mjs: its edits out or waiting on its card) its own, `…:left-tree` (MF-7's recheck #4: the text's words and the
//     tree's both kept when both wait), a moment older than the text's kept with it (the text's, the newer, put back first);
//   - "taken": the reader's whole text set aside when they took the file's (载入磁盘上的版本), until they put it back or drop it.
// The kept card of a page shows the newest entry of its file that is its own "taken" or was kept by a page no longer open; another
// open page's entries are that page's (never shown, put back or dropped elsewhere: #14). Put back or dropped by its key, the
// entry the card shows (never "the newest" read again).
//
// Room (localStorage is the origin's, about five million characters, shared with the Gallery editor's crash buffer): an entry
// past `KEPT_FOR` goes when a text page opens. Nothing else goes while the browser stores a new entry (the recheck's #6: a bound
// of Gallery's own, the entries together under 2.5 million characters and a file's at most three, took a closed page's words
// that were nowhere else while the storage had room). Only a write the browser refuses (its quota) makes room, entry after entry
// as long as it refuses, in this order: entries past their time, this page's own "left" when it sets the same words aside, the
// entries of pages no longer open (any file's) oldest first, last the texts this page set aside (its card holds the one it
// shows); never one of another open page, never the editor's crash buffer (not an entry), never in vain (none goes when all
// that may go would still leave no room, or the storage refuses every write): when it cannot be stored, keep() answers null and
// the page says so (the words are then only in its editor: it never drops them for the file's). What went so of a page no
// longer open is counted for its file (`gallery-text-gone:<doc id>`, { v, n, at }, its room made with the rest: the second round
// of the recheck): the file's page says so when it opens next (为腾地方，浏览器里删掉了 N 份…), until the reader has read it (知道了).
// The Gallery editor's crash buffer (autosave.mjs) refused by the browser makes room the same way (createKeptRoom: past their
// time, then the entries of pages no longer open, oldest first, each told; the second round's #5: closed pages' words had filled
// the origin, the open document's crash buffer then had no room).
// Not IndexedDB (a larger quota of its own): a page that goes (pagehide) can write localStorage at once, never wait for a
// transaction to end; MF-15 may move the entries there with a synchronous fallback.

export const KEPT_PREFIX = "gallery-text-kept:";
/** What went to make room, counted for each file (its doc id after it). */
export const GONE_PREFIX = "gallery-text-gone:";
/** How long an entry is kept: thirty days. */
export const KEPT_FOR = 30 * 24 * 60 * 60 * 1000;
/** The Web Lock an open text page holds (its id after it). */
export const PAGE_LOCK = "gallery-text-page:";

const sizeOf = (key, value) => key.length + value.length;
const PROBE = `${KEPT_PREFIX}probe`;
const fit = (entry) => entry && typeof entry === "object" && entry.v === 1 && typeof entry.text === "string" && typeof entry.page === "string" && Number.isFinite(entry.at);
const NOTE_ROOM = 160; // a note of what went (its key, a doc id in it, and its value), at most

// Every kept entry of every document in `storage`: [{ key, entry, size }].
function keptIn(storage) {
  const found = [];
  for (const key of storage.keys()) {
    if (!key.startsWith(KEPT_PREFIX)) continue;
    const value = storage.get(key);
    if (value === null) continue;
    let entry = null;
    try {
      entry = JSON.parse(value);
    } catch {}
    if (fit(entry)) found.push({ key, entry, size: sizeOf(key, value) });
  }
  return found;
}

/**
 * Room made for a write `storage` refused (its quota): `write()` (true once stored), `need` the characters it takes more than what it
 * replaces. `may` ([{ key, entry, size }], what may go, in the order it goes) taken away one after another as long as it refuses,
 * never in vain (none goes when all of them would still leave too little, or the storage refuses every write: a full one takes the
 * first that may go written again as it is). Those `told(item)` says of are counted for their files (GONE_PREFIX: the note's room
 * made with the rest, a note never left unwritten for want of it). The keys taken away, or null when it is not stored.
 */
function roomFor(storage, { write, need }, may, told, at) {
  const first = may[0] ? storage.get(may[0].key) : null;
  if (first === null || !storage.set(may[0].key, first)) return null;
  const notes = NOTE_ROOM * new Set(may.filter(told).map((item) => item.entry.slug)).size;
  const short = need + notes - may.reduce((sum, item) => sum + item.size, 0);
  if (short > 0) {
    if (!storage.set(PROBE, "x".repeat(Math.max(0, short - PROBE.length)))) return null;
    storage.remove(PROBE);
  }
  const counted = new Map(); // a file's count as it was before (read once: the notes below are written again as more go)
  const noted = (removed) => {
    const counts = new Map();
    for (const item of removed) if (told(item)) counts.set(item.entry.slug, (counts.get(item.entry.slug) ?? 0) + 1);
    let all = true;
    for (const [file, count] of counts) {
      const noteKey = `${GONE_PREFIX}${file}`;
      if (!counted.has(file)) {
        let was = 0;
        try {
          was = Number(JSON.parse(storage.get(noteKey) ?? "null")?.n) || 0;
        } catch {}
        counted.set(file, was);
      }
      if (!storage.set(noteKey, JSON.stringify({ v: 1, n: counted.get(file) + count, at }))) all = false;
    }
    return all;
  };
  const removed = [];
  let ok = false;
  for (const item of may) {
    removed.push(item);
    storage.remove(item.key);
    if (!ok) ok = write();
    if (ok && noted(removed)) break;
  }
  return ok ? removed.map((item) => item.key) : null;
}

/**
 * Room for the Gallery editor's crash buffer (autosave.mjs store(): a write the browser refused), made of the text pages' kept
 * entries in `storage` (the origin's localStorage, no prefix): { refresh() (ask the browser which text pages are open: `liveness()`,
 * as a text page's store does), make(write, need) (true once `write()` stores, room made as roomFor makes it: entries past their
 * time, then those of pages known closed, any file's, oldest first, each counted for its file as keep() counts; never one of a
 * page open as last asked or kept since) }. Synchronous (a page that goes writes at once): the pages open as last asked, asked
 * again after.
 */
export function createKeptRoom({ storage, liveness = async () => null, now = Date.now }) {
  let alive = null;
  let aliveAt = 0;
  const refresh = async () => {
    try {
      const found = await liveness();
      alive = found ? new Set(found) : null;
      aliveAt = now();
    } catch {
      alive = null;
    }
    return alive;
  };
  return {
    refresh,
    make(write, need) {
      const at = now();
      const expired = (entry) => at - entry.at > KEPT_FOR;
      const closed = (entry) => Boolean(alive) && !alive.has(entry.page) && entry.at < aliveAt - 1000;
      const may = keptIn(storage).filter((item) => expired(item.entry) || closed(item.entry)).sort((a, b) => Number(!expired(a.entry)) - Number(!expired(b.entry)) || a.entry.at - b.entry.at);
      const gone = may.length ? roomFor(storage, { write, need }, may, (item) => !expired(item.entry), at) : null;
      void refresh();
      return gone !== null;
    },
  };
}

/**
 * The ids of the text pages open now (their Web Locks, PAGE_LOCK, each held exclusive by its own page), or null when the browser
 * cannot say. A shared hold is a page that waited for another to go and was given its lock (text-view/index.mjs watchKeepers): it
 * says nothing of that page being open, and counted so the page that holds it took the one gone for open again and again, its
 * kept words never shown (found merging MF-9 into MF-3: a page made again as another tier).
 */
export async function openTextPages(locks = globalThis.navigator?.locks) {
  if (!locks) return null;
  return ((await locks.query()).held ?? []).filter((lock) => lock.mode !== "shared").map((lock) => String(lock.name ?? "")).filter((held) => held.startsWith(PAGE_LOCK)).map((held) => held.slice(PAGE_LOCK.length));
}

/**
 * The kept entries of the page `page` of document `slug`: `storage` ({ get, set (false when refused), remove, keys }: storage.mjs
 * storageOf), `liveness()` (resolves the Set of the ids of the text pages open now, or null when the browser cannot say), `now`.
 */
export function createKeptStore({ storage, slug, page, liveness = async () => null, now = Date.now, random = () => Math.random().toString(36).slice(2, 8) }) {
  const mine = `${KEPT_PREFIX}${slug}:`;
  const leftKey = `${mine}${page}:left`;
  const treeKey = `${mine}${page}:left-tree`;
  const leftOf = (part) => (part === "tree" ? treeKey : leftKey);
  let alive = null; // the open pages' ids as last asked (null: not known)
  let aliveAt = 0;

  // Every kept entry of every document: [{ key, entry, size }].
  const all = () => keptIn(storage);
  // Whether another page that is open kept it. For making room an entry of a page not known closed counts as open (kept after
  // the pages were last asked, or the browser cannot say); for showing, one of a page not known open counts as closed.
  function another(entry, { room = false } = {}) {
    if (entry.page === page) return false;
    if (!alive) return room;
    if (alive.has(entry.page)) return true;
    return room && entry.at >= aliveAt - 1000;
  }
  const expired = (entry) => now() - entry.at > KEPT_FOR;
  const ofThis = (item) => item.key.startsWith(mine) && item.entry.slug === slug;

  return {
    page,
    /** Ask the browser which text pages are open (before showing or making room where the page can wait). */
    async refreshAlive() {
      try {
        const found = await liveness();
        alive = found ? new Set(found) : null;
        aliveAt = now();
      } catch {
        alive = null;
      }
      return alive;
    },
    /** The ids of the other open pages that kept entries of this document (the page learns when they close: Web Locks). */
    openKeepers() {
      return [...new Set(all().filter((item) => ofThis(item) && another(item.entry)).map((item) => item.entry.page))];
    },
    /** Entries past their time taken away (never another open page's). */
    sweep() {
      for (const item of all()) if (expired(item.entry) && !another(item.entry, { room: true })) storage.remove(item.key);
    },
    /** The entries the page's kept card may show, newest first: its own "taken", and any of a page no longer open. */
    visible() {
      return all().filter((item) => ofThis(item) && item.key !== leftKey && item.key !== treeKey && !another(item.entry) && !expired(item.entry)).sort((a, b) => b.entry.at - a.entry.at);
    },
    /** The entry under `key`, or null (gone: put back or dropped elsewhere, or made room for). */
    read(key) {
      const value = storage.get(key);
      if (value === null) return null;
      try {
        const entry = JSON.parse(value);
        return fit(entry) ? { key, entry } : null;
      } catch {
        return null;
      }
    },
    drop(key) {
      storage.remove(key);
    },
    /** This page's "left" entry taken away (its words are in the file now, or the page keeps them otherwise); `part` "tree": its tree's. */
    forgetLeft(part = null) {
      if (storage.get(leftOf(part)) !== null) storage.remove(leftOf(part));
    },
    /** Whether this page has a "left" entry now. */
    hasLeft: () => storage.get(leftKey) !== null,
    /**
     * `kind`'s entry of `text` ({ base, after, changes }: the file's hash it was of, the hash the batch out would leave, the
     * reader's changes of that text) kept: { key, entry, gone } (`gone`: the keys taken away to make room for it), or null when
     * the browser would not store it, whatever made room (storage off, full of what may not go). `part` "tree": a JSON page's
     * tree's (its own "left", a moment older than the text's; a text it sets aside makes room by its "left" first).
     */
    keep(kind, { base = null, after = null, text, changes = null, sent = null, typed = null, first = null }, { part = null } = {}) {
      const at = now() - (part === "tree" ? 1 : 0);
      const entry = { v: 1, slug, page, kind, at, base, after, text, ...(changes ? { changes } : {}), ...(sent ? { sent, ...(typed ? { typed } : {}) } : {}), ...(typeof first === "boolean" ? { first } : {}) };
      const key = kind === "left" ? leftOf(part) : `${mine}${page}:${at.toString(36)}${random()}`;
      const value = JSON.stringify(entry);
      // Stored: nothing else goes (the recheck's #6).
      if (storage.set(key, value)) return { key, entry, gone: [] };
      const others = all().filter((item) => item.key !== key);
      // What may go, in the order it goes: past its time; this page's "left" when it sets the reader's text aside (the same
      // words); the entries of the pages no longer open, any file's, oldest first; last, the texts this page set aside (its card's).
      const ownTaken = (item) => item.entry.page === page && item.entry.kind === "taken";
      const superseded = (item) => kind === "taken" && item.key === leftOf(part);
      const rank = (item) => (expired(item.entry) ? 0 : superseded(item) ? 1 : ownTaken(item) ? 3 : 2);
      // This page's other "left" (a JSON page's text's and its tree's: both wait, MF-7's recheck #4) never goes for it.
      const otherLeft = (item) => (item.key === leftKey || item.key === treeKey) && !superseded(item);
      const may = others.filter((item) => !another(item.entry, { room: true }) && !otherLeft(item)).sort((a, b) => rank(a) - rank(b) || a.entry.at - b.entry.at);
      // The browser's quota: room made, oldest first, as long as it refuses; never in vain (roomFor). Counted for its file: the
      // words of a page no longer open that were nowhere else (past their time, the same words this page sets aside, and this
      // page's own texts, which its card holds, not counted).
      const before = storage.get(key);
      const need = sizeOf(key, value) - (before === null ? 0 : sizeOf(key, before));
      const gone = roomFor(storage, { write: () => storage.set(key, value), need }, may, (item) => rank(item) === 2, at);
      return gone === null ? null : { key, entry, gone };
    },
    /** What went of this file's entries to make room since the reader last read it: { n, at }, or null. */
    goneNote() {
      try {
        const note = JSON.parse(storage.get(`${GONE_PREFIX}${slug}`) ?? "null");
        return note && Number(note.n) > 0 ? { n: Number(note.n), at: Number(note.at) || 0 } : null;
      } catch {
        return null;
      }
    },
    /** The reader read it (知道了). */
    dismissGone() {
      storage.remove(`${GONE_PREFIX}${slug}`);
    },
  };
}
