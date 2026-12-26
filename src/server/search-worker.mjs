import fs from "node:fs";
import path from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { formatById, loadFormat } from "../formats/registry.mjs";
import { chipKey, drawPageChips, pageChipLinks, targetsOf } from "../render/page-chips.mjs";
import { FOLDER_READ_LIMIT } from "../shared/folders.mjs";
import { reportLines } from "../shared/search.mjs";
import { saysGone } from "../shared/there.mjs";
import { placeholderStat } from "./folder-backlinks.mjs";
import { isBroken, isFull, openSearchBase, removeBase } from "./search-base.mjs";

// The worker the search of the local folders runs in (0.5.4, docs/folders.md "Search"): one for all of a process's folders, started
// by ./folder-index.mjs at the first search and ended by it once nobody has searched for a while. Everything of a search that costs
// is done here, so that the server is never held: a folder's files looked at and read, each drawn as its page is, its words written
// into the folder's database (./search-base.mjs), the questions answered from it. What only the server knows is told or asked for in
// small messages. The release bundles it as dist/search-worker.mjs (src/cli/release-build.mjs), beside the chunk that starts it.
//
// Told (`key`: a folder's index, folder-index.mjs's own number):
//   open  { key, file, root, limits, skip, kept }  the database's file, the folder's root, `limits` (LIMITS, a test's lower), `skip`
//         the paths a worker ended over (found by name alone), `kept` { except: [ids] }: every file as it was when the worker before
//         this one was ended, but these
//   docs  { key, turn, first, last, docs }  the folder's documents, a slice of them: [path, id, format, 1 for one not searched now
//         (scope), its file where it is not <root>/<path>, ...], five a document; those in no slice of a whole turn are gone
//   touch { key, ids } or { key, all }  these documents' files changed, or all of them are to be looked at again
//   ask   { key, n, words, wait, asker, unsure }  a question (words null: only how far the read is, once it is done; unsure: any file may have
//         changed untold, those found are looked at first, those not as they were read left out and read again: facts.changed; those a slow
//         disk said nothing of in LIMITS.check ms answered as they were read: facts.unlooked)
//   given { n, value }  what was asked for (need)
//   close { key, n }, end
// Says:
//   found { n, results, facts } or { n, dropped }  a question's answer: results [[id, path, format, title, titled, count, hits], ...]
//   state { key, facts }  how far the read is, every STATE ms while it goes on and as it ends: { documents, pending, reads, … }
//   need  { n, key, docs } → the views' options of these documents ([id, path, format]); { n, key, doc, links } → what a page's page
//         blocks name: { [chipKey]: { title } | { gone } | { unsure } | null }, or null (its page draws none)
//   closed { n }, warn { key, text }
//
// The order a folder is read in, and what of it is kept (LIMITS.room characters a folder): documents (Markdown, pages, LaTeX) first,
// then tables, then what machines write (JSON, YAML, plain text, logs), smaller first within a kind. What no longer fits is found by its
// name and title alone (`why` "room"), and stays so: a file that changed throws no other out, one of a better kind the largest of the
// worst, and those left out are looked at again only once a twentieth of the room was given back.

const LIMITS = {
  /** Characters of words kept a folder. */
  room: 1_000_000_000,
  /** Free bytes left on the disk the database is on: past it nothing more is written. */
  free: 200_000_000,
  /** Pages the database may have (0: any): the tests' full disk. */
  pages: 0,
  /** Documents an answer has at most. */
  most: 200,
  /** How long a question of a panel looks before it is answered with what it found (ms); it goes on looking meanwhile. */
  look: 300,
  /** How long an answer waits for the files it names to be looked at (ms; ask's `unsure`); it goes on meanwhile. */
  check: 200,
  /** How long after a folder could not be written it is tried again (ms). */
  again: 60_000,
};
const TURN = 15; // ms of work between two looks at what was told
const STATE = 300;
const STATS = 32; // files asked for their size at once
const READS = { files: 32, bytes: 8_000_000 }; // files read ahead at once: a file's first read waits for the disk and the virus scanner
const COMMIT = { chars: 8_000_000, ms: 2000 };
const SOON = 60; // a panel's question waits for the read's end when no more documents than this are to read
const CHECKS = 2; // files a folder's answers name looked at at once: a disk that does not answer holds as many of the process's threads for files
const CALM = 50; // ms the read of the folders waits for them (a disk of this machine has said by then)
const LOOKED_FOR = 5000; // a panel's question not asked again for so long is looked for no more
const ROOM_AGAIN = 0.05;
const BROKEN_MOST = 3; // a database broken again and again: names alone
// The heap (MB) a Markdown file is read in, in the worker its adapter starts for this one (src/formats/markdown/bounded.mjs): enough for every
// ordinary file of 2 MB; one that needs more is found by its words as it is written.
const MARKDOWN_HEAP = 512;
const MENTION = "doc-link-mention"; // a page block's class (render/page-chips.mjs): a text without it has none

const folders = new Map(); // key -> folder
const here = workerData?.here ?? null; // where the path of the document read now is written (Uint8Array, shared): what a worker died over
let last = performance.now(); // the last turn given

const say = (message) => parentPort.postMessage(message);
const warn = (F, text) => say({ type: "warn", key: F?.key ?? 0, text });
/** What was told meanwhile taken in. */
const turn = () => new Promise((resolve) => setImmediate(() => {
  last = performance.now();
  resolve();
}));
const turnDue = () => performance.now() - last > TURN;

