// The files of a folder that have no record yet (docs/folders.md "Files used"; the large folders' plan, 3.2.3): in a folder of very many
// files those programs write by the thousand (a JSON, a YAML, a .txt, a log: src/shared/format-rows.mjs `machine`) get their record, a
// file id, only once they are used. Notes and tables have one each as ever, and one that has a record never loses it here.
//
// A folder is large past LIGHT_OVER files of a format Gallery knows, and no longer below LIGHT_UNDER. That is asked at the end of a read
// that read everything, and kept (`keep`); a read that did not says nothing. While a folder is read, the files found are registered as in any
// other until there are more than LIGHT_OVER of them, and no more of these after (this run of Gallery's word alone, until a read of
// everything says it). Past RECORDS_MOST records a folder's other files are given none either, whatever they are (`others`).
//
// What the folder lists stays one listing (the owner's `docs`). This parts it for the registry, each time the owner takes it in
// (./folder-runtime.mjs take): the files with a record and those to be given one are its listing (`present`), the others are `aside`
// (reconcile's), of them those come since `offered`: told by the registry's rules as any file come is, so that a document whose file was
// renamed, moved or written again is found among them, and made no document of their own. A folder that is not large is given to the
// registry as it is, nothing here gone through.
//
// The registry knows of a file with a record what it was the last time. Of these it asks here (`stayed`, `cameFrom`): each one's inode is
// held from when it was first offered, so that one renamed onto a used one's name is known for that and no new writing of it; of the time
// before this run, when nothing of them was held, their time of making or of writing says it, against when the folder was last taken
// in then (`saw`, kept with the folder's records).
//
// Each file that comes among them, goes, or is of another format is noted where it does (./change-notes.mjs), by the id its row goes by: the
// column's tree takes in those alone (./folder-tree-feed.mjs, for which these are one more source beside the registry's records), so that one
// file more or one used costs a folder of a hundred thousand of them nothing of the others. A record may come to one of them from anywhere (a
// reconcile still on its way, another process): `come` says at which paths records came, and what is at them is among these no more from the
// moment `version` is next asked for, whoever made it.
//
// createLightFiles is pure: no disk, no registry (`recorded`, `come`, `keep`, `tell` are the owner's); lightFilesOf makes it over a FileRegistry.

import { FORMATS } from "../shared/format-rows.mjs";
import { createChangeNotes } from "./change-notes.mjs";
import { ListingMap } from "./folder-tree-index.mjs";

/** More files of a known format than this in one folder, and its machine files get no record until they are used; no more below the second. */
export const LIGHT_OVER = 10_000;
export const LIGHT_UNDER = 7_500;
/** How many records one folder is given by being read: about 240 MB of them. Past it a file of any format gets its own once it is used. */
export const RECORDS_MOST = 200_000;

// By what name it is kept that a folder is large (the FileRegistry's note of the folder: "1", or none), and when it was last taken in (ms).
const LIGHT_NOTE = "large";
const SEEN_NOTE = "seen";
/** How often that time is kept at least while a folder changes (ms): a server ended with the computer keeps none as it closes. */
export const SAW_EVERY = 10 * 60 * 1000;

const MACHINE = new Set(FORMATS.filter((row) => row.machine).map((row) => row.id));
/** Whether files of format `format` are such as programs write by the thousand. */
export const machineFormat = (format) => MACHINE.has(format);
/** The id a file with no record goes by where rows are told apart by one: its row's key (src/shared/selection.mjs), never a file id. */
const LIGHT_ID = "file:";
export const lightId = (relative) => `${LIGHT_ID}${relative}`;

// The tests' lines (a folder of a dozen files a large one): GALLERY_TEST_LIGHT "<over>,<under>[,<most>]".
const testLimits = () => {
  const [over, under, most] = (process.env.GALLERY_TEST_LIGHT ?? "").split(",").filter(Boolean).map(Number);
  return { ...(over ? { over, under } : {}), ...(most ? { most } : {}) };
};

/** Those of folder `folderId` as `registry` (the FileRegistry, or a view of it) knows it: the folder's runtime's, a command's with no server. */
export function lightFilesOf(registry, folderId, limits = testLimits()) {
  let at = null; // the count of its records' changes as `come` was asked last
  return createLightFiles({
    recorded: (relative) => registry.holds(folderId, relative), records: () => registry.structure(folderId),
    come: (asked) => {
      const before = at;
      at = registry.structure(folderId);
      return asked && at !== before ? registry.pathsSince(folderId, before) : [];
    },
    large: registry.noted(folderId, LIGHT_NOTE) !== null, keep: (large) => registry.note(folderId, LIGHT_NOTE, large ? "1" : null),
    seen: Number(registry.noted(folderId, SEEN_NOTE)) || null, tell: (time) => registry.note(folderId, SEEN_NOTE, String(time)), limits,
  });
}

