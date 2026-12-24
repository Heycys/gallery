import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../shared/files.mjs";
import { createChangeNotes } from "./change-notes.mjs";
import { HINT_BYTES, headOf, hinted, verdict } from "../formats/gallery-html/index.mjs";
import { formatOf } from "../formats/registry.mjs";
import { FOLDER_READ_LIMIT, GALLERY_READ_LIMIT } from "../shared/folders.mjs";
import { HEAD_READ_MOST } from "../shared/guarded-parse.mjs";

// Which .html files of the folders are Gallery documents (2a; docs/folders.md
// "Gallery HTML"): detected lazily, kept in the data folder's cache (cache/formats/<folder id>/html-formats.json, a folder's
// runtime its own: it may be cleared, and is worked out again as each file is opened; meanwhile the record's format holds).
//
// An .html is a plain page by its name (web-html) until Gallery knows better, which it does only at two moments:
//   - Gallery made it (新建 of a Gallery document, a test's): remember(id, "gallery-html", stat); or wrote a plain page's words
//     (MF-5b: remember(id, "web-html", stat) of the bytes it wrote, a text's words making no declaration);
//   - the reader opens it: detect(id, file) reads its first 8 KB for the declaration (a hint: none, a plain page, sure), and
//     where it has one the whole file, verdict() (the declaration, a version Gallery reads, a main.doc-page), sure.
// A watcher's event of the file only makes its detection stale (stale(id)): a file of a synced drive may not be here yet, and
// what it was is kept as a hint (its row's icon, its page's kind) until it is opened again. A detection's evidence is the
// file's size and time as it was read; one that no longer holds is stale too. The watcher's news of Gallery's own write of a
// plain page's words alone leaves it sure (MF-5b's review, its seventh): remembered with the hash of the bytes written
// (remember's `written`), and only while the file still holds those very bytes (ownWrite gives the hash, the folder runtime
// reads the file and compares). Size and time alone never do (the recheck's eighth: another program's page of the same size,
// its old time put back, was a Gallery document read as a plain page until the file changed again).
//
// The format of a file Gallery shows is what formatOf says (the folder's runtime puts it in what it lists): a file whose
// format changes (a plain page given the declaration, or a Gallery document that lost it) keeps its history (the file's own
// texts), and its old format's operations and review baseline are not replayed into the new one (the edit service's review is
// the Gallery document's alone; a plain page has none).

const FILE = "html-formats.json";
const FORMATS = new Set(["gallery-html", "web-html"]);
const SAVE_AFTER = 500; // ms: a burst of detections written once

/**
 * What the .html at absolute `target` is, said for sure from its bytes (no cache: detect's rule, which the commands share):
 * { format, sure: true, reason?, version? }, or null where it cannot be read. Its first 8 KB a hint alone (6.3, the reviews' low
 * 8): a file of no declaration there read whole within a plain page's limit (`plainLimit`, 2 MB: a page of tens of MB never read
 * and parsed for it, the recheck's mid 2) and judged only where its text says "gallery:format" at all; one that declares it read
 * whole within a Gallery document's (`limit`, 64 MB: GALLERY_READ_LIMIT, what its page shows), verdict() then. `stat`: its stat
 * when the caller has it.
 */