let needs = 0;
const needed = new Map(); // n -> resolve
const need = (message) => new Promise((resolve) => {
  const n = ++needs;
  needed.set(n, resolve);
  say({ type: "need", n, ...message });
});

const stemOf = (relative) => {
  const name = relative.slice(relative.lastIndexOf("/") + 1);
  return name.lastIndexOf(".") > 0 ? name.slice(0, name.lastIndexOf(".")) : name;
};

// What the search does with a format: { rank (0 documents, 1 tables, 2 what machines write), full (its words read, its registry row's
// index "full"; false: its name alone, never read), row }. An old Gallery document (gallery-legacy) is read as a page.
const kinds = new Map();
function kindOf(format) {
  if (!kinds.has(format)) {
    const row = formatById(format === "gallery-legacy" ? "gallery-html" : format) ?? null;
    kinds.set(format, { rank: row?.group === "document" || row?.id === "latex" ? 0 : row?.group === "data" ? 1 : 2, full: Boolean(row?.module) && row.index === "full", row });
  }
  return kinds.get(format);
}

// ---------- a folder ----------

function folderOf({ key, file, root, limits = {}, skip = [], kept = null }) {
  return {
    key, file, root, limits: { ...LIMITS, ...limits }, skip: new Set(skip), kept: kept ? new Set(kept.except) : null,
    base: null, // its database; null: none could be opened (stuck)
    entries: new Map(), // path -> entry
    byId: new Map(),
    byRow: new Map(), // the database's row -> entry, of those with words
    chips: new Set(), // entries holding a page block
    // To do, an entry in one of them at most (entry.todo): its file to look at, to read, to read again as a title changed.
    look: [new Set(), new Set(), new Set()], read: [new Set(), new Set(), new Set()], draw: new Set(),
    queue: null, // the entries of `read` in the order they are read in: { of, entries }
    reading: null, // the entry whose words are read now (in no set any more: still to read)
    out: new Set(), cloud: new Set(), unreadable: new Set(), // left out for room; only in the cloud; not readable (no access, gone meanwhile)
    chars: [0, 0, 0], // characters kept, by rank
    freed: 0, // of them given back since those left out were looked at last
    documents: 0, // searched (scope)
    listed: false, turn: 0, at: 0,
    filling: true, // read for the first time, from nothing: a document read then is none that came
    working: false, // it has something unsaid: a transaction, its end to say
    stuck: null, // { at, why }: nothing written until then (a full disk, a file held)
    broken: 0, reads: 0, lookings: new Map(), waits: new Set(), checks: 0, checking: new Set(), written: 0, since: 0, told: 0, slow: false, closed: false,
  };
}
const totalOf = (F) => F.chars[0] + F.chars[1] + F.chars[2];
const pendingOf = (F) => (F.stuck ? 0 : (F.reading && !F.reading.todo ? 1 : 0) + F.draw.size + F.look.reduce((sum, set) => sum + set.size, 0) + F.read.reduce((sum, set) => sum + set.size, 0));
const shown = (set) => {
  let count = 0;
  for (const entry of set) if (!entry.hidden) count += 1;
  return count;
};
const titleOf = (entry) => entry.title ?? stemOf(entry.path);
const fileOf = (F, entry) => entry.file ?? path.join(F.root, entry.path);

/** What `entry` is to have done: "look", "read", "draw", or null for nothing. */
function want(F, entry, todo) {
  if (entry.todo === todo) return;
  if (entry.todo === "draw") F.draw.delete(entry);
  else if (entry.todo) F[entry.todo][entry.rank].delete(entry);
  entry.todo = todo;
  if (!todo) return;
  F.working = true;
  if (todo === "draw") F.draw.add(entry);
  else F[todo][entry.rank].add(entry);
  if (todo === "read") F.queue = null;
}
/** A document's title changed, or it came or went: the pages holding a page block (but `except`) are read again, unchanged as they are. */
function titlesMoved(F, except) {
  for (const entry of F.chips) {
    if (entry === except) continue;
    entry.redraw = true;
    if (!entry.todo && !entry.hidden) want(F, entry, "draw");
  }
}
/** What is known of `entry` now is known: its title `title` (null: its file's name). */
function settle(F, entry, title = null) {
  const before = titleOf(entry);
  entry.title = title === null || title === stemOf(entry.path) ? null : title;
  if (entry.settled ? before !== titleOf(entry) : !F.filling) titlesMoved(F, entry);
  entry.settled = true;
}
function newEntry(F, relative, id, format) {
  const { rank, full } = kindOf(format);
  const entry = { path: relative, id, format, rank, full, file: null, at: 0, turn: 0, hidden: false, todo: null, seen: false, settled: false, redraw: false, row: 0, chars: 0, size: -1, mtime: 0, title: null, why: null, checked: 0, other: false };
  F.entries.set(relative, entry);
  if (id) F.byId.set(id, entry);
  return entry;
}
/** `entry`'s words taken out of the database (it is gone, or no longer one whose words are kept). */
function unkeep(F, entry) {
  if (!entry.row) return;
  F.base.drop(entry);
  forgetWords(F, entry);
}
function forgetWords(F, entry) {
  F.byRow.delete(entry.row);
  F.chars[entry.rank] -= entry.chars;
  F.freed += entry.chars;
  F.chips.delete(entry);
  F.out.delete(entry);
  Object.assign(entry, { row: 0, chars: 0, size: -1, mtime: 0, why: null, other: false });
}
/** `entry` with `lines` kept, as `facts` ({ title, chips, why }) say, its file as `stat` says. */
function keep(F, entry, { size, mtime }, { title = null, chips = false, why = null } = {}, lines = []) {
  const { row, chars } = F.base.put({ path: entry.path, id: entry.id, format: entry.format, size, mtime, title: title ?? stemOf(entry.path), chips, why }, lines, entry.row ? entry : null);
  F.byRow.delete(entry.row);
  F.chars[entry.rank] += chars - entry.chars;
  if (chars < entry.chars) F.freed += entry.chars - chars;
  F.written += chars + 1000;
  Object.assign(entry, { row, chars, size, mtime, why, other: false });
  if (chars) F.byRow.set(row, entry);
  F.chips[chips ? "add" : "delete"](entry);
  F.out[why === "room" ? "add" : "delete"](entry);
  F.cloud.delete(entry);
  F.unreadable.delete(entry);
  settle(F, entry, title);
}

