import { realpathSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { GALLERY_READ_LIMIT, folderKey, folderStateDirectory, internalPlace, readFolders } from "../shared/folders.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { findPreviewServer } from "../shared/preview-server.mjs";
import { folderProjectId } from "../shared/project-id.mjs";
import { preferencesFolder } from "../shared/preference-documents.mjs";
import { projectBase } from "../shared/workspace-address.mjs";
import { createDocumentLifecycle } from "./document-lifecycle.mjs";
import { offlineDocumentService } from "./document-service.mjs";
import { createDocumentStates } from "./document-states.mjs";
import { contentEvidence, evidenceAt, sharedFileRegistry } from "./file-registry.mjs";
import { createFolderRuntime } from "./folder-runtime.mjs";
import { formatOfFile } from "./html-detect.mjs";
import { adoptLoose, looseRegistry, looseStateDirectory } from "./loose-files.mjs";

// The light mount (3p, made before 3d: a command with no server went by createFolderRuntime, which scans the whole folder
// before it is ready, where a mount of one file alone was wanted; docs/folders.md "The light mount"): one file's
// place, record and mount, never a read of its folder. What a command (3d) and a file opened by itself go by:
//
//   mountFile(file, { data, documents, registry, register })
//     -> { scope: "folder" | "loose", projectId, folderId, root, relativePath, fileId, record, place, runtime(), served,
//          lifecycle, close() } | { refused }
//   - where it is: the deepest registered folder holding its real path (its relative path from that root), else none (a
//     file opened by itself: the loose shard, its absolute path);
//   - who it is: its record (the FileRegistry's at() of that path); with none (an Agent's file just written) registered now
//     (`register`: its evidence, its format by its name and, for an .html, by its first bytes) where no server runs; where one
//     runs it is asked of the server (its runtime's /__gallery/folder/locate, or /__gallery/workspace/loose), which takes the
//     file in and answers its file id: `served` { port, token, projectId, docId } and no runtime here (a command never writes
//     the registry while a server runs);
//   - runtime(): the folder runtime of that file alone (createFolderRuntime's `single`: that one file listed and watched,
//     never a scan of its folder; scope "folder" its folder's id, root, state and resource root, its registry the file's
//     view of the folder's shard, oneFileRegistry below), on `documents` (a command's offline DocumentService by default:
//     its writes under the file's cross-process lock), made the first time it is asked for and closed with close().
// What it reads of the folder: the file itself (its stat; an .html's first 8 KB where it has no record), the registries (the
// FolderRegistry's folders.json, the folder's shard), nothing else of the user's folder (tests/unit/file-mount.mjs counts).

/**
 * The FileRegistry `files` as the runtime of one file of folder `folderId` sees it (its relative path `relativePath`): that one
 * record of the folder's shard, nothing else of it (another file of the folder is another runtime's to take in), and nothing
 * reconciled as a folder is (a folder's reconcile would take every record not listed for gone): the one file looked at,
 * present or missing. Moves and the lifecycle go to the registry itself.
 */
export function oneFileRegistry(files, folderId, relativePath) {
  let at = relativePath;
  const record = () => {
    const got = files.at(folderId, at);
    return got && got.folderId === folderId ? got : null;
  };
  const mine = (relative) => typeof relative === "string" && relative === at;
  return Object.freeze({
    data: files.data,
    knowRoot: (id, root) => files.knowRoot?.(id, root),
    load: () => files.load(),
    get: (id) => files.get(id),
    at: (id, relative) => (id === folderId && mine(relative) ? record() : null),
    holds: (id, relative) => id === folderId && mine(relative) && record()?.state === "present",
    leftBy: () => [],
    // What is kept of the folder (whether it is a very large one: folder-light.mjs) is its own runtime's to settle.
    noted: () => null,
    note: async () => {},
    records: (id) => (id === folderId && record() ? [record()] : []),
    // No count of its structure: what reads it reads its one record each time (folder-store.mjs structure(), ② of the file tree).
    structure: () => null,
    changedSince: () => null,
    pathsSince: () => null,
    ids: (id) => (id === folderId && record() ? [record().fileId] : []),
    register: (options) => (mine(options?.relativePath) ? files.register({ ...options, folderId }) : Promise.reject(Object.assign(new Error(`one file mounted: ${options?.relativePath}`), { code: "FENCE" }))),
    // The one file looked at (its evidence as it is now): present, or missing; nothing else of the shard.
    async reconcile(id, present, { statOf = async () => null } = {}) {
      const empty = { moved: [], made: [], lost: [], verdicts: new Map(), dropped: [] };
      const now = record() ?? files.records(folderId).find((each) => each.relativePath === at) ?? null;
      if (id !== folderId || !now) return empty;
      if (present.has(at)) {
        const evidence = await statOf(at);
        if (now.state !== "present") await files.update(now.fileId, { state: "present", ...(evidence ? { evidence } : {}) }).catch(() => {});
        else if (evidence) files.touch(now.fileId, evidence);
        return { ...empty, verdicts: new Map([[at, "same"]]) };
      }
      if (now.state === "present") {
        await files.update(now.fileId, { state: "missing" }).catch(() => {});
        return { ...empty, lost: [{ fileId: now.fileId, path: at }] };
      }
      return empty;
    },
    async move(id, where) {
      const moved = await files.move(id, { folderId, ...where });
      if (moved?.folderId === folderId) at = moved.relativePath;
      return moved;
    },
    mark: (id, state, options) => files.mark(id, state, options),
    async update(id, fields) {
      const updated = await files.update(id, fields);
      if (updated?.folderId === folderId) at = updated.relativePath;
      return updated;
    },
    touch: (id, evidence) => files.touch(id, evidence),
    written: (id, evidence, options) => files.written(id, evidence, options),
    another: (id, evidence) => files.another(id, evidence),
    forget: (id) => files.forget(id),
    placeOf: (id) => files.placeOf(id),
    flush: () => files.flush?.(),
    // The registry's own (3p: a merged record, 待确认 decided, a shard made again).
    resolve: (id) => files.resolve?.(id) ?? null,
    merge: (from, into) => files.merge(from, into),
    decide: (id, decision) => files.decide(id, decision),
    candidates: (id) => files.candidates(id),
    pending: () => files.pending(),
    recover: (folderId, options) => files.recover(folderId, options),
    // The eight-character page addresses, the registry's own (unique on the computer): its own library reads them through
    // this view when no server's library is given (folder-runtime.mjs libraryOf).
    pageAddresses: (projects) => files.pageAddresses?.(projects),
  });
}

const real = (target) => {
  try {
    return realpathSync.native(target);
  } catch {
    try {
      return path.join(realpathSync.native(path.dirname(target)), path.basename(target));
    } catch {
      return path.resolve(target);
    }
  }
};
const within = (inner, outer) => {
  const [a, b] = [folderKey(inner), folderKey(outer)];
  return a !== b && a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
};

/**
 * The files opened by themselves (the loose shard's records) inside registered folder `entry` ({ id: its bare folder id, root })
 * taken into its shard where no server runs, as the server's resolveFolder takes them when it takes the folder in (adoptLoose:
 * their file ids, and what is kept of them, the same): so that a file a command opened by itself before its folder was added
 * never gets a second record there, its history split in two (the 3d review's mid 2). `file` (a real path): that one alone (the
 * light mount's, before it registers it); else each one in the folder (gallery folder add, a command's read of the folder).
 * Resolves to adoptLoose's { moved, kept }.
 */
export async function takeLooseIn(entry, { files, states = null, file = null }) {
  const root = real(entry.root);
  const key = file ? folderKey(file) : null;
  const inside = (each) => within(each, root) && (key === null || folderKey(each) === key);
  if (!files.records(null).some((record) => !record.trashed && inside(record.relativePath))) return { moved: [], kept: [] };
  return adoptLoose(files, { folderId: entry.id, root, inside, states });
}

/** The errors of a data folder this process may not write (an Agent's sandbox), the files' records' own among them (./registry-db.mjs). */
export const UNWRITABLE_CODES = Object.freeze(["EPERM", "EACCES", "EROFS", "READONLY"]);
/** What a command says of it (one line, after 问题：…). */
export const UNWRITABLE_SAID = (code) => `Gallery 的数据文件夹写不进（${code}，Agent 的沙盒常这样），这条命令要在那里记下这篇的状态，什么也没做：请用户放行 gallery 的写入，或者在 Gallery 的服务开着时再运行（那时由服务来写）`;

/**
 * Whether data folder `data` cannot be written by this process (a file made there and taken away): its error's code (EPERM,
 * EACCES, EROFS), or null where it can (or fails otherwise: the write itself says so then). What a command with no server looks
 * at before a runtime of its own answers (the 3d review's low: its EPERM fell out as a stack, a file changed first).
 */
export async function unwritableData(data = dataDirectory()) {
  const probe = path.join(data, `.writable-${process.pid}-${Date.now().toString(36)}`);
  try {
    await fs.mkdir(data, { recursive: true });
    await fs.writeFile(probe, "");
    await fs.rm(probe, { force: true }).catch(() => {});
    return null;
  } catch (error) {
    return UNWRITABLE_CODES.includes(error.code) ? error.code : null;
  }
}

// A request of the running server's (`server` findPreviewServer's), its JSON answer or null.
async function ask(server, route, body) {
  const host = `127.0.0.1:${server.port}`;
  const response = await fetch(`http://${host}${route}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": server.token }, body: JSON.stringify(body) }).catch(() => null);
  return response ? response.json().catch(() => null) : null;
}

/** The light mount of `file` (above). */
export async function mountFile(file, { data = dataDirectory(), documents = null, registry = null, register = true, server: given = undefined, lifecycle = null } = {}) {
  const target = real(path.resolve(file));
  // A file of Gallery's own (its data folder, its asset folder, the 写作偏好 among them: shared/folders.mjs internalPlace, the
  // rules a folder added is held to): never mounted, registered or asked of the server (Astra's security review of 2026-12-12,
  // its finding on files opened by themselves). The 写作偏好 are edited in their own dialog (src/server/preferences-runtime.mjs).
  if (within(target, real(preferencesFolder()))) return { refused: "preference", message: "这是写作偏好的文件：在「写作偏好」里改它" };
  if (internalPlace(target, { file: true, data })) return { refused: "internal", message: "这是 Gallery 自己的文件，不能单独打开" };
  const stat = await fs.stat(target).catch(() => null);
  if (!stat?.isFile()) return { refused: "missing" };
  const entry = readFolders().folders.filter((each) => within(target, real(each.root))).sort((a, b) => b.root.length - a.root.length)[0] ?? null;
  const scope = entry ? "folder" : "loose";
  const root = entry ? real(entry.root) : path.dirname(target);
  const relativePath = entry ? path.relative(root, target).split(path.sep).join("/") : target;
  const folderId = entry ? entry.id : null;
  const server = given === undefined ? await findPreviewServer().catch(() => null) : given;
  // A server runs: it takes the file in (its registry, its watcher), never this process.
  if (server) {
    const answer = entry
      ? await ask(server, `${projectBase(folderProjectId(entry.id))}/__gallery/folder/locate`, { path: relativePath })
      : await ask(server, "/__gallery/workspace/loose", { path: target });
    const docId = answer?.doc?.id ?? null;
    const projectId = entry ? folderProjectId(entry.id) : answer?.id ?? null;
    if (!answer?.ok || !docId) return { refused: answer?.reason ?? "server", message: answer?.message };
    return { scope, projectId, folderId, root, relativePath, fileId: docId, record: null, place: null, served: { port: server.port, token: server.token, projectId, docId }, runtime: async () => null, close: async () => {} };
  }
  const states = createDocumentStates({ data });
  const files = registry ?? sharedFileRegistry({ data, states });
  let record = files.at(folderId, relativePath);
  // A file opened by itself before its folder was added: its loose record taken in first (its id and history kept), never a second one.
  if (!record && entry) {
    await takeLooseIn(entry, { files, states, file: target });
    record = files.at(folderId, relativePath);
  }
  if (!record && register) {
    // (An .html with its content: which Gallery document it is, where a folder taken off knew one at this path.)
    const bytes = /\.html?$/i.test(target) && stat.size <= GALLERY_READ_LIMIT ? await fs.readFile(target).catch(() => null) : null;
    record = await files.register({ folderId, relativePath, evidence: { ...(await evidenceAt(target)), ...(bytes ? contentEvidence(bytes, target) : {}) }, format: await formatOfFile(target), found: true });
    if (folderId === null && record.folderId !== null) record = files.at(null, target);
  }
  if (!record) return { refused: "unknown" };
  const fileId = record.fileId;
  const projectId = entry ? folderProjectId(entry.id) : folderProjectId(fileId);
  const service = documents ?? offlineDocumentService({ data });
  let made = null;
  const runtime = async () => {
    if (!made) {
      made = createFolderRuntime({
        id: projectId, root, data, watch: false, documents: service, logger: { warn() {}, info() {} },
        registry: entry ? oneFileRegistry(files, folderId, relativePath) : looseRegistry(files, fileId),
        single: { fileId, name: entry ? relativePath : path.basename(target), scope },
        state: entry ? folderStateDirectory(projectId) : looseStateDirectory(data, fileId),
        lifecycle: lifecycle ?? createDocumentLifecycle({ files, states, data }),
      });
      await made.ready;
    }
    return made;
  };
  return {
    scope, projectId, folderId, root, relativePath, fileId, record, place: files.placeOf(fileId), served: null, runtime,
    async close() {
      await made?.close();
      await files.flush?.();
    },
  };
}
