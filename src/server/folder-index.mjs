import fs from "node:fs/promises";
import path from "node:path";
import { formatById, loadFormat } from "../formats/registry.mjs";
import { FOLDER_READ_LIMIT } from "../shared/folders.mjs";
import { findIn, reportLines } from "../shared/search.mjs";

const MENTION = "doc-link-mention"; // a page block's class (render/page-chips.mjs): a text without it has none to draw

// The search of a local folder (docs/folders.md "Search"; 8 of the plan's risks): what 搜索文档 finds in its
// documents, each read as its page shows it (its format's view, then the lines shared/search.mjs reads of any page),
// its title the page's big title. Built in the background a document at a time, never as the folder's runtime starts
// (a synced drive's file not on this computer is downloaded when it is read): the first search starts it, and each
// search answers with what is read so far and how many documents are still to read (`pending`, which the workbench
// asks again for). Kept by each file's size and time (cache/search/<folder id>.json): a file not changed since is not read
// again, at the next start either; one the watcher says changed is read again (touch), and one gone is dropped.
// Stopped by close() between two documents; it reads at most READ_SLICE ms at a time, then lets the server answer.
// A Gallery document's page blocks are read as its page draws them (`draw`, 5a-L: the folder runtime's, the title of the
// document each names, as an old workspace's index reads them: workbench/index.mjs), never by the words its file writes in
// them; a document's title changed, one come or one gone, those holding a page block (`chips`) are read again, unchanged as
// their files are (`redraw`), so that a search finds them by the new title at once.
// C1: only the documents `scope` takes are read, counted as still to read and found (the folder's runtime's: none of a format its
// settings hide, 显示哪些格式); one hidden keeps what was read of it, and is read where it changed once it is shown again (touchAll).
// One hidden the watcher tells of (touch), or holding a page block as a title changed, leaves those to read now (`held` the second
// kind, read again once shown): left among them, the read went round for ever (C1's review).

const READ_SLICE = 40;
const SAVE_AFTER = 2000;
// 2: page blocks drawn, and `chips` (5a-L); 3: each line whole (0.5.2: one of before was cut at its 100th character, its words past
// it never found). An index of before is built again.
const VERSION = 3;
const stemOf = (relative) => {
  const name = relative.slice(relative.lastIndexOf("/") + 1);
  return name.lastIndexOf(".") > 0 ? name.slice(0, name.lastIndexOf(".")) : name;
};

/**
 * The search index of a folder's documents: { search(words), touch(docId), progress(), close(), build() }. `store`:
 * the folder's (folder-store.mjs); `file`: where the index is kept, a cache (the DocumentStateStore's cache/search/<folder
 * id>.json since stage 1b: cleared, it is built again); `options()`: the view's options of a document ({ doc, name, lang,
 * dialect }) as its page is drawn; `draw(text, doc)`: its text with its page blocks drawn as its page draws them (their
 * titles), or as it is; `scope(doc)`: whether a document of the store's list is searched (C1: read, found, pending).
 */