/** The folder's database opened (made, made again), what it knows taken in; not to be had: `stuck` (a disk nearly full: one there is asked all the same). */
function openBase(F) {
  try {
    const there = fs.existsSync(F.file);
    if (!there) leaveRoom(F);
    F.base = openSearchBase(F.file, { pagesMost: F.limits.pages, index: F.limits.index });
    F.busy = false;
    fs.rmSync(F.file.replace(/\.db$/, "") + ".json", { force: true }); // the search's cache until 0.5.3: read by nothing now
    takeIn(F);
    if (there) leaveRoom(F);
  } catch (error) {
    trouble(F, error);
  }
}
function leaveRoom(F) {
  const free = (() => {
    try {
      fs.mkdirSync(path.dirname(F.file), { recursive: true });
      const { bavail, bsize } = fs.statfsSync(path.dirname(F.file));
      return bavail * bsize;
    } catch {
      return Infinity;
    }
  })();
  if (free < F.limits.free) throw Object.assign(new Error("the disk is nearly full"), { code: "ENOSPC" });
}
// What the database knows, as entries: each file is then looked at (its size, its time) and read where it changed.
function takeIn(F) {
  let any = false;
  for (const doc of F.base.docs()) {
    any = true;
    const entry = F.entries.get(doc.path) ?? newEntry(F, doc.path, doc.id, doc.format);
    Object.assign(entry, { row: doc.row, chars: doc.chars, size: doc.size, mtime: doc.mtime, why: doc.why, settled: true, title: doc.title === stemOf(doc.path) ? null : doc.title });
    if (doc.format !== entry.format) entry.size = -1; // read as another format then
    F.chars[entry.rank] += doc.chars;
    if (doc.chars) F.byRow.set(doc.row, entry);
    if (doc.chips) F.chips.add(entry);
    if (doc.why === "room") F.out.add(entry);
  }
  if (any) F.filling = false;
  if (F.out.size && totalOf(F) < F.limits.room * (1 - ROOM_AGAIN)) F.freed = F.limits.room - totalOf(F);
}
/** Everything the database said forgotten, each document to look at again (`F.base` another one, or as it was at the last commit). */
function startOver(F) {
  F.byRow.clear();
  F.chips.clear();
  F.out.clear();
  F.lookings.clear();
  F.chars = [0, 0, 0];
  for (const entry of F.entries.values()) Object.assign(entry, { row: 0, chars: 0, size: -1, mtime: 0, why: null, seen: false, other: false });
  if (F.base) takeIn(F);
  for (const entry of F.entries.values()) if (F.listed && !entry.hidden && entry.full) want(F, entry, "look");
}
// The database would not be written, or is not whole. Broken: thrown away and made again, everything read again (again and again: names
// alone). A full disk, a file held or read only: what is in it stays, and is asked; the rest is found by name until LIMITS.again later.
function trouble(F, error) {
  if (F.closed) return;
  const broken = isBroken(error);
  if (!broken || F.stuck === null) warn(F, `${F.file}: ${broken ? "broken, made again" : isFull(error) ? "no room to write" : "not written"}: ${error.message}`);
  if (broken) {
    try {
      F.base?.close();
    } catch {}
    F.base = null;
    if (++F.broken <= BROKEN_MOST) {
      try {
        removeBase(F.file);
        Object.assign(F, { filling: true, busy: false });
        F.base = openSearchBase(F.file, { pagesMost: F.limits.pages, index: F.limits.index });
      } catch (again) {
        F.base = null;
        F.stuck = { at: Date.now(), why: again.message };
      }
    } else F.stuck = { at: Date.now(), why: error.message };
    startOver(F);
    return;
  }
  F.stuck = { at: Date.now(), why: error.message };
  try {
    F.base?.rollback();
    startOver(F);
  } catch (worse) {
    try {
      F.base?.close();
    } catch {}
    F.base = null;
    F.stuck.why = worse.message;
    startOver(F);
  }
}
/** Tried again (after a while, or as everything is looked at again). */
function unstick(F) {
  F.stuck = null;
  if (F.base) {
    try {
      leaveRoom(F);
    } catch (error) {
      trouble(F, error);
    }
    return;
  }
  F.broken = Math.min(F.broken, BROKEN_MOST - 1);
  openBase(F);
  startOverWhereNew(F);
}
function startOverWhereNew(F) {
  for (const entry of F.entries.values()) if (F.listed && !entry.hidden && entry.full && !entry.seen) want(F, entry, "look");
}
function commit(F) {
  F.base.commit();
  F.written = 0;
  leaveRoom(F);
}

