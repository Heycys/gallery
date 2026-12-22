import fsp from "node:fs/promises";
import path from "node:path";
import { dimName, goodLevel, readLevelNames } from "./folder-entries.mjs";
import { gapReason, rulesOf } from "./folder-scan.mjs";
import { previewOf } from "../shared/format-rows.mjs";

// 快速打开 (A8 of the workbench plan, docs/folders.md "Quick open"): a folder's files found by their names and paths alone, the
// workbench's search panel's 文件 (GET /__gallery/workspace/names). Nothing of a file is read, no index waited for.
//
// 2.1 of the 0.5.2 file tree (its plan's 3.6; 01 §5 of the architecture it follows): a file the sidebar shows is found by its whole
// name. Until then the names were the registry's and a walk of 5,000 entries a root, so that in a folder of 6,001 files the walk
// stopped before the files of the column's own level (which of them depended on the order the disk listed them in). The names
// are now three lists, each its own reach, all asked by one rule:
//   - the documents: every one the column lists (the tree's index: ./folder-tree-index.mjs, kept change by change, `docs`), and the
//     files opened by their path (`registered`), however many;
//   - the levels 全部文件 listed (./folder-entries.mjs `seen`: the rows the reader was shown), for a folder whose 全部文件 is on;
//   - a walk of the disk (createNameWalk below) by the rules of 全部文件 (a version store's and a dependency's folder not entered, a
//     link not followed, a dot folder read as any, a secret's name not listed), and besides them a folder the settings exclude or a
//     .gitignore names not entered, a file they name not listed (01: a level looked at is browsable, a policy's path no search
//     finds): MOST_NAMES names a root at most, a level at a time, giving the server its turn, kept and read again level by level as
//     the watcher tells of a change (touch), whole once WALK_TTL old.
// A query asks the exact names first (a table by the whole name and by the whole path, NFC and case alike; a whole path where the
// walk has not been also on the disk, each folder on its way plain and in the root, none passed over: exactOnDisk), then the
// words; what may not be listed (`keep`: a format the folder hides) is asked before the best are taken, the same file found
// twice once (the registry's), the first MOST_FOUND kept, `more` saying there were more. `pending` and the walk's progress say
// whether all of it was asked yet, apart from how many answered (01 §5: hasMoreMatches and coverage apart). A name of a secret by
// its kind (.env, a private key: SECRET_NAME) is in no list (the plan's Q4: they can be opened by their path, they are in no index).

/** The names a walk of a folder reads at most (folders and files together, every name read counted): 2.1's 200,000 a root (5,000 until 0.5.2). */
export const MOST_NAMES = 200_000;
/** How long a walk's names are kept before every level of it is read again in the background (ms): the watcher's news reads each level it names again before. */
export const WALK_TTL = 5 * 60_000;
/** The names a query lists at most. */
export const MOST_FOUND = 50;
/** How long a query waits for the walk of a folder at most (ms) before it answers what the walk found so far (`pending` then). */
export const WALK_WAIT = 250;
/** How long the walk reads before it gives the server its turn (ms). */
export const WALK_SLICE = 20;
/** How many levels the walk reads at once (a folder of 20,000 empty folders: 5.1 s one at a time on NTFS, this machine). */
export const WALK_PARALLEL = 8;

// Files that hold a secret by their name: an environment file, a private key, a credentials file of a tool.
const SECRET_NAME = /^(\.env(\..*)?|\.npmrc|\.netrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519)|.*\.(pem|key|p12|pfx|jks|keystore))$/i;
/** Whether a file named `name` is one nothing lists (the plan's Q4). */
export const secretName = (name) => SECRET_NAME.test(String(name));

/** A name or a path as the tables and the words compare it: NFC (a name the disk spells decomposed is the one typed), lower case. */
export const nameKey = (text) => String(text).normalize("NFC").toLowerCase();

/** The words of a query (lower case, NFC, blanks split them), at most four. */
export const wordsOf = (query) => nameKey(query ?? "").split(/\s+/).filter(Boolean).slice(0, 4);

const WORD_EDGE = /[^\p{L}\p{N}]/u;
// Whether position `at` of `text` begins a word: the start, after a mark that is no letter or digit, or a capital after a lower case letter.
const atEdge = (original, at) => at === 0 || WORD_EDGE.test(original[at - 1]) || (/\p{Ll}/u.test(original[at - 1]) && /\p{Lu}/u.test(original[at]));

