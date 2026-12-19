import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../shared/files.mjs";
import { withLock } from "../shared/file-lock.mjs";

// The record of edits (编辑记录, since 2026-11-07; docs/workbench.md
// "The workspace's facts"): <data>/activity.json (sharedActivity below; a scratch folder's own, a command's), by day and
// document, the edits and the net change of words of each, a reader's commits and the Agent's writes counted
// apart, which the 编辑热力图 (gallery/heatmap) shows through workspace.query("activity"). An edit is a write
// that changed what a document's file holds (its text's hash: a write of the same text is none), counted on
// the day it was told on the server (the reader's clock: the server's local day), or, for a document written
// while no server ran, on the day of its file's time as the next start finds it (catchUp). What it last saw
// of each document (`seen`: the file's time, the hash of its text, its words, and who made its last change of
// text, `by`, which workspace.query("document") answers as `editedBy`) is how it tells; a document
// taken away keeps what was seen of it while the trash holds it, so that one restored is no edit. A year is
// kept, of 53 weeks (the days before KEEP_DAYS ago go as it is written); it is losable, as no one's content
// is in it: none there, or a file that reads as no record (set aside beside it first, activity.json.unread-<time>,
// the latest one kept), is a record that starts again that day (`since`), with nothing counted for what came
// before; but a file that is there and cannot be read now (EBUSY, EPERM, EACCES: an antivirus, another program
// holding it; 5a-R2) is never written over: the changes wait in memory for a write that reads it, and a record
// whose load could not read it is none to start from (read again at the next load, RETRY_MS on). Written under the file's cross-process lock (shared/file-lock.mjs withLock,
// <file>.lock), what this process changed since it last wrote added to what the file holds then (the 5a-I review's R2:
// two commands with no server, each a process of its own, each wrote its whole record over the other's). Node's built-ins,
// shared/files.mjs and that lock alone.

/**
 * How many days back the record keeps: 53 weeks, today and the 370 days before it, as many as the widest year
 * the 编辑热力图 draws (53 columns of a week, Monday first, the last today's: on a Sunday its first square is
 * 370 days back), so that a record older than that shows no square of its first week as one not recorded yet.
 */
export const KEEP_DAYS = 371;
/** The format's version, the file's `version`. */
export const ACTIVITY_VERSION = 1;
/** Who an edit is counted as: the reader's commit (the page's autosave, 撤回, a rename) or anyone else's write (the Agent's). */
export const WRITERS = ["reader", "agent"];
/** How long after a load that could not read the file it is read again (ms): at the next load from then on. */
export const RETRY_MS = 5000;
// The errors of a file there that cannot be read now (Windows: an antivirus or another program holding it), tried again a few
// times before a read gives up (40, 80, 120 ms apart).
const BUSY = new Set(["EBUSY", "EPERM", "EACCES"]);
const READ_TRIES = 4;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const two = (value) => String(value).padStart(2, "0");

/** The local day `time` (a Date or ms) falls on, YYYY-MM-DD. */
export function dayOf(time) {
  const date = new Date(time);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The day `count` days after (or before, negative) day `day` (YYYY-MM-DD), by the calendar. */
export function dayAfter(day, count) {
  const [year, month, date] = day.split("-").map(Number);
  return dayOf(new Date(year, month - 1, date + count, 12));
}

// The text of the record's file `file`, or null where there is none (ENOENT); the disk's error where it cannot be read now
// (BUSY: tried READ_TRIES times) or at all.
async function readText(file) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fs.readFile(file, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return null;
      if (attempt >= READ_TRIES || !BUSY.has(error.code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 40 * attempt));
    }
  }
}

