// The rows of a level from its names (docs/folders.md "A level from its names"; the large folders' plan, 3.3): while a local folder is
// being read (./folder-discover.mjs), what a level lists before the registry has its files, so that a folder of 30,000 folders just added
// has its first level there as soon as it is read, and any folder opens at once.
//
// Two facts of a folder, kept apart:
//   - it holds a document the column lists: said by the registry (its index of the column's tree, the owner's `holds`), or before that by
//     a file's name in a level read (`marks`). Once known it is never unsaid by the read that found it;
//   - it is read whole, every folder below it too: the discovery's word (answer()).
// A folder of which neither is known yet is a row like any other. One read whole that holds nothing is not listed, as ever; where it was a
// row already (`kept`: listed before it was known), it stays one until its level settles: when every folder of the level has its answer
// and the workbench has said that nobody is at work there (word(): nothing scrolled, dragged, chosen, named again, no menu open, no focus
// of the keyboard in it), the empty ones go in one change, the level's version (`stamp`) with them. The server holds them, not the page: a
// level of more than 300 rows is read a page at a time by its version, and one that moved would begin again under who scrolls it.
// An empty folder that is open stays until it is closed. A page that says nothing (closed, asleep, one of an older Gallery) holds nothing
// for longer than ALONE_AFTER. A folder read as empty the last time (`remember`) and not read again yet is not a row meanwhile, so that
// a column opened again does not show for a moment what it left out before.
//
// No disk but what `remember` keeps, no registry: the owner (./folder-runtime.mjs) hands it the discovery and the words above.

import { readFile } from "node:fs/promises";

/** How long a level that is read waits for what its folders hold before it is answered (ms): the first level, any other. */
export const ROOT_MORE = 200;
export const LEVEL_MORE = 100;
/** How long the read of a level itself is waited for: past it the level is answered as being read, and told once it is. */
export const READ_WAIT = 200;
/** How soon after its last folder's answer a level may settle at the earliest: every window that shows it has had time to say it is busy. */
export const SETTLE_AFTER = 500;
/** How long a page's word holds a level, and how long one that no page says anything of waits before it settles by itself. */
export const ALONE_AFTER = 90_000;
/** How long the levels asked for wait before they are looked at again as folders are read (one look for all of them). */
export const LOOK_EVERY = 150;
/** The levels remembered at most (ASKED_MOST), the pages one is held by (PAGES_MOST), the folders remembered as empty (EMPTY_MOST). */
export const ASKED_MOST = 2000;
export const PAGES_MOST = 20;
export const EMPTY_MOST = 5000;

/** What `remember.save` kept in `file` ({ version: 1, dirs: { level: [names] } }): the map; an empty one where there is none that reads. */
export async function readEmpty(file) {
  try {
    const { version, dirs } = JSON.parse(await readFile(file, "utf8"));
    if (version !== 1 || !dirs || typeof dirs !== "object") return new Map();
    return new Map(Object.entries(dirs).filter(([, kids]) => Array.isArray(kids)).map(([dir, kids]) => [dir, new Set(kids)]));
  } catch {
    return new Map();
  }
}

const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
const atOrBelow = (relative, dir) => relative === dir || relative.startsWith(`${dir}/`);

/**
 * `discovery()`: the folder's discovery now (null: none). `lists(relative, format)`: whether the column lists that file. `holds(dir)`:
 * whether the column lists folder `dir` already (the registry's index). `tell(dirs)`: levels to read again. `remember`: what a read found
 * empty, kept for the next one (recalled()): { save(map: level -> the names), folders(): the folders the last whole read read, null before one }.
 * `waits`: the tests' own ({ root, level, read, settle, alone, look }).
 */
