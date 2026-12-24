import fs from "node:fs/promises";
import path from "node:path";
import { folderRoot } from "../../shared/folders.mjs";
import { said } from "../../shared/i18n/index.mjs";
import { sameIdentity } from "../../shared/same-file.mjs";
import { timeLimited } from "./providers.mjs";

// Before a delivery goes (发送给 Agent, docs/workbench.md "Sending notes to an Agent"; the user's notes 03 §2: "移动文件或切换项目后复核目标，
// 不能把新文件交给旧项目会话"): the document and the session the binding says are looked at again.
//
//   missing   the file id (FileRegistry resolve: a merged one followed) has no present record, or its file is not there
//   moved     its folder or its path in it is not the one bound (fileAt): said with both, sent only when the request says
//             confirmMoved (the binding's fileAt then the new one)
//   cwd       the working folder bound is not there, not a folder, or another one: its real path, and its device and inode, are
//             not those bound (a folder deleted and another made at its path; a disk that gives no inode: the path alone)
//   session   a tool that lists its sessions lists none of this id, or one whose working folder is another
//   unverified  a tool that lists none, or whose list could not be had now: nothing could be asked of the session (said, never
//             refused; the working folder, its inode, was looked at all the same)
// A retry (POST retry, ./service.mjs) looks at the working folder and the session the delivery went to the same way (cwdVerdict,
// sessionVerdict: its cwd and cwdId are the binding's of when it went).

const caseFolds = (platform) => platform === "win32" || platform === "darwin";
/** Whether two absolute paths name one place (by their resolved spelling; case apart on Windows and macOS). */
export function samePath(a, b, platform = process.platform) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const join = platform === "win32" ? path.win32 : path.posix;
  const tidy = (value) => {
    const resolved = join.resolve(value);
    const trimmed = resolved.length > join.parse(resolved).root.length ? resolved.replace(/[\\/]+$/, "") : resolved;
    return caseFolds(platform) ? trimmed.toLowerCase() : trimmed;
  };
  return tidy(a) === tidy(b);
}
/** Whether `child` is `parent` or inside it. */
export function within(child, parent, platform = process.platform) {
  if (samePath(child, parent, platform)) return true;
  const join = platform === "win32" ? path.win32 : path.posix;
  const fold = (value) => (caseFolds(platform) ? value.toLowerCase() : value);
  const relative = join.relative(fold(join.resolve(parent)), fold(join.resolve(child)));
  return relative !== "" && !relative.startsWith("..") && !join.isAbsolute(relative);
}

/**
 * Where file `fileId` is now, by the FileRegistry `files` (its resolve, get, placeOf): { fileId (the one a merge led to), missing:
 * false, at: { folderId, relativePath }, root (its folder's root; a file opened by itself: the folder it is in), file (its absolute
 * path), ref ("~fp-<folder id>/<file id>", a file opened by itself "~fp-<file id>/<file id>") }, { fileId, missing: true } for one with
 * no present record or no file, or null for an id no record has or had.
 */
export async function placeNow({ files, fileId }) {
  const id = files.resolve(fileId);
  if (!id) return null;
  const record = files.get(id);
  const place = record && record.state === "present" && !record.trashed ? files.placeOf(id) : null;
  if (!place) return { fileId: id, missing: true };
  const there = await fs.stat(place.sourcePath).then((stat) => stat.isFile(), () => false);
  if (!there) return { fileId: id, missing: true };
  const loose = record.folderId === null;
  return {
    fileId: id,
    missing: false,
    at: { folderId: record.folderId, relativePath: record.relativePath },
    root: loose ? path.dirname(record.relativePath) : place.resourceRoot,
    file: place.sourcePath,
    ref: `~fp-${loose ? id : record.folderId}/${id}`,
  };
}

/** A place as the dialog says it: { folderId, folder (its folder's root; null for a file opened by itself, or a folder no longer added), relativePath }. */
export const shownAt = (at, rootOf = folderRoot) => (at ? { folderId: at.folderId ?? null, folder: at.folderId ? rootOf(at.folderId) ?? null : null, relativePath: at.relativePath } : null);

