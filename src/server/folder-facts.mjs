import fs from "node:fs";
import fsp from "node:fs/promises";
import { FACT_KINDS } from "../shared/workspace-query.mjs";
import { FOLDER_READ_LIMIT } from "../shared/folders.mjs";
import { breather, firstOf, inTurns } from "../shared/in-slices.mjs";
import { factKinds, latestFirst, textFacts } from "../workbench/index.mjs";

// The facts of a local folder's documents as the cards read them (docs/workbench.md "The workspace's facts"; the library asks each open
// folder's: ./document-library.mjs), made by the folder's runtime with its `deps` (./folder-runtime.mjs, "folderFacts"):
//   of(docId)       one document's: { slug: its file id, folder: the folder's project id, title, icon, created, edited, words, hash, todos },
//                   or null (none there, none of a card's formats, past FOLDER_READ_LIMIT, only in the cloud). `listed`: true, null too for one
//                   opened by its path where the folder's read does not reach (no list of the folder's has it)
//   all()           every document's the folder lists
//   recent(limit)   the first `limit` of them by when their files were written, no other document's text read for it
//   note(docIds)    these changed (written, made, gone, moved): told every page that reads the cards, once for a burst
//   changed()       after a change of the tree: the documents gone and come since the cards read the folder
//
// When it answers. A folder's first read goes on for seconds at each start (100,000 folders: ten), and the home page asks at once: a folder a
// run before this read is answered by the records the registry has of it (each file looked at all the same: one gone since is in no
// answer), and every kind told as the read ends, which finds what came meanwhile. One just added is read first. Where the words of many are to
// be read (NOTED_MOST), they wait for the read of the folder, which the sidebar waits for.
//
// What is asked of the disk. Each ask looks at each document's file once (`looks`: its size and time, LOOKS_AT_ONCE at a time; asks made
// while a look runs share it), so that an answer goes by the disk as it is: a file written a moment ago, or while Gallery was closed, or in
// a folder whose changes the system does not tell, is in its place. The registry's evidence (what a file was when it was last taken in) is
// not gone by: it may be behind in all three. A file's words are read only where its size or time is not the one they were read at.
//
// What is kept of a document (`kept`) is what its text alone says: its words, its to-dos, the hash its to-dos' refs carry, and a Gallery
// document's title and icon, which are in its header. What may change with no change of the file is asked each time: a Markdown document's
// name (its path) and icon (its meta.json), and when Gallery first knew it. One whose file is held half written is not kept.
//
// Kept across starts too, in cache/facts/<folder id>.jsonl: a first line { v, app, view } (FACTS_VERSION, Gallery's version, what else the
// words are read by: the folder's dialect), a line for each document, and { end: how many }. Read by the first ask of every document's; one
// that does not read, or whose first line is not this Gallery's, is as none (each document read again), and never an error to who asked.
// A line is gone by while its file has that size, those times (its ctime too: one overwritten with its time put back while Gallery was closed)
// and that inode, but for a Markdown document opened before that has to-dos: which id each of its blocks goes by is in its state, not in its
// file, and it is read once each start. Written once there is something worth it (SAVE_DOCS
// documents, or SAVE_BYTES of text: a document typed in alone never writes a large folder's again), as an ask of every document's has read
// them and SAVE_AFTER while one goes on, and as the runtime closes: what a server ended meanwhile did not write is read again.

// Raise it when a change of the code makes another count of the same text: textFacts (../workbench/index.mjs), countWords
// (../shared/words.mjs), todosOf and fileVersion (../shared/todos.mjs), headerFacts (./folder-runtime.mjs headerOf), or the page the words are
// read from (a Markdown file's view, a Gallery document's: src/formats/, ../editor/formats.mjs). tests/unit/folder-facts.mjs counts a page
// of each and fails until it is; a released Gallery's version is in the file besides, for what that page does not show.
export const FACTS_VERSION = 3; // (2: a highlight block's icon is not taken for the document's; 3: Markdown's spellings of other tools are read, so a `==word==` counts without its signs)

const LOOKS_AT_ONCE = 16;
const READS_AT_ONCE = 8;
const NOTE_AFTER = 100;
/** More documents than this written at once (a checkout): none read for the telling, every kind told. */
export const NOTED_MOST = 64;
/** While documents are being read, what was read is written this often (ms), once there is this much of it. */
const SAVE_AFTER = 30_000;
const SAVE_DOCS = 32;
const SAVE_BYTES = 1_000_000;

