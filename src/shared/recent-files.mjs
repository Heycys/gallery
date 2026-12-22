import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { withLock } from "./file-lock.mjs";
import { writeAtomic } from "./files.mjs";
import { dataDirectory } from "./gallery-paths.mjs";
import { folderProjectId, isPreviewGrantId } from "./project-id.mjs";
import { readPreviewRecords } from "./preview-store.mjs";

// The sidebar's 临时文件 (0.5.2; the user's notes of 2026-12-20, 排查记录 §3.3 and 03 §1 "临时文件是最近记录"; docs/folders.md
// "Files opened by themselves" and docs/workbench.md "The sidebar"): the files opened by the user in no added folder, the most
// recently opened first, a list of their ids and when each was last opened, apart from what they are. A document opened by itself
// is a record of the FileRegistry's loose shard (<data>/loose/files.json, its file id), a picture, a PDF, a sound or a video looked
// at by itself a preview grant (<data>/previews.json, its pv- id); this list names them, nothing more, so that taking one off it
// (past the limit, the limit made smaller) forgets nothing: its record, its history, its notes, a tab of it stay as they were.
//
// <data>/recent.json, this computer's: { version: 1, limit, hidden, recent: [{ id, at }] }, `recent` newest first, each id once,
// never more than `limit` (RECENT_DEFAULT unless the user set another, one of RECENT_LIMITS or any whole number from 1 to
// RECENT_MOST), `hidden` whether the section is hidden (隐藏临时文件; 显示临时文件 on the sidebar's blank space shows it again).
// Changed under its lock (<file>.lock, shared/file-lock.mjs: the server's routes and a migration may write it), whole, renamed over.
// Changed only as the user opens a file (gallery open, gallery new, the desktop app's 打开文件…, a file dropped on its window, a
// system's 打开方式: POST workspace/loose with `recent`, POST workspace/preview-open) or sets the section (POST workspace/recent-files),
// and by a migration that registers documents by themselves; never by a command an Agent runs on a file (gallery read, set…), a
// trial's scratch copy, the watcher or a reload. An id whose record is gone (从侧边栏移除, its folder added, a grant dropped) is
// not listed and is dropped at the next change. Before the file is first written (Gallery of before 0.5.2) the list is made of
// what is there (`seed`): the files there first, the most recently changed first, then those not there, cut at the limit.

/** How many files the list keeps unless the user sets another. */
export const RECENT_DEFAULT = 10;
/** The numbers 设置上限数量 offers. */
export const RECENT_LIMITS = Object.freeze([5, 10, 15, 20, 30, 50]);
/** The most a limit may be. */
export const RECENT_MOST = 50;
const VERSION = 1;

/** The list's file in data folder `data`. */
export const recentFile = (data = dataDirectory()) => path.join(data, "recent.json");

/** Whether `value` is a limit the list takes: a whole number from 1 to RECENT_MOST. */
export const goodLimit = (value) => Number.isInteger(value) && value >= 1 && value <= RECENT_MOST;

const goodId = (value) => typeof value === "string" && (isPreviewGrantId(value) || /^[a-z2-7]{26}$/.test(value));

/**
 * What the list may name in data folder `data` now, each { id (a file id, or a grant's pv- id), at (a time to seed by: its file's
 * last change, a grant's), there (whether its file is there) }: the loose shard's records not trashed, then the preview grants.
 */
export function recentCandidates({ data = dataDirectory() } = {}) {
  let stored = null;
  try {
    stored = JSON.parse(readFileSync(path.join(data, "loose", "files.json"), "utf8"));
  } catch {}
  const candidates = [];
  for (const [id, record] of Object.entries(stored?.files ?? {})) {
    if (!record || record.trashed || typeof record.relativePath !== "string" || !goodId(id) || isPreviewGrantId(id)) continue;
    const at = Number(record.evidence?.mtimeMs) || Date.parse(record.created ?? "") || 0;
    candidates.push({ id, at, there: record.state === "present" && existsSync(record.relativePath) });
  }
  for (const grant of readPreviewRecords({ data })) candidates.push({ id: grant.id, at: grant.added, there: existsSync(grant.path) });
  return candidates;
}

/** The list made of what is there (`candidates`) where none was written: the ones there first, then the others, each the newest first, cut at `limit`. */
export function seedRecent(candidates, limit = RECENT_DEFAULT) {
  const newest = (a, b) => b.at - a.at;
  const there = candidates.filter((each) => each.there).sort(newest);
  const gone = candidates.filter((each) => !each.there).sort(newest);
  return [...there, ...gone].slice(0, limit).map(({ id, at }) => ({ id, at }));
}

