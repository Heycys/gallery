import path from "node:path";

// Files opened by themselves (2b; docs/folders.md "Files opened by
// themselves"): a Gallery document that gallery new or gallery open names in no registered folder. Only that file is taken:
// no folder of it is registered (no git root, nothing else of its folder read), its record is the FileRegistry's loose shard's
// (folderId null, its absolute path), its state the DocumentStateStore's as any document's
// (documents/<file id>/). Its runtime is a folder runtime of the folder it is in, in single-file mode (folder-runtime.mjs
// `single`: that one file listed and watched, its resources read from its assets/ alone), at the project id fp-<its file id>
// (a file id has a folder id's shape and is never one: both are 128 random bits); the workbench lists it under 单独打开的文件.
// Adding the folder it is in (gallery folder add, 添加文件夹…) takes its record along into that folder's shard, its file id
// and what is kept of it the same (adoptLoose).

/** The folder of Gallery's own data that a loose file's runtime keeps its own settings in (no folder's: <data>/loose/<file id>). */
export const looseStateDirectory = (data, fileId) => path.join(data, "loose", fileId);

/**
 * The FileRegistry `files` as the runtime of loose file `fileId` sees it: a folder (its id the file id) holding that one file at
 * its name. Its record the loose shard's, read and written there by its absolute path; nothing else of the shard seen (another
 * loose file is another runtime's), and nothing of it reconciled as a folder is (a folder's reconcile would take every loose
 * file not listed for gone): the one file looked at, present or missing.
 */
export function looseRegistry(files, fileId) {
  const record = () => {
    const got = files.get(fileId);
    return got && got.folderId === null ? got : null;
  };
  const rootOf = () => (record() ? path.dirname(record().relativePath) : null);
  const nameOf = () => (record() ? path.basename(record().relativePath) : null);
  // A record as the folder runtime reads it: its folder the file id, its path its name.
  const shown = (got) => (got ? Object.freeze({ ...got, folderId: fileId, relativePath: path.basename(got.relativePath) }) : null);
  const mine = (relative) => typeof relative === "string" && nameOf() !== null && relative === nameOf();
  const absolute = (relative) => path.join(rootOf(), ...String(relative).split("/"));
  const refuse = (what) => Promise.reject(Object.assign(new Error(`a file opened by itself is one file: ${what}`), { code: "FENCE" }));
  const view = Object.freeze({
    data: files.data,
    load: () => files.load(),
    get: (id) => (id === fileId ? shown(record()) : files.get(id)),
    at: (folderId, relative) => (folderId === fileId && mine(relative) && record()?.state === "present" ? shown(record()) : null),
    records: (folderId) => (folderId === fileId && record() ? [shown(record())] : []),
    // No count of its structure: what reads it reads its one record each time (folder-store.mjs structure(), ② of the file tree).
    structure: () => null,
    changedSince: () => null,
    pathsSince: () => null,
    ids: (folderId) => (folderId === fileId && record() ? [fileId] : []),
    // Never a very large folder (folder-light.mjs): its one file has its record.
    holds: (folderId, relative) => view.at(folderId, relative) !== null,
    leftBy: () => [],
    noted: () => null,
    note: async () => {},
    register: async ({ relativePath, evidence = null, format = null, placeholder = false }) => {
      if (!mine(relativePath)) return refuse(relativePath);
      return shown(await files.update(fileId, { state: "present", ...(evidence ? { evidence } : {}), ...(format ? { format } : {}), ...(placeholder ? { placeholder: absolute(relativePath) } : {}) }));
    },
    // The one file looked at (its evidence as it is now, statOf's): present, or missing; nothing else of the shard.
    async reconcile(folderId, present, { statOf = async () => null } = {}) {
      const now = record();
      const empty = { moved: [], made: [], lost: [], verdicts: new Map(), dropped: [] };
      if (folderId !== fileId || !now) return empty;
      const name = path.basename(now.relativePath);
      if (present.has(name)) {
        const evidence = await statOf(name);
        if (now.state !== "present") await files.update(fileId, { state: "present", ...(evidence ? { evidence } : {}) }).catch(() => {});
        else if (evidence) files.touch(fileId, evidence);
        return { ...empty, verdicts: new Map([[name, "same"]]) };
      }
      if (now.state === "present") {
        await files.update(fileId, { state: "missing" }).catch(() => {});
        return { ...empty, lost: [{ fileId, path: name }] };
      }
      return empty;
    },
    move: (id, { relativePath }) => (id === fileId && mine(relativePath) ? Promise.resolve(shown(record())) : refuse(relativePath)),
    mark: (id, state, options) => files.mark(id, state, options),
    update: (id, fields) => {
      const { relativePath, placeholder, ...rest } = fields ?? {};
      if (relativePath !== undefined && !mine(relativePath)) return refuse(relativePath);
      return files.update(id, { ...rest, ...(typeof placeholder === "string" ? { placeholder: absolute(placeholder) } : placeholder === null ? { placeholder: null } : {}) }).then(shown);
    },
    touch: (id, evidence) => files.touch(id, evidence),
    written: (id, evidence, options) => files.written(id, evidence, options),
    // Whether the evidence read at its path is another record's file (2a's recheck, mid 1: what a write refuses), the registry's.
    another: (id, evidence) => files.another(id, evidence),
    forget: (id) => files.forget(id),
    placeOf: (id) => files.placeOf(id),
    flush: () => files.flush?.(),
    // 3p's: the registry's own (a merged record, 待确认 decided, a shard made again), never a loose file's view of them.
    resolve: (id) => files.resolve?.(id) ?? null,
    merge: (from, into) => files.merge(from, into),
    decide: (id, decision) => files.decide(id, decision),
    candidates: (id) => files.candidates(id),
    pending: () => files.pending(),
    recover: (folderId, options) => files.recover(folderId, options),
    // The eight-character page addresses (unique on the computer, so the registry's own over every shard asked for): what the
    // runtime's own library reads through this view when no server's library is given (folder-runtime.mjs libraryOf).
    pageAddresses: (projects) => files.pageAddresses?.(projects),
  });
  return view;
}