// ---------- what the folder holds ----------

function takeList(F, { turn: at, first, last: whole, docs }) {
  if (first) Object.assign(F, { turn: at, at: 0 });
  for (let n = 0; n < docs.length; n += 5) {
    const [relative, id, format, hidden, file] = [docs[n], docs[n + 1], docs[n + 2], docs[n + 3] === 1, docs[n + 4]];
    let entry = F.entries.get(relative);
    const known = Boolean(entry);
    if (!entry) entry = newEntry(F, relative, id, format);
    const fresh = known && entry.seen;
    if (entry.id !== id) {
      if (F.byId.get(entry.id) === entry) F.byId.delete(entry.id);
      entry.id = id;
      if (id) F.byId.set(id, entry);
      entry.seen = false;
      if (entry.row && F.base && !F.stuck) guarded(F, () => F.base.name(entry.row, id));
    } else if (known && entry.turn === 0 && F.kept && !F.kept.has(id)) entry.seen = true; // as the worker before this one left it
    if (entry.format !== format) {
      const { rank, full } = kindOf(format);
      want(F, entry, null);
      F.chars[entry.rank] -= entry.chars;
      F.chars[rank] += entry.chars;
      Object.assign(entry, { format, rank, full, seen: false, size: -1 });
    }
    if (entry.hidden !== hidden) F.lookings.clear();
    Object.assign(entry, { file: file ?? null, at: F.at++, turn: at, hidden });
    if (id && F.byId.get(id) !== entry) F.byId.set(id, entry); // (renamed: its old path is gone at the end of this turn)
    if (!entry.full) {
      if (!entry.settled) settle(F, entry);
      want(F, entry, null);
    } else if (hidden) want(F, entry, null);
    else if (!entry.seen && entry.todo !== "look") want(F, entry, "look");
    else if (fresh && !entry.todo && entry.redraw) want(F, entry, "draw");
  }
  if (!whole) return;
  F.documents = 0;
  let gone = false;
  for (const entry of F.entries.values()) {
    if (entry.turn === at) {
      if (!entry.hidden) F.documents += 1;
      continue;
    }
    gone = true;
    want(F, entry, null);
    if (F.base && !F.stuck) guarded(F, () => unkeep(F, entry));
    else if (entry.row) forgetWords(F, entry);
    F.out.delete(entry);
    F.cloud.delete(entry);
    F.unreadable.delete(entry);
    F.entries.delete(entry.path);
    if (F.byId.get(entry.id) === entry) F.byId.delete(entry.id);
    F.working = true;
  }
  if (gone) titlesMoved(F, null);
  F.listed = true;
  F.kept = null;
}
function touch(F, { ids = null, all = false }) {
  if (all && F.stuck) unstick(F);
  for (const entry of all ? F.entries.values() : ids.map((id) => F.byId.get(id))) {
    if (!entry) continue;
    entry.seen = false;
    F.unreadable.delete(entry);
    if (F.listed && !entry.hidden && entry.full) want(F, entry, "look");
  }
}
/** `act` on the folder's database; what goes wrong with it seen to (trouble). */
function guarded(F, act) {
  try {
    return act();
  } catch (error) {
    trouble(F, error);
    return undefined;
  }
}

// ---------- the read ----------

// The files of the first STATS entries of `set` looked at: one as it was read stays as it is, the others are read; one only in the cloud
// (a placeholder: reading it would download it) is found by its name, unless its words were read while it was here.
const statNow = (file) => {
  try {
    return fs.statSync(file, { throwIfNoEntry: false }) ?? null;
  } catch {
    return null;
  }
};
/** `entry` found by its name: it is only in the cloud. */
function onlyAway(F, entry) {
  guarded(F, () => unkeep(F, entry));
  F.cloud.add(entry);
  settle(F, entry);
}
async function lookAt(F, set) {
  const entries = [];
  for (const entry of set) if (entries.push(entry) >= STATS) break;
  const began = performance.now();
  const stats = F.slow || !F.reached
    ? await Promise.all(entries.map((entry) => fs.promises.stat(fileOf(F, entry)).catch(() => null)))
    // (On a disk of this machine asked one by one here, faster than through promises; on a slow one, a network's, never: a question
    // about another folder would wait for it.)
    : entries.map((entry) => statNow(fileOf(F, entry)));
  F.slow = performance.now() - began > entries.length * 10 + 50;
  F.reached = true;
  if (F.closed) return;
  for (let n = 0; n < entries.length; n++) {
    const [entry, stat] = [entries[n], stats[n]];
    if (entry.todo !== "look" || F.entries.get(entry.path) !== entry) continue;
    entry.seen = true;
    if (!stat) {
      F.unreadable.add(entry);
      settle(F, entry, entry.title);
      want(F, entry, null);
      continue;
    }
    const [size, mtime] = [stat.size, stat.mtimeMs];
    if (entry.row && entry.size === size && entry.mtime === mtime) {
      entry.stat = null;
      entry.other = false;
      want(F, entry, entry.redraw ? "draw" : null);
      continue;
    }
    if (placeholderStat(stat)) {
      onlyAway(F, entry);
      want(F, entry, null);
      continue;
    }
    F.cloud.delete(entry);
    entry.stat = { size, mtime };
    want(F, entry, "read");
    if (F.stuck) return;
  }
}