export function createLevelNames({ discovery, lists, holds, tell, remember = null, waits = {}, now = Date.now }) {
  const wait = { root: ROOT_MORE, level: LEVEL_MORE, read: READ_WAIT, settle: SETTLE_AFTER, alone: ALONE_AFTER, look: LOOK_EVERY, ...waits };
  const names = new Map(); // level -> what was read of it (readLevel's), until the registry has its files
  let late = new Map(); // level -> the files the registry leaves out for now (reconcile's `deferred`): [[relative path, format]]
  let marks = new Map(); // level -> the folders right in it that hold a listed file, by the names above
  const asked = new Map(); // level -> { kept (the folders listed before they were known), silent (those remembered as empty), ready, readyAt, pages, timer }
  const stamps = new Map(); // level -> the last change of what its names list (a count of all of them, never given back: a version names one list)
  let changes = 0;
  const unread = new Set(); // the levels answered before they were read
  let waiting = new Set(); // the levels being answered, each with the folders it still waits for
  let remembered = new Map();
  let looking = null;
  let begun = false; // whether the first level was answered once
  let rootAt = null; // when it was read: its first answer's wait counts from then, the ask on its way meanwhile
  let remembering = null;
  let closed = false;

  const bump = (dir) => stamps.set(dir, ++changes);
  const marked = (dir) => Boolean(marks.get(parentOf(dir))?.has(dir));
  const isKept = (dir) => Boolean(asked.get(parentOf(dir))?.kept.has(dir));
  const levelAt = (dir) => {
    let level = asked.get(dir);
    if (!level) {
      asked.set(dir, (level = { kept: new Set(), silent: new Set(), ready: false, readyAt: 0, pages: new Map(), timer: null }));
      if (asked.size > ASKED_MOST) for (const [each, old] of asked) if (each !== dir && !old.kept.size && !old.silent.size) { asked.delete(each); break; }
      recall();
    }
    return level;
  };

  // The folders above the first of `files` the column lists, each held by a name from now on, up to the first one that is already (an old
  // Gallery document's, a folder that is a document, from the one above it). `news`: a row that comes by it is a change of its level.
  const mark = (files, news = true) => {
    const file = (files ?? []).find(([relative, format]) => lists(relative, format));
    if (!file) return;
    for (let dir = parentOf(file[1] === "gallery-legacy" ? parentOf(file[0]) : file[0]); dir; dir = parentOf(dir)) {
      const parent = parentOf(dir);
      let kids = marks.get(parent);
      if (!kids) marks.set(parent, (kids = new Set()));
      if (kids.has(dir)) return;
      kids.add(dir);
      if (news && asked.has(parent) && !isKept(dir)) bump(parent);
    }
  };

  // ---------- a level's answer ----------
  // What is known of folder `dir`: "holds", "empty", "pending" (to be read still), "unsaid" (not read, and not on its way).
  const known = (dir, run = discovery()) => {
    if (holds(dir) || marked(dir)) return "holds";
    const said = run ? run.answer(dir) : "unsaid";
    return said === "read" ? "empty" : said;
  };
  const wasEmpty = (dir) => Boolean(remembered.get(parentOf(dir))?.has(nameOf(dir)));
  const within = (promise, ms, otherwise = null) => {
    let timer;
    return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(otherwise), Math.max(0, ms)); timer.unref?.(); })]).finally(() => clearTimeout(timer));
  };
  /**
   * Level `dir` asked for: read before anything else, and answered once it is (READ_WAIT at most) and once every folder in it has its
   * answer (those listed already need none), or ROOT_MORE, LEVEL_MORE later. `taken`: a promise of what was read being in the registry (or
   * null): waited for as long, where nothing more is being read, and by the first level's first answer in any case: an ordinary folder is
   * read whole by then, and answered as it is once it is read. Resolves to the discovery's word ("read",
   * "failed", "absent", "closed"), "waiting" (not read by then: told once it is), or null (no discovery).
   */
  async function front(dir, { taken = null } = {}) {
    const run = discovery();
    if (!run) return null;
    const read = run.want(dir);
    const said = await within(read, wait.read, "waiting");
    if (said === "waiting" && !unread.has(dir)) {
      unread.add(dir);
      void read.then(() => { if (unread.delete(dir) && !closed) tell([dir]); });
    }
    if (said !== "read") return said;
    const until = dir ? now() + wait.level : (begun ? now() : rootAt ?? now()) + wait.root;
    const pending = new Set(run.left(dir).filter((kid) => !isKept(kid) && !wasEmpty(kid) && known(kid, run) === "pending"));
    if (pending.size) {
      let one;
      const all = new Promise((resolve) => { one = { pending, resolve }; });
      waiting.add(one);
      await within(all, until - now());
      waiting.delete(one);
    }
    if (!dir && !begun && run.running()) await within(run.settled(), until - now());
    if (!dir) begun = true;
    const registered = run.running() ? null : taken?.();
    if (registered) await within(registered, until - now());
    return said;
  }
  // Those waiting whose folders all have their answer now, answered.
  const answered = () => {
    for (const one of waiting) {
      for (const kid of one.pending) {
        if (known(kid) === "pending") break;
        one.pending.delete(kid);
      }
      if (!one.pending.size) {
        waiting.delete(one);
        one.resolve();
      }
    }
  };

  // ---------- settling ----------
  const openAt = (level) => {
    const open = new Set();
    for (const page of level.pages.values()) for (const dir of page.open) open.add(dir);
    return open;
  };
  // The empty folders of level `dir` taken out, but those a page has open: one change, told once.
  const settle = (dir, level) => {
    const open = openAt(level);
    const run = discovery();
    const gone = [...level.kept].filter((kid) => !open.has(kid) && known(kid, run) === "empty");
    for (const kid of gone) {
      level.kept.delete(kid);
      for (const each of [...asked.keys()]) if (atOrBelow(each, kid)) drop(each);
    }
    if (![...level.kept].some((kid) => known(kid, run) === "empty")) {
      level.ready = false;
      level.pages.clear();
    }
    if (!gone.length) return;
    bump(dir);
    tell([dir]);
  };
  const drop = (dir) => {
    clearTimeout(asked.get(dir)?.timer);
    asked.delete(dir);
  };
  // Level `dir`, every folder's answer known: settled now where every page of it is at rest, or looked at again when that may be so.
  const attempt = (dir) => {
    const level = asked.get(dir);
    if (!level) return;
    clearTimeout(level.timer);
    level.timer = null;
    if (closed || !level.ready) return;
    const at = now();
    let next = level.readyAt + wait.alone;
    for (const [page, word] of level.pages) {
      if (word.until <= at) level.pages.delete(page);
      else next = Math.max(next, word.until);
    }
    const pages = [...level.pages.values()];
    const said = pages.length > 0 && pages.every((page) => page.rest);
    const due = said ? level.readyAt + wait.settle : next;
    if (at >= due) {
      settle(dir, level);
      if (!level.ready) return;
    }
    // (Settled but for what is open, or held: again when the first word of a page runs out, or once its time has come.)
    const again = at >= due ? Math.min(...[...level.pages.values()].map((page) => page.until), at + wait.alone) : due;
    level.timer = setTimeout(() => attempt(dir), Math.max(20, again - at));
    level.timer.unref?.();
  };
  // The levels asked for looked at again: which have every folder's answer now, which can settle; the pages told of those.
  const look = () => {
    clearTimeout(looking);
    looking = null;
    if (closed) return;
    const run = discovery();
    const news = new Set();
    for (const [dir, level] of asked) {
      for (const kid of level.silent) {
        const said = known(kid, run);
        if (said === "pending") continue;
        level.silent.delete(kid);
        if (said === "empty") continue;
        bump(dir); // holding something after all, or not read this time: a row
        news.add(dir);
      }
      let pending = false;
      let empty = false;
      for (const kid of level.kept) {
        if (holds(kid)) { level.kept.delete(kid); continue; }
        const said = known(kid, run);
        if (said === "pending") pending = true;
        else if (said === "empty") empty = true;
      }
      const ready = empty && !pending;
      if (ready === level.ready) continue;
      level.ready = ready;
      if (!ready) { level.pages.clear(); clearTimeout(level.timer); level.timer = null; continue; }
      level.readyAt = now();
      news.add(dir);
      attempt(dir);
    }
    answered();
    if (news.size) tell([...news]);
  };
  const lookSoon = () => {
    if (looking || closed || !asked.size) return;
    looking = setTimeout(look, wait.look);
    looking.unref?.();
  };

  // ---------- what was empty the last time ----------
  // Of the levels asked for (now, or before and remembered since), the folders the last whole read found nothing in, kept for the next
  // time the folder is read from the start (Gallery started again, its runtime let go and made again).
  const recall = () => {
    if (!remember || remembering || closed) return;
    remembering = setTimeout(() => {
      remembering = null;
      const folders = remember.folders();
      const run = discovery();
      if (closed || !folders || !run || run.running()) return;
      const next = new Map();
      let count = 0;
      for (const dir of folders) {
        const parent = parentOf(dir);
        if (!dir || count >= EMPTY_MOST || !(asked.has(parent) || remembered.has(parent)) || holds(dir) || marked(dir)) continue;
        if (!next.has(parent)) next.set(parent, new Set());
        next.get(parent).add(nameOf(dir));
        count++;
      }
      const text = (map) => JSON.stringify([...map].map(([dir, kids]) => [dir, [...kids].sort()]).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
      if (text(next) === text(remembered)) return;
      remembered = next;
      remember.save(next);
    }, 1000);
    remembering.unref?.();
  };

  return {
    front,
    /** Level `dir` read by the discovery (`level`: readLevel's): its names known from now on. */
    read(dir, level) {
      if (!dir) rootAt ??= now();
      names.set(dir, level);
      mark(level.files);
      if (asked.has(dir)) bump(dir);
      answered();
      lookSoon();
    },
    /** Something of the folder's read changed that no level read says (one that failed, the budget spent). */
    changed() {
      answered();
      lookSoon();
    },
    /**
     * The registry has what the discovery gave out so far (a take ended), but `files` ([[relative path, format]]) it left out for now:
     * the names of the levels taken are let go, the folders they held are the registry's to say.
     */
    taken(files = []) {
      const run = discovery();
      const touched = new Set([...late.keys()]);
      late = new Map();
      for (const file of files) {
        const dir = parentOf(file[0]);
        if (!late.has(dir)) late.set(dir, []);
        late.get(dir).push(file);
        touched.add(dir);
      }
      for (const dir of [...names.keys()]) {
        if (run?.stateOf(dir) === "held") continue;
        names.delete(dir);
        touched.add(dir);
      }
      const before = marks;
      marks = new Map();
      for (const level of names.values()) mark(level.files, false);
      for (const own of late.values()) mark(own, false);
      for (const dir of touched) if (asked.has(dir)) bump(dir);
      // A folder a name held that the registry does not (its one file gone meanwhile): a row still, until its level settles.
      for (const [dir, level] of asked) for (const kid of before.get(dir) ?? []) if (!marked(kid) && !holds(kid)) level.kept.add(kid);
      lookSoon();
    },
    /** What was found empty the last time (`remember.save`'s map), as the folder is opened. */
    recalled(map) {
      remembered = map;
    },
    /** The folder read whole (its first read done, or a refresh's): what was found empty remembered, the levels looked at now. */
    whole() {
      look();
      recall();
    },
    /** The folders of level `dir` to list besides the registry's: those holding a file by its name, and those not known yet when it was first listed. */
    folders(dir) {
      const run = discovery();
      const level = levelAt(dir);
      for (const kid of run?.left(dir) ?? []) {
        if (level.kept.has(kid)) continue;
        const said = known(kid, run);
        if (said === "holds" || said === "empty") continue;
        if (said === "pending" && wasEmpty(kid)) { level.silent.add(kid); continue; }
        level.silent.delete(kid);
        level.kept.add(kid);
        lookSoon();
      }
      return [...new Set([...level.kept, ...(marks.get(dir) ?? [])])];
    },
    /** The files of level `dir` the column lists that were read and that the registry may not have yet: [[relative path, format]]. */
    files(dir) {
      return [...(names.get(dir)?.files ?? []), ...(late.get(dir) ?? [])].filter(([relative, format]) => format !== "gallery-legacy" && lists(relative, format));
    },
    /** Whether folder `dir` is listed by its names alone (folders()). */
    has: (dir) => dir !== "" && (marked(dir) || isKept(dir)),
    /** The folders `folders` (a set's has, size and iteration) with those listed by their names alone. */
    over(folders) {
      let any = marks.size > 0;
      if (!any) for (const level of asked.values()) if (level.kept.size) { any = true; break; }
      if (!any) return folders;
      const more = () => {
        const out = new Set();
        for (const kids of marks.values()) for (const kid of kids) if (!folders.has(kid)) out.add(kid);
        for (const level of asked.values()) for (const kid of level.kept) if (!folders.has(kid)) out.add(kid);
        return out;
      };
      return {
        has: (dir) => folders.has(dir) || marked(dir) || isKept(dir),
        get size() { return folders.size + more().size; },
        *[Symbol.iterator]() { yield* folders; yield* more(); },
      };
    },
    /** A word of level `dir`'s version: another once what its names list changed (0: nothing of it is the names'). */
    stamp: (dir) => stamps.get(dir) ?? 0,
    /** Whether level `dir` holds empty folders back until the pages that show it are at rest. */
    unsettled: (dir) => asked.get(dir)?.ready === true,
    /** Page `page`'s word of level `dir`: whether nobody is at work there (`rest`), and which of its folders it has open. */
    word(page, dir, { rest = false, open = [] } = {}) {
      const level = asked.get(dir);
      if (!level?.ready) return;
      level.pages.delete(page);
      level.pages.set(page, { rest: Boolean(rest), open: new Set(open), until: now() + wait.alone });
      if (level.pages.size > PAGES_MOST) level.pages.delete(level.pages.keys().next().value);
      attempt(dir);
    },
    /** Folder `dir` gone (moved away, deleted): no row of its names any more. */
    forget(dir) {
      const parent = parentOf(dir);
      const level = asked.get(parent);
      for (const each of [...asked.keys()]) if (atOrBelow(each, dir)) drop(each);
      if (!level?.kept.delete(dir)) return;
      bump(parent);
      tell([parent]);
    },
    /** What it keeps now (the tests'). */
    state: () => ({ names: names.size, asked: asked.size, kept: [...asked].filter(([, level]) => level.kept.size).map(([dir, level]) => [dir, [...level.kept]]), waiting: waiting.size, unread: unread.size, timers: [...asked.values()].filter((level) => level.timer).length }),
    close() {
      closed = true;
      clearTimeout(looking);
      clearTimeout(remembering);
      for (const level of asked.values()) clearTimeout(level.timer);
      for (const one of waiting) one.resolve();
      waiting = new Set();
      asked.clear();
      names.clear();
    },
  };
}
