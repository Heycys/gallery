import fs from "node:fs";
import path from "node:path";

// The files of a folder opened by their path where its scan and its watcher do not reach (A3; docs/folders.md "Opened by path"):
// a .claude/plan.md, a node_modules/pkg/README.md, a file .gitignore or the folder's settings exclude, one of a format registered
// only when it is opened. The folder's watcher (./folder-watch.mjs) leaves a dot name's and SKIPPED's news before anything is done
// of it, and on Linux never watches such a folder at all, so each of these is watched here, by itself: one watch of the folder it
// is in (not recursive: that folder alone), shared by the files opened there, and where a watch cannot be had (fs.watch throws,
// or its watch fails later) the files of that folder looked at every `every` ms instead. Only while a page of one listens: the
// runtime says which files (`set`) as pages come and go, and closes them all with itself (the server's idle reclaim of a folder's
// runtime, two minutes after its last page: ./projects.mjs). On Windows a watched folder cannot be renamed or deleted while it is
// watched (ReadDirectoryChangesW holds it), as the folder's own watch holds its root: one more reason to hold none longer than a
// page needs it.
//
// News: `changed(relative)` of a file watched (written, gone, come back); `moved(from, to)` of one renamed in its folder (the same
// device and inode at another name of that folder: told by the folder's listing once it is gone) where `follows(from, to)` says
// so (the runtime's: a name of the same format; never a backup's plan.md.bak), which the runtime takes as the FileRegistry takes
// any rename (its record followed by its inode: one identity before and after). A rename it does not follow, and a move to
// another folder, are told as gone (`changed`): the folder's own watcher hears the file come where the scan reaches, else nothing
// does until it is opened again there (its record found by its inode, ./file-registry.mjs reconcile). A name gone stays watched
// (as long as the runtime names it: while a page of it listens), so that a file deleted and written again, or made again after a
// backup took its name away, is told as come back (`changed`) and taken in as the same document (the review of A3).

/** How often a file is looked at where its folder cannot be watched (ms). */
export const EXPLICIT_EVERY = 2000;

/** How many of a file's first bytes tell whether it is text (sniffText). */
export const SNIFF_BYTES = 8192;

/**
 * Whether the file at `file` (absolute), of no format of Gallery's, is text (A3, Q8; asked only as it is opened by its path, never by
 * a scan): its first SNIFF_BYTES hold no zero byte (U+0000: a UTF-16 file, a binary one) and read as UTF-8 (a character cut by the
 * end of those bytes counts as read). Such a file is shown as text, read only; any other is not opened (its page an information
 * page, the "全部文件" stage's).
 */
export async function sniffText(file) {
  let handle;
  try {
    handle = await fs.promises.open(file, "r");
    const buffer = Buffer.alloc(SNIFF_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, SNIFF_BYTES, 0);
    const bytes = buffer.subarray(0, bytesRead);
    if (bytes.includes(0)) return false;
    new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: true });
    return true;
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => {});
  }
}

/**
 * Watch the files of folder `root` named by `set(paths)` (posix, relative to it). `changed(relative)`, `moved(from, to)`: the news;
 * `follows(from, to)`: whether a rename in its folder is followed (`moved`), else told as gone (every one followed when not given).
 * `every`: the polling's interval; `watch`: fs.watch (the tests' own, to make a watch fail). Returns { set(paths), handles (the
 * watches and timers open now), polling (the folders looked at by polling, posix), close() }.
 */