/** How far apart the letters of `word` sit in `text` when taken in order (the least span past the word's length), or -1 when they do not. */
function scattered(text, word) {
  let at = -1;
  let first = -1;
  for (const letter of word) {
    at = text.indexOf(letter, at + 1);
    if (at < 0) return -1;
    if (first < 0) first = at;
  }
  return at - first + 1 - [...word].length;
}

/**
 * How well `word` (lower case) is found in a file: the name (`name`, its lower case `lowName`) first, then the path (`lowPath`): an
 * exact name or stem 1000, a name that begins with it 800, a word of it begun in the name 650, in the middle of the name 500, in a
 * folder's name 350 (begun) or 300, its letters in order in the name 200 less their span (two letters or more, close together: a span
 * of the word's length at most, three at least), in the path 100 less half of it (three letters or more, a span of twice its length
 * at most, so that a short word does not find every long path); -1 for none.
 */
export function wordScore(word, name, lowName, lowPath) {
  const dot = lowName.lastIndexOf(".");
  const stem = dot > 0 ? lowName.slice(0, dot) : lowName;
  if (lowName === word || stem === word) return 1000;
  if (lowName.startsWith(word)) return 800;
  const inName = lowName.indexOf(word);
  if (inName >= 0) return atEdge(name, inName) ? 650 : 500;
  const inPath = lowPath.indexOf(word);
  if (inPath >= 0) return inPath === 0 || lowPath[inPath - 1] === "/" ? 350 : 300;
  const length = [...word].length;
  if (length >= 2) {
    const span = scattered(lowName, word);
    if (span >= 0 && span <= Math.max(3, length)) return Math.max(150, 200 - span);
  }
  if (length >= 3) {
    const far = scattered(lowPath, word);
    if (far >= 0 && far <= length * 2) return Math.max(40, 100 - Math.floor(far / 2));
  }
  return -1;
}

// What a long name and a deep path take off a file's score: the shorter, the shallower ranks first.
const lengthTaken = (file) => Math.min(30, file.name.length * 0.3) + Math.min(20, (file.path.split("/").length - 1) * 2);

/**
 * How well a file (`file`: { path, name }, or a table's row with its keys made: lowName, lowPath, edge) answers `words` (wordsOf):
 * the mean of each word's score (every word must be found), less a little for a long name and a deep path so that the shorter, the
 * shallower ranks first; -1 when a word is not found.
 */
export function fileScore(file, words) {
  if (!words.length) return -1;
  const lowName = file.lowName ?? nameKey(file.name);
  const lowPath = file.lowPath ?? nameKey(file.path);
  const edge = file.edge ?? file.name.normalize("NFC");
  let total = 0;
  for (const word of words) {
    const score = wordScore(word, edge, lowName, lowPath);
    if (score < 0) return -1;
    total += score;
  }
  return total / words.length - lengthTaken(file);
}

const byScore = (a, b) => b.score - a.score || a.name.length - b.name.length || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
// The `most` best of rows offered (byScore's order), kept in a heap worst first: wants(score, row) says whether one would come in,
// add(score, row) puts it in (the worst out once full), sorted() the rows kept, best first, each { ...row, score }.
const createBest = (most) => {
  const heap = []; // { score, row }, the worst at 0
  // (a after b in byScore's order: a lower score, else a longer name, else a later path)
  const worse = (a, b) => a.score < b.score || (a.score === b.score && (a.row.name.length > b.row.name.length || (a.row.name.length === b.row.name.length && a.row.path > b.row.path)));
  const up = (at) => {
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (!worse(heap[at], heap[parent])) break;
      [heap[at], heap[parent]] = [heap[parent], heap[at]];
      at = parent;
    }
  };
  const down = (at) => {
    for (;;) {
      const left = at * 2 + 1;
      const right = left + 1;
      let worst = at;
      if (left < heap.length && worse(heap[left], heap[worst])) worst = left;
      if (right < heap.length && worse(heap[right], heap[worst])) worst = right;
      if (worst === at) return;
      [heap[at], heap[worst]] = [heap[worst], heap[at]];
      at = worst;
    }
  };
  return {
    wants: (score, row) => heap.length < most || worse(heap[0], { score, row }),
    add(score, row) {
      if (heap.length < most) {
        heap.push({ score, row });
        up(heap.length - 1);
      } else {
        heap[0] = { score, row };
        down(0);
      }
    },
    sorted: () => heap.map(({ score, row }) => ({ ...row, score })).sort(byScore),
  };
};

