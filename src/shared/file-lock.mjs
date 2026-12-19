import fs from "node:fs/promises";
import path from "node:path";

// A file's cross-process lock (<file>.lock beside it): what the local folders' registry (./folders.mjs), the FileRegistry's
// shards (src/server/file-registry.mjs), the DocumentService (src/server/document-service.mjs), a document's versions
// (src/editor/history.mjs), the record of edits (src/workbench/activity.mjs) and the defaults made once (./made-defaults.mjs)
// change their file under. Until 0.5.0 it was the lock of the workspaces' registry (./workspace-registry.mjs, gone with the
// workspaces at stage 5a-G; the migration keeps its own copy to read an old registry: src/migrations/legacy-registry.mjs).
//
// The lock: a file one process alone can make ("wx"), naming that process ("<pid> <random>"), removed after. Judged by its process, never by its age alone: one whose process no longer runs is taken
// over at once; one whose process runs is waited for (its holder touches it every LOCK_BEAT ms while it holds it, so that a
// long hold, the one-time move of the local folders' data, still looks alive), and taken over only when it has not been
// touched for LOCK_HUNG ms (its process's number used again by another program, or a holder hung); one that names no process
// (being written, or left empty by a process ended between making and writing it) is taken over when older than LOCK_STALE.
// A waiter gives up (an error) after LOCK_GIVE_UP ms: a write is never made over a lock whose holder runs.
// EPERM is a lock being removed (Windows: a file whose removal is pending) and a folder that cannot be
// written as well (Windows' rights, the sandbox of macOS an Agent may run in, which allows writes in its
// project alone): where no lock is there, LOCK_REFUSED of them in a row are the folder's, thrown at once,
// so that a command in such a sandbox is not held LOCK_GIVE_UP by every registration.
const LOCK_STALE = 10_000;
const LOCK_BEAT = 2_000;
const LOCK_HUNG = 30_000;
const LOCK_GIVE_UP = 60_000;
const LOCK_REFUSED = 3;
// Whether process `pid` runs (only asked: nothing is sent to it).
const runs = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};
/** Run `task` holding the lock of file `file` (<file>.lock, as above). */
export async function withLock(file, task) {
  const lock = `${file}.lock`;
  const mine = `${process.pid} ${Math.random().toString(16).slice(2)}`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  for (let refused = 0, until = Date.now() + LOCK_GIVE_UP; ;) {
    try {
      await fs.writeFile(lock, mine, { flag: "wx" });
      break;
    } catch (error) {
      if (error.code !== "EEXIST" && error.code !== "EPERM") throw error;
      // The lock's holder and age; null where there is none (removed meanwhile, or never made: a folder refusing it).
      const there = await fs.readFile(lock, "utf8").catch(() => null);
      const age = await fs.stat(lock).then(({ mtimeMs }) => Date.now() - mtimeMs, (statError) => (statError.code === "ENOENT" ? null : 0));
      refused = error.code === "EPERM" && age === null ? refused + 1 : 0;
      if (refused >= LOCK_REFUSED) throw error; // a folder that cannot be written
      const holder = Number(String(there ?? "").split(" ")[0]);
      const named = Number.isInteger(holder) && holder > 0;
      const free = age !== null && (named ? !runs(holder) || age > LOCK_HUNG : age > LOCK_STALE);
      // Taken over only while it is still the lock judged (another waiter may have taken it over and made its own meanwhile).
      if (free && (await fs.readFile(lock, "utf8").catch(() => null)) === there) await fs.rm(lock, { force: true }).catch(() => {});
      else if (Date.now() > until) throw /* held past the wait: ELOCKED, never taken for a folder that cannot be written (F1 low 3) */ Object.assign(new Error(`${lock} is held by process ${named ? holder : "?"}, which runs: try again`), { code: "ELOCKED" });
      await new Promise((resolve) => setTimeout(resolve, 10 + Math.random() * 20));
    }
  }
  // Touched while held, so that a waiter sees it alive however long the task.
  const beat = setInterval(() => {
    const at = new Date();
    void fs.utimes(lock, at, at).catch(() => {});
  }, LOCK_BEAT);
  beat.unref?.();
  try {
    return await task();
  } finally {
    clearInterval(beat);
    if ((await fs.readFile(lock, "utf8").catch(() => null)) === mine) await fs.rm(lock, { force: true }).catch(() => {});
  }
}