export function createFolderIndex({ store, file, options, draw = async (text) => text, logger = console, scope = () => true }) {
  const entries = new Map(); // doc id -> { path, size, mtime, title, lines, chips: its text holds a page block }
  const stale = new Set(); // doc ids the watcher said changed
  const redraw = new Set(); // doc ids holding a page block, to read again as a document's title changed (their files as they were)
  const held = new Set(); // of those, ids of a format hidden now (scope): read again once shown (touchAll)
  // ① of the file tree's plan: doc ids whose file the last read could not stat or read (no access: a folder denied, the registry
  // keeping its records; gone meanwhile): tried again at each read, counted still to read no more (the panel's asking again ends),
  // said `unread` by search.
  const unreadable = new Set();
  let before = null; // the documents of the read before (at first those of the index as kept, none if none): one not among them came
  let loaded = null;
  let building = null;
  let started = false;
  let closed = false;
  let dirty = false;
  let saveTimer = null;
  let reads = 0; // the documents read (their files' bytes): the tests'
  const listed = () => store.list().filter((doc) => scope(doc));

  const load = () => (loaded ??= fs.readFile(file, "utf8").then((text) => {
    const stored = JSON.parse(text);
    if (stored?.version !== VERSION) return;
    for (const [docId, entry] of Object.entries(stored.docs ?? {})) {
      if (typeof entry?.path === "string" && Array.isArray(entry.lines)) entries.set(docId, { path: entry.path, size: entry.size, mtime: entry.mtime, title: String(entry.title ?? ""), lines: entry.lines.map(String), chips: entry.chips === true });
    }
  }).catch(() => {}));

  const flush = () => {
    if (!dirty) return Promise.resolve();
    dirty = false;
    const value = { version: VERSION, docs: Object.fromEntries([...entries].map(([docId, { fresh, ...entry }]) => [docId, entry])) };
    return store.write(file, JSON.stringify(value)).catch((error) => logger.warn?.(`[gallery] ${file} not written: ${error.message}`));
  };
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void (closed ? null : flush()), SAVE_AFTER);
    saveTimer.unref?.();
  };

  // One document read and drawn as its page is: its title and lines (a file Gallery does not show, too large or not
  // UTF-8, its name alone).
  async function read(doc, stat) {
    const record = { path: doc.path, size: stat.size, mtime: stat.mtimeMs, title: stemOf(doc.path), lines: [] };
    // A format whose words the search does not read (a code file: its row's index "name") is found by its name alone, never read.
    const row = formatById(doc.format === "gallery-legacy" ? "gallery-html" : doc.format);
    if (stat.size > FOLDER_READ_LIMIT || (row && row.index !== "full")) return record;
    reads += 1;
    const bytes = await fs.readFile(store.fileOf(doc.id)).catch(() => null);
    if (!bytes) return null;
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return record;
    }
    // An old Gallery document (2b: gallery-legacy, no module of its own) read as a Gallery page is: its words, its big title.
    const format = formatById(doc.format === "gallery-legacy" ? "gallery-html" : doc.format);
    if (!format?.module) return record;
    const chips = text.includes(MENTION);
    // (keep: false, a Markdown file's: its read kept nowhere, src/formats/markdown/bounded.mjs, so that the search's reads take the
    // place of no page's view the worker keeps for its saves.)
    const view = (await loadFormat(format)).view(chips ? await draw(text, doc) : text, { ...options(doc), keep: false });
    return { ...record, title: view.title?.text || record.title, lines: reportLines(view.text), chips };
  }
  // A document's title changed, or it came or went: those holding a page block (but `except`) read again.
  const titlesMoved = (except) => {
    for (const [docId, entry] of entries) if (entry.chips && docId !== except) redraw.add(docId);
  };

  // Every document read that is not read as it is now: in slices, giving the server its turn between them.
  async function run() {
    await load();
    before ??= entries.size ? new Set(entries.keys()) : new Set(store.list().map((doc) => doc.id));
    let slice = Date.now();
    for (;;) {
      if (closed) return;
      const docs = store.list();
      const present = new Set(docs.map((doc) => doc.id));
      const came = before;
      before = present;
      for (const docId of [...entries.keys()]) {
        if (!present.has(docId)) {
          entries.delete(docId);
          redraw.delete(docId);
          titlesMoved(docId);
          dirty = true;
        }
      }
      // A document the watcher told of that is gone: nothing to read (its entry went above).
      for (const docId of [...stale]) if (!present.has(docId)) stale.delete(docId);
      for (const docId of [...held]) if (!present.has(docId)) held.delete(docId);
      for (const docId of [...unreadable]) if (!present.has(docId)) unreadable.delete(docId);
      let changed = false;
      for (const doc of docs) {
        if (closed) return;
        if (!scope(doc)) {
          // C1: of a format hidden now, never read (what was read of it kept, its file looked at again once shown: touchAll)
          stale.delete(doc.id);
          if (redraw.delete(doc.id)) held.add(doc.id);
          continue;
        }
        const known = entries.get(doc.id);
        const again = redraw.has(doc.id);
        if (known && known.path === doc.path && !stale.has(doc.id) && known.fresh && !again) continue;
        stale.delete(doc.id);
        redraw.delete(doc.id);
        const stat = await fs.stat(store.fileOf(doc.id) ?? "").catch(() => null);
        if (!stat) {
          unreadable.add(doc.id);
          continue;
        }
        if (!again && known && known.path === doc.path && known.size === stat.size && known.mtime === stat.mtimeMs) {
          known.fresh = true;
          unreadable.delete(doc.id);
          continue;
        }
        const entry = await read(doc, stat).catch((error) => {
          logger.warn?.(`[gallery] ${doc.path}: not indexed: ${error.message}`);
          return null;
        });
        if (entry) unreadable.delete(doc.id);
        else unreadable.add(doc.id);
        if (entry) {
          // A title changed, or a document came (not one read for the first time): the page blocks naming it say it now.
          if (known ? known.title !== entry.title : !came.has(doc.id)) titlesMoved(doc.id);
          entries.set(doc.id, { ...entry, fresh: true });
          dirty = changed = true;
        }
        if (Date.now() - slice > READ_SLICE) {
          await new Promise((resolve) => setImmediate(resolve));
          slice = Date.now();
        }
      }
      if (dirty) save();
      if (!changed && !stale.size && !redraw.size) return;
      await new Promise((resolve) => setImmediate(resolve));
      slice = Date.now();
    }
  }
  const build = () => {
    started = true;
    building ??= run().catch((error) => logger.warn?.(`[gallery] ${file}: search: ${error.message}`)).finally(() => {
      building = null;
      if (closed || !(stale.size || redraw.size)) return;
      // Told of meanwhile (C1: one of a format hidden now, none: it is left out of the read)
      const searched = new Set(listed().map((doc) => doc.id));
      if ([...stale, ...redraw].some((docId) => searched.has(docId) && store.fileOf(docId))) build();
    });
    return building;
  };
  const pendingCount = () => listed().filter((doc) => {
    if (unreadable.has(doc.id)) return false; // ①: tried, not readable now (said `unread`), never waited for
    const known = entries.get(doc.id);
    return !known || !known.fresh || known.path !== doc.path || stale.has(doc.id) || redraw.has(doc.id);
  }).length;

  return {
    /**
     * Where `words` occur: { results: [{ doc (its id, path), title (the page's big title), titled (the words in it),
     * count, hits }], pending, unread? }. Waits at most `wait` ms for the read to go on. A document not read yet is found by
     * its file's name alone. `unread` (①): how many the last read could not read (no access, gone meanwhile; not `pending`).
     */
    async search(words, { wait = 0 } = {}) {
      await load();
      const running = build();
      if (wait > 0) await Promise.race([running, new Promise((resolve) => setTimeout(resolve, wait).unref?.())]);
      const lower = words.toLowerCase();
      const results = [];
      for (const doc of listed()) {
        const entry = entries.get(doc.id);
        const title = entry?.path === doc.path ? entry.title : stemOf(doc.path);
        const lines = entry?.path === doc.path ? entry.lines : [];
        const titled = title.toLowerCase().includes(lower) || stemOf(doc.path).toLowerCase().includes(lower);
        const { count, hits } = findIn(lines, words);
        if (titled || count) results.push({ doc: { id: doc.id, path: doc.path, format: doc.format }, title, titled, count, hits });
      }
      const unread = unreadable.size ? listed().filter((doc) => unreadable.has(doc.id)).length : 0;
      return { results, pending: pendingCount(), ...(unread ? { unread } : {}) };
    },
    /** Document `docId`'s file changed (or went): read again at the next search, or now when the index is built. */
    touch(docId) {
      stale.add(docId);
      unreadable.delete(docId); // still to read until tried again
      const known = entries.get(docId);
      if (known) known.fresh = false;
      if (started) build();
    },
    /** Every document's file looked at again (a folder read again whole): those changed read again. */
    touchAll() {
      for (const entry of entries.values()) entry.fresh = false;
      unreadable.clear();
      for (const docId of held) redraw.add(docId);
      held.clear();
      if (started) build();
    },
    /** How far the read is: { documents, read }. */
    progress: () => ({ documents: listed().length, read: listed().length - pendingCount() }),
    /** How many documents' files were read so far (C1: none of a format hidden; the tests'). */
    get reads() { return reads; },
    /** The read built once (the tests', and the scale probe's). */
    build,
    /** Stopped between two documents; what was read written. */
    async close() {
      closed = true;
      clearTimeout(saveTimer);
      await building?.catch(() => {});
      await flush();
    },
  };
}
