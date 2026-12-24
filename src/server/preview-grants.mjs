import fs from "node:fs/promises";
import path from "node:path";
import { newFileId } from "../core/ids.mjs";
import { previewOf } from "../shared/format-rows.mjs";
import { folderKey, internalPlace } from "../shared/folders.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { sendJson } from "../shared/http.mjs";
import { saying } from "../shared/i18n/index.mjs";
import { preferencesFolder } from "../shared/preference-documents.mjs";
import { isPreviewGrantId } from "../shared/project-id.mjs";
import { PREVIEWS_MOST, readPreviewRecords, writePreviewRecords } from "../shared/preview-store.mjs";
import { openedRecent } from "../shared/recent-files.mjs";
import { openInEditor, openablePreview } from "../workbench/external-editor.mjs";
import { reveal } from "../workbench/reveal.mjs";
import { answerPreviewFile } from "./file-preview.mjs";
import { previewFacts } from "./folder-entries.mjs";

// Preview grants (the media plan's P7, docs/folders.md "A file looked at by itself"): a picture, a PDF, a sound or a video
// (src/shared/format-rows.mjs PREVIEWS) opened by its path in no registered folder (gallery open <file>, the desktop app's 打开文件…, a
// file dropped on its window, a system's 打开方式) is looked at by itself: a grant of that one file, nothing else of its folder. It is no
// document (none of the FileRegistry's loose shard, which is a document's: its history, its states, its writes): a record of
// <data>/previews.json (src/shared/preview-store.mjs: at most 64, the oldest dropped), listed under 临时文件 (each open puts it first:
// src/shared/recent-files.mjs), shown in a file view (the workbench's key ~pv-<id>/<name>, its address #~pv-<id>). Its routes:
//   POST /__gallery/workspace/preview-open { path }   (open): a file in a registered folder is only said, { folder, relative, kind } (its
//        folder's runtime shows it: its 全部文件's facts and bytes); else granted (the record of its real path found again, or a new
//        one), { id, file, name, kind }. Refused: a path that is not absolute, a network or device path or a stream's (Windows), a
//        name of no preview's kind, nothing there, no regular file, a link whose target is no preview's kind, a file of Gallery's own
//        (its data folder, its asset folder: shared/folders.mjs internalPlace) or of the 写作偏好. A link is granted as its target.
//   POST /__gallery/workspace/preview-forget { id }  (forget): 从侧边栏移除, the record dropped; the file is never touched.
//   GET  /__gallery/preview/<id>/facts                its facts as 全部文件's (./folder-entries.mjs previewFacts), { ok, name, path (its
//        name), kind, size, mtime, file, preview }.
//   GET  /__gallery/preview/<id>/file[?v=<stamp>]      its bytes (./file-preview.mjs answerPreviewFile: the workbench's own page alone,
//        what its kind is shown by alone, its kind's limits and headers, a range, `v=` pinning its version).
//   POST /__gallery/preview/<id>/open-system          用默认程序打开: the system's own program for it alone (never the editor the
//        reader set for code: src/workbench/external-editor.mjs openablePreview).
//   POST /__gallery/preview/<id>/reveal               在文件夹中显示 (src/workbench/reveal.mjs).
// Each of the last four holds the grant to its one file every time: the path kept must still be a regular file (no link: lstat), its
// real path the very path kept (no folder on its way swapped for a link or a junction since), of a preview's kind, no file of
// Gallery's own; else 404 "missing". An id no grant has: 404 "grant". The GETs answer the workbench's own page alone (Sec-Fetch-Site
// same-origin or none; the Host this server's, as every route's: ./request-check.mjs hostAllowed); the POSTs are checked as a save is
// (the token, the Host, the Origin: `check`).

const failure = (status, reason, message) => [status, { ok: false, reason, ...saying(message) }];
const SITES = new Set(["same-origin", "none"]);
const ROUTE = /^\/__gallery\/preview\/(pv-[a-z2-7]{26})\/(facts|file|open-system|reveal)$/;
/** The longest path a grant is asked for. */
export const PATH_MOST = 4096;