/** What a folder is on its disk now: { real, dev, ino } (ino and dev as strings; null ino for a disk that gives none), or null for no folder there. */
export async function folderNow(folder) {
  try {
    const real = await fs.realpath(folder);
    const stat = await fs.stat(real, { bigint: true });
    if (!stat.isDirectory()) return null;
    return { real, dev: String(stat.dev), ino: stat.ino === 0n ? null : String(stat.ino) };
  } catch {
    return null;
  }
}

/** Whether the working folder `binding` (or a delivery) holds is still the one: { ok } or { ok: false, reason: "cwd", ...said }. */
export async function cwdVerdict(held, { platform = process.platform } = {}) {
  const now = typeof held?.cwd === "string" ? await folderNow(held.cwd) : null;
  const gone = { ok: false, reason: "cwd", ...said("会话的工作目录不在了，或者换成了另一个同名的文件夹：请重新选择会话") };
  if (!now || !samePath(now.real, held.cwd, platform)) return gone;
  const id = held.cwdId;
  if (id?.ino && now.ino && (id.ino !== now.ino || (id.dev && !sameIdentity(`${id.dev}:${id.ino}`, `${now.dev}:${now.ino}`)))) return gone;
  return { ok: true };
}

/**
 * The binding `binding` of document `here` (placeNow's) looked at again before a delivery (above): { ok: true, unverified?, moved? }
 * or { ok: false, reason, message, text, values, from?, to? }. `adapter` the binding's tool (./providers.mjs); `sessions`: whether to
 * ask the tool for its sessions (a send's look; GET state's every few seconds does not); `confirmMoved`: a move the reader confirmed.
 */
export async function verifyBinding({ binding, here, adapter, sessions = true, confirmMoved = false, platform = process.platform, rootOf = folderRoot }) {
  if (!binding) return { ok: false, reason: "unbound", ...said("这篇文档还没有选会话") };
  if (!here || here.missing) return { ok: false, reason: "missing", ...said("找不到这篇文档了") };
  const moved = !binding.fileAt || (binding.fileAt.folderId ?? null) !== (here.at.folderId ?? null) || binding.fileAt.relativePath !== here.at.relativePath;
  if (moved && !confirmMoved) return { ok: false, reason: "moved", from: shownAt(binding.fileAt, rootOf), to: shownAt(here.at, rootOf), ...said("这篇文档换了位置，确认还发给这个会话？") };
  const cwd = await cwdVerdict(binding, { platform });
  if (!cwd.ok) return cwd;
  if (!adapter) return { ok: false, reason: "provider", ...said("这个工具现在用不了") };
  if (adapter.listsSessions && !sessions) return { ok: true, ...(moved ? { moved: true } : {}) };
  // Near the document's own folder (as GET sessions and bind ask): Codex's cwd filter is exact, the root's would miss a thread of a
  // folder under it.
  const session = await sessionVerdict({ held: binding, adapter, near: here.file ? path.dirname(here.file) : here.root, platform });
  return session.ok ? { ...session, ...(moved ? { moved: true } : {}) } : session;
}

/**
 * Whether the session `held` (a binding, or a delivery a retry sends again) names is still one of `adapter`'s, in the working
 * folder held: { ok: true, unverified? } or { ok: false, reason: "session" | "provider", ...said }. A tool that lists none, or
 * whose list could not be had: unverified (never refused: as a tool that lists none). `near`: the document's folder, the list's
 * first.
 */
export async function sessionVerdict({ held, adapter, near = null, platform = process.platform }) {
  if (!adapter) return { ok: false, reason: "provider", ...said("这个工具现在用不了") };
  if (!adapter.listsSessions) return { ok: true, unverified: true };
  let list;
  try {
    list = await timeLimited(adapter.sessions({ near, limit: 200 }));
  } catch {
    list = null;
  }
  if (!Array.isArray(list)) return { ok: true, unverified: true };
  const found = list.find((each) => each && each.id === held.sessionId);
  const lost = { ok: false, reason: "session", ...said("找不到这个会话了，或者它换了工作目录：请重新选择会话") };
  if (!found) return lost;
  if (adapter.reportsCwd && typeof found.cwd === "string" && found.cwd) {
    const real = (await folderNow(found.cwd))?.real ?? found.cwd;
    if (!samePath(real, held.cwd, platform)) return lost;
  }
  return { ok: true };
}
