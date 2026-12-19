import fs from "node:fs";
import path from "node:path";
import { skippedName } from "./folder-scan.mjs";

// The watcher of a local folder (docs/folders.md "Watching"): node's fs.watch, its news told as the path
// that changed, relative to the folder and posix (`changed(relative)`), or null where it cannot say which
// (an event without a name, the polling that stands in for it: everything is read again). What the
// folder's rules pass over by name (a dot name, node_modules, a build's output: ./folder-scan.mjs
// skippedName) is skipped here, except for .gitignore itself: the runtime needs it to update the listing.
// Where: one recursive watch on Windows and macOS (ReadDirectoryChangesW, FSEvents; on Windows it holds the
// folder, which cannot be renamed while it runs: docs/folders.md says so), and on Linux (and wherever a
// recursive watch is refused) one watch a folder, every folder that is not passed over by name, watched again
// as folders come and go. Where the system runs out of watches (ENOSPC: Linux's inotify limit) it falls back
// to reading the folder again every `every` ms, and says so once (`onPoll`).

/**
 * Watch folder `root`: `changed(relative | null)`. `folders`: one watch a folder (Linux's way, or the tests');
 * `every`: the polling's interval. `passed(relative)`: the news left out by name, told to it alone (A4's 「全部文件」, which
 * lists a dot folder's level: ./folder-entries.mjs). Returns { close(), polling (whether it fell back), folders (watched one by one) }.
 */
export function watchFolder(root, changed, { folders = process.platform === "linux", every = 5000, onPoll = () => {}, passed = null } = {}) {
  const relativeOf = (file) => path.relative(root, file).split(path.sep).join("/");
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

  if (!folders) {
    try {
      const watcher = fs.watch(root, { recursive: true }, (eventType, name) => (name ? tell(name.toString().split(path.sep).join("/")) : changed(null)));
      watcher.on("error", () => {});
      return { close: () => watcher.close(), get polling() { return false; }, get folders() { return [root]; } };
    } catch (error) {
      if (error.code === "ENOSPC") {
        startPolling();
        return { close: () => clearInterval(poll), get polling() { return true; }, get folders() { return []; } };
      }
      if (error.code !== "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM") throw error;
    }
  }

  const watchers = new Map(); // folder -> watcher
  let timer = null;
  const below = (directory) => {
    let entries = [];
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {}
    return entries.filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && !skippedName(entry.name)).map((entry) => path.join(directory, entry.name));
  };
  const all = (directory) => [directory, ...below(directory).flatMap(all)];
  const look = () => {
    if (poll) return;
    const wanted = new Set(all(root));
    for (const [folder, watcher] of watchers) {
      if (wanted.has(folder)) continue;
      watcher.close();
      watchers.delete(folder);
    }
    for (const folder of wanted) {
      if (watchers.has(folder)) continue;
      try {
        const watcher = fs.watch(folder, (eventType, name) => {
          if (!name) return changed(null);
          if (eventType === "rename") again();
          tell(relativeOf(path.join(folder, name.toString())));
        });
        watcher.on("error", () => {});
        watchers.set(folder, watcher);
      } catch (error) {
        if (error.code === "ENOSPC") {
          for (const each of watchers.values()) each.close();
          watchers.clear();
          startPolling();
          return;
        }
      }
    }
  };
  const again = () => {
    timer ??= setTimeout(() => {
      timer = null;
      look();
    }, 50);
  };
  look();
  return {
    close() {
      clearTimeout(timer);
      clearInterval(poll);
      for (const watcher of watchers.values()) watcher.close();
      watchers.clear();
    },
    get polling() { return Boolean(poll); },
    get folders() { return [...watchers.keys()]; },
  };
}
