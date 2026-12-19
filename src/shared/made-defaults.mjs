import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeAtomic } from "./files.mjs";
import { withLock } from "./file-lock.mjs";
import { dataDirectory } from "./gallery-paths.mjs";

// What Gallery made by itself where the user's global things are kept (the data folder's
// settings.json, the asset folder's pages and 写作偏好), as it made it: <data>/made.json, { version: 1, settings: { the values
// it wrote, nested as settings.json nests them }, pages: { <slug>: the digest of the page's folder as made }, preferences:
// { <id>: the sha-256 of the file as made } }. Written as each is made: Gallery's own packs installed the first time (the
// switch of one off at first, and the lists of hidden and disabled blocks where there were none: shared/block-packs.mjs), the
// default home page (editor/home-page.mjs makeDefaultHome), the default 写作偏好 (shared/preference-documents.mjs). An old
// user's first start after upgrading makes them before the old workspace is migrated; the migration (migrations/globals.mjs)
// takes the old workspace's in the place of what is still as Gallery made it, and keeps what the user changed since (the main
// session's decision of 2026-12-08 for 4b's sample of an old user: the home page they had changed, 柔光风格 switched on and a
// hidden block were lost to Gallery's defaults). Nothing else reads it; a file that does not read is as none.

/** made.json of data folder `data`. */
export const madeFile = (data = dataDirectory()) => path.join(data, "made.json");

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** What made.json of data folder `data` says ({} where it says nothing or does not read). */
export function readMade(data = dataDirectory()) {
  try {
    const value = JSON.parse(fs.readFileSync(madeFile(data), "utf8").replace(/^﻿/, ""));
    return isObject(value) ? value : {};
  } catch {
    return {};
  }
}

// `change` laid over `value` (objects merged within, anything else replaced).
const laid = (value, change) => {
  if (!isObject(value) || !isObject(change)) return change;
  const out = { ...value };
  for (const [key, each] of Object.entries(change)) out[key] = laid(value[key], each);
  return out;
};

/**
 * `change` ({ settings?, pages?, preferences? }, as made.json holds them) written into made.json of data folder `data`, under
 * its lock. Never rejects (a record that could not be written: the migration keeps what is there, as before it).
 */
export async function noteMade(change, { data = dataDirectory() } = {}) {
  const file = madeFile(data);
  await withLock(file, async () => {
    const value = laid({ version: 1, ...readMade(data) }, change);
    await writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
  }).catch(() => {});
}

/** Whether settings file `file` is the data folder's (a scratch folder's is not): what Gallery makes there is noted (above). */
export const globalSettings = (file, { env = process.env } = {}) => path.resolve(file) === path.resolve(dataDirectory({ env }), "settings.json");

/** The sha-256 of `bytes`, hex. */
export const digestOf = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * One digest of folder `dir`'s files (each by its path in it and its bytes; a link is none of them), or null where it is not
 * there: whether a folder is as it was made.
 */
export async function folderDigest(dir) {
  const files = [];
  const walk = async (at, prefix) => {
    for (const entry of await fs.promises.readdir(at, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await walk(path.join(at, entry.name), `${prefix}${entry.name}/`);
      else if (entry.isFile()) files.push(`${prefix}${entry.name}`);
    }
  };
  try {
    await walk(dir, "");
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
  const lines = [];
  for (const relative of files.sort()) lines.push(`${relative}:${digestOf(await fs.promises.readFile(path.join(dir, ...relative.split("/"))))}`);
  return digestOf(lines.join("\n"));
}
