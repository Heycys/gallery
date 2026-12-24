import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { parentPort } from "node:worker_threads";

// The worker the recursive watches of Windows run in (0.5.4, docs/folders.md "Watching"): one for all of a process's folders, started by
// ./watch-thread.mjs. Each thing such a watch tells of costs the thread it is on 0.1 to 0.45 ms before any of Gallery's code (node looks its
// path up on the disk), whoever caused it: here, so that the server answers all the same. The release bundles it as dist/watch-worker.mjs.
//
// Told: { watch: id, root }, { close: id }, { end: true }
// Says: { listening: id }, { failed: id, code, message } (never began, or failed as it ran: it is over), { closed: id },
//       { heard: id, news: [type, name or null, seen, type, name, seen, …] }: what was told since the last of these, in its order, one of
//       several alike. `seen`: of a "change" of a file that nothing has changed since the watch began (below), { size, mtimeMs, ino }; else null.
//
// Windows tells a file's "change" when something reads it, too: the time of its last access moves, once an hour at most. A search made
// anew, a backup, an antivirus read every file of a folder, and each came as news. What a read leaves as it was is the time of the file's
// last change of any kind (ctime: Windows moves it with a write, a rename and a time put back): older than the watch, nothing was written in
// it since. Another file copied over it is no such: Windows gives a copy its source's times, this one too. So who is told holds the size, the
// time and the inode against what it has of the file (`known`: ./folder-watch.mjs) before it leaves the news out.

const SLACK = 2000; // ms: a disk that keeps its times by two seconds
const watches = new Map(); // id -> { watcher, root, began }
const wall = () => Date.now() - performance.now(); // moves only where the computer's clock is set
let lowest = wall(); // as low as it ever was: a clock set back leaves what is written after it an earlier time than the watch's

function seenOf(watch, name) {
  lowest = Math.min(lowest, wall());
  let stat;
  try {
    stat = fs.lstatSync(path.join(watch.root, name), { bigint: true });
  } catch {
    return null;
  }
  const changed = Number(stat.ctimeNs / 1000n) / 1000; // (a disk that keeps none says 0, or a time before 1970)
  if (!stat.isFile() || changed <= 0) return null;
  const mtimeMs = Number(stat.mtimeNs) / 1e6;
  return Math.max(changed, mtimeMs) < lowest + watch.began - SLACK ? { size: Number(stat.size), mtimeMs, ino: String(stat.ino) } : null;
}

function start(id, root) {
  const watch = { root, began: performance.now(), watcher: null };
  let news = [];
  const send = () => {
    const told = news;
    news = [];
    if (!watches.has(id)) return;
    const heard = [];
    const said = new Set();
    for (const [type, name] of told) {
      const key = name === null ? type : `${type}/${name}`; // (a file may be called null)
      if (said.has(key)) continue;
      said.add(key);
      heard.push(type, name, type === "change" && name !== null ? seenOf(watch, name) : null);
    }
    parentPort.postMessage({ heard: id, news: heard });
  };
  try {
    watch.watcher = fs.watch(root, { recursive: true }, (type, name) => {
      // (The folder itself deleted: its watch says no error, but its own absolute path, again and again. One made at its place later is another.)
      if (name && path.isAbsolute(String(name))) {
        if (watches.get(id) !== watch) return;
        send();
        end(id);
        return void parentPort.postMessage({ failed: id, code: "ENOENT", message: `${root} was deleted` });
      }
      if (!news.length) setImmediate(send);
      news.push([type, name === null || name === undefined ? null : String(name)]);
    });
  } catch (error) {
    return void parentPort.postMessage({ failed: id, code: error.code, message: error.message });
  }
  watch.watcher.on("error", (error) => {
    if (watches.get(id) !== watch) return;
    end(id);
    parentPort.postMessage({ failed: id, code: error.code, message: error.message });
  });
  watches.set(id, watch);
  parentPort.postMessage({ listening: id });
}
function end(id) {
  const watch = watches.get(id);
  watches.delete(id);
  watch?.watcher.close(); // (the folder's handle with it: it can be renamed from here)
}

parentPort.on("message", (told) => {
  if (told.watch !== undefined) start(told.watch, told.root);
  else if (told.close !== undefined) {
    end(told.close);
    parentPort.postMessage({ closed: told.close });
  } else {
    for (const id of [...watches.keys()]) end(id);
    parentPort.close();
  }
});