/** A new grant's id: pv- and 26 base32 characters (shared/project-id.mjs isPreviewGrantId). */
export const newGrantId = (random) => `pv-${newFileId(random)}`;

// Why `written` (a path as asked) is no path to grant, by its text alone, or null: Windows' network (\\server\share, //server) and
// device paths (\\.\, \\?\) and a stream's (x.png:name) are never asked of the disk (a network path would make Windows reach a
// server, and hand it the person's sign-in).
export function shapeRefusal(written, platform) {
  if (typeof written !== "string" || !written || written.length > PATH_MOST || written.includes("\0")) return "path";
  if (platform === "win32") {
    if (/^[\\/]{2}/.test(written)) return "network";
    if (!/^[a-z]:[\\/]/i.test(written) || written.slice(2).includes(":")) return "path";
    return null;
  }
  return path.isAbsolute(written) ? null : "path";
}

/**
 * The grants of data folder `data` and their routes (above). `placeOf(target)`: the registered folder holding the real path `target`,
 * { folder (its project id), relative }, or null (./projects.mjs placeOfFile). `check(request)`: a POST's check ({ body } or { error:
 * [status, answer] }: the home's edits.check). `changed()`: the workbench told its sidebar changed. `loose()`: the
 * records of the files opened by themselves (the sidebar's 临时文件 lists them and the grants: ../shared/recent-files.mjs). `platform`, `open`, `show`: the
 * system's (the tests' own: an opener and a file manager that start nothing).
 */