/**
 * The files of `files` ([{ path, name, ... }]) that answer `query`, best first (the score, then the shorter name, then the path),
 * at most `limit`: [{ ...file, score }]. `keep(file)`: whether a file that answers may be listed at all (① of the file tree's plan:
 * asked before the best are taken, so that those it leaves out take no place of the first `limit`).
 */
export function rankNames(files, query, { limit = MOST_FOUND, keep = null } = {}) {
  const words = wordsOf(query);
  if (!words.length) return [];
  const found = [];
  for (const file of files) {
    const score = fileScore(file, words);
    if (score >= 0 && (!keep || keep(file))) found.push({ ...file, score });
  }
  found.sort(byScore);
  return found.slice(0, Math.max(1, limit));
}

/**
 * A table of files by their names (2.1: 01 §5's light names table): each file by its key (a document's id, a path), and by its whole
 * name and its whole path (nameKey's: NFC, case alike) for the exact asks; each row's keys made once (lowName, lowPath, edge), so
 * that the words compare them without making them again for each query. { set(key, { path, name, id? }), delete(key), clear(),
 * get(key), named(nameKey), at(nameKey of a path), hasPath(path: as it is spelled), values(), size, version }.
 */
export function createNameTable() {
  const byKey = new Map();
  const byName = new Map(); // nameKey(name) -> a row, or the rows of that name
  const byPath = new Map(); // nameKey(path) -> a row, or the rows of that path (spelled in two ways)
  let version = 0;
  const put = (map, key, row) => {
    const at = map.get(key);
    if (!at) map.set(key, row);
    else if (Array.isArray(at)) at.push(row);
    else map.set(key, [at, row]);
  };
  const take = (map, key, row) => {
    const at = map.get(key);
    if (at === row) map.delete(key);
    else if (Array.isArray(at)) {
      const index = at.indexOf(row);
      if (index >= 0) at.splice(index, 1);
      if (at.length === 1) map.set(key, at[0]);
      else if (!at.length) map.delete(key);
    }
  };
  const listOf = (at) => (!at ? [] : Array.isArray(at) ? at : [at]);
  const remove = (key) => {
    const row = byKey.get(key);
    if (!row) return false;
    byKey.delete(key);
    take(byName, row.lowName, row);
    take(byPath, row.lowPath, row);
    version += 1;
    return true;
  };
  return {
    set(key, { path: relative, name, id = undefined }) {
      const before = byKey.get(key);
      if (before && before.path === relative && before.name === name && before.id === id) return;
      if (before) remove(key);
      const edge = name.normalize("NFC");
      const row = { key, path: relative, name, lowName: edge.toLowerCase(), lowPath: nameKey(relative), edge, ...(id ? { id } : {}) };
      byKey.set(key, row);
      put(byName, row.lowName, row);
      put(byPath, row.lowPath, row);
      version += 1;
    },
    delete: remove,
    clear() {
      byKey.clear();
      byName.clear();
      byPath.clear();
      version += 1;
    },
    get: (key) => byKey.get(key),
    named: (key) => listOf(byName.get(key)),
    at: (key) => listOf(byPath.get(key)),
    hasPath: (relative) => listOf(byPath.get(nameKey(relative))).some((row) => row.path === relative),
    values: () => byKey.values(),
    get size() {
      return byKey.size;
    },
    get version() {
      return version;
    },
  };
}

const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const depthOf = (relative) => (relative ? relative.split("/").length : 0);
const atOrBelow = (relative, dir) => relative === dir || dir === "" || relative.startsWith(`${dir}/`);

/**
 * The walk of a folder's names (above): its files kept in `table` (createNameTable's, by their paths), read level by level, breadth
 * first from the root, MOST_NAMES names at most (`most`: every name read counted, a folder's and a file's, those it passes over too).
 * What it enters and lists: 全部文件's rules (folder-entries.mjs dimName: no version store's, no dependency's folder; no link, entered
 * or listed; a dot folder as any), no folder the settings exclude or a .gitignore names (folder-scan.mjs rulesOf, asked by path
 * alone: `settings()` the folder's now), no file they name, no secret's name. `readLevel(dir, { readMost })` reads level `dir`
 * (posix, "" the root): folder-entries.mjs readLevelNames of it, its own folder no link (the tests' own).
 * Nothing is read until start(); then it runs while there is something to read (a level touched first, the shallowest first, then
 * the next of the queue), `parallel` levels at once (each read given half the room no read holds, so that they never read past
 * `most` together; one that had more than its half is read again by itself, with all of it), giving the server its turn every
 * `slice` ms. Past `most` it stops (its progress `partial`, reason
 * "budget"; the levels it did not reach kept in the queue, read once names gone leave room); a level that does not read is said
 * (gapReason's reason) and read again when touched; one gone (ENOENT) is let go with every level below it.
 * touch(paths): the levels of these paths (each one's folder, and itself where it is a level read) read again at the next run;
 * touch(null), or start() once `ttl` old: every level read again, the rules made again (the settings, the .gitignore files changed).
 * A level read again changes only what changed of its files; a folder no longer there or passed over now lets its levels go, a new
 * one is queued. Returns { table, start(), touch(paths), settled(ms), progress(), exactOnDisk(relative), close(), walks (how many whole
 * walks began), reads (how many levels were read), running }.
 */
