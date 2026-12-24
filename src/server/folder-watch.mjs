import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { withinAny } from "./folder-look.mjs";
import { entryKind, readDirents, skippedName } from "./folder-scan.mjs";
import { threadWatch } from "./watch-thread.mjs";

// The watcher of a local folder (docs/folders.md "Watching"): node's fs.watch, its news told as the path
// that changed, relative to the folder and posix (`changed(relative)`), or null where it cannot say which
// (an event of the root without a name: everything is read again). What the folder's rules pass over by name
// (a dot name, node_modules, a build's output: ./folder-scan.mjs skippedName) is skipped here, except for
// .gitignore itself: the runtime needs it to update the listing.
// Where: one recursive watch on Windows and macOS (ReadDirectoryChangesW, FSEvents; on Windows it holds the
// folder, which cannot be renamed while it runs: docs/folders.md says so; where the system has no more watches,
// ENOSPC, the folder read again every `every` ms, said once: `onPoll`; on Windows in a thread of its own: ./watch-thread.mjs), and on Linux (and wherever a recursive
// watch is refused) one watch a folder. Since 0.5.2 (③ of the file tree's plan, "Linux"; 0.5.1 read the whole
// folder again at once, readdirSync, as it started and after every rename in it, and the whole of it every 5 s
// once out of watches) it walks nothing of its own: the root is watched as it starts, a folder below it once the
// runtime is about to read it (addDirs: its discovery's levels, a batch's read of a folder come or renamed, a
// level 全部文件 lists), so that what changes while it is read is news; one gone, renamed away or read anew
// let go (dropDirs). Where the system has no more watches (ENOSPC: Linux's inotify limit; too many open) or a
// watch fails while it runs, it is `degraded`: the watches of the levels the runtime keeps (`keep()`: the root,
// the folders of the documents open, the levels the column and 全部文件 show) alone, every other let go, and those
// levels looked at again every `recheckEvery` ms (RECHECK_EVERY: their names, and the size and time of their
// files, against what they held before: a difference told as news of that name), never the whole folder.

/** How often a folder watched in part (degraded) has the levels it keeps looked at again (ms). */
export const RECHECK_EVERY = 30_000;
/** The levels a folder watched in part keeps at most (their watches, their checks), the root and the first of `keep()`'s. */
export const KEEP_MOST = 512;
/** A level of at most this many names kept by a folder watched in part has its files' size and time compared too (a larger one, its names alone). */
export const RECHECK_STAT_MOST = 1000;
/** Windows: how many folders' own reads the recursive watch tells of while the whole folder is read, before it is let go until that read is over. */
export const OWN_READS_MOST = 500;
/** A watch that fails again and again is made again after a while twice as long each time, this many times the first at most (five minutes). */
const RETRY_LONGEST = 60;
/** The system's words for a watch it has no more of (Linux's inotify limit; too many open). */
const NO_MORE = new Set(["ENOSPC", "EMFILE", "ENFILE"]);

/**
 * A level as a folder watched in part looks at it again: a Map of each name to its facts ("d" a folder, "l" a link, else a file's size
 * and time where the level holds RECHECK_STAT_MOST names at most). Throws the system's error where the folder does not list.
 */
export async function levelFacts(target) {
  const entries = await readDirents(target);
  const stat = entries.length <= RECHECK_STAT_MOST;
  const facts = new Map();
  for (const entry of entries) {
    const kind = entryKind(entry);
    if (kind === "directory") facts.set(entry.name, "d");
    else if (kind === "symlink") facts.set(entry.name, "l");
    else if (!stat) facts.set(entry.name, "f");
    else {
      const found = await fsp.lstat(path.join(target, entry.name)).catch(() => null);
      facts.set(entry.name, found ? `f:${found.size}:${found.mtimeMs}` : "f");
    }
  }
  return facts;
}