export function createPreviewGrants({ data = dataDirectory(), placeOf = () => null, check, changed = () => {}, loose = () => [], platform = process.platform, open = openInEditor, show = reveal } = {}) {
  let writing = Promise.resolve();
  // One change of the records at a time, on the records as they are then.
  const change = (work) => {
    const run = writing.then(async () => {
      const records = readPreviewRecords({ data });
      const next = await work(records);
      if (next) await writePreviewRecords(next, { data });
      return next;
    });
    writing = run.catch(() => {});
    return run;
  };
  const real = async (target) => fs.realpath(target).catch(() => null);
  const same = (a, b) => folderKey(a, platform) === folderKey(b, platform);
  // Whether `target` (a real path) is a file of Gallery's own, or of the 写作偏好's folder.
  const ownPlace = async (target) => {
    if (internalPlace(target, { file: true, data, platform })) return "internal";
    const preferences = (await real(preferencesFolder())) ?? path.resolve(preferencesFolder());
    const relative = path.relative(preferences, target);
    return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? "preference" : null;
  };

  /** The file grant `record` reads, held to it again now: { file, stat, row }, or null (above). */
  async function heldFile(record) {
    const stat = await fs.lstat(record.path).catch(() => null);
    if (!stat?.isFile()) return null;
    const now = await real(record.path);
    if (!now || !same(now, record.path)) return null;
    const row = previewOf(path.basename(now));
    if (!row || (await ownPlace(now))) return null;
    return { file: now, stat, row };
  }
  const recordOf = (id) => (isPreviewGrantId(id) ? readPreviewRecords({ data }).find((record) => record.id === id) ?? null : null);

  /** POST workspace/preview-open { path } (above): [status, answer]. */
  async function openGrant({ path: written } = {}) {
    const shape = shapeRefusal(written, platform);
    if (shape === "network") return failure(400, "network", "网络路径上的文件不能单独打开：把它复制到这台电脑上，或者映射成一个盘符");
    if (shape) return failure(400, "path", "要一张图片、一个 PDF 或一个音视频文件的完整路径");
    const asked = path.resolve(written);
    if (!previewOf(path.basename(asked))) return failure(400, "kind", "要一张图片、一个 PDF 或一个音视频文件的完整路径");
    const there = await fs.lstat(asked).catch(() => null);
    if (!there) return failure(404, "missing", "没有这个文件");
    // By its real path: a link is its target (whose own name decides its kind), the folders on its way resolved.
    const target = await real(asked);
    const stat = target ? await fs.lstat(target).catch(() => null) : null;
    if (!target || !stat) return failure(404, "missing", "这个链接指向的文件不在了");
    if (!stat.isFile()) return failure(400, "file", "这不是一个文件");
    const row = previewOf(path.basename(target));
    if (!row) return failure(400, "kind", "这个链接指向的不是图片、PDF 或音视频文件");
    const own = await ownPlace(target);
    if (own === "preference") return failure(409, "preference", "这是写作偏好的文件：在「写作偏好」里改它");
    if (own) return failure(409, "internal", "这是 Gallery 自己的文件，不能单独打开");
    const placed = placeOf(target);
    if (placed) return [200, { ok: true, folder: placed.folder, relative: placed.relative, kind: row.id }];
    let granted = null;
    await change((records) => {
      const known = records.find((record) => same(record.path, target));
      granted = { id: known?.id ?? newGrantId(), path: target, name: path.basename(target), added: Math.max(Date.now(), ...records.map((record) => record.added + 1)) };
      // Granted again: the newest; one more than PREVIEWS_MOST: the oldest dropped.
      return [...records.filter((record) => record !== known), granted].slice(-PREVIEWS_MOST);
    });
    // Opened by the user (each way here is: gallery open, the desktop app's): first in the sidebar's 临时文件.
    await openedRecent(granted.id, { data, loose }).catch(() => {});
    changed();
    return [200, { ok: true, id: granted.id, file: granted.path, name: granted.name, kind: row.id }];
  }

  /** POST workspace/preview-forget { id } (above): [status, answer]. */
  async function forgetGrant({ id } = {}) {
    if (!recordOf(id)) return failure(404, "grant", "找不到这个单独打开的文件");
    await change((records) => records.filter((record) => record.id !== id));
    changed();
    return [200, { ok: true }];
  }

  /** Whether `url` is one of a grant's own routes (handle answers it). */
  const handles = (url) => url.pathname.startsWith("/__gallery/preview/");

  /** Answer a grant's own route (above): GET facts, GET file, POST open-system, POST reveal. */
  async function handle(request, response, url) {
    const route = ROUTE.exec(url.pathname);
    if (!route) return sendJson(response, 404, { ok: false, reason: "missing" });
    const [, id, what] = route;
    const reading = what === "facts" || what === "file";
    if (reading) {
      if (request.method !== "GET" && request.method !== "HEAD") return sendJson(response, 405, { ok: false, reason: "method" });
      const site = request.headers?.["sec-fetch-site"];
      if (site !== undefined && !SITES.has(site)) return sendJson(response, 403, { ok: false, reason: "origin" });
    } else {
      if (request.method !== "POST") return sendJson(response, 405, { ok: false, reason: "method" });
      const checked = await check(request);
      if (checked.error) return sendJson(response, ...checked.error);
    }
    const record = recordOf(id);
    if (!record) return sendJson(response, ...failure(404, "grant", "找不到这个单独打开的文件"));
    if (what === "file") {
      const still = async () => ((await heldFile(record)) ? record.path : null);
      return answerPreviewFile(request, response, { file: (await still()), still, name: record.name });
    }
    const held = await heldFile(record);
    if (!held) return sendJson(response, ...failure(404, "missing", "这个文件已不在原处（被移走或删除了）"));
    if (what === "facts") {
      return sendJson(response, 200, { ok: true, name: record.name, path: record.name, kind: "file", size: held.stat.size, mtime: held.stat.mtimeMs, file: held.file, preview: await previewFacts(held.row, held.file, record.name, held.stat) });
    }
    if (what === "reveal") return sendJson(response, 200, { ok: true, path: held.file, ...(await show(held.file)) });
    if (process.env.GALLERY_SANDBOX) return sendJson(response, ...failure(403, "sandbox", "沙盒里不能打开外部编辑器"));
    const found = await openablePreview(held.file, { platform });
    if (found.refused) return sendJson(response, ...failure(found.refused.status, found.refused.reason, found.refused.message));
    return sendJson(response, 200, { ok: true, path: found.file, ...(await open(found.file, { external: "own" })) });
  }

  return { open: openGrant, forget: forgetGrant, handles, handle, heldFile, recordOf, get records() { return readPreviewRecords({ data }); } };
}