export async function detectHtml(target, { limit = GALLERY_READ_LIMIT, plainLimit = FOLDER_READ_LIMIT, stat = null } = {}) {
  let handle = null;
  try {
    stat ??= await fs.stat(target);
    handle = await fs.open(target, "r");
    const head = Buffer.alloc(Math.min(HINT_BYTES, stat.size));
    await handle.read(head, 0, head.length, 0);
    const hint = hinted(head.toString("utf8"));
    if (!hint && (head.length === stat.size || stat.size > plainLimit)) return { format: "web-html", sure: true, reason: stat.size > plainLimit ? "large" : "undeclared" };
    if (stat.size > limit) return { format: "web-html", sure: true, reason: "large" };
    // What verdict reads of a text is its first HEAD_READ_MOST characters (identityParts: its head and its main's start tag
    // within them), so no more of the file than they take is read (MF-5b's recheck, its sixth: a file of 64 MB read whole for
    // it, its head held open): three bytes a character at most.
    const most = Math.min(stat.size, 3 * HEAD_READ_MOST);
    let whole;
    if (head.length === stat.size) whole = head.toString("utf8");
    else {
      const read = Buffer.alloc(most);
      const { bytesRead } = await handle.read(read, 0, most, 0);
      whole = read.subarray(0, bytesRead).toString("utf8");
    }
    const said = hint || whole.includes("gallery:format") ? verdict(whole) : { gallery: false, reason: "undeclared" };
    return said.gallery ? { format: "gallery-html", sure: true, version: said.version } : { format: "web-html", sure: true, reason: said.reason, version: said.version ?? null };
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

/**
 * The format of the file at `file` as Gallery shows it (the one rule of the commands and the light mount: the 3d review's low,
 * two of them said a file over 2 MB apart): its name's (markdown, csv, jsonl), an .html's by what it holds (detectHtml: the
 * folder runtime's own rule as it opens one), null for a file of no format Gallery shows or none there.
 */
export async function formatOfFile(file) {
  if (!/\.html?$/i.test(file)) return formatOf(file)?.id ?? null;
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile()) return null;
  return (await detectHtml(file, { stat }))?.format ?? "web-html";
}

/**
 * What the first 8 KB of the .html at `file` say of it (6.3's hint: never sure, never kept; the folder runtime's list and the
 * commands' alike): { gallery (its <head> declares gallery:format, and it is no export), nativeId (its gallery:id there, or
 * null) }, or null where it is not read: not there, not a file, unreadable, or not here (a cloud drive's placeholder: no blocks
 * of its own for its size, Windows' recall-on-access and offline files: read, it would download). `stat`: its stat when the
 * caller has it.
 */
export async function headHint(file, { stat = null } = {}) {
  stat ??= await fs.stat(file).catch(() => null);
  if (!stat?.isFile() || (stat.size > 1024 && stat.blocks === 0)) return null;
  let handle = null;
  try {
    handle = await fs.open(file, "r");
    const head = Buffer.alloc(Math.min(HINT_BYTES, stat.size));
    await handle.read(head, 0, head.length, 0);
    const text = head.toString("utf8");
    const gallery = hinted(text);
    return { gallery, nativeId: gallery ? headOf(text).nativeId ?? null : null };
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

/** How many .html files hintedFormats reads at most (a folder of thousands: the rest as their names say, plain pages). */
export const HINTS_MOST = 500;

/**
 * The formats of a folder's documents (`docs`: relative path (posix) -> format id, a scan's: an .html a plain page by its name)
 * with each .html Gallery knows (`known(relative)`: the runtime's detection, or the format its record says) as it knows it, and
 * each other one whose first 8 KB declare a Gallery document (headHint) a Gallery document: what a command lists and counts of a
 * folder as its column lists it (5a-D: 我的文档's starter, an Agent's new document, never opened yet, no plain page). A new
 * Map; at most `most` files read, none after `signal` stops it (a count given up: folder-scan.mjs previewFolder).
 */
export async function hintedFormats(root, docs, { known = () => null, most = HINTS_MOST, signal = null } = {}) {
  const shown = new Map(docs);
  let read = 0;
  for (const [relative, format] of docs) {
    if (signal?.aborted) break;
    if (format !== "web-html" && format !== "gallery-html") continue;
    const said = known(relative);
    if (said === "gallery-html" || said === "web-html") {
      shown.set(relative, said);
      continue;
    }
    if (format !== "web-html" || read >= most) continue;
    read++;
    if ((await headHint(path.join(root, ...relative.split("/"))))?.gallery) shown.set(relative, "gallery-html");
  }
  return shown;
}

/** The detections of data folder's cache directory `cache` ({ formatOf, remember, stale, detect, forget, save, flush }). */
export function createHtmlDetection({ cache, logger = console } = {}) {
  const file = cache ? path.join(cache, FILE) : null;
  const entries = new Map(); // file id -> { format, size, mtimeMs, stale }
  const writes = new Map(); // file id -> the hash ("h:…", a version's source) of the bytes Gallery wrote (never kept on disk)
  let loaded = null;
  const notes = createChangeNotes(); // the files what formatOf says of changed (version: the tree's index reads their formats again alone)
  let timer = null;
  let saving = Promise.resolve();
  const load = () => (loaded ??= (async () => {
    if (!file) return;
    try {
      const stored = JSON.parse(await fs.readFile(file, "utf8"));
      for (const [id, entry] of Object.entries(stored?.files ?? {})) if (FORMATS.has(entry?.format)) entries.set(id, { format: entry.format, size: Number(entry.size) || 0, mtimeMs: Number(entry.mtimeMs) || 0, stale: entry.stale === true });
    } catch {}
    notes.all();
  })());
  const save = () => {
    if (!file) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      saving = saving.then(async () => {
        await fs.mkdir(cache, { recursive: true });
        await writeAtomic(file, `${JSON.stringify({ version: 1, files: Object.fromEntries(entries) })}\n`);
      }).catch((error) => logger.warn?.(`[gallery] ${file} not written: ${error.message}`));
    }, SAVE_AFTER);
    timer.unref?.();
  };
  const same = (entry, stat) => Boolean(entry && stat && entry.size === stat.size && Math.abs(entry.mtimeMs - stat.mtimeMs) < 1);
  return {
    ready: load,
    /** Another number once what formatOf says of a file may have changed (② of the file tree's plan: the column's formats read again). */
    get version() {
      return notes.version;
    },
    /** The files it may have changed for since `version` was that (a Set of ids), or null: any. */
    changedSince: (version) => notes.since(version),
    /** The format file `id` was last detected as (a hint while stale), or null for none known: its name's then. */
    formatOf: (id) => entries.get(id)?.format ?? null,
    /** Whether file `id`'s detection is sure for the file as it is (`stat`: its size and mtimeMs now). */
    sure: (id, stat) => {
      const entry = entries.get(id);
      return Boolean(entry && !entry.stale && same(entry, stat));
    },
    /**
     * File `id` known as `format` while it is as `stat` says (Gallery made it, or wrote it itself). `written`: the hash of the
     * bytes Gallery itself wrote ("h:…"), for ownWrite; any other remembering forgets one.
     */
    remember(id, format, stat, { written = null } = {}) {
      if (!FORMATS.has(format)) return;
      if (written) writes.set(id, written);
      else writes.delete(id);
      const before = entries.get(id);
      const entry = { format, size: stat?.size ?? 0, mtimeMs: stat?.mtimeMs ?? 0, stale: false };
      if (before && before.format === entry.format && same(before, entry) && !before.stale) return;
      entries.set(id, entry);
      if (before?.format !== entry.format) notes.add(id);
      save();
    },
    /**
     * The hash of the bytes Gallery wrote of file `id` (remember's `written`) while its detection is sure for the file as
     * `stat` says, else null: the watcher's news of it leaves it sure only where the file holds those bytes (the caller reads).
     */
    ownWrite(id, stat) {
      const entry = entries.get(id);
      return writes.get(id) && entry && !entry.stale && same(entry, stat) ? writes.get(id) : null;
    },
    /** A watcher's news of file `id`: its detection a hint until it is opened again. */
    stale(id) {
      writes.delete(id);
      const entry = entries.get(id);
      if (!entry || entry.stale) return;
      entry.stale = true;
      save();
    },
    /**
     * File `id` (at absolute `target`, of `size` bytes at most `limit`) opened: its format said for sure ({ format, sure: true,
     * reason?, version? }), remembered. Its first 8 KB a hint (a file of no more, and no declaration: a plain page); else the
     * whole file's verdict, within `limit` (no declaration, a version Gallery does not read, or no main.doc-page: a plain page,
     * `reason` said).
     */
    async detect(id, target, { limit = GALLERY_READ_LIMIT, plainLimit = FOLDER_READ_LIMIT } = {}) {
      await load();
      const stat = await fs.stat(target).catch(() => null);
      if (!stat) return { format: entries.get(id)?.format ?? "web-html", sure: false };
      if (this.sure(id, stat)) return { format: entries.get(id).format, sure: true };
      const found = await detectHtml(target, { limit, plainLimit, stat });
      if (!found) return { format: entries.get(id)?.format ?? "web-html", sure: false };
      this.remember(id, found.format, stat);
      return found;
    },
    /** File `id`'s detection forgotten (it is gone for good). */
    forget(id) {
      writes.delete(id);
      if (entries.delete(id)) {
        notes.add(id);
        save();
      }
    },
    /** Resolves once what was remembered is on disk. */
    async flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
        saving = saving.then(async () => {
          await fs.mkdir(cache, { recursive: true });
          await writeAtomic(file, `${JSON.stringify({ version: 1, files: Object.fromEntries(entries) })}\n`);
        }).catch(() => {});
      }
      await saving;
    },
  };
}
