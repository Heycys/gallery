import fs from "node:fs";
import path from "node:path";
import { ownerOnlyFolder, writeAtomic } from "./files.mjs";
import { HOST } from "./net-policy.mjs";
import { layoutOf } from "./places.mjs";

// The user's keys for the sites the blocks reach (docs/render.md, "A block online"): keys.json of the data folder (./places.mjs
// layoutOf's keys; a scratch folder's own .gallery/keys.json), { "<host>": "<key>" }, written by gallery block key, read by the
// server's net route as a block's address names one ({key}: ./net-policy.mjs), which it writes in there itself. A file of its
// own, apart from settings.json, whose settings are told to every page. No route serves this file, no page holds a key, and the
// cache, a snapshot and an export know an address by what the block wrote ({key}), never by the key. This computer's and the
// user's alone: written as the edit token is, its folder made or kept the owner's alone (0o700: ./files.mjs ownerOnlyFolder) and
// the file the owner's alone (0o600, made new: ./files.mjs writeAtomic) on POSIX; on Windows the data folder is the user's
// %LOCALAPPDATA%\gallery, whose rights it inherits (the user's, the system's, the administrators' and whatever else the user's
// profile gives).

/** The keys `root` names (layoutOf's keys), by host ({} where there are none, or the file does not read). */
export function readKeys(root) {
  try {
    const keys = JSON.parse(fs.readFileSync(layoutOf(root).keys, "utf8"));
    if (!keys || typeof keys !== "object" || Array.isArray(keys)) return {};
    return Object.fromEntries(Object.entries(keys).filter(([host, key]) => HOST.test(host) && typeof key === "string" && key !== ""));
  } catch {
    return {};
  }
}

/** The keys `root` names with `host`'s key `key` (null takes it away); the other keys as they were. */
export async function writeKey(root, host, key) {
  const keys = readKeys(root);
  if (key === null) delete keys[host];
  else keys[host] = key;
  const file = layoutOf(root).keys;
  ownerOnlyFolder(path.dirname(file)); // the data folder: made, or kept, the owner's alone (0o700) on POSIX
  await writeAtomic(file, `${JSON.stringify(keys, null, 2)}\n`, { mode: 0o600 });
}