export function createNameWalk({ root, settings = () => ({}), most = MOST_NAMES, readLevel = null, ttl = WALK_TTL, now = Date.now, slice = WALK_SLICE, parallel = WALK_PARALLEL }) {
  const table = createNameTable();
  const levels = new Map(); // dir -> { files: [path], dirs: Set of the dirs it entered, count (names read), cut (more than read) }
  const flying = new Map(); // dir -> its read on its way
  const later = new Set(); // dirs touched while their read was on its way: read again once it ends
  const alone = new Set(); // dirs that had more names than their share of the room: read again by themselves, with all of it
  let reserved = 0; // the names the reads on their way may still add
  const queued = new Set();
  let queue = [];
  let head = 0;
  let again = []; // the levels to read again (touched, or all of them), the shallowest first once sorted
  let againSorted = true;
  const againSet = new Set();
  const failed = new Map(); // dir -> why it did not read
  let count = 0;
  let cutLevels = 0;
  let rules = null;
  // The folders whose .gitignore `rules` holds (dir -> its load, a promise): made anew with `rules` (a whole walk), so that a level read
  // decides its names only once every folder above it is in (the review of 2.1: a whole walk reads eight levels at once, and a deep one
  // that landed before the root's read again listed what the root's .gitignore names).
  let loads = new Map();
  let started = false;
  let whole = false;
  let wholeAt = 0;
  let running = null;
  let closed = false;
  let walks = 0;
  let reads = 0;
  const waiters = new Set();
  const newRules = () => {
    rules = rulesOf(root, settings() ?? {});
    loads = new Map();
  };
  // Folder `dir`'s .gitignore taken into `rules` (`names`: what it holds, null: looked for on the disk), its load kept.
  const loadRules = (dir, names = null) => {
    const load = rules.load(dir, names).catch(() => {});
    loads.set(dir, load);
    return load;
  };
  // Every folder above `dir` (the root first; not `dir` itself) in `rules`: one not loaded yet looked for on the disk.
  const rulesAbove = (dir) => {
    const parts = dir ? dir.split("/") : [];
    const waits = [];
    for (let at = 0; at < parts.length; at++) {
      const base = parts.slice(0, at).join("/");
      waits.push(loads.get(base) ?? loadRules(base, null));
    }
    return Promise.all(waits);
  };

  const read = readLevel ?? (async (dir, options) => {
    const target = dir ? path.join(root, ...dir.split("/")) : root;
    if (dir) {
      // A folder of it swapped for a link since its parent was read: none of the walk's (a junction leads out of the root).
      const stat = await fsp.lstat(target);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw Object.assign(new Error("no folder"), { code: "ENOTDIR" });
    }
    return readLevelNames(target, options);
  });
  const enters = (child, name) => !dimName(name) && !rules.check(child, true, { names: false });
  const lists = (child, name) => !secretName(name) && !rules.check(child, false, { names: false });

  const enqueue = (dir) => {
    if (queued.has(dir)) return;
    queued.add(dir);
    queue.push(dir);
  };
  const dequeue = () => {
    while (head < queue.length) {
      const dir = queue[head++];
      if (queued.delete(dir)) {
        if (head > 1024 && head * 2 > queue.length) {
          queue = queue.slice(head);
          head = 0;
        }
        return dir;
      }
    }
    queue = [];
    head = 0;
    return undefined;
  };
  const markAgain = (dir) => {
    if (againSet.has(dir)) return;
    againSet.add(dir);
    again.push(dir);
    againSorted = false;
  };
  const nextAgain = () => {
    if (!againSorted) {
      again.sort((a, b) => depthOf(a) - depthOf(b));
      againSorted = true;
    }
    while (again.length) {
      const dir = again.shift();
      againSet.delete(dir);
      if (flying.has(dir)) later.add(dir);
      else if (levels.has(dir)) return dir;
    }
    return undefined;
  };
  // Level `dir` and every level below it let go (gone, passed over now): their files out of the table, their names out of the count.
  const drop = (dir) => {
    queued.delete(dir);
    failed.delete(dir);
    const level = levels.get(dir);
    if (!level) return;
    levels.delete(dir);
    for (const child of level.dirs) drop(child);
    for (const file of level.files) table.delete(file);
    count -= level.count;
    if (level.cut) cutLevels -= 1;
  };
  // Read level `dir` (again), `readMost` names at most (`share`: less than all the room there was, so that more is no budget's).
  // A level whose folder is no longer one its parent entered (let go while it was read) keeps nothing of it.
  const readDir = async (dir, readMost, share) => {
    let got;
    try {
      reads += 1;
      got = await read(dir, { readMost });
    } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
        if (dir) drop(dir);
        else for (const key of [...levels.keys()]) drop(key); // the root not there (a drive away): nothing of it listed
        if (!dir) failed.set("", gapReason(error, ""));
      } else failed.set(dir, gapReason(error, dir));
      return true;
    }
    if (closed) return;
    if (dir && !levels.get(parentOf(dir))?.dirs.has(dir)) return;
    if (got.more && share) {
      alone.add(dir);
      markAgain(dir);
    }
    failed.delete(dir);
    // Its own .gitignore (looked for on the disk where the names read are a part of the level's) and every one above it, of the rules
    // now: a whole walk begun meanwhile reads it again with its own.
    const mine = rules;
    await Promise.all([loadRules(dir, got.more ? null : got.entries.map((entry) => entry.name)), rulesAbove(dir)]);
    if (closed || rules !== mine || (dir && !levels.get(parentOf(dir))?.dirs.has(dir))) return;
    const before = levels.get(dir);
    const files = [];
    const dirs = [];
    for (const { name, kind } of got.entries) {
      if (kind === "symlink") continue;
      const child = dir ? `${dir}/${name}` : name;
      if (kind === "directory") {
        if (enters(child, name)) dirs.push(child);
      } else if (lists(child, name)) files.push({ path: child, name });
    }
    const kept = new Set(files.map((file) => file.path));
    for (const old of before?.files ?? []) if (!kept.has(old)) table.delete(old);
    for (const file of files) table.set(file.path, file);
    const entered = new Set(dirs);
    for (const old of before?.dirs ?? []) if (!entered.has(old)) drop(old);
    count += got.entries.length - (before?.count ?? 0);
    if (before?.cut) cutLevels -= 1;
    const cut = got.more && !share;
    if (cut) cutLevels += 1;
    levels.set(dir, { files: [...kept], dirs: entered, count: got.entries.length, cut });
    for (const child of dirs) if (!levels.has(child)) enqueue(child);
  };
  const landing = () => Promise.race(flying.values());
  // (`running` is set before the loop begins: one with nothing to read ends before its first await.)
  const run = () => {
    if (running || closed || !started) return running;
    let finished;
    running = new Promise((resolve) => { finished = resolve; });
    void (async () => {
      let tick = Date.now();
      try {
        for (;;) {
          if (closed) break;
          if (whole) {
            whole = false;
            wholeAt = now();
            walks += 1;
            newRules();
            again = [];
            againSet.clear();
            for (const dir of levels.keys()) markAgain(dir);
            if (!levels.size) enqueue("");
          }
          if (flying.size >= parallel) {
            await landing();
            continue;
          }
          let dir = nextAgain();
          if (dir === undefined && count + reserved < most) {
            dir = dequeue();
            // (Its first read on its way, queued again by its parent read again meanwhile: read again once it lands, never twice at once.)
            if (dir !== undefined && flying.has(dir)) {
              later.add(dir);
              continue;
            }
          }
          if (dir === undefined) {
            if (!flying.size) break;
            await landing();
            continue;
          }
          if (alone.has(dir) && flying.size) {
            // Read by itself: once the others landed, with all the room.
            markAgain(dir);
            await Promise.all(flying.values());
            continue;
          }
          const own = levels.get(dir)?.count ?? 0;
          const room = most - count - reserved + own;
          if (room <= 0) {
            // No room: a new level back to the front of the queue, for once names gone leave some; a level read before keeps what
            // it had (read again where the reads on their way hold the room alone).
            // (One read before with nothing to wait for: let be, the other levels to read again still read: the review of 2.1, the run
            // stopped there and left them, "running" with nothing running.)
            if (!levels.has(dir)) {
              queue.splice(head, 0, dir);
              queued.add(dir);
            } else if (flying.size) markAgain(dir);
            else continue;
            if (!flying.size) break;
            await landing();
            continue;
          }
          const byItself = alone.delete(dir) || room <= 256 || parallel <= 1;
          const readMost = byItself ? room : Math.ceil(room / 2);
          const holds = Math.max(0, readMost - own);
          reserved += holds;
          flying.set(dir, readDir(dir, readMost, !byItself).catch(() => {}).finally(() => {
            reserved -= holds;
            flying.delete(dir);
            if (later.delete(dir) && levels.has(dir)) markAgain(dir);
          }));
          if (Date.now() - tick > slice) {
            await new Promise((resolve) => setImmediate(resolve));
            tick = Date.now();
          }
        }
      } catch {
        // (A rule that does not read, a level that throws past what readDir catches: what was read stays; the next run goes on, once
        // the reads on their way landed.)
        await Promise.allSettled([...flying.values()]);
      } finally {
        // (No await here: a start() between the loop's end and `running` let go would find it running and its `whole` never read.)
        running = null;
        for (const wake of [...waiters]) wake();
        waiters.clear();
        finished();
      }
    })();
    return running;
  };
  const busy = () => whole || flying.size > 0 || again.length > 0 || (queued.size > 0 && count < most);

  return {
    table,
    /** Begin (or go on): the first time a whole walk; once `ttl` old, every level read again. */
    start() {
      if (closed) return;
      if (!started) {
        started = true;
        whole = true;
      } else if (now() - wholeAt > ttl) whole = true;
      run();
    },
    /** These paths changed (a file came, went or moved; null: anything): their levels read again at the next run. */
    touch(paths) {
      if (!started || closed) return;
      if (paths === null || paths === undefined) {
        whole = true;
        return;
      }
      for (const relative of paths) {
        if (relative === null) {
          whole = true;
          continue;
        }
        if (typeof relative !== "string") continue;
        if (levels.has(relative)) markAgain(relative);
        const parent = parentOf(relative);
        if (relative && levels.has(parent)) markAgain(parent);
      }
    },
    /** Resolves once the walk has nothing more to read, or after `ms`, whichever is first. */
    settled(ms = WALK_WAIT) {
      if (!running) return Promise.resolve();
      return new Promise((resolve) => {
        const wake = () => {
          clearTimeout(timer);
          waiters.delete(wake);
          resolve();
        };
        const timer = setTimeout(wake, Math.max(0, ms));
        waiters.add(wake);
      });
    },
    /**
     * Where it stands: { state ("idle": never started; "running"; "complete"; "partial": stopped short, `reasons` say why: "budget"
     * past its limit, "denied", "io", "offline"), read (the names it read), files (the files it lists), reasons }.
     */
    progress() {
      const reasons = [];
      if (cutLevels > 0 || (queued.size > 0 && count >= most)) reasons.push("budget");
      for (const reason of new Set(failed.values())) reasons.push(reason);
      const state = !started ? "idle" : running || busy() ? "running" : reasons.length ? "partial" : "complete";
      return { state, read: count, files: table.size, reasons };
    },
    /**
     * The file at whole path `relative` (posix, of the root) where the walk would list it, looked up on the disk: { path (as its folder
     * spells it), name } or null. Each part on its way a plain folder (no link, no junction), in the root (its real path the root's real
     * path and the same parts: a short name, GIT~1, is none), none the walk does not enter, the file itself one it lists; "." and ".."
     * never. The walk's rules (the .gitignore files of the folders on its way read where the walk did not).
     */
    async exactOnDisk(relative) {
      if (closed || !relative || !goodLevel(relative)) return null;
      if (!rules) newRules();
      const parts = relative.split("/");
      let dir = "";
      for (let at = 0; at < parts.length; at++) {
        const name = parts[at];
        const child = dir ? `${dir}/${name}` : name;
        const stat = await fsp.lstat(path.join(root, ...child.split("/"))).catch(() => null);
        if (!stat || stat.isSymbolicLink()) return null;
        // Every .gitignore above it in the rules now (a whole walk begun meanwhile makes them anew; the walk's levels hold none of a
        // rules made since: the review of 2.1).
        for (let asked = null; asked !== rules;) {
          asked = rules;
          await rulesAbove(child);
        }
        if (closed) return null;
        if (at === parts.length - 1 ? !stat.isFile() || !lists(child, name) : !stat.isDirectory() || !enters(child, name)) return null;
        dir = child;
      }
      try {
        const [realRoot, real] = await Promise.all([fsp.realpath(root), fsp.realpath(path.join(root, ...parts))]);
        const inner = path.relative(realRoot, real);
        if (!inner || inner === ".." || inner.startsWith(`..${path.sep}`) || path.isAbsolute(inner)) return null; // (a name of its own may begin "..": "..notes/a.md")
        const spelled = inner.split(path.sep).join("/");
        if (nameKey(spelled) !== nameKey(relative)) return null;
        return { path: spelled, name: spelled.slice(spelled.lastIndexOf("/") + 1) };
      } catch {
        return null;
      }
    },
    async close() {
      closed = true;
      for (const wake of [...waiters]) wake();
      await running?.catch(() => {});
    },
    get walks() {
      return walks;
    },
    get reads() {
      return reads;
    },
    get running() {
      return Boolean(running);
    },
  };
}

