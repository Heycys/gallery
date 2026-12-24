import fs from "node:fs";
import path from "node:path";
import { assetsDirectory, dataDirectory } from "./gallery-paths.mjs";
import { userDirectory } from "./user-directory.mjs";

// The disk as the ResourceResolver reads it (src/core/resources.mjs: a resolution given these `files` follows its file's
// links): a file's real path, its symbolic links and junctions followed (the system's own reading: fs.realpathSync.native,
// which on Windows follows a junction, gives the long name of a short one, GIT~1, and the case the disk has), or null for
// none there; and the folders Gallery keeps its own data in, which no document's reference may read even where a folder
// registered holds them (a home folder added: the data folder, the cache, the user's assets of ~/.gallery or
// GALLERY_ASSETS_DIR in it). The core's contracts read no disk (tests/unit/boundaries.mjs): what reads a file hands this
// in, everything that serves, embeds, stamps, copies or checks a file of a document's folder.
//
// What a real path cannot tell: a hard link (a second name of a file) in the root of a file outside it is the file in the
// root to the disk, and is read as one (docs/internals.md "Core contracts", Resources).

const realOf = (file) => {
  try {
    return fs.realpathSync.native(file);
  } catch {
    return null;
  }
};
let looked = null; // the files asked about while lookingAt runs: each -> what it was then (factOf)
const realpath = (file) => {
  if (looked && !looked.has(file)) looked.set(file, factOf(file));
  return realOf(file);
};

// What a file is now, as one string: its real path, what it is, its size and its times (null: none there).
function factOf(file) {
  const real = realOf(file);
  const stat = real === null ? null : fs.statSync(real, { throwIfNoEntry: false });
  if (!stat) return null;
  return stat.isDirectory() ? `d ${real}` : `f ${stat.size} ${stat.mtimeMs} ${stat.ctimeMs} ${real}`;
}

/**
 * `run()` (synchronous) with what it asks of the disk by `diskFiles` written down: { result, files }, `files` each path asked
 * about with what was there when it was first asked (or null). For a page kept to be served again
 * (src/server/folder-runtime.mjs editorPage): what it was made of besides its text is what it was while unchangedFiles(files).
 */
export function lookingAt(run) {
  const outer = looked;
  const files = (looked = new Map());
  try {
    return { result: run(), files };
  } finally {
    looked = outer;
    if (outer) for (const [file, fact] of files) if (!outer.has(file)) outer.set(file, fact);
  }
}

/** Whether every file of `files` (lookingAt's) is now what it was then: there or not, the same bytes by its size and times. */
export function unchangedFiles(files) {
  for (const [file, fact] of files) if (factOf(file) !== fact) return false;
  return true;
}

let kept = null; // { key, folders }: the folders of the environment last asked about
function excluded() {
  const env = process.env;
  const key = [env.GALLERY_DATA_DIR, env.GALLERY_CACHE_DIR, env.GALLERY_ASSETS_DIR, env.LOCALAPPDATA, env.XDG_STATE_HOME, env.XDG_CACHE_HOME].join("\n");
  if (kept?.key !== key) {
    // The path service's roots (./gallery-paths.mjs: the data folder, the assets folder), and the cache.
    const named = [dataDirectory(), userDirectory("cache"), assetsDirectory()];
    kept = { key, folders: [...new Set(named.map((folder) => realOf(folder) ?? path.resolve(folder)))] };
  }
  return kept.folders;
}

export const diskFiles = Object.freeze({ realpath, excluded });