// The file's text read as the list, or null (no file, or one that does not read: made again from what is there).
function storedOf(text) {
  let stored = null;
  try {
    stored = JSON.parse(String(text ?? "").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  if (!stored || typeof stored !== "object" || !Array.isArray(stored.recent)) return null;
  const limit = goodLimit(stored.limit) ? stored.limit : RECENT_DEFAULT;
  const seen = new Set();
  const recent = [];
  for (const each of stored.recent) {
    if (!each || !goodId(each.id) || seen.has(each.id)) continue;
    seen.add(each.id);
    recent.push({ id: each.id, at: Number.isFinite(each.at) ? each.at : 0 });
  }
  return { limit, hidden: stored.hidden === true, recent };
}

/**
 * The list of data folder `data` as it stands: { limit, hidden, recent: [{ id, at }] (newest first, only ids `candidates` has,
 * at most `limit`), seeded (true: no file yet, the list made of what is there) }. `candidates`: recentCandidates' (read now when not given).
 */
export function readRecent({ data = dataDirectory(), candidates = null } = {}) {
  const known = candidates ?? recentCandidates({ data });
  let text = null;
  try {
    text = readFileSync(recentFile(data), "utf8");
  } catch {}
  const stored = text === null ? null : storedOf(text);
  if (!stored) return { limit: RECENT_DEFAULT, hidden: false, recent: seedRecent(known), seeded: true };
  const ids = new Set(known.map((each) => each.id));
  return { ...stored, recent: stored.recent.filter((each) => ids.has(each.id)).slice(0, stored.limit), seeded: false };
}

/**
 * The list changed by `change` (given the list as readRecent reads it, it answers the next { limit?, hidden?, recent? }) and written,
 * under its lock: each id once, only those the candidates have (and `keep`'s: a record made a moment ago is one already), at most its
 * limit (the newest kept). Resolves to the list written.
 */
export async function changeRecent(change, { data = dataDirectory(), keep = [] } = {}) {
  const file = recentFile(data);
  return withLock(file, async () => {
    const candidates = recentCandidates({ data });
    const now = readRecent({ data, candidates });
    const next = { ...now, ...(change(now) ?? {}) };
    const limit = goodLimit(next.limit) ? next.limit : now.limit;
    const known = new Set([...candidates.map((each) => each.id), ...keep]);
    const seen = new Set();
    const recent = [];
    for (const each of next.recent ?? []) {
      if (!each || !known.has(each.id) || seen.has(each.id)) continue;
      seen.add(each.id);
      recent.push({ id: each.id, at: Number.isFinite(each.at) ? each.at : 0 });
    }
    const written = { version: VERSION, limit, hidden: next.hidden === true, recent: recent.slice(0, limit) };
    await writeAtomic(file, `${JSON.stringify(written, null, 2)}\n`);
    return { limit: written.limit, hidden: written.hidden, recent: written.recent };
  });
}

/** File `id` (a file id or a grant's id) opened by the user at `at`: first in the list (once), the oldest past the limit off it. */
export const openedRecent = (id, { data = dataDirectory(), at = Date.now() } = {}) =>
  changeRecent((now) => ({ recent: [{ id, at }, ...now.recent.filter((each) => each.id !== id)] }), { data, keep: [id] });

/** Files `ids` opened together (a migration's documents registered by themselves): first in the list, in the order given. */
export const openedRecentAll = (ids, { data = dataDirectory(), at = Date.now() } = {}) =>
  changeRecent((now) => ({ recent: [...ids.map((id) => ({ id, at })), ...now.recent.filter((each) => !ids.includes(each.id))] }), { data, keep: ids });

/** The section set: `limit` (a smaller one keeps the newest), `hidden`. Neither forgets a record. */
export const setRecent = ({ limit, hidden } = {}, { data = dataDirectory() } = {}) =>
  changeRecent(() => ({ ...(goodLimit(limit) ? { limit } : {}), ...(typeof hidden === "boolean" ? { hidden } : {}) }), { data });

/**
 * What GET workspace/outline says of the list (its `folders.recent`): { limit, hidden, ids } — `ids` the sidebar's keys newest first,
 * a document's its project id (fp-<file id>), a grant's its pv- id.
 */
export function recentFacts({ data = dataDirectory() } = {}) {
  const { limit, hidden, recent } = readRecent({ data });
  return { limit, hidden, ids: recent.map((each) => (isPreviewGrantId(each.id) ? each.id : folderProjectId(each.id))) };
}