/**
 * The files of `root` as one walk reads them through (createNameWalk, to its end): { files: [{ path, name }], incomplete } (`incomplete`:
 * it stopped at `most` names, or a level did not read), breadth first from the root. The command line's and the tests' (the runtime
 * keeps its walk: createFolderNames).
 */
export async function walkNames(root, { most = MOST_NAMES, settings = {}, readLevel = null } = {}) {
  const walk = createNameWalk({ root, most, settings: () => settings, readLevel, slice: Infinity });
  walk.start();
  while (walk.running) await walk.settled(60_000);
  const files = [...walk.table.values()].map(({ path: relative, name }) => ({ path: relative, name }));
  const { reasons } = walk.progress();
  await walk.close();
  return { files, incomplete: reasons.length > 0 };
}

// The whole query as a name or a path is asked of the tables (blanks as one, backslashes as slashes, no leading ./ or /).
const wholeOf = (query) => nameKey(String(query ?? "").replace(/\s+/g, " ").trim());
const asPath = (whole) => whole.replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/^\/+/, "");

/**
 * A folder's names: `docs()` the documents the column lists (createNameTable's, by their ids: the tree's index's, kept as it changes;
 * none: no table), `registered()` other files of the registry by their path ([{ path, name, id }]: those opened by their path), `ready()`
 * whether the registry is open (not yet, the answer is `pending` and neither is asked), `complete()` whether the folder's first full
 * read is done (C1: not yet, `pending` too, the registry's files so far found), `seen()` the 全部文件 levels listed (./folder-entries.mjs
 * createFolderEntries: its `seen` and `seenVersion`), `walker` (createNameWalk's: `settings()`, `most`, `ttl`, `readLevel` make one
 * when none is given), `previewed(file)` whether a file of the walk is one `previews` lists (by default a picture's, a PDF's, a sound's, a
 * video's name: src/shared/format-rows.mjs previewOf). Returns { find(query, { all, previews, limit, keep, wait }), touch(paths), warm(),
 * close(), walk }.
 * find: the files answering `query`, the documents always, with `all` the walk's and the levels seen too, with `previews` and no `all`
 * the walk's previewed files alone (a folder's 文档 has no 全部文件, and its pictures, PDFs, sounds and videos are no record's, the plan's
 * D2); a file in two of them once, the documents' first. The walk is waited for `wait` ms at most. { results: [{ path, name, score, id? }],
 * pending (the registry not open yet, not read whole yet, the walk on its way: ask again), cut (the walk stopped at its limit), more?
 * (more answered than `limit`), walk? (its progress: createNameWalk's, with `all` or `previews`) }.
 */