/**
 * Watch folder `root`: `changed(relative | null)`. `platform`: the system it watches as (the tests' "linux" on Windows); `folders`: one watch
 * a folder (Linux's way, or the tests'); `watch`: another than fs.watch (the tests' own: one that throws ENOSPC); `every`: the recursive watch's polling
 * where it has none. `passed(relative)`: the news left out by name, told to it alone (A4's 「全部文件」, which lists a dot folder's level:
 * ./folder-entries.mjs). `read(relative)`: whether it is a folder the runtime has read (0.5.4): on Windows a folder's own "change" is not told
 * then. It says that its times or attributes moved, and reading it moves one of them (the time of its last access, noted by the disk at most
 * once an hour): a folder of 100,000 folders added after an hour's rest told of every one as it was read, and each was read again with all
 * below it. What is made, written, renamed or deleted in it is told by its own name. `whole()`: whether the runtime reads the whole folder
 * now. Each such event costs up to 0.4 ms of a processor before it comes here at all (node looks its path up on the disk): past
 * `ownMost` of them in one whole read the watch is let go, and taken up again as the read is over (resume()). `known(relative, seen)`: whether
 * Gallery has a file as it is ({ size, mtimeMs, ino }): asked of one whose "change" was no change since the watch began (something read it:
 * ./watch-worker.mjs), which is no news then. `keep()`: the levels (relative, posix, "" the root) to keep watching where it is degraded, the first first (the
 * runtime's), `recheckEvery` how often they are looked at again then, `onDegrade(why)` told once it is ("ENOSPC", an error's code),
 * `facts(absolute)` how a level is looked at again (levelFacts; the tests' own counts them).
 * Returns { close() (resolves once the folder is held no more), polling (the recursive watch fell back to polling), folders (absolute, watched), dirs (relative, watched one by one),
 * mode ("recursive", "polling", "dirs", "degraded"), resume() (a whole read is over: true where the watch had been let go for it and is there
 * again now: what changed meanwhile was not heard, the folder is to be read once more), listening() (resolves once it hears what changes
 * from then on; at once but for the recursive watch, which begins, and begins again, in a moment), addDirs(relatives), dropDirs(relatives), keepNow() (degraded: keep()'s levels taken
 * at once), recheck() (a look at the levels kept now, at once: the tests') }.
 */
