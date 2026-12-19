import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./files.mjs";
import { dataDirectory } from "./gallery-paths.mjs";
import { isPreviewGrantId } from "./project-id.mjs";

// The preview grants' record (the media plan's P7, docs/folders.md "A file looked at by itself"): a picture, a PDF, a sound or a
// video opened by its path in no registered folder (gallery open <file>, the desktop app's 打开文件…, a file dropped on its window),
// shown in a file view and listed under 单独打开的文件, never a document: no record of the FileRegistry, no history, no state.
// <data>/previews.json, the data folder's (this computer's, never synced): { version: 1, previews: [{ id, path, name, added }] }, `id`
// pv- and 26 base32 characters (shared/project-id.mjs isPreviewGrantId), `path` the file's real path when it was granted (the one
// file the grant reads, every time held to it again: src/server/preview-grants.mjs), `name` its name, `added` when it was granted
// (or granted again: ms). At most PREVIEWS_MOST, the oldest dropped. Written by the server alone (src/server/preview-grants.mjs, one
// write at a time), whole, a file beside it renamed over it; read by it and by the workbench's outline (previewGrantFacts).

/** How many preview grants are kept: one more drops the oldest (by `added`). */
export const PREVIEWS_MOST = 64;
const VERSION = 1;

/** The preview grants' file in data folder `data`. */
export const previewsFile = (data = dataDirectory()) => path.join(data, "previews.json");

// One record as it may be kept, or null: an id of the grants' shape, an absolute path, its name, a time.
function recordOf(value) {
  if (!value || typeof value !== "object" || !isPreviewGrantId(value.id) || typeof value.path !== "string" || !path.isAbsolute(value.path) || value.path.includes("\0")) return null;
  const name = typeof value.name === "string" && value.name ? value.name : path.basename(value.path);
  return { id: value.id, path: value.path, name, added: Number.isFinite(value.added) ? value.added : 0 };
}
/** The records of `text` (the file's content; anything that does not read: none), each id once, at most PREVIEWS_MOST, oldest first. */
export function previewRecordsOf(text) {
  let stored = null;
  try {
    stored = JSON.parse(String(text ?? "").replace(/^﻿/, ""));
  } catch {}
  const seen = new Set();
  const records = [];
  for (const each of Array.isArray(stored?.previews) ? stored.previews : []) {
    const record = recordOf(each);
    if (!record || seen.has(record.id)) continue;
    seen.add(record.id);
    records.push(record);
  }
  return records.sort((a, b) => a.added - b.added).slice(-PREVIEWS_MOST);
}

/** The preview grants kept in data folder `data` now (read at once; none where there is no file). */
export function readPreviewRecords({ data = dataDirectory() } = {}) {
  try {
    return previewRecordsOf(readFileSync(previewsFile(data), "utf8"));
  } catch {
    return [];
  }
}

/** `records` written as the preview grants of data folder `data` (whole, renamed over the file). */
export async function writePreviewRecords(records, { data = dataDirectory() } = {}) {
  const file = previewsFile(data);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const kept = records.map(recordOf).filter(Boolean).slice(-PREVIEWS_MOST);
  await writeAtomic(file, `${JSON.stringify({ version: VERSION, previews: kept }, null, 2)}\n`);
  return kept;
}

/**
 * What the workbench's sidebar lists of the preview grants (GET workspace/outline's folders.previews: 单独打开的文件): each one's
 * { id, name, file (its path), root (the folder it is in), there (whether a file is at its path now) }, oldest first.
 */
export function previewGrantFacts({ data = dataDirectory() } = {}) {
  return readPreviewRecords({ data }).map((record) => ({ id: record.id, name: record.name, file: record.path, root: path.dirname(record.path), there: existsSync(record.path) }));
}