// The record's file `file` that reads as no record (not JSON, not one of this version) set aside beside it, never written
// over (as the FileRegistry sets a shard aside, src/server/file-registry.mjs): <file>.unread-<time>, the one set aside before
// taken away (the latest kept). Under the file's lock; throws where it cannot be moved (nothing is written then).
async function setAside(file) {
  const aside = `${file}.unread-${Date.now()}`;
  await fs.rename(file, aside);
  const prefix = `${path.basename(file)}.unread-`;
  for (const name of await fs.readdir(path.dirname(file)).catch(() => [])) {
    if (name.startsWith(prefix) && name !== path.basename(aside)) await fs.rm(path.join(path.dirname(file), name), { force: true }).catch(() => {});
  }
  return aside;
}

// A record that reads: its version, a day it started, and its two tables; anything else is none.
function readRecord(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const table = (item) => item !== null && typeof item === "object" && !Array.isArray(item);
  if (!table(value) || value.version !== ACTIVITY_VERSION || !DAY.test(value.since ?? "") || !table(value.days) || !table(value.seen)) return null;
  const days = {};
  for (const [day, documents] of Object.entries(value.days)) {
    if (!DAY.test(day) || !table(documents)) continue;
    for (const [slug, counts] of Object.entries(documents)) {
      for (const by of WRITERS) {
        const pair = counts?.[by];
        if (Array.isArray(pair) && pair.length === 2 && pair.every(Number.isInteger) && pair[0] > 0) ((days[day] ??= {})[slug] ??= {})[by] = [pair[0], pair[1]];
      }
    }
  }
  const seen = {};
  for (const [slug, known] of Object.entries(value.seen)) {
    if (table(known) && Number.isFinite(known.mtime) && typeof known.hash === "string" && Number.isInteger(known.words)) seen[slug] = { mtime: known.mtime, hash: known.hash, words: known.words, ...(WRITERS.includes(known.by) ? { by: known.by } : {}) };
  }
  return { version: ACTIVITY_VERSION, since: value.since, days, seen };
}

/**
 * The record kept in `file` (.gallery/state/activity.json). `now`: the clock (a function giving a Date);
 * `wait`: how long after a change it is written (ms), so that a burst of edits is one write; `retry`: how long after a
 * load that could not read the file it is read again (RETRY_MS).
 *   load()                               the file read (once; a record that starts today where there is none or it reads
 *                                        as no record; where it is there and cannot be read now, a record of this
 *                                        process's changes alone, `unread`, read again at a load `retry` ms on, the
 *                                        file's record then with those changes: nothing taken from it as none)
 *   record(slug, { hash, words, mtime, by })  what the server took of a document's file now: an edit counted
 *                                        today when its text is another than was seen, by "reader" or
 *                                        "agent", its words the change from those seen (all of them for one
 *                                        never seen); true when one was counted
 *   know(slug, { hash, words, mtime })   what a document holds now taken as seen, nothing counted, where its text
 *                                        is another than was seen or nothing was (a folder's document as its page is
 *                                        first served: the record of the folders' documents has no catchUp, so what was
 *                                        written of it while no server ran, or while it was never opened, is no edit
 *                                        of anyone's, and its first edit counts the words it changed, not all of them);
 *                                        no writer known of a text taken so; true when taken
 *   seen(slug)                           what was last seen of it ({ mtime, hash, words, by? }), or null
 *   writer(slug)                         who made its last change of text as seen: "reader", "agent", or
 *                                        null (none seen since the record started, or one it did not count)
 *   catchUp(documents, factsOf, { kept }) (none while the file cannot be read: nothing seen, nothing counted, the next
 *                                        start's to do) at a start: each document [{ slug, mtime }] whose file's time is
 *                                        not the one seen, its facts read (factsOf(slug): { hash, words,
 *                                        edited }), counted on its file's day as the Agent's where its text
 *                                        changed (one never seen too), but on a record that starts now,
 *                                        where nothing is counted and all is seen; `kept`: the slugs whose
 *                                        seen stays though no document has it (the trash's). Resolves to the
 *                                        number counted
 *   days(count, { only })                the last `count` days to today, from the day the record started at
 *                                        the earliest: [{ date, edits, words, reader: { edits, words },
 *                                        agent: { edits, words } }], a day of none 0 each; `only` (a Set of
 *                                        slugs): those documents' edits alone (a folder's export: its own)
 *   since                                the day the record started
 *   file                                 its file (resolved): two records of one file are one record's two readings
 *   flush(), close()                     written now (when anything changed); close stops the timer too. Under the file's
 *                                        lock, the file read again: the counts this process added since it last wrote
 *                                        added to its days, what it saw of a document since over what the file holds of
 *                                        it (where another process wrote that document's since this one last read or
 *                                        wrote the file, the later file time's of the two; a writer known kept), what
 *                                        catchUp took away taken away; the record this process reads after it the
 *                                        file's so written (what another process wrote with it). None there is written
 *                                        as this process has it, one that reads as no record too once it is set aside
 *                                        (setAside); one that cannot be read now, or cannot be written, is not written
 *                                        and keeps those changes for the next write (close: lost, the file kept as it
 *                                        is). What changed is taken for a write once the file
 *                                        is read, in the same turn as the record written is made: a change made while
 *                                        the write waited is in it, one made while it is written the next write's
 */