const statOf = (file) => new Promise((resolve) => fs.stat(file, (error, stat) => resolve(error ? null : stat)));
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

// ---------- a document's line ----------
const lineOf = (slug, { size, mtimeMs, ctimeMs, ino, hash, words, todos, head }) => `${JSON.stringify([slug, size, mtimeMs, ctimeMs, ino, hash, words, todos.map((todo) => [todo.text, todo.done ? 1 : 0, todo.block, todo.path, todo.nth]), ...(head ? [head.title, head.icon] : [])])}\n`;
const text = (value) => typeof value === "string";
const count = (value) => Number.isInteger(value) && value >= 0;
/** A line read: [slug, what is kept of it], or a throw for one that is none. */
function lineRead(line) {
  const [slug, size, mtimeMs, ctimeMs, ino, hash, words, todos, ...head] = JSON.parse(line);
  if (!text(slug) || !count(size) || !Number.isFinite(mtimeMs) || !text(hash) || !count(words) || (head.length && !(head.length === 2 && text(head[0]) && (head[1] === null || text(head[1]))))) throw new Error("no line of a document's");
  return [slug, {
    size, mtimeMs, ctimeMs, ino, hash, words, before: true,
    todos: todos.map(([words, done, block, path, nth]) => {
      if (!text(words) || !(block === null || text(block)) || !path.every(text) || !count(nth)) throw new Error("no to-do");
      return { text: words, done: done === 1, block, path, nth };
    }),
    head: head.length ? { title: head[0], icon: head[1] } : null,
  }];
}

/**
 * `deps`: the folder runtime's: { project (the folder's project id), root, known (its records there to be read: a promise of whether a run
 *   before this left any), ready (the folder read whole), closed(), logger,
 *   ids() (the file ids of its records), placeOf(docId, { listed }) (a card's document: { file, format, unsure: an .html its first 8 KB alone
 *   say is Gallery's }, or null), sure(docId) (that one looked at whole: whether it is), read(docId) (its text as a reader that is no page
 *   reads it: { source, text, held }, or null), headOf(docId) (a Gallery document's { title, icon }), nameOf(docId), iconOf(docId) (a Markdown
 *   document's), createdOf(docId) (ms, or NaN), opened() (a Set of the ids anything is kept of beside their files, or null: any may),
 *   marks() and since(marks) (what the folder's documents are now; the ids changed since, or null: any may have),
 *   cache: { file(), write(file, bytes), app (Gallery's version), view() (what besides a file's text its words are read by, a string) },
 *   tell(kinds) }.
 */