export function createFolderNames({ root, docs = null, registered = () => [], ready = () => true, complete = () => true, seen = null, walker: given = null, settings = () => ({}), most = MOST_NAMES, ttl = WALK_TTL, now = Date.now, readLevel = null, wait = WALK_WAIT, previewed = (file) => Boolean(previewOf(file.name)) }) {
  const walker = given ?? createNameWalk({ root, settings, most, ttl, now, readLevel });
  const seenTable = createNameTable();
  const seenLevels = new Map(); // level -> the files array of it taken in
  let seenAt = null;
  let closed = false;

  // The levels 全部文件 listed, as a table (taken in again level by level once they changed).
  const seenNow = () => {
    const source = seen?.();
    if (!source) return null;
    if (source.seenVersion === seenAt) return seenTable;
    const levels = source.seen;
    for (const [dir, files] of [...seenLevels]) {
      if (levels.get(dir) === files) continue;
      for (const file of files) seenTable.delete(file.path);
      seenLevels.delete(dir);
    }
    for (const [dir, files] of levels) {
      if (seenLevels.has(dir)) continue;
      for (const file of files) if (!secretName(file.name)) seenTable.set(file.path, file);
      seenLevels.set(dir, files);
    }
    seenAt = source.seenVersion;
    return seenTable;
  };

  return {
    async find(query, { all = false, previews = false, limit = MOST_FOUND, keep = null, wait: waitFor = wait } = {}) {
      if (closed) return { results: [], pending: false, cut: false };
      const words = wordsOf(query);
      const walking = all || previews;
      if (walking) {
        walker.start();
        await walker.settled(waitFor);
        if (closed) return { results: [], pending: false, cut: false };
      }
      const known = ready();
      const progress = walking ? walker.progress() : null;
      const pending = !known || !complete() || progress?.state === "running";
      const cut = Boolean(progress?.reasons.includes("budget"));
      const said = { pending, cut, ...(progress ? { walk: progress } : {}) };
      if (!words.length) return { results: [], ...said };

      const docTable = known && docs ? docs() : null;
      const others = known ? registered().map((file) => ({ ...file, lowName: nameKey(file.name), lowPath: nameKey(file.path), edge: file.name.normalize("NFC") })) : [];
      const otherPaths = new Set(others.map((file) => file.path));
      const seenTable = all ? seenNow() : null;
      const walkTable = walking ? walker.table : null;
      const claimed = (relative) => Boolean(docTable?.hasPath(relative)) || otherPaths.has(relative);
      const wanted = (row) => !claimed(row.path) && (all || previewed(row));
      const whole = wholeOf(query);
      const wholePath = asPath(whole);
      // The best `top + 1` kept so far (`more`: one past `top` was kept), worst first: `keep` asked only of a row that would come in, so
      // that a query every name answers (n-0.md in a folder of 160,000 notes) costs its scores and no more (2.1: 200 ms a key there).
      const top = Math.max(1, limit);
      const best = createBest(top + 1);
      // The exact names (the whole name, the whole path) rank as an exact name does, however many words they are.
      const exact = (row) => (row.lowName === whole || row.lowPath === wholePath ? 1000 - lengthTaken(row) : -1);
      const ask = (row, score = Math.max(fileScore(row, words), exact(row))) => {
        if (score < 0 || !best.wants(score, row)) return;
        if (keep && !keep(row)) return;
        best.add(score, row);
      };
      // A whole path none of the lists has (the walk has not been there yet, or stopped short of it): looked up on the disk, by its rules.
      const listed = (table, test) => (table ? table.at(wholePath).some(test) : false);
      if (all && wholePath.includes("/") && !listed(docTable, () => true) && !others.some((row) => row.lowPath === wholePath) && !listed(walkTable, wanted) && !listed(seenTable, (row) => !claimed(row.path))) {
        const typed = String(query ?? "").replace(/\s+/g, " ").trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/^\/+/, "");
        const there = await walker.exactOnDisk(typed);
        if (closed) return { results: [], pending: false, cut: false };
        if (there && !claimed(there.path)) ask({ ...there, lowName: nameKey(there.name), lowPath: nameKey(there.path), edge: there.name.normalize("NFC") }, 1000 - lengthTaken(there));
      }
      // Each list by its reach, a file of more than one the first's (the documents', the files opened by their path, the walk's, the
      // levels 全部文件 listed).
      if (docTable) for (const row of docTable.values()) ask(row);
      for (const row of others) ask(row);
      if (walkTable) for (const row of walkTable.values()) if (wanted(row)) ask(row);
      const walked = (row) => Boolean(walkTable) && all && walkTable.hasPath(row.path);
      if (seenTable) for (const row of seenTable.values()) if (!claimed(row.path) && !walked(row)) ask(row);
      const ranked = best.sorted();
      const results = ranked.slice(0, top).map(({ key, lowName, lowPath, edge, ...file }) => file);
      return { results, ...said, ...(ranked.length > top ? { more: true } : {}) };
    },
    /** The disk's files are told changed (these paths: a file came, went or moved; null: anything): the walk reads their levels again once asked. */
    touch(paths = null) {
      walker.touch(paths);
    },
    /** Start the walk before it is asked for (the panel was opened): not waited for. */
    warm() {
      if (!closed) walker.start();
    },
    async close() {
      closed = true;
      await walker.close();
    },
    walk: walker,
    /** How many whole walks were made. */
    get walks() {
      return walker.walks;
    },
  };
}
