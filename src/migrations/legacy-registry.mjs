import { readFileSync, realpathSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../shared/files.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { defaultFolderPath, workspaceKey } from "./legacy-ids.mjs";

// The registry of the old workspaces (<data>/workspaces.json) and the lock it is written under, as the migration reads and writes
// them (5a-0, docs/folders.md "Migration"): copies of src/shared/workspace-registry.mjs, so that the migration stands alone when
// stage 5a-G deletes it. The originals stay while the old runtime still runs behind GALLERY_UNIFIED=0, so each of these reads and
// writes the file as the original does, and `withLock` takes the very lock the original takes (the same file, the same content,
// the same ruling of a holder gone): the old runtime and a migration hold one lock between them, never two.
//
//   { "version": 1, "workspaces": [{ "root": "<absolute path>", "seen": "<ISO time>" }] }
//
// Not copied: registering a workspace, scanning for them, forgetting one by id (the migration never makes a registry entry: it
// takes them away).

export const REGISTRY_FILE = "workspaces.json";

/** The registry's file: <data folder>/workspaces.json. Only a path. */
export const registryFile = (options = {}) => path.join(dataDirectory(options), REGISTRY_FILE);

// Gallery's own workspace in the data folder (<data>/workspace: what the old runtime ran on with the unified folders' switch on
// while the default folder was no old workspace) is never one of the machine's workspaces: an entry of it a registry holds is
// passed over wherever the registry is read. Known by the registry file's own data folder, by its real path where the spelling
// differs (a junction, an 8.3 name).
const INTERNAL_NAME = "workspace";
const realOf = (folder) => {
  try {
    return realpathSync.native(folder);
  } catch {
    return null;
  }
};
/** Whether `root` is Gallery's own workspace of the data folder of registry file `file`. */
export function isInternalWorkspace(root, { file = registryFile() } = {}) {
  const internal = path.join(path.dirname(path.resolve(file)), INTERNAL_NAME);
  if (workspaceKey(root) === workspaceKey(internal)) return true;
  if (path.basename(path.resolve(root)).toLowerCase() !== INTERNAL_NAME) return false;
  const [real, own] = [realOf(root), realOf(internal)];
  return Boolean(real && own && workspaceKey(real) === workspaceKey(own));
}
const withoutInternal = (registry, file) => ({ ...registry, workspaces: registry.workspaces.filter(({ root }) => !isInternalWorkspace(root, { file })) });

// GALLERY_SANDBOX (gallery sandbox): a registry shows nothing but the sandbox's own workspace, its default folder. The original asks
// for defaultWorkspace(), which with the switch on is the default folder where that is an old workspace, else Gallery's own
// workspace of the data folder (never registered): the same set of entries, a registered root being an old workspace or none.
const allowed = (root) => !process.env.GALLERY_SANDBOX || workspaceKey(root) === workspaceKey(defaultFolderPath());

/**
 * The registry as `text` (the file's) holds it: { version: 1, workspaces: [{ root, seen }] }, each path absolute and once (the
 * latest `seen` of two spellings kept), in the file's order; an entry that is not one left out, a file that does not read an
 * empty registry.
 */
export function registryOf(text, platform = process.platform) {
  let stored = null;
  try {
    stored = JSON.parse(String(text ?? "").replace(/^﻿/, ""));
  } catch {}
  const workspaces = [];
  const at = new Map();
  for (const entry of Array.isArray(stored?.workspaces) ? stored.workspaces : []) {
    if (typeof entry?.root !== "string" || !path.isAbsolute(entry.root)) continue;
    const seen = typeof entry.seen === "string" && Number.isFinite(Date.parse(entry.seen)) ? entry.seen : new Date(0).toISOString();
    const key = workspaceKey(entry.root, platform);
    if (!at.has(key)) {
      at.set(key, workspaces.length);
      workspaces.push({ root: path.resolve(entry.root), seen });
    } else if (Date.parse(seen) > Date.parse(workspaces[at.get(key)].seen)) workspaces[at.get(key)].seen = seen;
  }
  return { version: 1, workspaces };
}

/** The registry as read now (registryOf of its file, Gallery's own workspace passed over; none there: an empty one). */
export function readRegistry({ file = registryFile() } = {}) {
  try {
    const registry = withoutInternal(registryOf(readFileSync(file, "utf8")), file);
    if (process.env.GALLERY_SANDBOX) registry.workspaces = registry.workspaces.filter(({ root }) => allowed(root));
    return registry;
  } catch {
    return { version: 1, workspaces: [] };
  }
}

// The lock (<file>.lock beside the file it guards): a file one process alone can make ("wx"), naming that process ("<pid>
// <random>"), removed after. Judged by its process, never by its age alone: one whose process no longer runs is taken over at
// once; one whose process runs is waited for (its holder touches it every LOCK_BEAT ms while it holds it, so that a long hold
// still looks alive), and taken over only when it has not been touched for LOCK_HUNG ms (its process's number used again by
// another program, or a holder hung); one that names no process (being written, or left empty by a process ended between making
// and writing it) is taken over when older than LOCK_STALE. A waiter gives up (an error) after LOCK_GIVE_UP ms: a write is never
// made over a lock whose holder runs. EPERM is a lock being removed (Windows: a file whose removal is pending) and a folder that
// cannot be written as well: where no lock is there, LOCK_REFUSED of them in a row are the folder's, thrown at once. The numbers
// are the original's: a lock of the old runtime and one of the migration are judged the same way by each.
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
      else if (Date.now() > until) throw /* held past the wait: ELOCKED, never taken for a folder that cannot be written */ Object.assign(new Error(`${lock} is held by process ${named ? holder : "?"}, which runs: try again`), { code: "ELOCKED" });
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

/**
 * Change the registry: `change(registry)` gives the registry to write, or null for nothing to write. Under the registry's lock, so
 * that two writers each make their change on what the other wrote: read, changed and written whole (a file beside it, renamed
 * over it), made again on what the file holds when it changed between the read and the rename all the same (a lock taken over).
 * `change` never sees Gallery's own workspace, and what is written holds none. Resolves to the registry as it stands after.
 */
export async function updateRegistry(change, { file = registryFile() } = {}) {
  return withLock(file, async () => {
    for (let tries = 0; tries < 8; tries++) {
      const text = await fs.readFile(file, "utf8").catch((error) => (error.code === "ENOENT" ? null : Promise.reject(error)));
      const current = withoutInternal(registryOf(text), file);
      const next = change(current);
      if (!next) return current;
      if (await writeAtomic(file, `${JSON.stringify({ version: 1, workspaces: next.workspaces }, null, 2)}\n`, { expect: text })) return next;
    }
    throw new Error(`${file} kept changing while it was written: try again.`);
  });
}