export function watchExplicit(root, { changed, moved = () => {}, follows = () => true, every = EXPLICIT_EVERY, watch = fs.watch } = {}) {
  const folders = new Map(); // folder (posix, relative; "" the root) -> { watcher, timer, files: Map(name -> { key, stamp } | null: gone, waited for) }
  let closed = false;
  const absolute = (relative) => path.join(root, ...relative.split("/").filter(Boolean));
  const join = (folder, name) => (folder ? `${folder}/${name}` : name);
  const splitOf = (relative) => {
    const at = relative.lastIndexOf("/");
    return at < 0 ? ["", relative] : [relative.slice(0, at), relative.slice(at + 1)];
  };
  // A file's identity (its device and inode: one file under any name) and stamp (its size and time too: a write), or null where no
  // file is there (gone, a folder, a link: a link is never one of these).
  const lookAt = (relative) => {
    try {
      const stat = fs.lstatSync(absolute(relative), { bigint: true });
      if (!stat.isFile()) return null;
      return { key: `${stat.dev}:${stat.ino}`, stamp: `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}` };
    } catch {
      return null;
    }
  };
  // Folder `folder`'s files looked at again (`names`: those an event named, null for all): each changed told; one gone told moved
  // where another name of its folder is that file now, else changed.
  const look = (folder, entry, names = null) => {
    if (closed) return;
    const asked = names ? names.filter((name) => entry.files.has(name)) : [...entry.files.keys()];
    // An event of a name none of these is (a rename's other half, another file written): the files of the folder looked at
    // all the same where one of them may be gone (a rename by its new name alone).
    const others = names ? names.filter((name) => !entry.files.has(name)) : [];
    const gone = [];
    for (const name of others.length ? [...entry.files.keys()] : asked) {
      const was = entry.files.get(name);
      const now = lookAt(join(folder, name));
      if (now && was && now.stamp === was.stamp) continue;
      if (now) {
        entry.files.set(name, now);
        changed(join(folder, name));
        continue;
      }
      if (was) gone.push([name, was]);
    }
    if (!gone.length) return;
    let listed = [];
    try {
      listed = fs.readdirSync(absolute(folder));
    } catch {}
    for (const [name, was] of gone) {
      const to = listed.find((other) => other !== name && !entry.files.has(other) && lookAt(join(folder, other))?.key === was.key);
      if (to && follows(join(folder, name), join(folder, to))) {
        entry.files.delete(name);
        entry.files.set(to, lookAt(join(folder, to)));
        moved(join(folder, name), join(folder, to));
      } else {
        // Gone (or renamed to a name it is not followed to): told once, and kept at its name, looked at again as its folder is
        // heard (or polled), told again once a file is there (written again, made again after a backup).
        entry.files.set(name, null);
        changed(join(folder, name));
      }
    }
  };
  const poll = (folder, entry) => {
    if (entry.timer || closed) return;
    entry.timer = setInterval(() => look(folder, entry), every);
    entry.timer.unref?.();
  };
  const open = (folder) => {
    const entry = { watcher: null, timer: null, files: new Map() };
    try {
      entry.watcher = watch(absolute(folder), { persistent: false }, (eventType, name) => look(folder, entry, name ? [String(name)] : null));
      entry.watcher.on?.("error", () => {
        try {
          entry.watcher?.close();
        } catch {}
        entry.watcher = null;
        poll(folder, entry);
      });
    } catch {
      entry.watcher = null;
      poll(folder, entry);
    }
    return entry;
  };
  const shut = (entry) => {
    try {
      entry.watcher?.close();
    } catch {}
    entry.watcher = null;
    clearInterval(entry.timer);
    entry.timer = null;
  };
  return {
    /** The files watched from now on (posix, relative): the folders of those no more let go, of new ones watched. */
    set(paths) {
      if (closed) return;
      const wanted = new Map(); // folder -> Set of names
      for (const relative of paths) {
        if (typeof relative !== "string" || !relative) continue;
        const [folder, name] = splitOf(relative);
        if (!wanted.has(folder)) wanted.set(folder, new Set());
        wanted.get(folder).add(name);
      }
      for (const [folder, entry] of folders) {
        if (wanted.has(folder)) continue;
        shut(entry);
        folders.delete(folder);
      }
      for (const [folder, names] of wanted) {
        let entry = folders.get(folder);
        if (!entry) {
          entry = open(folder);
          folders.set(folder, entry);
        }
        for (const name of [...entry.files.keys()]) if (!names.has(name)) entry.files.delete(name);
        for (const name of names) if (!entry.files.has(name)) entry.files.set(name, lookAt(join(folder, name)));
      }
    },
    /** How many watches and timers are open now (the tests': none after close). */
    get handles() {
      let count = 0;
      for (const entry of folders.values()) count += (entry.watcher ? 1 : 0) + (entry.timer ? 1 : 0);
      return count;
    },
    /** The folders looked at by polling (their watch could not be had). */
    get polling() {
      return [...folders].filter(([, entry]) => entry.timer).map(([folder]) => folder);
    },
    close() {
      closed = true;
      for (const entry of folders.values()) shut(entry);
      folders.clear();
    },
  };
}
