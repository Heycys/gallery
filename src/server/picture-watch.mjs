import fs from "node:fs";
import path from "node:path";
import { stampOfStat } from "../render/media-ref.mjs";

// The folders the open pages' pictures lie in, watched where the folder's own watcher (./folder-watch.mjs) hears nothing of them
// (docs/folders.md "The pictures of an open page"): a document opened by itself (its folder is no folder of Gallery's: only its own file is
// looked at), and on Linux, where each folder read has a watch of its own, the folders the scan leaves out (build/, out/, .fig/). Where one
// watch hears the whole folder (Windows, macOS) none of these is made: its news of those folders is told as it comes.
//
// Few and shallow: a watch hears its folder alone, never what is below it; MOST_WATCHED of them at most, those of the page that asked last
// first (the pictures past them are found as the page is looked at again: ./page-pictures.mjs); none in a node_modules or a .git, whose files are too many and
// change for other reasons; none of a folder whose real path leaves the root by a link. A folder not there yet has the nearest one above it that is, in the
// root, watched for it to be made. One that cannot be watched (a network drive that has no such news, no watches left) is left: no polling
// in its place, the page asks as it is looked at again. Only while a page listens: the runtime says which folders (`set`), and an empty
// list lets every one go.
//
// On Windows a folder watched is held: neither it nor any folder above it can be renamed or moved meanwhile, "in use" to Explorer. A folder of
// Gallery's is held by its own watch as it is; that of a document opened by itself is nobody's to hold, so there none is watched: they are
// looked at (lookAtPictures) as that document's own file is, by the clock: whether each folder is as it was (a file come, gone or renamed in
// it changes its time), and whether each picture there is. A picture that is not there is not looked for.

/** The most folders watched at once for the pages of one folder of Gallery's. */
export const MOST_WATCHED = 16;
/** How long after a folder came or went the watches are made again (ms): a script makes figures/2026/ a level at a time. */
export const AGAIN_AFTER = 80;
const NEVER = new Set(["node_modules", ".git"]);
const inside = (outer, folder) => {
  const relative = path.relative(outer, folder);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
};
const looksInto = (root, folder) => inside(root, folder) && !path.relative(root, folder).split(path.sep).some((part) => NEVER.has(part.toLowerCase()));

/**
 * Watch, of folder `root`, the folders given to `set(folders)` (absolute). `changed(absolute)`: a file of one of them made, written or gone;
 * `came(folder)`: a folder not there before is (what is in it may have been written before it was watched). `most`: MOST_WATCHED;
 * `watch`: fs.watch (the tests' own). Returns { set(folders), watched (the folders watched now, absolute), close() }.
 */
export function watchPictureFolders({ root, changed, came = () => {}, most = MOST_WATCHED, watch = fs.watch, again = AGAIN_AFTER }) {
  let wanted = []; // absolute, lexical
  const open = new Map(); // folder watched -> { watcher, which (the folder it was, by its device and inode) }
  const missing = new Set(); // the wanted folders not there when last looked at
  const failed = new Set(); // the folders whose watch failed though they are there: not tried again
  let timer = null;
  let closed = false;
  const realOf = (folder) => {
    try {
      return fs.realpathSync.native(folder);
    } catch {
      return null;
    }
  };
  const isFolder = (at) => {
    try {
      return fs.statSync(at, { throwIfNoEntry: false })?.isDirectory() ?? false;
    } catch {
      return false;
    }
  };
  // The folder to watch for `folder`: itself, else the nearest above it that is there; null for none (out of the root, a folder never watched).
  const nearest = (folder) => {
    if (!looksInto(root, folder)) return null;
    let at = folder;
    while (!isFolder(at)) {
      if (path.relative(root, at) === "") return null;
      at = path.dirname(at);
    }
    const [real, realRoot] = [realOf(at), realOf(root)];
    return real && realRoot && inside(realRoot, real) ? at : null;
  };
  const whichAt = (at) => {
    try {
      const stat = fs.statSync(at, { bigint: true, throwIfNoEntry: false });
      return stat ? `${stat.dev} ${stat.ino}` : null;
    } catch {
      return null;
    }
  };
  const shut = (at) => {
    const entry = open.get(at);
    open.delete(at);
    try {
      entry?.watcher.close();
    } catch {}
  };
  const later = () => {
    if (closed || timer) return;
    timer = setTimeout(() => {
      timer = null;
      settle();
    }, again);
    timer.unref?.();
  };
  const heard = (at, entry, name) => {
    if (closed || open.get(at) !== entry) return;
    const said = name === null || name === undefined ? null : String(name);
    // The folder itself went, another in its place perhaps (Linux names it by its own name, Windows by its whole path, over and over, for as
    // long as the watch stands): let go at once, looked at again in a moment.
    if (said === null || path.isAbsolute(said) || (said === path.basename(at) && whichAt(at) !== entry.which)) {
      shut(at);
      if (wanted.includes(at)) {
        if (said === null) came(at); // (news without a name: anything of it)
        else missing.add(at); // (there again, or another there: told as come)
      }
      return later();
    }
    const file = path.join(at, said);
    if (wanted.includes(at)) changed(file);
    // A folder on the way to one that was not there.
    if ([...missing].some((folder) => inside(file, folder))) later();
  };
  function settle() {
    if (closed) return;
    const next = new Set();
    for (const folder of wanted) {
      const at = nearest(folder);
      if (at === folder) {
        if (missing.delete(folder)) came(folder);
      } else missing.add(folder);
      if (at && (next.has(at) || next.size < most)) next.add(at);
    }
    for (const at of [...open.keys()]) if (!next.has(at)) shut(at);
    let fresh = false;
    for (const at of next) {
      if (open.has(at) || failed.has(at)) continue;
      const entry = { watcher: null, which: whichAt(at) };
      try {
        entry.watcher = watch(at, { persistent: false }, (_, name) => heard(at, entry, name));
      } catch {
        continue; // none to be had: the page asks as it is looked at again
      }
      entry.watcher.on?.("error", () => {
        if (open.get(at) !== entry) return;
        shut(at);
        if (isFolder(at)) failed.add(at);
        later(); // (gone: the one above it)
      });
      open.set(at, entry);
      fresh = true;
    }
    // (One made below it before its watch heard.)
    if (fresh && [...missing].some((folder) => { const at = nearest(folder); return at !== null && !next.has(at); })) later();
  }
  return {
    set(folders) {
      if (closed) return;
      const list = [...new Set(folders.map((folder) => path.resolve(folder)))];
      // (One renamed away, or one above it, and another put in its place: a watch goes with the folder that went, Linux.)
      const away = [...open].filter(([at, entry]) => whichAt(at) !== entry.which);
      for (const [at] of away) {
        shut(at);
        missing.add(at); // (told as come)
      }
      if (!away.length && list.length === wanted.length && list.every((folder, at) => folder === wanted[at])) return;
      wanted = list;
      for (const folder of [...missing]) if (!list.includes(folder)) missing.delete(folder);
      failed.clear();
      settle();
    },
    get watched() { return [...open.keys()]; },
    close() {
      closed = true;
      clearTimeout(timer);
      for (const at of [...open.keys()]) shut(at);
      wanted = [];
      missing.clear();
    },
  };
}