// A file's bytes, or null (not readable). One read again without having been looked at now (a title it names changed, room for it again)
// is first: the system may have taken it off this computer since (AWAY).
const AWAY = Symbol("only in the cloud");
async function bytesOf(file, looked) {
  if (!looked && placeholderStat(await fs.promises.stat(file))) return AWAY;
  return fs.promises.readFile(file);
}
// Some of `set` read, those to read first first (the smallest).
async function readSome(F, set) {
  if (F.queue?.of !== set) F.queue = { of: set, entries: [...set].sort((a, b) => (b.stat?.size ?? b.size) - (a.stat?.size ?? a.size)) };
  const entries = [];
  let bytes = 0;
  while (F.queue.entries.length && entries.length < READS.files && bytes < READS.bytes) {
    const entry = F.queue.entries.pop();
    if (!set.has(entry)) continue;
    const stat = entry.stat ?? { size: entry.size, mtime: entry.mtime };
    // Known without its bytes: too large to show, one a worker ended over, no room for it.
    const why = stat.size > FOLDER_READ_LIMIT || F.skip.has(entry.path) ? "name" : roomOver(F, entry) < stat.size / 4 && !entry.chars ? "room" : null;
    if (why) {
      want(F, entry, null);
      entry.redraw = false;
      if (why === "room" && entry.why === why && entry.size === stat.size && entry.mtime === stat.mtime) continue;
      if (guarded(F, () => (keep(F, entry, stat, { why, ...(entry.why === "room" ? { title: entry.title } : {}) }), true)) !== true) return;
      continue;
    }
    entries.push(entry);
    bytes += stat.size;
  }
  if (!F.queue.entries.length) F.queue = null;
  if (!entries.length) return;
  const [options, contents] = await Promise.all([
    need({ key: F.key, docs: entries.map(({ id, path: relative, format }) => [id, relative, format]) }),
    Promise.all(entries.map((entry) => bytesOf(fileOf(F, entry), entry.stat).catch(() => null))),
  ]);
  if (!options) { // its server let go of it: closed in a moment
    F.queue = null;
    return;
  }
  F.reads += contents.filter((bytes) => bytes !== AWAY).length;
  for (let n = 0; n < entries.length; n++) {
    if (F.closed || F.stuck) return;
    const entry = entries[n];
    if ((entry.todo !== "read" && entry.todo !== "draw") || F.entries.get(entry.path) !== entry) continue; // told of again, or gone
    const stat = entry.stat ?? { size: entry.size, mtime: entry.mtime };
    want(F, entry, null);
    entry.redraw = false;
    entry.stat = null;
    entry.seen = true;
    if (contents[n] === AWAY) {
      if (!entry.chars) onlyAway(F, entry); // (its words, read while it was here, stay as they are)
      continue;
    }
    F.reading = entry;
    const read = contents[n] ? await wordsOf(F, entry, contents[n], options[n]).catch((error) => {
      warn(F, `${entry.path}: not indexed: ${error.message}`);
      return null;
    }) : null;
    F.reading = null;
    contents[n] = null;
    if (F.closed || F.entries.get(entry.path) !== entry) continue;
    if (!read) {
      F.unreadable.add(entry);
      settle(F, entry, entry.title);
    } else if (guarded(F, () => {
      const chars = read.lines.reduce((sum, line) => sum + line.length + 1, 0);
      const fits = roomFor(F, entry, chars);
      keep(F, entry, stat, fits ? read : { ...read, chips: false, why: "room" }, fits ? read.lines : []);
      return true;
    }) !== true) return;
    if (entry.redraw && !entry.todo) want(F, entry, "draw"); // a title changed while it was read
    await between(F);
  }
}
// What is read now, where the server finds it should this worker end over it (its heap full).
const encoder = new TextEncoder();
function mark(text) {
  if (!here) return;
  const { written } = encoder.encodeInto(text, here.subarray(2));
  here[0] = written & 255;
  here[1] = written >> 8;
}
// A document's title and lines, as its page shows them; one not UTF-8 its name alone.
async function wordsOf(F, entry, bytes, options) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { lines: [], why: "name" };
  }
  mark(`${F.key} ${entry.path}`);
  try {
    // A Gallery document's page blocks as its page draws them (5a-L: the title of the document each names), never the words its file
    // writes in them.
    const chips = text.includes(MENTION);
    const links = chips ? pageChipLinks(text) : [];
    const targets = links.length ? await need({ key: F.key, doc: [entry.id, entry.path, entry.format], links }) : null;
    if (targets) for (const { href, target } of links) targets[chipKey(href, target)] ??= null;
    const drawn = targets ? drawPageChips(text, { targetOf: targetsOf(targets), mode: "words" }) : text;
    const format = await loadFormat(kindOf(entry.format).row);
    // (A Markdown file's read may take seconds: in a worker of its own, questions answered meanwhile, its page judged as the server judges it.)
    format.boundHeap?.(MARKDOWN_HEAP);
    const view = format.wordsLater ? await format.wordsLater(drawn, { ...options, most: workerData.pageMost }) : format.view(drawn, options);
    return { title: view.title?.text || null, lines: reportLines(view.text), chips };
  } finally {
    mark("");
  }
}