export function createActivity({ file, now = () => new Date(), wait = 1000, retry = RETRY_MS }) {
  let state = null;
  let loading = null;
  let again = 0; // when a load that could not read the file reads it again (Date.now())
  let dirty = false;
  let timer = null;
  let writing = Promise.resolve();
  // What this process changed since it last wrote: the counts it added (day -> slug -> by -> [edits, words]) and what it
  // saw of a document or took away (slug -> seen, or null).
  let added = {};
  let saw = new Map();
  // What the file held of each document's seen as this process last read or wrote it: another process's write of one since
  // tells by its differing.
  let synced = {};
  const today = () => dayOf(now());

  const empty = (more) => ({ version: ACTIVITY_VERSION, since: today(), days: {}, seen: {}, ...more });
  function load() {
    if (loading && !(state?.unread && Date.now() >= again)) return loading.then(() => state);
    const first = state === null;
    again = Infinity; // one read at a time
    loading = readText(file).then((text) => {
      const read = text === null ? null : readRecord(text);
      if (read) {
        // Read again after it could not be: the file's record, with what this process changed meanwhile (not written yet).
        state = first ? read : applied(structuredClone(read), added, saw);
        synced = structuredClone(read.seen);
      } else if (first) {
        // None there, or one that reads as no record (set aside before it is written: flush): a record that starts today.
        state = empty({ fresh: true });
        dirty = true;
      } else delete state.unread; // gone since, or reading as no record: what this process has is the record from now
    }, () => {
      // There and not to be read now: a record of this process's changes alone, never the file's (nothing written over it).
      again = Date.now() + retry;
      if (first) state = empty({ unread: true });
    }).then(() => state);
    return loading;
  }

  function later() {
    dirty = true;
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, wait);
    timer.unref?.();
  }

  // The days before the year kept go; what is written is the record as it reads.
  function written(record) {
    const first = dayAfter(today(), -(KEEP_DAYS - 1));
    for (const day of Object.keys(record.days)) if (day < first) delete record.days[day];
    const { version, since, days, seen } = record;
    return `${JSON.stringify({ version, since: since < first ? first : since, days, seen })}\n`;
  }

  // Counts `counts` (day -> slug -> by -> [edits, words], as `added`) added to `days`; the earliest day of them, or null.
  function addCounts(days, counts) {
    let earliest = null;
    for (const [day, documents] of Object.entries(counts)) {
      if (earliest === null || day < earliest) earliest = day;
      for (const [slug, writers] of Object.entries(documents)) {
        for (const [by, [edits, words]] of Object.entries(writers)) {
          const pair = (((days[day] ??= {})[slug] ??= {})[by] ??= [0, 0]);
          pair[0] += edits;
          pair[1] += words;
        }
      }
    }
    return earliest;
  }

  // `record` with the changes `counts` and `seen` (as `added` and `saw`) made in it: a document's seen this process's, but
  // where `base` (the file's as this process last read or wrote it) is given and another process wrote that document's since,
  // the later file time's of the two (a file's time can go back, a copy kept with its time: this process's own later sight of
  // one is never so put aside); who wrote a text both saw kept where this one knows none; one taken away taken away.
  const same = (one, other) => one?.mtime === other?.mtime && one?.hash === other?.hash && one?.words === other?.words && one?.by === other?.by;
  function applied(record, counts, seen, base = null) {
    const earliest = addCounts(record.days, counts);
    if (earliest !== null && earliest < record.since) record.since = earliest;
    for (const [slug, known] of seen) {
      const there = record.seen[slug];
      if (known === null) delete record.seen[slug];
      else if (!there || !base || same(there, base[slug]) || known.mtime >= there.mtime) record.seen[slug] = !known.by && there?.by && there.hash === known.hash ? { ...known, by: there.by } : known;
    }
    return record;
  }

  function flush() {
    if (!state || !dirty) return writing;
    dirty = false;
    clearTimeout(timer);
    timer = null;
    let counts = {};
    let seen = new Map();
    writing = writing.then(async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await withLock(file, async () => {
        // The file as it is now: one there that cannot be read now throws (nothing written, the changes kept: 5a-R2, a file
        // an antivirus held was written over as this process had it, the others' edits and every day before lost); one that
        // reads as no record set aside first, never written over.
        const text = await readText(file);
        const there = text === null ? null : readRecord(text);
        if (text !== null && !there) await setAside(file);
        // What changed here taken now, in the turn the record written is made of it: taken as flush() was called, a change
        // made while the file was read was in a record written whole (none that reads) and counted again by the next write.
        [counts, seen] = [added, saw];
        added = {};
        saw = new Map();
        const record = there ? applied(there, counts, seen, synced) : state; // none that reads: this process's, whole
        const kept = written(record);
        const wrote = structuredClone(record.seen);
        await writeAtomic(file, kept);
        synced = wrote;
        if (!there) return void delete state.unread; // what this process has is the record now
        // What another process wrote is this one's to read too: the file's record, with what changed here meanwhile.
        const fresh = state.fresh;
        state = applied(structuredClone(record), added, saw);
        if (fresh) state.fresh = true;
      });
    }).catch(() => {
      // Not written (a file there that cannot be read now, a folder that cannot be written, its lock held past the wait): the
      // changes kept for the next write, the record in memory lasting as long as the process.
      addCounts(counts, added);
      added = counts;
      for (const [slug, known] of seen) if (!saw.has(slug)) saw.set(slug, known);
      dirty = true;
    });
    return writing;
  }

  // An edit of `slug` on `day`, by `by`, of `words` words.
  function count(slug, day, by, words) {
    const writer = WRITERS.includes(by) ? by : "agent";
    for (const days of [state.days, added]) addCounts(days, { [day]: { [slug]: { [writer]: [1, words] } } });
  }
  // What is seen of `slug` now (null: taken away).
  function see(slug, known) {
    if (known === null) delete state.seen[slug];
    else state.seen[slug] = known;
    saw.set(slug, known);
  }

  return {
    file: path.resolve(file),
    load,
    get since() {
      return state?.since ?? today();
    },
    record(slug, { hash, words, mtime, by }) {
      if (!state) return false;
      const known = state.seen[slug];
      const writer = WRITERS.includes(by) ? by : "agent";
      see(slug, { mtime, hash, words, ...(known?.hash === hash ? (known.by ? { by: known.by } : {}) : { by: writer }) });
      if (known?.hash === hash) {
        if (known.mtime !== mtime) later();
        return false;
      }
      count(slug, today(), writer, words - (known?.words ?? 0));
      later();
      return true;
    },
    async catchUp(documents, factsOf, { kept = [] } = {}) {
      await load();
      // The file there and not read: nothing it saw is known, so nothing is taken as seen or counted (every document would be
      // counted whole, and what is seen written over the file's); the next start catches up.
      if (state.unread) return 0;
      const fresh = state.fresh === true;
      delete state.fresh;
      let counted = 0;
      for (const { slug, mtime } of documents) {
        const known = state.seen[slug];
        if (known && known.mtime === mtime) continue;
        const facts = await factsOf(slug).catch(() => null);
        if (!facts) continue;
        // Who changed it while none ran is the Agent's (anyone's but the reader's, as counted); a record that starts now knows none.
        const by = known?.hash === facts.hash ? known.by : fresh ? undefined : "agent";
        see(slug, { mtime: facts.edited, hash: facts.hash, words: facts.words, ...(by ? { by } : {}) });
        dirty = true;
        if (fresh || known?.hash === facts.hash) continue;
        const day = dayOf(facts.edited);
        count(slug, day < state.since ? state.since : day, "agent", facts.words - (known?.words ?? 0));
        counted += 1;
      }
      const keep = new Set([...documents.map(({ slug }) => slug), ...kept]);
      for (const slug of Object.keys(state.seen)) {
        if (keep.has(slug)) continue;
        see(slug, null);
        dirty = true;
      }
      if (dirty) later();
      return counted;
    },
    know(slug, { hash, words, mtime }) {
      if (!state || state.seen[slug]?.hash === hash) return false;
      see(slug, { mtime, hash, words });
      later();
      return true;
    },
    seen(slug) {
      return state?.seen[slug] ?? null;
    },
    writer(slug) {
      return state?.seen[slug]?.by ?? null;
    },
    days(count = 365, { only = null } = {}) {
      const end = today();
      const since = state?.since ?? end;
      let first = dayAfter(end, -(Math.max(1, Math.min(KEEP_DAYS, count)) - 1));
      if (first < since) first = since;
      const list = [];
      for (let day = first; day <= end; day = dayAfter(day, 1)) {
        const entry = { date: day, edits: 0, words: 0, reader: { edits: 0, words: 0 }, agent: { edits: 0, words: 0 } };
        for (const [slug, counts] of Object.entries(state?.days[day] ?? {})) {
          if (only && !only.has(slug)) continue;
          for (const by of WRITERS) {
            const [edits, words] = counts[by] ?? [0, 0];
            entry[by].edits += edits;
            entry[by].words += words;
            entry.edits += edits;
            entry.words += words;
          }
        }
        list.push(entry);
      }
      return list;
    },
    flush,
    async close() {
      clearTimeout(timer);
      timer = null;
      await flush();
    },
  };
}