export function watchFolder(root, changed, { platform = process.platform, folders = platform === "linux", watch = null, every = 5000, onPoll = () => {}, passed = null, read = () => false, known = () => false, whole = () => false, ownMost = OWN_READS_MOST, keep = () => [], recheckEvery = RECHECK_EVERY, onDegrade = () => {}, facts = levelFacts, keepMost = KEEP_MOST } = {}) {
  const tell = (relative) => {
    if (relative === "") return;
    const parts = relative.split("/");
    if (parts.at(-1) === ".gitignore") parts.pop(); // Still skip it under .git, node_modules, etc.
    if (parts.some(skippedName)) return void passed?.(relative);
    changed(relative);
  };
  let poll = null;
  const startPolling = () => {
    if (poll) return;
    onPoll();
    poll = setInterval(() => changed(null), every);
    poll.unref?.();
  };
  const none = () => {};

  if (!folders) {
    let watcher = null; // null: let go (closed, or for a whole read)
    let own = 0; // the folders' own reads told of in this whole read
    let again = false; // the read under way is the one after a watch let go: its watch is kept whatever comes, so that it ends there
    let over = false;
    let retry = null;
    let begun = Promise.resolve(false); // whether the watch made last began
    let brief = 0; // how many watches one after another failed at once after they began
    // (Windows' own watch in its thread; any other here.)
    const watchAll = watch ?? (platform === "win32" && process.platform === "win32" ? threadWatch : fs.watch);
    const letGo = () => {
      const one = watcher;
      watcher = null;
      return one?.close();
    };
    const listen = () => {
      let heard = 0; // when it began (0: it never did)
      const one = watchAll(root, { recursive: true }, (eventType, name, seen = null) => {
        if (watcher !== one) return; // (one let go: its last words)
        if (!name) return changed(null);
        const relative = name.toString().split(path.sep).join("/");
        if (seen && known(relative, seen)) return;
        if (platform !== "win32" || eventType !== "change" || !read(relative)) return tell(relative);
        if (whole() && !again && ++own > ownMost) letGo();
      });
      // It failed as it runs (a network drive gone a moment, the folder deleted or its handle taken): nothing more is heard of it. Made again, now or
      // once it can be; what changed meanwhile is news with no name. One that fails each time as soon as it began (a share that takes a watch and
      // keeps none) is made again after a while, each time a longer one.
      one.on?.("error", () => {
        if (over || watcher !== one) return;
        letGo();
        if (!heard) return later();
        brief = performance.now() - heard < every ? brief + 1 : 0;
        if (brief > 1) later();
        else take();
        if (!watcher) return changed(null);
        void begun.then(() => { if (!over) changed(null); }); // (once it hears, so that a change right after is told by its name)
      });
      watcher = one;
      begun = Promise.resolve(one.listening).then((did) => {
        if (did !== false) heard = performance.now();
        return did !== false;
      });
    };
    // Taken up again; where it cannot be (the folder away for now), tried again every `every` ms, and news with no name told once it is there.
    const take = () => {
      if (watcher || retry) return;
      try {
        listen();
      } catch {
        later();
      }
    };
    const later = () => {
      retry ??= setTimeout(() => {
        retry = null;
        if (over) return;
        take();
        retold();
      }, every * Math.min(2 ** Math.max(0, brief - 2), RETRY_LONGEST));
      retry.unref?.();
    };
    const retold = () => {
      if (watcher) void begun.then((did) => { if (did && !over) changed(null); });
    };
    try {
      listen();
      return {
        async close() {
          over = true;
          clearTimeout(retry);
          await letGo();
        },
        listening: () => begun,
        resume() {
          own = 0;
          again = !over && !watcher && !retry;
          if (again) take();
          return again && watcher !== null;
        },
        get polling() { return false; }, get folders() { return watcher ? [root] : []; }, get dirs() { return []; }, get mode() { return "recursive"; }, addDirs: none, dropDirs: none, recheck: async () => {}, keepNow: none,
      };
    } catch (error) {
      if (error.code === "ENOSPC") {
        startPolling();
        return { close: async () => clearInterval(poll), listening: async () => true, resume: () => false, get polling() { return true; }, get folders() { return []; }, get dirs() { return []; }, get mode() { return "polling"; }, addDirs: none, dropDirs: none, recheck: async () => {}, keepNow: none };
      }
      if (error.code !== "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM") throw error;
    }
  }

  // ---------- one watch a folder ----------
  const watchers = new Map(); // folder (relative, posix, "" the root) -> its watch
  const absolute = (dir) => (dir ? path.join(root, ...dir.split("/")) : root);
  // A level it may watch: the root, or a folder's path none of whose names the rules pass over by name (a dot folder's levels are
  // 全部文件's own watches: ./folder-entries.mjs `own`).
  const watchable = (dir) => dir === "" || (typeof dir === "string" && !dir.startsWith("/") && !dir.includes("\\") && dir.split("/").every((part) => part && part !== "." && part !== ".." && !skippedName(part)));
  let closed = false;
  let degraded = false;
  let kept = new Set([""]); // degraded: the levels kept (keptNow's)
  const looked = new Map(); // degraded: level -> its facts as last looked at
  let timer = null;
  let checking = null;

  const unmount = (dir) => {
    const watcher = watchers.get(dir);
    if (!watcher) return;
    watchers.delete(dir);
    try {
      watcher.close();
    } catch {}
  };
  // News of folder `dir` itself (gone, its watch failed): the root's is news of everything.
  const tellDir = (dir) => (dir ? tell(dir) : changed(null));
  const heard = (dir, watcher, name) => {
    if (closed || watchers.get(dir) !== watcher) return; // a watch let go (renamed away, dropped): what it still says is none of this path's
    if (!name) return tellDir(dir);
    const said = name.toString();
    // (Windows, a folder watched by itself deleted: its watch tells its own absolute path again and again: the tests' "linux".)
    if (path.isAbsolute(said)) {
      unmount(dir);
      return tellDir(dir);
    }
    tell(dir ? `${dir}/${said.split(path.sep).join("/")}` : said.split(path.sep).join("/"));
  };
  // A watch that fails as it runs: let go; its folder gone, news of it, else the folder degraded (its news no longer sure).
  const failed = (dir, watcher, error) => {
    if (closed || watchers.get(dir) !== watcher) return;
    unmount(dir);
    fsp.stat(absolute(dir)).then((stat) => stat.isDirectory(), () => false).then((there) => {
      if (closed) return;
      if (!there) return tellDir(dir);
      degrade(error?.code ?? "error");
    });
  };
  const mount = (dir) => {
    if (closed || watchers.has(dir) || !watchable(dir) || (degraded && !kept.has(dir))) return;
    let watcher = null;
    try {
      watcher = (watch ?? fs.watch)(absolute(dir), {}, (eventType, name) => heard(dir, watcher, name));
    } catch (error) {
      // No more watches: degraded (where it is already, the level is looked at again alone). A folder gone, or one the system keeps
      // from its user: no watch (its read says so).
      if (NO_MORE.has(error?.code)) degrade(error.code);
      return;
    }
    watcher.on?.("error", (error) => failed(dir, watcher, error));
    watchers.set(dir, watcher);
  };
  const keptNow = () => {
    const levels = new Set([""]);
    for (const dir of keep() ?? []) {
      if (levels.size >= keepMost) break;
      if (watchable(dir)) levels.add(dir);
    }
    return levels;
  };
  // Degraded: the levels kept as the runtime says now, the others' watches let go, theirs watched where the system still lets it.
  // Returns those kept now that were not before.
  const keepAgain = () => {
    const before = kept;
    kept = keptNow();
    for (const dir of [...watchers.keys()]) if (!kept.has(dir)) unmount(dir);
    for (const dir of [...looked.keys()]) if (!kept.has(dir)) looked.delete(dir);
    for (const dir of kept) mount(dir);
    return [...kept].filter((dir) => !before.has(dir));
  };
  function degrade(why) {
    if (degraded || closed) return;
    degraded = true;
    onDegrade(why);
    keepAgain();
    void recheck(); // what each level kept holds now, the start of its checks
    timer = setInterval(() => void recheck(), recheckEvery);
    timer.unref?.();
  }
  // Degraded: each level kept looked at again (recheck), a name come, gone or changed (its kind, a file's size or time) told as news of
  // it; a level gone, news of it. The first look at a level is what it is compared with next time.
  function recheck() {
    if (!degraded || closed) return Promise.resolve();
    checking ??= (async () => {
      keepAgain();
      await lookAt([...kept]);
    })().finally(() => {
      checking = null;
    });
    return checking;
  }
  async function lookAt(dirs) {
    const said = new Set(); // (a level gone told once: by its own look and its parent's)
    const say = (relative) => {
      if (said.has(relative)) return;
      said.add(relative);
      if (relative) tell(relative);
      else changed(null);
    };
    for (const dir of dirs) {
      if (closed) return;
      const now = await facts(absolute(dir)).catch((error) => (error?.code === "ENOENT" || error?.code === "ENOTDIR" ? null : undefined));
      if (now === undefined || closed) continue; // not read now (busy, denied): looked at again next time
      const before = looked.get(dir);
      if (now === null) {
        looked.delete(dir);
        if (before) say(dir);
        continue;
      }
      if (kept.has(dir)) looked.set(dir, now);
      if (!before) continue;
      for (const [name, fact] of now) if (before.get(name) !== fact) say(dir ? `${dir}/${name}` : name);
      for (const name of before.keys()) if (!now.has(name)) say(dir ? `${dir}/${name}` : name);
    }
  }

  mount(""); // the root watched before it is read
  return {
    async close() {
      closed = true;
      clearInterval(timer);
      clearInterval(poll);
      for (const dir of [...watchers.keys()]) unmount(dir);
      looked.clear();
    },
    listening: async () => true,
    resume: () => false,
    get polling() { return false; },
    get folders() { return [...watchers.keys()].map(absolute); },
    get dirs() { return [...watchers.keys()]; },
    get mode() { return degraded ? "degraded" : "dirs"; },
    /** Folders (relative, posix) about to be read: each watched first (where it is degraded, one kept alone). */
    addDirs(dirs) {
      for (const dir of dirs) mount(dir);
    },
    /** Folders gone, renamed away or to be read anew (relative, posix): their watches and those below them let go (never the root's). */
    dropDirs(dirs) {
      // (All of them in one pass, a Map let go of as it is walked, no copy: a batch of thousands of paths gone, with twenty thousand folders watched.)
      const gone = new Set([...dirs].filter(Boolean));
      if (!gone.size) return;
      for (const at of watchers.keys()) if (withinAny(at, gone)) unmount(at);
      for (const at of looked.keys()) if (withinAny(at, gone)) looked.delete(at);
    },
    recheck,
    /** Degraded: the levels the runtime keeps changed (a page listens, the column or 全部文件 shows a level): taken now, a new one watched and looked at first. */
    keepNow() {
      if (!degraded || closed) return;
      const fresh = keepAgain();
      if (fresh.length) void lookAt(fresh);
    },
  };
}