/** The room `entry`'s words may have: what is free, and what those of worse kinds hold. */
const roomOver = (F, entry) => F.limits.room - F.chars.slice(0, entry.rank + 1).reduce((sum, chars) => sum + chars, 0);
// Whether `chars` characters of `entry` have room: those kept before a little past it (their file grew: no other leaves for it), a new one
// at the cost of the largest of worse kinds (a hundredth of the room at a time).
function roomFor(F, entry, chars) {
  const { room } = F.limits;
  const rest = totalOf(F) - entry.chars;
  if (rest + chars <= (entry.chars ? room * (1 + ROOM_AGAIN) : room)) return true;
  if (roomOver(F, entry) + entry.chars < chars) return false;
  const worse = [...F.byRow.values()].filter((other) => other.rank > entry.rank).sort((a, b) => b.rank - a.rank || b.chars - a.chars);
  let over = rest + chars - room * 0.99;
  for (const other of worse) {
    if (over <= 0) break;
    over -= other.chars;
    const freed = F.freed;
    keep(F, other, other, { title: other.title, why: "room" });
    F.freed = freed; // taken by this one: none left out comes back for it
  }
  return true;
}
// A twentieth of the room given back since: those left out read, the best first, as many as may fit (a character is four bytes at most;
// one that does not in the end is left out again, until as much is given back again).
function roomAgain(F) {
  if (!F.out.size || F.freed < F.limits.room * ROOM_AGAIN) return false;
  F.freed = 0;
  let over = F.limits.room - totalOf(F);
  let any = false;
  for (const entry of [...F.out].filter((entry) => !entry.hidden).sort((a, b) => a.rank - b.rank || a.size - b.size)) {
    if (entry.size / 4 > over) break;
    over -= entry.size / 4;
    want(F, entry, "read");
    any = true;
  }
  return any;
}

/** Between two documents: what was told taken in, a question first, what was written kept every so often. */
async function between(F) {
  if (turnDue()) await turn();
  while (talking || performance.now() < calm) await turn();
  if (F.closed || F.stuck || !F.base) return;
  if (F.written > COMMIT.chars || (F.base.writing && Date.now() - F.since > COMMIT.ms)) {
    guarded(F, () => commit(F));
    F.since = Date.now();
  }
  if (Date.now() - F.told > STATE) tell(F);
}
const tell = (F) => {
  F.told = Date.now();
  say({ type: "state", key: F.key, facts: factsOf(F) });
};

async function step(F) {
  for (let rank = 0; rank < 3; rank++) {
    if (F.look[rank].size) return lookAt(F, F.look[rank]);
    if (F.read[rank].size) return readSome(F, F.read[rank]);
  }
  if (roomAgain(F)) return undefined;
  if (F.draw.size) return readSome(F, F.draw);
  // Done.
  F.working = false;
  F.filling = false;
  F.reached = false;
  if (F.base && !F.stuck) guarded(F, () => {
    commit(F);
    F.base.giveBack();
    F.base.busy(false);
    F.busy = false;
  });
  if (!F.working) done(F);
  return undefined;
}
function done(F) {
  tell(F);
  for (const wait of [...F.waits]) wait();
}
let building = false;
let latest = null; // the folder asked about last: read first
async function build() {
  if (building) return;
  building = true;
  for (;;) {
    const F = latest?.working && !latest.stuck && latest.listed && !latest.closed ? latest : [...folders.values()].find((each) => each.working && !each.stuck && each.listed);
    if (!F) break;
    try {
      if (!F.busy) {
        F.base.busy(true);
        F.busy = true;
        F.since = Date.now();
      }
      await step(F);
      await between(F);
    } catch (error) {
      if (!F.closed) trouble(F, error);
    }
    if (F.stuck) done(F);
  }
  building = false;
}

// ---------- the questions ----------

// How far the folder's read is, and what of it a search does not find: { documents (searched), pending (still to read), reads, unread
// (not readable), cloud (only in the cloud), room (no room for their words), named (nothing can be written: found by name) }.
function factsOf(F) {
  const facts = { documents: F.documents, pending: F.listed ? pendingOf(F) : 0, reads: F.reads };
  const counts = { unread: shown(F.unreadable), cloud: shown(F.cloud), room: shown(F.out) };
  if (F.stuck) {
    let named = 0;
    for (const entry of F.entries.values()) if (!entry.hidden && entry.full && !entry.row && !F.cloud.has(entry) && !F.unreadable.has(entry)) named += 1;
    counts.named = named;
  }
  for (const [name, count] of Object.entries(counts)) if (count) facts[name] = count;
  return facts;
}

const asks = []; // questions to answer, in turn
const waiting = new Set(); // questions waiting for a read's end
const later = new Set(); // questions of panels answered once, still looked for
let answering = null;
let talking = false;
let calm = 0; // until when (performance.now()) nothing is read, the files an answer names being looked at
/**
 * `ask` waits beside the others for `ms` (null: as long as it takes), for one of `waits` to be called, or until it is given up or its folder let
 * go of (`ask.now`); then it is asked again, from `goOn` on where that is given.
 */