export function createFolderFacts(deps) {
  const kept = new Map(); // doc id -> { size, mtimeMs, ctimeMs, ino, hash, words, todos, head, before (read by the run before this one, not looked at yet) }
  // Doc id -> the facts the pages were last told of: what note() read the time before, or the first read of it, which a read since (a
  // card's query) leaves as it was (src/workbench/index.mjs's `told`). A number where they have not its facts: its file's time (an answer
  // went by it, its text not read for it), 0 for one some answer was given without (it came after, or gave nothing then). note() weighs a
  // write against these, never against `kept`: a card's query between the write and note() (the statistics card reading again on
  // `activity`, told of an earlier write) read the new facts already, and the cards that read before it were told nothing (0.5.2's gate,
  // workspaceTodosLive: a to-do checked in another tab stayed in 我的待办's open list). Nor against what the run before this one kept: no
  // page of now was told of that.
  const told = new Map();
  let looked = false; // an answer went by every document's file since `told` was begun: one not in it was none of them
  // Whether a card read the facts of the folder's documents yet: until then a change of them is told no one.
  let asked = false;
  let markedAt = null; // deps.marks() as changed() last took them
  let whole = false; // the folder read whole (or its read ended otherwise)
  let early = false; // asked before it was
  void deps.ready.catch(() => {}).then(() => {
    whole = true;
    if (!early || deps.closed()) return;
    anything = true;
    note([]);
  });
  const begin = async () => {
    if (!whole) {
      if (await deps.known) early = !whole;
      else await deps.ready;
    }
    if (asked) return;
    asked = true;
    markedAt = deps.marks();
  };

  // ---------- the looks ----------
  // Document `slug`'s file now: { slug, format, unsure, size, mtimeMs, ctimeMs, ino, born, edited }, or null for none of the cards'. A file
  // not here (a cloud drive's placeholder: reading it would download it) and one past FOLDER_READ_LIMIT are none of them, whatever their
  // format: a Gallery document that large is read-only, and its read would hold up the server.
  async function look(slug, place) {
    const stat = place && await statOf(place.file);
    if (!stat?.isFile() || stat.size > FOLDER_READ_LIMIT || (stat.size > 1024 && stat.blocks === 0)) return null;
    return { slug, format: place.format, unsure: place.unsure, size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, ino: stat.ino, born: stat.birthtimeMs, edited: Math.round(stat.mtimeMs) };
  }
  // An answer is given without document `slug`, which gives no facts now.
  const without = (slug) => {
    if (told.has(slug)) told.set(slug, 0);
  };
  let looking = null; // the look on its way, which the asks made meanwhile share until a change is told
  const looks = () => {
    if (looking) return looking;
    const pass = (async () => {
      if (!(await statOf(deps.root))?.isDirectory()) { // its drive is away: none of its files asked for
        for (const slug of told.keys()) without(slug);
        return [];
      }
      const places = [];
      const breath = breather();
      const first = !looked;
      looked = true;
      for (const slug of deps.ids()) {
        const place = deps.placeOf(slug, { listed: true });
        if (place) places.push([slug, place]);
        if (breath.due()) await breath.taken();
      }
      return (await inTurns(places, async ([slug, place]) => {
        const seen = await look(slug, place);
        if (!seen) without(slug);
        else if (!told.has(slug)) told.set(slug, first ? seen.edited : 0);
        return seen;
      }, { atOnce: LOOKS_AT_ONCE, stopped: deps.closed })).filter(Boolean);
    })().finally(() => {
      if (looking === pass) looking = null;
    });
    looking = pass;
    return pass;
  };

  // ---------- the facts ----------
  // What is kept of the document `seen` (a look), while it is of its file as it is; else null. `opened`: deps.opened()'s.
  function keptOf(seen, opened) {
    const entry = kept.get(seen.slug);
    if (!entry || entry.size !== seen.size || entry.mtimeMs !== seen.mtimeMs || Boolean(entry.head) !== (seen.format === "gallery-html")) return null;
    if (!entry.before) return entry;
    if (entry.ino !== seen.ino || entry.ctimeMs !== seen.ctimeMs) return null;
    if (!entry.head && (!opened || opened.has(seen.slug)) && entry.todos.some((todo) => todo.block)) return null;
    entry.before = false;
    return entry;
  }
  const reads = new Map(); // doc id -> { mtimeMs, ctimeMs, size, done }: the reads on their way, which two asks of one document share
  async function read(seen, opened) {
    // An .html its first 8 KB show as a Gallery document, not opened yet: said for sure first (as its opening does), so that its engine reads it.
    if (seen.unsure && !(await deps.sure(seen.slug))) return null;
    const known = keptOf(seen, opened);
    if (known) return known;
    const going = reads.get(seen.slug);
    if (going && ["size", "mtimeMs", "ctimeMs"].every((key) => going[key] === seen[key])) return going.done;
    const done = readNow(seen).finally(() => {
      if (reads.get(seen.slug)?.done === done) reads.delete(seen.slug);
    });
    reads.set(seen.slug, { size: seen.size, mtimeMs: seen.mtimeMs, ctimeMs: seen.ctimeMs, done });
    return done;
  }
  async function readNow(seen) {
    const report = await deps.read(seen.slug).catch(() => null);
    if (typeof report?.source !== "string") return null;
    const head = seen.format === "gallery-html" ? await deps.headOf(seen.slug) : null;
    const entry = { size: seen.size, mtimeMs: seen.mtimeMs, ctimeMs: seen.ctimeMs, ino: seen.ino, ...textFacts(report.source, report.text ?? report.source), head: seen.format === "gallery-html" ? { title: head?.title || "", icon: head?.icon ?? null } : null, before: false };
    if (!report.held) {
      kept.set(seen.slug, entry);
      toSave(seen.slug, seen.size);
    }
    return entry;
  }
  // The facts as an answer has them.
  function made(seen, entry, icon) {
    const created = deps.createdOf(seen.slug);
    const facts = {
      slug: seen.slug, folder: deps.project, title: entry.head?.title || deps.nameOf(seen.slug) || seen.slug, icon: entry.head ? entry.head.icon : icon,
      created: Number.isFinite(created) ? created : Math.round(seen.born || seen.mtimeMs), edited: seen.edited, hash: entry.hash, words: entry.words, todos: entry.todos,
    };
    const before = told.get(seen.slug) ?? (looked ? 0 : facts.edited);
    if (typeof before === "number") told.set(seen.slug, before === facts.edited ? facts : before);
    return facts;
  }
  const mayHaveIcon = (seen, opened) => seen.format !== "gallery-html" && (!opened || opened.has(seen.slug));
  async function factsOf(seen, opened) {
    const entry = await read(seen, opened);
    if (!entry) without(seen.slug);
    return entry && made(seen, entry, mayHaveIcon(seen, opened) ? await deps.iconOf(seen.slug) : null);
  }

  async function of(docId, { listed = false } = {}) {
    await begin();
    const seen = await look(docId, deps.placeOf(docId, { listed }));
    if (!seen) without(docId);
    return seen && factsOf(seen, null);
  }
  async function all() {
    await begin();
    await load();
    const [seen, opened] = await Promise.all([looks(), deps.opened()]);
    const facts = [];
    const left = [];
    const breath = breather();
    for (const each of seen) {
      const entry = each.unsure || mayHaveIcon(each, opened) ? null : keptOf(each, opened);
      if (entry) facts.push(made(each, entry, null));
      else left.push(each);
      if (breath.due()) await breath.taken();
    }
    if (!whole && left.length > NOTED_MOST) {
      await deps.ready.catch(() => {});
      return all();
    }
    // The others' texts read, the server given its turn after each (3e's review: a folder of thousands read at once held it up for over a second).
    for (const each of await inTurns(left, (each) => factsOf(each, opened).finally(nextTurn), { atOnce: READS_AT_ONCE, stopped: deps.closed })) if (each) facts.push(each);
    if (worthIt() && !deps.closed()) void save();
    return facts;
  }
  async function recent(limit) {
    await begin();
    const [seen, opened] = await Promise.all([looks(), deps.opened()]);
    // One whose text cannot be read is none of them: the next one's is read in its place.
    for (let most = limit; ; most *= 2) {
      const first = await firstOf(seen, most, latestFirst);
      const facts = (await inTurns(first, (each) => factsOf(each, opened), { atOnce: READS_AT_ONCE, stopped: deps.closed })).filter(Boolean);
      if (facts.length >= limit || first.length < most || deps.closed()) return facts.slice(0, limit);
    }
  }

  // ---------- what changed, told ----------
  const toNote = new Set();
  let anything = false; // any document may have changed (more than the folder's notes go back)
  let noting = null;
  const EVERY_KIND = FACT_KINDS.filter((kind) => kind !== "activity");
  // Nothing of it read by a card yet: no card to tell, nothing read for one (3e's review: the facts made only once a card asks for them).
  const note = (docIds) => {
    if (!asked) return;
    for (const docId of docIds) toNote.add(docId);
    if (noting || !(toNote.size || anything)) return;
    noting = new Promise((resolve) => setTimeout(resolve, NOTE_AFTER)).then(noteNow).catch(() => {}).finally(() => {
      noting = null;
      if (toNote.size || anything) note([]);
    });
  };
  async function noteNow() {
    const ids = [...toNote];
    toNote.clear();
    const kinds = new Set();
    const tell = (these) => {
      for (const kind of these) kinds.add(kind);
    };
    const left = []; // those whose words have to be read to say what changed
    // Most news of a folder read for the first time is none: Windows says a file changed as its time of access is written down, once it is
    // read after an hour. Each file looked at, and one that is as it was read (its ctime too, which any other change moves) not read again.
    const seenNow = await inTurns(ids, (docId) => look(docId, deps.placeOf(docId, { listed: false })), { atOnce: LOOKS_AT_ONCE, stopped: deps.closed });
    const opened = ids.length > NOTED_MOST ? await deps.opened() : null;
    const breath = breather();
    for (const [at, docId] of ids.entries()) {
      const seen = seenNow[at];
      const before = told.get(docId);
      if (!seen) {
        kept.delete(docId);
        if (told.delete(docId)) tell(EVERY_KIND);
      } else if (before !== seen.edited) { // (else its time is all an answer went by, and it is the same)
        const entry = seen.unsure ? null : keptOf(seen);
        if (entry?.ctimeMs !== seen.ctimeMs) {
          kept.delete(docId);
          left.push(seen);
        } else noted(docId, before, made(seen, entry, mayHaveIcon(seen, opened) ? await deps.iconOf(docId) : null), tell);
      }
      if (breath.due()) await breath.taken();
    }
    if (anything || left.length > NOTED_MOST) {
      anything = false;
      told.clear(); // (the pages ask again: what they are answered then is what they have)
      looked = false;
      tell(EVERY_KIND);
    } else for (const seen of left) noted(seen.slug, told.get(seen.slug), deps.closed() ? null : await factsOf(seen, opened).catch(() => null), tell);
    if (!kinds.size || deps.closed()) return;
    looking = null; // (a look begun before the change answers no ask the telling brings)
    deps.tell([...kinds]);
  }
  // Document `docId`'s facts are `after` now (null: none), `before` what the pages were told of them (told's): what changed handed to `tell`.
  function noted(docId, before, after, tell) {
    if (after) told.set(docId, after);
    else told.delete(docId);
    tell(typeof before === "number" ? EVERY_KIND : factKinds(before ?? null, after));
  }
  // After a change of the tree: the documents the cards know that are gone, and those they do not know that came ([] until a card read them).
  const changed = () => {
    if (!asked) return [];
    const now = deps.marks();
    const since = deps.since(markedAt);
    markedAt = now;
    if (since) return [...since].filter((docId) => told.has(docId) !== Boolean(deps.placeOf(docId, { listed: true })));
    anything = true;
    return [];
  };

  // ---------- kept across starts ----------
  let loading = null;
  const unsaved = new Map(); // doc id -> its file's size, of those read since the file was written
  let unsavedBytes = 0;
  let saveTimer = null;
  let saving = null;
  const headLine = () => JSON.stringify({ v: FACTS_VERSION, app: deps.cache.app, view: deps.cache.view() });
  function load() {
    return (loading ??= (async () => {
      const bytes = await fsp.readFile(deps.cache.file()).catch(() => null);
      if (!bytes) return;
      try {
        const found = [];
        const breath = breather();
        let ended = null;
        for (let from = 0, first = true; from < bytes.length; first = false) {
          const to = bytes.indexOf(10, from);
          const line = bytes.toString("utf8", from, to < 0 ? bytes.length : to);
          from = to < 0 ? bytes.length : to + 1;
          if (first) {
            if (line !== headLine()) return; // another Gallery's, or read by other rules
          } else if (from === bytes.length) ended = JSON.parse(line)?.end;
          else found.push(lineRead(line));
          if (breath.due()) await breath.taken();
        }
        if (ended !== found.length) throw new Error("not whole");
        for (const [slug, entry] of found) {
          if (!kept.has(slug)) kept.set(slug, entry);
          if (breath.due()) await breath.taken();
        }
      } catch (error) {
        deps.logger?.info?.(`[gallery] ${deps.root}: what was kept of its documents' words does not read, each read again: ${error.message}`);
      }
    })());
  }
  const worthIt = () => unsaved.size >= SAVE_DOCS || unsavedBytes >= SAVE_BYTES;
  function toSave(slug, size) {
    unsavedBytes += size - (unsaved.get(slug) ?? 0);
    unsaved.set(slug, size);
    if (saveTimer || deps.closed() || !worthIt()) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      if (worthIt() && !deps.closed()) void save();
    }, SAVE_AFTER);
    saveTimer.unref?.();
  }
  // Written whole, one write at a time, put together in slices. Only where every document was asked for in this run: a command that read one
  // document's words writes nothing.
  function save() {
    if (saving || !loading || !unsaved.size) return saving ?? Promise.resolve();
    saving = (async () => {
      await loading;
      unsaved.clear();
      unsavedBytes = 0;
      const parts = [Buffer.from(`${headLine()}\n`)];
      const breath = breather();
      let lines = "";
      let documents = 0;
      for (const [slug, entry] of kept) {
        if (deps.placeOf(slug, { listed: false })) {
          lines += lineOf(slug, entry);
          documents += 1;
        } else kept.delete(slug);
        if (!breath.due()) continue;
        parts.push(Buffer.from(lines));
        lines = "";
        await breath.taken();
      }
      parts.push(Buffer.from(`${lines}${JSON.stringify({ end: documents })}\n`));
      await deps.cache.write(deps.cache.file(), Buffer.concat(parts));
    })().catch((error) => {
      // The disk full, the file held: what was read is still here, and written with the next read.
      for (const [slug, { size }] of kept) if (!unsaved.has(slug)) unsaved.set(slug, size);
      deps.logger?.warn?.(`[gallery] ${deps.root}: its documents' words not kept for the next start: ${error.message}`);
    }).finally(() => {
      saving = null;
    });
    return saving;
  }

  return {
    of, all, recent, note, changed,
    /** The file written now (the tests'). */
    save,
    /** The runtime closes: what was read since the last write kept. */
    async close() {
      clearTimeout(saveTimer);
      await saving;
      await save();
    },
  };
}