/** How often the pictures of a document opened by itself are looked at where no folder may be held (ms: as its own file is), and how many in one go. */
export const LOOK_EVERY = 1000;
export const LOOKED_AT_ONCE = 64;

/**
 * The same with nothing held (above): the folders and the files given to `set(folders, files)` (`files`: a Map of those there, absolute -> the stamp
 * the page was answered) looked at every `every` ms: `came(folder)` where something came into a folder or went from it, or it is there again
 * (and once as it is first looked at, for what came since the page asked), `changed(file)` for a file that is another now. `most` folders, and
 * `atOnce` files each time, the next ones the next time: five hundred pictures take eight looks. Returns { set, watched (none), looked (the
 * folders), close() }.
 */
export function lookAtPictures({ root, changed, came = () => {}, most = MOST_WATCHED, atOnce = LOOKED_AT_ONCE, every = LOOK_EVERY }) {
  let folders = new Map(); // folder -> what it was as it was last looked at (null: none there)
  let files = new Map(); // file -> its stamp as last looked at, or answered (null: none there)
  let next = 0;
  let timer = null;
  let closed = false;
  const { stat, realpath } = fs.promises;
  const real = (at) => realpath(at).catch(() => null);
  // (Its links looked at only when it is another than it was: one that leads out of the root is none.)
  const folderAt = async (folder, was) => {
    const found = await stat(folder, { bigint: true }).catch(() => null);
    if (!found?.isDirectory()) return null;
    const now = `${found.dev} ${found.ino} ${found.mtimeNs}`;
    if (now === was) return now;
    const [at, top] = [await real(folder), await real(root)];
    return at && top && inside(top, at) ? now : null;
  };
  async function look() {
    const [lookedAt, those] = [folders, files]; // (others given meanwhile: these are none of theirs)
    for (const [folder, was] of [...lookedAt]) {
      const now = await folderAt(folder, was);
      if (closed || folders !== lookedAt) return;
      lookedAt.set(folder, now);
      if (now !== null && now !== was) came(folder);
    }
    const list = [...those.keys()];
    if (next >= list.length) next = 0;
    const turn = list.slice(next, next + atOnce);
    next += turn.length;
    for (const file of turn) {
      const found = await stat(file).catch(() => null);
      if (closed || files !== those) return;
      const now = found?.isFile() ? stampOfStat(found) : null;
      if (now === those.get(file)) continue;
      those.set(file, now);
      if (now !== null) changed(file);
    }
  }
  const again = () => {
    clearTimeout(timer);
    timer = null;
    if (closed || !folders.size) return;
    timer = setTimeout(async () => {
      await look();
      again();
    }, every);
    timer.unref?.();
  };
  return {
    set(list, there = new Map()) {
      if (closed) return;
      const before = folders;
      folders = new Map([...new Set(list.map((folder) => path.resolve(folder)))].filter((folder) => looksInto(root, folder)).slice(0, most).map((folder) => [folder, before.get(folder)]));
      files = new Map([...there].filter(([file]) => looksInto(root, path.dirname(file))));
      if (!timer || !folders.size) again();
    },
    get watched() { return []; },
    get looked() { return [...folders.keys()]; },
    close() {
      closed = true;
      clearTimeout(timer);
      folders = new Map();
      files = new Map();
    },
  };
}