// The record of the registered folders' documents' edits (5a-D: the unified folders' 编辑热力图), one a data folder in a
// process: <data>/activity.json, by file id. Every folder's runtime records into it (a commit of the reader's, a write of
// someone else's of a document opened before: src/server/folder-runtime.mjs) and every index across the folders answers
// "activity" and a folder's document's editedBy from it (./index.mjs `folders`). No catchUp: a folder's documents are not
// all read as a server starts (a synced drive would download them); what was written of one while no server ran, or while
// it was not opened since the server started, is not counted: what a document holds as its page is first served after a
// start is taken as seen, nothing counted (know).
const sharedRecords = new Map(); // file -> record

/** The record of the folders' documents' edits of data folder `data` (`file` its activity.json), one a process. */
export function sharedActivity({ data, file = path.join(data, "activity.json") }) {
  const key = path.resolve(file);
  let record = sharedRecords.get(key);
  if (!record) sharedRecords.set(key, (record = createActivity({ file: key })));
  return record;
}

/** Lists of days (records' days(count), each to today) as one: each day's counts summed, from the earliest day any starts at. */
export function mergedDays(lists) {
  const byDay = new Map();
  for (const list of lists) {
    for (const entry of list) {
      const into = byDay.get(entry.date) ?? { date: entry.date, edits: 0, words: 0, reader: { edits: 0, words: 0 }, agent: { edits: 0, words: 0 } };
      into.edits += entry.edits;
      into.words += entry.words;
      for (const by of WRITERS) {
        into[by].edits += entry[by].edits;
        into[by].words += entry[by].words;
      }
      byDay.set(entry.date, into);
    }
  }
  return [...byDay.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