/** The loose files the registry `files` keeps (its loose shard, not trashed): [{ fileId, file (absolute), name, format, state }]. */
export function looseFiles(files) {
  return files.records(null).filter((record) => !record.trashed).map((record) => ({ fileId: record.fileId, file: record.relativePath, name: path.basename(record.relativePath), format: record.format ?? "web-html", state: record.state }));
}

/**
 * The loose files of the registry `files` inside folder `root` (registered as folder `folderId` now) taken into its shard, by
 * their path from it: their file ids, and what is kept of them, the same (the registry's move across shards), so that one file
 * never has two ids. `inside(file)`: whether an absolute path is in that folder (real paths); `before(fileId)`: called first
 * (its runtime closed). Where the folder's shard holds a record at that path already (a command read the folder before the
 * server took it in): that record, when nothing is kept of it (`states.has`: no history, no notes), gives way to the loose one;
 * one with its own state is kept and the loose record stays apart (said in `kept`). Resolves to { moved, kept } (file ids).
 */
export async function adoptLoose(files, { folderId, root, inside, states = null, before = async () => {} }) {
  const moved = [];
  const kept = [];
  for (const each of looseFiles(files)) {
    if (!inside(each.file)) continue;
    const relativePath = path.relative(root, each.file).split(path.sep).join("/");
    if (!relativePath || relativePath.startsWith("..")) continue;
    await before(each.fileId);
    const holder = files.at(folderId, relativePath);
    if (holder && holder.fileId !== each.fileId) {
      if (states?.has(holder.fileId)) {
        kept.push(each.fileId);
        continue;
      }
      await files.forget(holder.fileId).catch(() => {});
    }
    try {
      await files.move(each.fileId, { folderId, relativePath });
      moved.push(each.fileId);
    } catch {
      kept.push(each.fileId);
    }
  }
  return { moved, kept };
}