function aside(ask, waits, ms, goOn = null) {
  const timer = ms === null ? null : setTimeout(() => ask.now(), ms);
  ask.now = () => {
    waits.delete(ask.now);
    waiting.delete(ask);
    clearTimeout(timer);
    ask.goOn = goOn;
    asks.unshift(ask);
    void talk();
  };
  waits.add(ask.now);
  waiting.add(ask);
}
/** Whether nobody waits for `looking` any more: its panel asked for other words, or not for long, or its folder is let go of. */
const givenUp = (looking) => looking.F.closed || Date.now() - looking.asked > LOOKED_FOR || Boolean(looking.asker && looking.F.lookings.get(looking.asker) !== looking);
async function talk() {
  if (talking) return;
  talking = true;
  for (;;) {
    const ask = asks.shift();
    if (ask) {
      answering = ask;
      const goOn = ask.goOn ?? answer;
      ask.goOn = null;
      try {
        await goOn(ask);
      } catch (error) {
        warn(folders.get(ask.key), `a search failed: ${error.stack ?? error}`);
        say({ type: "found", n: ask.n, results: [], facts: {} });
      }
      answering = null;
      continue;
    }
    const [looking] = later;
    if (!looking) break;
    try {
      if (givenUp(looking) || (await look(looking, performance.now() + 50))) later.delete(looking);
      await turn();
    } catch (error) {
      later.delete(looking);
      trouble(looking.F, error);
    }
  }
  talking = false;
}

// Its rows looked at until `until` (performance.now(); whether it looked at all of them), those written since taken in first.
async function look(looking, until, dropped = () => false) {
  const { F, words } = looking;
  if (!F.base) return true;
  if (looking.last < F.base.last) {
    const rows = F.base.holding(words, { after: looking.last, most: F.byRow.size });
    looking.last = F.base.last;
    looking.rows = looking.rows.slice(looking.at);
    looking.at = 0;
    // (Those whose title has the words first: they come first in the answer.)
    const [titled, others] = [[], []];
    for (const row of rows) (looking.titled(F.byRow.get(row)) ? titled : others).push(row);
    looking.rows = [...titled, ...looking.rows, ...others];
  }
  while (looking.at < looking.rows.length) {
    const row = looking.rows[looking.at++];
    const entry = F.byRow.get(row);
    if (entry) {
      const { count } = F.base.find(row, words, 0);
      if (count) looking.counts.set(row, count);
    }
    if (performance.now() > until) return looking.at >= looking.rows.length;
    if (turnDue()) {
      await turn();
      if (F.closed || !F.base || dropped()) return true;
    }
  }
  return true;
}

// The files an answer is about to name looked at first, while any may have changed untold (ask's `unsure`): beside the questions, none of
// which it holds, CHECKS at once in a folder however many are asked for, on for the panel's next question where the disk is slow.
/** The file of `entry` looked at: not as it was read (`other`), to be read again, or gone (left for the server, which looks the folder over). Nothing is where the folder itself is away. */
async function check(F, entry) {
  const at = performance.now();
  const stat = await fs.promises.stat(fileOf(F, entry)).catch((error) => (saysGone(error) ? null : undefined));
  const away = stat === null && !(await fs.promises.stat(F.root).catch(() => null));
  entry.checked = at;
  if (F.closed || F.entries.get(entry.path) !== entry) return false;
  entry.other = !away && stat !== undefined && !(stat && (!entry.row || (entry.size === stat.size && entry.mtime === stat.mtimeMs)));
  if (entry.other && stat && !entry.todo) {
    want(F, entry, "look");
    void build();
  }
  return entry.other;
}
/** The next of them looked at: those of the question begun last first. */
function checkOn(F) {
  while (F.checks < CHECKS) {
    for (const each of F.checking) if (!each.left.length || givenUp(each)) F.checking.delete(each);
    const looking = [...F.checking].at(-1);
    if (!looking) return;
    F.checks += 1;
    looking.checks += 1;
    void check(F, looking.left.pop()).then((other) => {
      F.checks -= 1;
      looking.checks -= 1;
      if (other) looking.others += 1;
      if (!looking.left.length && !looking.checks) {
        calm = 0;
        for (const wait of [...looking.waits]) wait();
      }
      checkOn(F);
    });
  }
}
/** Those of `entries` not looked at since `looking` began to be; whether there are any. */
function checkFiles(F, looking, entries) {
  looking.left = entries.filter((entry) => entry.checked < looking.since).reverse();
  if (!looking.left.length) return false;
  looking.asked = Date.now();
  F.checking.delete(looking);
  F.checking.add(looking);
  calm = performance.now() + CALM;
  checkOn(F);
  return true;
}