/**
 * `recorded(relative)`: whether a present record is at that path; `records()`: another number once any record changed (none: `ready` does nothing); `come(asked)`: the paths of the present records that changed since it was
 * called last (null: any may have), none gone through where not `asked` (there is no file here one could be at); `large`: whether the folder
 * was kept as large; `keep(large)`: keeps it; `seen`: when the run before took the folder in last (ms; null: not known), `tell(time)`: keeps that of this one; `limits`: the tests'
 * ({ over, under, most }).
 */
export function createLightFiles({ recorded, records = null, come = () => [], large = false, keep = () => {}, seen = null, tell = async () => {}, limits = {} }) {
  const { over = LIGHT_OVER, under = LIGHT_UNDER, most = RECORDS_MOST } = limits;
  let kept = large;
  let on = large; // whether a machine file is given no record now
  // relative path -> { id, path, format, light: true, ino, size, mtimeMs }: the files with no record; the last three once the registry looked at
  // it (`ino` "" where the disk gives none). One that is to have a record stays among them until it does (`using`: the registry's listing has it by then), so that a
  // level read meanwhile lists it all the same.
  const files = new Map();
  let left = new Map(); // inode -> the path it was at, of those no longer among them
  let earlier = new Map(); // and of those gone in the news before (a rename may be told as two)
  const early = new Set(); // those found by a part of a read still on its way: what they are the whole of it says
  let told = -Infinity; // when `tell` was last called
  const using = new Set();
  let others = 0; // how many of them are no machine files (past `most`)
  const notes = createChangeNotes({ kept: () => 4 * files.size }); // the ids of those that came, went, or are of another format
  let held = null; // the files the registry is given, where the folder's listing is parted
  let listing = null; // the listing it was parted of, and that one's version then
  let at = 0;
  let asked = null; // what `ready` found: { docs, at (that listing's version then), records, there (the paths a record is at) }
  let owed = new Map(); // relative path -> format: those to be offered, until a reconcile was given them
  const away = new Set(); // paths Gallery took away itself since (`gone`): each looked at again as the listing is parted next, whatever it noted

  const put = (relative, format) => {
    const before = files.get(relative);
    if (before?.format === format) return false;
    if (before) others -= machineFormat(before.format) ? 0 : 1;
    const id = before?.id ?? lightId(relative);
    files.set(relative, { id, path: relative, format, light: true, ino: before?.ino, size: before?.size, mtimeMs: before?.mtimeMs });
    if (!machineFormat(format)) others += 1;
    notes.add(id);
    return !before;
  };
  // (`recorded`: it has a record now, and is where it was.)
  const drop = (relative, { recorded: has = false } = {}) => {
    const before = files.get(relative);
    if (!before) return;
    files.delete(relative);
    if (before.ino && !has) left.set(before.ino, relative);
    early.delete(relative);
    using.delete(relative);
    owed.delete(relative);
    if (!machineFormat(before.format)) others -= 1;
    notes.add(before.id);
  };
  // Those a record is at by now, whoever made it, among them no more.
  const sift = () => {
    const paths = come(files.size > 0);
    for (const relative of paths ?? [...files.keys()]) if (files.has(relative) && (paths || recorded(relative))) light.known(relative);
  };
  // Listed file `relative`: with those the registry is given (true), or with those that have no record. `full`: as many records as one folder has;
  // `has`: whether one is at it.
  const holds = (relative, format, full, has = recorded(relative)) => {
    if (has) {
      drop(relative, { recorded: true });
      return true;
    }
    if (using.has(relative)) put(relative, format);
    else if ((on && machineFormat(format)) || full()) {
      if (put(relative, format)) owed.set(relative, format);
      return false;
    } else if (files.has(relative)) {
      put(relative, format); // (as it is listed now: `known` tells the registry's listing by it)
      using.add(relative);
    }
    return true;
  };
  // The paths of listing `docs` a record is at: what `ready` found and only what the listing changed since asked again, where no record changed; else all.
  const thereOf = (docs) => {
    const changed = asked?.docs === docs && asked.records === records() ? docs.changedSince(asked.at) : null;
    const there = changed ? asked.there : new Set();
    asked = null;
    for (const relative of changed ?? docs.keys()) {
      if (docs.has(relative) && recorded(relative)) there.add(relative);
      else if (changed) there.delete(relative);
    }
    return there;
  };
  // Listing `docs` gone through whole.
  const partAll = (docs) => {
    const entries = new Map();
    const there = thereOf(docs);
    let count = there.size;
    const full = () => count >= most;
    for (const [relative, format] of docs) {
      const has = there.has(relative);
      if (!holds(relative, format, full, has)) continue;
      if (!has) count += 1;
      entries.set(relative, format);
    }
    for (const relative of [...files.keys()]) if (!docs.has(relative)) drop(relative);
    away.clear();
    (held ??= new ListingMap()).replaceAll(entries);
  };
  // What changed of it since.
  const partSince = (docs, changed) => {
    for (const relative of away) changed.add(relative);
    away.clear();
    for (const relative of changed) {
      const format = docs.get(relative);
      if (format !== undefined && holds(relative, format, () => held.size >= most && !held.has(relative))) held.set(relative, format);
      else {
        if (format === undefined) drop(relative);
        held.delete(relative);
      }
    }
  };
  // Whether file `evidence` was there already when an earlier run last took the folder in: by its time of making. One come to a name another
  // file (`own`) left less than 15 s before may have that one's (NTFS): it tells nothing then, and when it was last written does.
  const older = (evidence, own = null) => {
    if (seen === null || !evidence) return false;
    const born = evidence.birthtimeNs;
    if (born && born !== own?.birthtimeNs) return Number(born) / 1e6 <= seen;
    return own !== null && evidence.mtimeMs !== null && evidence.mtimeMs <= seen;
  };

  const light = {
    /** Whether the folder's machine files get no record until they are used. */
    get large() { return on; },
    /** How many files have none, and how many of those are no machine files: documents of which nothing but the path is known. */
    get size() { return files.size; },
    get others() { return others; },
    /** Another number once another file is among them, one no more (used, moved, gone), or one of another format: as they are now, those given a record since out of them. */
    get version() {
      sift();
      return notes.version;
    },
    /** The ids (lightId's) of those changed since `version` was that (a Set), or null: any may have. */
    since: (version) => notes.since(version),
    /** The id each of them goes by. */
    *ids() {
      for (const file of files.values()) yield file.id;
    },
    /** The one that goes by `id`, as docs() has it, or null: none of these (any more). */
    listed: (id) => (id.startsWith(LIGHT_ID) ? files.get(id.slice(LIGHT_ID.length)) ?? null : null),
    /** Whether any file was ever among them. */
    get any() { return notes.version > 1; },
    has: (relative) => files.has(relative),
    /** What the file at `relative` was as it was last taken in, { ino, size, mtimeMs }, or null: none of these, or not known (its inode neither). */
    evidenceOf(relative) {
      const file = files.get(relative);
      return file?.ino ? { ino: file.ino, size: file.size, mtimeMs: file.mtimeMs } : null;
    },
    /** The format the file at `relative` is listed as, or undefined: it has a record, or is not there. */
    formatOf: (relative) => files.get(relative)?.format,
    /** The files with no record, as the folder's documents are listed: { id (lightId's), path, format, light: true } each. */
    docs() {
      sift();
      return files.values();
    },
    /** `count` files of a known format found so far by a read on its way. */
    passing(count) {
      if (count > over) on = true;
    },
    /** A read ended that found `count` of them; `complete`: whether it read everything. Resolves once what it says is kept. */
    async ended(count, complete) {
      on ||= count > over;
      if (!complete) return;
      const next = count > over || (kept && count >= under);
      const changed = next !== kept;
      on = kept = next;
      if (changed) await keep(next);
    },
    /**
     * Told before `part` of a large listing: finds which files of it have a record, the server given its turn (`breath`: { due(), taken() }), so
     * that `part`, all at once, is left with the parting alone (200,000 files read first: 300 ms at once without it, 180 with it).
     */
    async ready(docs, breath) {
      asked = null;
      if (!records || docs.size <= over || (!on && docs.size <= most) || (held && listing === docs && docs.changedSince(at))) return;
      const found = { docs, at: docs.version, records: records(), there: new Set() };
      for (const relative of docs.keys()) {
        if (breath.due()) await breath.taken();
        if (recorded(relative)) found.there.add(relative);
      }
      asked = found;
    },
    /**
     * What the registry is given of listing `docs` (the owner's, or what its first read found so far), `touched` the paths of news:
     * { present }, and { offered, aside, stayed, cameFrom } where some have no record: reconcile's. What it answered is told by `given`: until
     * then those come are offered again.
     */
    part(docs, touched = new Set()) {
      if (!on && docs.size <= most) {
        held = null;
        listing = null;
        for (const relative of [...files.keys()]) if (!docs.has(relative)) drop(relative);
        return { present: docs };
      }
      held?.forget();
      const changed = held && listing === docs ? docs.changedSince(at) : null;
      if (changed) partSince(docs, changed);
      else partAll(docs);
      if (files.size) for (const relative of touched) if (files.has(relative) && !using.has(relative)) owed.set(relative, files.get(relative).format);
      listing = docs;
      at = docs.version;
      docs.keep(at);
      return { present: held, offered: owed, aside: files, stayed: light.stayed, cameFrom: light.cameFrom };
    },
    /** Whether `relative` is offered to the registry and not answered yet: it may be a document's file. */
    owes: (relative) => owed.has(relative),
    /** Whether the file at `relative` (`evidence` as it is now) was there, by that name, before the news now taken in. */
    stayed: (relative, evidence) => (files.get(relative)?.ino !== undefined && !early.has(relative)) || older(evidence),
    /**
     * What is known of the file (`evidence`) now at the place of a document (`own`: the evidence of that one's file): the path it was at
     * before, true where it was in the folder or beside it before this run, or null: a new one, as far as can be told.
     */
    cameFrom(evidence, own) {
      if (!evidence?.ino) return null;
      for (const file of files.values()) if (file.ino === evidence.ino) return file.path;
      for (const gone of [left, earlier]) if (gone.has(evidence.ino)) return gone.get(evidence.ino);
      return older(evidence, own) ? true : null;
    },
    /** The folder was taken in as it was at `time` (ms): kept for the next run, SAW_EVERY apart but `now` (read whole; closed). */
    async saw(time, now = false) {
      if (!files.size || (!now && time - told < SAW_EVERY)) return;
      told = time;
      await tell(time);
    },
    /** Folder `from` renamed or moved to `to` (its records the registry's to move): the files under it with none, in the listing too. */
    movedDir(from, to) {
      const inside = `${from}/`;
      for (const [relative, { format, ino, size, mtimeMs }] of files.size ? [...files] : []) {
        if (!relative.startsWith(inside)) continue;
        const next = `${to}/${relative.slice(inside.length)}`;
        drop(relative);
        listing?.delete(relative);
        listing?.set(next, format);
        if (put(next, format)) owed.set(next, format);
        const file = files.get(next);
        if (file.ino === undefined) Object.assign(file, { ino, size, mtimeMs });
      }
    },
    /** Gallery took away what is at or under `relative`: none of it listed from now on (the watcher's news is `part`'s to take in). */
    gone(relative) {
      const inside = `${relative}/`;
      for (const each of files.has(relative) ? [relative] : [...files.keys()].filter((path) => path.startsWith(inside))) {
        drop(each);
        away.add(each);
      }
    },
    /**
     * The registry took in what `part` gave it; `claimed`: the paths of its `aside` a record is at now; `known`: the evidence of the others it
     * looked at (a Map by path). `part`: it was what a read on its way had found so far; `whole`: everything there is.
     */
    given(claimed = [], known = new Map(), { part = false, whole = false } = {}) {
      owed = new Map();
      for (const relative of claimed) light.known(relative);
      [earlier, left] = [left, new Map()];
      for (const [relative, evidence] of known) {
        const file = files.get(relative);
        if (!file) continue;
        if (part && file.ino === undefined) early.add(relative);
        Object.assign(file, { ino: evidence.ino ?? "", size: evidence.size, mtimeMs: evidence.mtimeMs });
      }
      if (whole) early.clear();
    },
    /** A record is at `relative`, whoever made it: listed with the others from now on. */
    known(relative) {
      const format = files.get(relative)?.format;
      if (format === undefined) return;
      held?.set(relative, format);
      drop(relative, { recorded: true });
    },
    /** The file at `relative` is to have a record: said before it is made, so that a reconcile meanwhile knows the file is there. False: none of these. */
    use(relative) {
      const format = files.get(relative)?.format;
      if (format === undefined) return false;
      held?.set(relative, format);
      using.add(relative);
      return true;
    },
    /** It got none after all: listed as before. */
    unused(relative) {
      if (using.delete(relative)) held?.delete(relative);
    },
  };
  return light;
}