async function answer(ask) {
  const F = folders.get(ask.key);
  if (!F || F.closed || ask.dropped) {
    say({ type: "found", n: ask.n, dropped: true, results: [], facts: {} });
    return;
  }
  latest = F;
  if (F.stuck && Date.now() - F.stuck.at > F.limits.again) {
    unstick(F);
    void build();
  }
  if (ask.wait !== 0 && F.working && !F.stuck && (ask.words === null || !ask.asker || pendingOf(F) <= SOON)) {
    // Waited for without holding the others: asked again once the read is done, or the time is up.
    const { wait } = ask;
    ask.wait = 0;
    aside(ask, F.waits, wait);
    return;
  }
  if (ask.words === null) {
    say({ type: "found", n: ask.n, results: [], facts: factsOf(F) });
    return;
  }
  const lower = ask.words.toLowerCase();
  let looking = ask.asker ? F.lookings.get(ask.asker) : null;
  if (looking?.words !== ask.words) {
    looking = {
      F, words: ask.words, asker: ask.asker, rows: [], at: 0, last: 0, counts: new Map(),
      since: null, left: [], checks: 0, others: 0, waits: new Set(), // (its documents' files: checkFiles)
      titled: (entry) => Boolean(entry) && (titleOf(entry).toLowerCase().includes(lower) || stemOf(entry.path).toLowerCase().includes(lower)),
    };
    if (ask.asker) {
      F.lookings.delete(ask.asker);
      F.lookings.set(ask.asker, looking);
      if (F.lookings.size > 4) F.lookings.delete(F.lookings.keys().next().value);
    }
  } else if (givenUp(looking)) looking.since = null;
  looking.asked = Date.now();
  const until = ask.asker ? performance.now() + F.limits.look : Infinity;
  let whole = false;
  try {
    whole = await look(looking, until, () => ask.dropped);
  } catch (error) {
    // Its database made again and read again: found by name meanwhile.
    trouble(F, error);
    whole = true;
    looking.counts.clear();
    void build();
  }
  // What was found: each document searched now whose title has the words, or whose lines do.
  const found = [];
  if (!F.closed && !ask.dropped) for (const entry of F.entries.values()) {
    if (entry.hidden || entry.turn === 0) continue;
    const count = (entry.chars && looking.counts.get(entry.row)) || 0;
    const titled = looking.titled(entry);
    if (titled || count) found.push({ entry, titled, count, row: entry.row });
    if (turnDue()) await turn();
  }
  if (F.closed || ask.dropped) {
    say({ type: "found", n: ask.n, dropped: true, results: [], facts: {} });
    return;
  }
  // The best `most` of them, as the workbench orders them (title first, then how often), in the folder's own order.
  const { most } = F.limits;
  const more = found.length > most;
  const best = more ? found.sort((a, b) => Number(b.titled) - Number(a.titled) || b.count - a.count || a.entry.at - b.entry.at).slice(0, most) : found;
  best.sort((a, b) => a.entry.at - b.entry.at);
  const goOn = () => tellFound(ask, F, looking, best, { ...(more ? { more: true } : {}), ...(whole ? {} : { looking: true }) });
  if (!whole) later.add(looking);
  if (!ask.unsure || F.stuck) return goOn();
  // (Since when: what a question before began goes on; none twice for one question.)
  looking.since ??= ask.since ?? performance.now();
  ask.since = looking.since;
  if (checkFiles(F, looking, best.map(({ entry }) => entry))) return aside(ask, looking.waits, F.limits.check, goOn);
  return goOn();
}
/** `ask` answered with `best`, those whose file is known not to be as it was read left out. */
async function tellFound(ask, F, looking, best, said) {
  if (F.closed || ask.dropped) {
    say({ type: "found", n: ask.n, dropped: true, results: [], facts: {} });
    return;
  }
  const unsure = ask.unsure && !F.stuck;
  let unlooked = 0;
  if (unsure) {
    for (const { entry } of best) if (entry.checked < ask.since) unlooked += 1;
    if (!unlooked) looking.since = null;
    if (looking.others) ask.changed = Math.max(ask.changed ?? 0, looking.others); // (said all the same once they are read again)
    looking.others = 0;
    // (Read again now where that is a moment's work: asked once more then.)
    if (ask.wait !== 0 && F.working && pendingOf(F) <= SOON && best.some(({ entry }) => entry.other)) return void asks.unshift(ask);
    if (!looking.asker) looking.asked = 0; // (nobody asks for it again)
  }
  const results = [];
  for (const { entry, titled, count, row } of best) {
    if (unsure && entry.other) continue;
    if (turnDue()) await turn();
    // (One read again since it was found: by the words it has now.)
    const anew = entry.row !== row;
    const now = (count || anew) && entry.chars && F.base ? F.base.find(entry.row, ask.words) : { count: 0, hits: [] };
    if (anew && (F.entries.get(entry.path) !== entry || (!now.count && !looking.titled(entry)))) continue;
    results.push([entry.id, entry.path, entry.format, titleOf(entry), anew ? looking.titled(entry) : titled, anew ? now.count : count, now.hits]);
  }
  say({ type: "found", n: ask.n, results, facts: { ...factsOf(F), ...said, ...(ask.changed ? { changed: ask.changed } : {}), ...(unlooked ? { unlooked } : {}) } });
}

// ---------- what is told ----------

const TOLD = {
  open(message) {
    const F = folderOf(message);
    folders.set(F.key, F);
    openBase(F);
  },
  docs(message, F) {
    takeList(F, message);
    if (message.last) void build();
    else return;
    if (!F.working) done(F);
  },
  touch(message, F) {
    touch(F, message);
    void build();
  },
  ask(message) {
    // An older question of the same panel is given up for it.
    for (const older of [answering, ...asks, ...waiting]) if (older?.asker && older.asker === message.asker && older.key === message.key && older.words !== message.words) {
      older.dropped = true;
      if (waiting.has(older)) older.now();
    }
    asks.push(message);
    void talk();
  },
  given({ n, value }) {
    needed.get(n)?.(value);
    needed.delete(n);
  },
  close({ n }, F) {
    if (F) {
      F.closed = true;
      folders.delete(F.key);
      for (const ask of [...waiting]) if (ask.key === F.key) ask.now();
      try {
        F.base?.close();
      } catch (error) {
        warn(F, `${F.file}: not closed: ${error.message}`);
      }
      F.base = null;
    }
    say({ type: "closed", n });
  },
  end() {
    for (const F of folders.values()) TOLD.close({ n: 0 }, F);
    process.exit(0);
  },
};
parentPort.on("message", (message) => {
  const F = folders.get(message.key);
  if (F || !["docs", "touch"].includes(message.type)) TOLD[message.type](message, F);
});
