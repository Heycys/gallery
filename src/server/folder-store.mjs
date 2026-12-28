import { moveAcross, moveWithin } from "../shared/move-across.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { CACHE_FOLDER, DOCUMENTS_FOLDER } from "../core/documents/state.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { folderKey, folderSettingsIn, folderStateDirectory, relativeKey } from "../shared/folders.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { bareFolderId } from "../shared/project-id.mjs";
import { UNSAID, lookAt, lookIn, unsaidError } from "../shared/there.mjs";
import { createDocumentStates } from "./document-states.mjs";
import { evidenceAt, sharedFileRegistry } from "./file-registry.mjs";
import { attachmentDirs, obsidianApp, readObsidianApp } from "./folder-attachments.mjs";
import { inVersionStore } from "./folder-scan.mjs";
import { moveNoReplace, namedPlainly, reachedPlainly, sweepBeside, sweepTemp, writeWhole } from "./document-writes.mjs";

/** The disk writes moved to the DocumentService's writers (1c), where the tests of before look for them. */
export { SPLICE_IN_PLACE, heldElsewhere, openedOnLinux, sweepBeside } from "./document-writes.mjs";

/**
 * loose-files (docs/folders.md "Files and folders", a file Gallery does not know): what plain file `target` is, to tell it from
 * another put at its path and from itself written since: its volume and inode (`top`, as the lifecycle's itemOf names a file),
 * its size and its time to the ns, and its names (`nlink`: more than one, a hard link). Null for nothing there, a link, a folder
 * or anything else that is no plain file.
 */
export async function looseItemOf(target) {
  const stat = await fs.lstat(target, { bigint: true }).catch(() => null);
  if (!stat?.isFile()) return null;
  return { top: `f:${stat.dev}:${stat.ino}`, paths: new Map(), size: String(stat.size), time: String(stat.mtimeNs), nlink: Number(stat.nlink) };
}
/**
 * Whether `now` (looseItemOf's) is the file `asked` was: the same inode, and, where `asked` has them, the same size and time
 * (written in place or replaced by a temp file renamed over it since: another; `{ top }` alone asks only for the same file,
 * wherever it was written since: a move's 撤销).
 */
export const sameLoose = (asked, now) => Boolean(asked && now) && asked.top === now.top && (asked.size === undefined || (asked.size === now.size && asked.time === now.time));

// A file of a picture's type, as a pasted picture is written (image-<hash>.<extension>).
const PICTURE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp)$/i;
// A file block's file or an embed's that Gallery keeps for a Markdown page (052-md-links: ./folder-runtime.mjs cardUpload), named
// by its bytes as an upload is (src/core/resources.mjs uploadName): in the place a picture of the page goes, as a picture.
const CARD_FILE = /^(?:file|embed)-[0-9a-f]{12}(?:\.[a-z0-9]{1,10})?$/i;
/** The folders Gallery made in a folder (新建文件夹), in its data folder: { version: 1, dirs: [relative paths] }. */
export const MADE_FILE = "made.json";

// A local folder's documents as Gallery knows them, and the one door its writes go through (docs/folders.md "Ids" and
// "Writes"): the store a folder's runtime and its edit service ask where a document is and what it is called (0.4's
// workspaces read a document's folder by its slug instead).
// Who each document is, is the FileRegistry's (./file-registry.mjs, stage 1b):
// its file id (128 random bits, lower-case base32: src/core/ids.mjs), the document's id here, which its address, its page,
// its history, review, shadow ids, icon, look and its place in the folder's order go by; where it is now, its format, the
// evidence that tells it from another file, its state (present, missing, pending), when Gallery first knew it. The
// registry keeps them all in <data>/files.db; before 1b a docs.json of the folder held ids
// worked out of the paths, which src/server/state-migration.mjs moved into it once. A rename or move takes the id along
// (moveDoc: Gallery's own, said beforehand by expectMove, and another program's, told by its evidence as the runtime reads
// the folder again: reconcile). A document no longer there is kept "missing"; a file at its path later is that document
// again only when its evidence says so (the same inode, size and time, the same content, the same Native ID), else a new
// one. The folders Gallery made, listed while empty, are the folder's own (made.json in its data folder).
// The write fence (3.8 of the plan): the store writes a document of the folder it knows, one being made
// (`creating`: 新建's), a file of a document's attachments folder (the folder's settings' `attachments`, else assets/
// beside the document; a picture right in the folder a document's pasted pictures go to, Obsidian's attachments
// folder among them: ./folder-attachments.mjs) and what is Gallery's own (the folder's data folder, each file's kept
// state under the data folder's documents/, its caches); any other path is refused with an error, so that no code reaching
// for a workspace's folder names can make doc-xxxxxxxx/ in the user's folder. A document's own file is renamed by `rename`
// alone (新建's first title, said beforehand by `expectMove`), its record moved by `moveDoc` (the id stays).
// A write of the user's file is atomic: written whole to a temp file renamed over it, the temp file in the
// state folder's tmp/ when that is on the same volume (none seen in the user's folder), else beside the file
// (a dot name, as shared/files.mjs writeAtomic does); the file's permissions copied to it, a file with more
// than one hard link never written (written so, its other names would lose it): ./document-writes.mjs writeWhole. A
// document's own file is not this door's since 1c: the DocumentService writes it (./document-service.mjs: a whole text, or a
// data file's bytes by ./document-writes.mjs spliceFile), the fence (`allowed`) its grant, `tmp` where its temp files go.

// (what the disk does not say of now may be there: a name is never free on it)
const exists = async (target) => (await lookAt(target, { follow: true })) !== null;
/**
 * The store of folder `id` (its project id, fp-<folder id>) at `root`: its documents as the FileRegistry knows them
 * (`registry`: the process's of the data folder, ./file-registry.mjs sharedFileRegistry, by default), the folder's own
 * data in `state` (<data>/folders/<folder id>/: made.json, settings.json, tmp/…), the write fence. `states`: the
 * DocumentStateStore (./document-states.mjs), whose documents/ the fence lets the store write, as it does its caches.
 * `platform`: the tests'.
 */
export async function openFolderStore({ id, root, state = folderStateDirectory(id), data = dataDirectory(), registry = sharedFileRegistry({ data }), states = createDocumentStates({ data }), platform = process.platform }) {
  const folderId = bareFolderId(id);
  registry.knowRoot?.(folderId, root);
  const madeFile = path.join(state, MADE_FILE);
  const tmp = path.join(state, "tmp");
  await sweepTemp(tmp); // a Gallery process ended in the middle of a write leaves its temp file (a 1 GB file's copy) there
  // An Obsidian vault's settings read as it opens (by their handle, 1 MB at most), so that its fence (allowed, a synchronous step:
  // obsidianApp) knows the vault's attachments folder from the first.
  await readObsidianApp(root).catch(() => {});
  let stored = null;
  try {
    stored = JSON.parse(await fs.readFile(madeFile, "utf8"));
  } catch {}
  // The folders Gallery made (新建文件夹, stage P4b), listed while they are there though they hold no document yet.
  const dirs = new Set(Array.isArray(stored?.dirs) ? stored.dirs.filter((dir) => typeof dir === "string" && dir && !dir.split("/").some((part) => !part || part === "." || part === "..")) : []);
  let madeAt = 0; // how many times `dirs` changed (madeVersion: the tree's index reads them again only then)
  const creating = new Set(); // relativeKey of a document being made (新建)
  const expecting = new Map(); // relativeKey of a file Gallery renames itself -> where to (expectMove)
  const arriving = new Map(); // relativeKey of a path Gallery brings a document back to -> its id (expectArrival)
  const rootKey = folderKey(root, platform);
  // What is Gallery's own, never the user's folder: the folder's data, each file's kept state, the caches.
  const ownKeys = [state, path.join(states.data, DOCUMENTS_FOLDER), path.join(states.data, CACHE_FOLDER)].map((folder) => folderKey(folder, platform));
  const stateKey = folderKey(state, platform);
  const under = (key, folder) => key === folder || key.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);
  const own = (target) => ownKeys.some((folder) => under(folderKey(target, platform), folder));
  const relativeOf = (target) => {
    const key = folderKey(target, platform);
    return under(key, rootKey) && key !== rootKey ? path.relative(root, path.resolve(target)) : null;
  };
  const posixOf = (relative) => String(relative).split(/[\\/]+/).filter(Boolean).join("/");
  // A record of this folder, as the registry has it (a frozen copy), or null.
  const mine = (docId) => {
    const record = typeof docId === "string" ? registry.get(docId) : null;
    return record && record.folderId === folderId ? record : null;
  };
  const isPresent = (record) => Boolean(record && record.state === "present" && !record.trashed);
  let dirty = false;
  /**
   * Asked right before something of the folder is renamed (`from`, `to`) or a folder made in it (`to` alone), absolute: `from` and the
   * folder `to` is in reached through plain folders alone, themselves no link (./document-writes.mjs reachedPlainly; a link at `to`
   * itself is something there, as ever). A folder on the way swapped for a link to one outside, before the watcher says so, would
   * have the file of that name out there renamed, the folder made there. Throws "FENCE" (`away`: "from" or "to", the one that is
   * not), "UNSAID" where the disk does not say.
   */
  const plainly = async ({ from = null, to }) => {
    const into = path.dirname(to);
    for (const [away, target] of [["from", from], ["to", folderKey(into, platform) === rootKey ? null : into]]) {
      const plain = target === null || (await reachedPlainly(root, target, { platform, unsaid: UNSAID }));
      if (plain === UNSAID) throw unsaidError(target);
      if (!plain) throw Object.assign(new Error(`${target} is a link or reached through one (a symbolic link or a junction): Gallery renames and makes nothing there`), { code: "FENCE", away });
    }
  };

  const store = {
    id, folderId, root, state, registry, states,
    /** The files the folder lists that have no record yet (./folder-light.mjs createLightFiles), its runtime's; null: every one has. */
    light: null,
    /**
     * What the folder holds now taken in (`present`: a Map of relative path, posix, to its format's id), by the FileRegistry's
     * rules (./file-registry.mjs reconcile: the same file at its path, a file moved told by its evidence, a new one, one gone
     * kept "missing"), a move Gallery said it makes (expectMove) taken as said. `touched`, `full`, `partial`, `statOf`,
     * `readOf`, `explicit` (the paths there only because they were opened by their path, A3), `heard` (C1), `defer` (③), `offered` (files
     * that may be a document's and are made none of their own), `aside` (all of those with none), `stayed` and `cameFrom` (what is known of
     * them), `unsaid` (the paths the disk says nothing of now): reconcile's.
     * Resolves to { moved: [{ docId, from, to }], made: [relative paths of new documents], lost: [relative paths of documents
     * gone], deferred: [relative paths left for a later reconcile: `defer`], claimed: [relative paths of `offered` a document is at], known: Map(those of the others -> their evidence),
     * unsaid: [relative paths to look at again soon: "Three answers"], silent: [those of them nothing is said of themselves], nowhere:
     * [listed paths nothing is at: the listing older than the disk], skipped?: nothing was done (the registry's word why) }.
     */
    async reconcile(present, { touched = new Set(), full = false, partial = [], statOf = (relative) => evidenceAt(path.join(root, ...relative.split("/")), { unsaid: UNSAID }), readOf = null, explicit = null, heard = undefined, defer = false, offered = undefined, aside = undefined, stayed = undefined, cameFrom = undefined, unsaid = undefined } = {}) {
      const done = await registry.reconcile(folderId, present, {
        touched, full, partial, statOf, readOf, explicit, heard, defer, offered, aside, stayed, cameFrom, unsaid, older: true, expected: (relative) => (expecting.size ? store.expected(relative) : null), // (asked of each file come: nothing worked out where nothing is said)
        arriving: (relative) => (arriving.size ? arriving.get(relativeKey(relative, platform)) ?? null : null), skip: (relative) => creating.size > 0 && creating.has(relativeKey(relative, platform)),
      });
      // A document come from another folder (3p: taken across shards by its inode) says the folder it came from (`fromFolder`): its `from` is that folder's path.
      return {
        moved: done.moved.map(({ fileId, from, to, fromFolder }) => ({ docId: fileId, from, to, ...(fromFolder !== undefined ? { fromFolder } : {}) })), made: done.made, lost: done.lost.map((each) => each.path),
        deferred: done.deferred ?? [], claimed: done.claimed ?? [], known: done.known, unsaid: done.unsaid ?? [], silent: done.silent ?? done.unsaid ?? [], nowhere: done.nowhere ?? [], ...(done.skipped ? { skipped: done.skipped } : {}),
      };
    },
    /** made.json written when a folder Gallery made was added or forgotten (in the folder's data: through the fence like any write). */
    async save() {
      if (!dirty) return false;
      dirty = false;
      await fs.mkdir(state, { recursive: true });
      await store.write(madeFile, `${JSON.stringify({ version: 1, dirs: [...dirs].sort() }, null, 2)}\n`);
      return true;
    },
    /** The file of document `docId` (absolute), or null (none, or not there). */
    fileOf(docId) {
      const record = mine(docId);
      return isPresent(record) ? path.join(root, ...record.relativePath.split("/")) : null;
    },
    /** The id of the document at `target` (absolute), or null. */
    idOf(target) {
      const relative = relativeOf(target);
      return relative === null ? null : registry.at(folderId, posixOf(relative))?.fileId ?? null;
    },
    /** Whether `target` is a document of the folder (one Gallery shows). */
    isSource: (target) => store.idOf(target) !== null,
    /** When Gallery first knew document `docId` (ms), or null. */
    bornOf(docId) {
      const record = mine(docId);
      return record ? Date.parse(record.created) : null;
    },
    /** Document `docId` as the folder lists it ({ id, path, format, born, gone?, placeholder?, trashed? }), or null. */
    recordOf(docId) {
      const record = mine(docId);
      if (!record) return null;
      return {
        id: docId, path: record.relativePath, format: record.format ?? "markdown", born: record.created,
        ...(isPresent(record) ? {} : { gone: true }), ...(record.placeholder ? { placeholder: record.placeholder } : {}), ...(record.trashed ? { trashed: record.trashed } : {}),
      };
    },
    /**
     * The documents there now: [{ id, path, format }]: those the folder lists (its tree, its search, "@", the lifecycle's links);
     * `explicit`: true, those opened by their path where its scan does not reach too (A3: explicit records, a `.claude/plan.md`),
     * which no list of the folder's shows; `light`: true, the files with no record yet too ({ id, path, format, light: true }, their id
     * none of a file's: ./folder-light.mjs), for who asks what is there by its name or path and needs no id (a level, a link, the search).
     */
    list: ({ explicit = false, light = false } = {}) => {
      const docs = registry.records(folderId).filter((record) => isPresent(record) && (explicit || !record.explicit)).map((record) => ({ id: record.fileId, path: record.relativePath, format: record.format ?? "markdown" }));
      return light && store.light?.size ? [...docs, ...store.light.docs()] : docs;
    },
    /**
     * How many times the folder's records changed (the registry's structure: ② of the file tree's plan), or null where the
     * registry does not count them (a reader reads list() each time).
     */
    structure: () => registry.structure?.(folderId) ?? null,
    /** The ids of the records changed after structure() was `version` (those gone among them), or null: any may have. */
    changedSince: (version) => registry.changedSince(folderId, version),
    /** The ids of every record of the folder, there or not, then those its files with no record go by (what of these changed: `light`'s version and since). */
    *ids() {
      yield* registry.ids(folderId);
      if (store.light) yield* store.light.ids();
    },
    /** Document `docId`, or the file with no record that goes by that id, as list({ light: true }) has it; null where it is none of those. */
    listed(docId) {
      const file = store.light?.listed(docId);
      if (file) return file;
      const record = mine(docId);
      return isPresent(record) && !record.explicit ? { id: docId, path: record.relativePath, format: record.format ?? "markdown" } : null;
    },
    /** The documents there now that were opened by their path where the folder's scan does not reach (A3): [{ id, path, format }]. */
    explicit: () => registry.records(folderId, (record) => record.explicit).filter((record) => isPresent(record) && record.explicit).map((record) => ({ id: record.fileId, path: record.relativePath, format: record.format ?? "markdown" })),
    /** Whether document `docId` was opened by its path where the folder's scan does not reach (A3). */
    isExplicit: (docId) => Boolean(mine(docId)?.explicit),
    /** Whether a present document is at relative path `relative`. */
    knows: (relative) => registry.at(folderId, posixOf(relative)) !== null,
    /**
     * Document `docId` known at `toRelative` (posix; a backslash taken as a separator) from now on, renamed or moved by
     * Gallery (新建's first title, a rename, a drag) or followed: its id, `created` and format the same (its history, shadow
     * ids, icon and look are kept by its id), a new location revision; a placeholder name it had is one no more. Resolves to
     * { from, to } (the relative paths), or null: no such document, or a present one holds the path.
     * `carried`: it moves because a folder holding it did (a page's subpages' folder renamed or moved with its page, a folder
     * renamed: docs/folders.md "Subpages"): its own name the same, a draft's placeholder (新建's name, never renamed) kept at its new
     * path, so that its first title still renames it (S2a's review).
     */
    async moveDoc(docId, toRelative, { carried = false } = {}) {
      const record = mine(docId);
      const to = typeof toRelative === "string" ? posixOf(toRelative) : "";
      if (!record || !to) return null;
      const from = record.relativePath;
      if (from === to && isPresent(record) && !record.placeholder) return { from, to };
      const draft = carried && from !== to && isPresent(record) && record.placeholder === from && path.posix.basename(from) === path.posix.basename(to);
      try {
        await registry.move(docId, { relativePath: to });
        if (draft) await registry.update(docId, { placeholder: to });
        else if (record.placeholder) await registry.update(docId, { placeholder: null });
      } catch (error) {
        if (error.code === "TAKEN") return null;
        throw error;
      }
      return { from, to };
    },
    /**
     * Gallery is about to rename or move the file at `fromRelative` to `toRelative` itself (its own 改名: the watcher's news of
     * it is no rename to follow, whichever comes first). Returns done() (the rename made, or given up).
     */
    expectMove(fromRelative, toRelative) {
      const key = relativeKey(fromRelative, platform);
      expecting.set(key, toRelative);
      return () => {
        if (expecting.get(key) === toRelative) expecting.delete(key);
      };
    },
    /**
     * Gallery is about to bring document `docId` back to `relative` itself (from the folder's trash): the file that comes
     * there is that document, whatever its evidence says. Returns done().
     */
    expectArrival(relative, docId) {
      const key = relativeKey(relative, platform);
      arriving.set(key, docId);
      return () => {
        if (arriving.get(key) === docId) arriving.delete(key);
      };
    },
    /** Where Gallery said it moves the file at `fromRelative` to (expectMove), or null. */
    expected: (fromRelative) => expecting.get(relativeKey(fromRelative, platform)) ?? null,
    /** A document being made at relative path `relative` may be written (until done(): 新建's new document). */
    creating(relative) {
      const key = relativeKey(relative, platform);
      creating.add(key);
      return () => creating.delete(key);
    },
    /**
     * A document Gallery just made at `relative` (posix) known from now on (a new file id, `created` now, its evidence as it is
     * now); `placeholder`: its name is the one 新建 gave it (未命名.md), which its first title may change once (docs/folders.md
     * "New documents": kept as the path it was made at, so that a rename by anyone else ends it). Resolves to its id.
     */
    async add(relative, format, { placeholder = false } = {}) {
      const record = await registry.register({ folderId, relativePath: posixOf(relative), evidence: await evidenceAt(path.join(root, ...posixOf(relative).split("/"))), format, placeholder });
      return record.fileId;
    },
    /** Whether document `docId`'s file still has the name 新建 gave it, never renamed since (by Gallery or anyone). */
    placeholder(docId) {
      const record = mine(docId);
      return Boolean(isPresent(record) && record.placeholder === record.relativePath);
    },
    /** Document `docId`'s evidence taken in (a read of its file: ./file-registry.mjs touch). */
    /** Document `docId`'s evidence read (./file-registry.mjs touch): false where its path holds another known document now. */
    touch(docId, evidence) {
      if (!mine(docId)) return true;
      return registry.touch(docId, evidence) !== null;
    },
    /**
     * Document `docId`'s evidence after a write of Gallery's own, taken in by the registry at once (./file-registry.mjs
     * written): its shard written now, or with `{ now: false }` (the server's DocumentService) within the registry's flush.
     */
    async written(docId, evidence, options = {}) {
      if (mine(docId)) await registry.written(docId, evidence, options);
    },
    /**
     * A new file at `relative` (posix) with `text`, never over one there (exclusive: false when one is), through the
     * fence (it must be one being made: creating()). Whole or not at all: one whose bytes do not all go in (a full disk) is taken
     * away again while it is the file this call made, then the error thrown.
     */
    async create(relative, text) {
      const target = path.join(root, ...relative.split("/"));
      if (!store.allowed(target)) throw Object.assign(new Error(`Gallery writes no file of a local folder but its documents and their attachments: ${target}`), { code: "FENCE" });
      let handle;
      try {
        handle = await fs.open(target, "wx");
      } catch (error) {
        if (error.code === "EEXIST") return false;
        throw error;
      }
      const made = await handle.stat({ bigint: true }).catch(() => null);
      try {
        await handle.writeFile(text);
        await handle.close();
        return true;
      } catch (error) {
        const there = await fs.lstat(target, { bigint: true }).catch(() => null);
        await handle.close().catch(() => {});
        // (a disk that gives no file ids: told by when it was made)
        if (made && there && there.dev === made.dev && there.ino === made.ino && (made.ino || there.birthtimeNs === made.birthtimeNs)) await fs.rm(target, { force: true }).catch(() => {});
        throw error;
      }
    },
    /**
     * Document `docId`'s file renamed to `toRelative` (posix, in the folder), never over another file (false when one is
     * there; the same file in another case is no other; "UNSAID" thrown where the disk does not say what is at its path: lookIn),
     * never through a link ("FENCE": plainly). The store's record is the caller's to move (moveDoc).
     */
    async rename(docId, toRelative) {
      const from = store.fileOf(docId);
      const to = path.join(root, ...String(toRelative).split("/"));
      if (!from || relativeOf(to) === null) throw Object.assign(new Error(`Gallery renames no file of a local folder but its documents, inside it: ${to}`), { code: "FENCE", away: from ? "to" : "from" });
      await plainly({ from, to });
      const same = folderKey(from, platform) === folderKey(to, platform);
      if (!same && (await exists(to))) return false;
      const stat = (await lookIn(from, { follow: true })) ?? (await fs.stat(from));
      if (stat.nlink > 1) throw Object.assign(new Error(`${from} has more than one name (a hard link): Gallery does not rename it`), { code: "LINKED" });
      if (same) {
        await fs.rename(from, to); // the same file in another case: its own name
        return true;
      }
      // Never over a file that came there since the look above (3p, the review's M1: Windows' rename writes over one).
      try {
        await moveNoReplace(from, to);
      } catch (error) {
        if (error.code === "EEXIST") return false;
        throw error;
      }
      return true;
    },
    // ---------- stage P4b: folders, renames, Gallery's trash (docs/folders.md "Files and folders") ----------
    /** The folders Gallery made that made.json keeps (relative paths): listed while they are there, though empty. */
    madeDirs: () => [...dirs],
    /** How many times the folders Gallery made changed (addDir, dropDirs, moveDirs). */
    madeVersion: () => madeAt,
    /** Folder `relative` made by Gallery (新建文件夹): kept in made.json (save()). */
    addDir(relative) {
      const dir = relative.split(/[\\/]+/).filter(Boolean).join("/");
      if (!dirs.has(dir)) madeAt++;
      dirs.add(dir);
      dirty = true;
    },
    /** The folders Gallery made at or under `relative` (or those `keep` says no to) forgotten. */
    dropDirs(relative = null, keep = null) {
      const key = relative === null ? null : relativeKey(relative, platform);
      for (const dir of [...dirs]) {
        const own = relativeKey(dir, platform);
        if ((key !== null && (own === key || own.startsWith(`${key}/`))) || (keep && !keep(dir))) {
          dirs.delete(dir);
          madeAt++;
          dirty = true;
        }
      }
    },
    /** The folders Gallery made at or under `fromRelative`, and the files there with no record, known under `toRelative` (a folder renamed). */
    moveDirs(fromRelative, toRelative) {
      store.light?.movedDir(fromRelative, toRelative);
      const key = relativeKey(fromRelative, platform);
      for (const dir of [...dirs]) {
        const own = relativeKey(dir, platform);
        if (own !== key && !own.startsWith(`${key}/`)) continue;
        dirs.delete(dir);
        dirs.add(`${toRelative}${dir.slice(fromRelative.length)}`);
        madeAt++;
        dirty = true;
      }
    },
    /**
     * A new folder at `relative` (posix, inside the folder, its parent there): made, never over anything there (false when
     * something is), never through a link ("FENCE": plainly). Only a folder: no file is written.
     */
    async makeDir(relative) {
      const target = path.join(root, ...String(relative).split("/"));
      if (relativeOf(target) === null) throw Object.assign(new Error(`Gallery makes no folder outside the local folder: ${target}`), { code: "FENCE" });
      await plainly({ to: target });
      try {
        await fs.mkdir(target);
        return true;
      } catch (error) {
        if (error.code === "EEXIST") return false;
        throw error;
      }
    },
    /**
     * Folder `fromRelative` renamed to `toRelative` (both posix, inside the folder), never over anything there (false when
     * something is; the same folder in another case is none; "UNSAID" thrown where the disk does not say what is at `fromRelative`: as
     * moveLoose and moveOut do), never through a link ("FENCE": plainly). The records of what is in it are the caller's to move (moveDoc).
     */
    async renameDir(fromRelative, toRelative) {
      const from = path.join(root, ...String(fromRelative).split("/"));
      const to = path.join(root, ...String(toRelative).split("/"));
      if (relativeOf(from) === null || relativeOf(to) === null) throw Object.assign(new Error(`Gallery renames no folder outside the local folder: ${to}`), { code: "FENCE", away: relativeOf(from) === null ? "from" : "to" });
      await plainly({ from, to });
      const stat = await lookIn(from);
      if (!stat?.isDirectory()) return false;
      if (folderKey(from, platform) !== folderKey(to, platform) && (await exists(to))) return false;
      await moveWithin(from, to);
      return true;
    },
    /**
     * loose-files: a file of the folder that no document is (no present record holds its path: a picture, a PDF, a file of a
     * format the column does not list or of a place it passes over) moved from `fromRelative` to `toRelative` (both posix,
     * inside the folder): the fence's one narrow door for a file Gallery does not know, the lifecycle's alone (moveMany's
     * `{ file }`, a move's 撤销). Nothing of its content is written (allowed() is not asked: it says what may be written).
     * Refused with an error: "FENCE" for a path outside the folder, reached through a link or asked for by another spelling of
     * a name on it (either side; an 8.3 short name, a stream: namedPlainly, GIT~1/HEAD), in a version store's folder (either
     * side), or a document's own path; "LINKED" for a link itself or a file of more than one name (a hard link: its other
     * names would lose it); "NOTFILE" for no plain file (a folder, a device); "CHANGED" when it is not `seen` (looseItemOf's,
     * sameLoose) any more; ENOENT for nothing there. False when something is at `toRelative` or its folder is not there: never
     * written over (moveNoReplace: a hard link made and the old name taken away, on its volume).
     */
    async moveLoose(fromRelative, toRelative, { seen = null } = {}) {
      const from = path.join(root, ...String(fromRelative).split("/"));
      const to = path.join(root, ...String(toRelative).split("/"));
      const [fromKey, toKey] = [relativeOf(from), relativeOf(to)];
      const fence = (why) => Object.assign(new Error(`Gallery moves no file of a local folder that way (${why}): ${from} -> ${to}`), { code: "FENCE" });
      if (fromKey === null || toKey === null) throw fence("outside the folder");
      if (inVersionStore(posixOf(fromKey)) || inVersionStore(posixOf(toKey))) throw fence("a version store's");
      const holder = registry.at(folderId, posixOf(fromKey));
      if (isPresent(holder)) throw fence("a document's own file");
      if (!(await reachedPlainly(root, from, { platform })) || !(await reachedPlainly(root, to, { platform }))) throw fence("through a link");
      const stat = await lookIn(from);
      if (!stat) throw Object.assign(new Error(`ENOENT: ${from}`), { code: "ENOENT" });
      if (stat.isSymbolicLink()) throw Object.assign(new Error(`${from} is a link: Gallery does not move it`), { code: "LINKED" });
      if (!stat.isFile()) throw Object.assign(new Error(`${from} is no plain file`), { code: "NOTFILE" });
      if (stat.nlink > 1) throw Object.assign(new Error(`${from} has more than one name (a hard link): Gallery does not move it`), { code: "LINKED" });
      if (!(await namedPlainly(root, from, { platform }))) throw fence("by a name that is not its own");
      if (seen && !sameLoose(seen, await looseItemOf(from))) throw Object.assign(new Error(`${from}: not the file it was`), { code: "CHANGED" });
      const parent = await fs.lstat(path.dirname(to)).catch(() => null);
      if (!parent?.isDirectory()) return false;
      if (!(await namedPlainly(root, path.dirname(to), { platform }))) throw fence("into a folder by a name that is not its own");
      try {
        await moveNoReplace(from, to);
      } catch (error) {
        if (error.code === "EEXIST") return false;
        throw error;
      }
      return true;
    },
    /**
     * Documents `ids` put in Gallery's trash (entry `entry`): "missing", holding no path (a new file at it is a new document),
     * their history, shadow ids, review and icon kept by their ids.
     */
    async trashDocs(ids, entry) {
      for (const docId of ids) if (mine(docId)) await registry.update(docId, { state: "missing", trashed: entry, placeholder: null });
    },
    /**
     * Document `docId` there again at `toRelative` (posix), present: back from Gallery's trash (its file moved in by Gallery
     * itself, so no evidence need tell it), or put back where it was when the move to the trash failed. Resolves to whether
     * it holds the path (false: a present document holds it).
     */
    async untrash(docId, toRelative) {
      if (!mine(docId)) return false;
      const to = posixOf(toRelative);
      try {
        await registry.update(docId, { relativePath: to, state: "present", trashed: null, evidence: await evidenceAt(path.join(root, ...to.split("/"))) });
        return true;
      } catch (error) {
        if (error.code === "TAKEN") return false;
        throw error;
      }
    },
    /** The records of the documents of trash entry `entry` forgotten (永久删除): what is kept of each set aside, never deleted (./document-states.mjs archive). */
    async dropTrashed(entry) {
      for (const record of registry.records(folderId)) if (record.trashed === entry) await registry.forget(record.fileId);
    },
    /** The ids of the documents of trash entry `entry`. */
    trashedOf: (entry) => registry.records(folderId).filter((record) => record.trashed === entry).map((record) => record.fileId),
    /**
     * The file or folder at `relative` (posix, inside the folder) moved to `target` (absolute, under the state folder:
     * Gallery's trash), across volumes too (copied whole and checked, then taken away: moveAcross). Never anything else of
     * the user's folder. Resolves to true (moved whole), false (nothing there), or, across volumes, { left } when the
     * original was taken away in part (`left`: the paths below it left where they were, "" itself: a file another program
     * holds, one written after its copy was checked; the copy at `target` whole, never taken away). Throws, with the
     * original as it was and nothing at `target`, when nothing of it was taken away (CHANGED: written while it was copied;
     * the disk's error else).
     */
    async moveOut(relative, target) {
      const from = path.join(root, ...String(relative).split("/"));
      if (relativeOf(from) === null || !under(folderKey(target, platform), stateKey)) throw Object.assign(new Error(`Gallery moves nothing of a local folder but into its own trash: ${from}`), { code: "FENCE" });
      const stat = await lookIn(from);
      if (!stat || stat.isSymbolicLink()) return false;
      if (stat.isFile() && stat.nlink > 1) throw Object.assign(new Error(`${from} has more than one name (a hard link): Gallery does not move it`), { code: "LINKED" });
      await fs.mkdir(path.dirname(target), { recursive: true });
      const { taken, left, changed } = await moveAcross(from, target, { sweepBeside });
      if (!left.length) return true;
      if (!taken) {
        // Nothing of the original taken away (held, or written since its copy was checked): the copy, Gallery's own in its
        // trash, taken away again, the move refused as one that never began.
        await fs.rm(target, { recursive: true, force: true }).catch(() => {});
        throw Object.assign(new Error(`${from}: ${changed ? "written since it was copied" : "held by another program"}: left where it is`), { code: changed ? "CHANGED" : "EBUSY" });
      }
      return { left };
    },
    /**
     * `source` (absolute, under the state folder: an entry of Gallery's trash) moved back to `relative` (posix, inside the
     * folder), its parent folders made, never over anything there (false when something is). Across volumes copied under a
     * temp name beside it and moved to its name the same way (moveAcross, S3-1c): what another program made at its name
     * meanwhile is never taken away, only Gallery's temp copy is.
     */
    async moveIn(source, relative) {
      const to = path.join(root, ...String(relative).split("/"));
      if (relativeOf(to) === null || !under(folderKey(source, platform), stateKey)) throw Object.assign(new Error(`Gallery moves nothing into a local folder but from its own trash: ${to}`), { code: "FENCE" });
      if (await exists(to)) return false;
      await fs.mkdir(path.dirname(to), { recursive: true });
      try {
        await moveAcross(source, to, { noReplace: true, sweepBeside });
      } catch (error) {
        if (error.code === "EEXIST") return false; // something came there since the look above: never written over (the review's M1)
        throw error;
      }
      return true;
    },
    /** Whether Gallery may write `target` (the fence, above). */
    allowed(target) {
      const absolute = path.resolve(target);
      if (own(absolute)) return true;
      const relative = relativeOf(absolute);
      if (relative === null) return false;
      // A3: nothing in a version control system's own folder (.git, .hg, .svn), by any door (a file of it opened by its path is
      // shown read only: the DocumentService's gate and the lifecycle refuse it first; this is the fence under them).
      if (inVersionStore(posixOf(relative))) return false;
      const docKey = relativeKey(relative, platform);
      if (store.knows(relative) || creating.has(docKey)) return true;
      // A file right in an attachments folder: the settings' one, or assets/ beside a document Gallery knows.
      const parent = path.dirname(absolute);
      const { attachments } = folderSettingsIn(state);
      if (attachments && folderKey(parent, platform) === folderKey(path.resolve(root, attachments), platform)) return true;
      // A picture right in the place a document's pasted pictures go (./folder-attachments.mjs: the settings', an
      // Obsidian vault's attachments folder, assets/ beside it); a Markdown page's file block's file or embed's there too.
      if (PICTURE.test(absolute) || CARD_FILE.test(path.basename(absolute))) {
        const where = relativeOf(parent) ?? (folderKey(parent, platform) === rootKey ? "" : null);
        if (where !== null) {
          const dirs = attachmentDirs({ docPaths: store.list({ explicit: true }).map((doc) => doc.path), settings: folderSettingsIn(state), app: obsidianApp(root) });
          if ([...dirs].some((dir) => relativeKey(dir, platform) === relativeKey(where, platform))) return true;
        }
      }
      if (path.basename(parent).toLowerCase() !== "assets") return false;
      const beside = relativeOf(path.dirname(parent));
      const prefix = beside === null || beside === "" ? "" : `${relativeKey(beside, platform)}/`;
      for (const doc of store.list({ explicit: true })) {
        const docPath = relativeKey(doc.path, platform);
        if (docPath.startsWith(prefix) && !docPath.slice(prefix.length).includes("/")) return true;
      }
      // Beside a document being made, or coming from another folder (3p: creating, its pictures copied before it).
      for (const key of creating) if (key.startsWith(prefix) && !key.slice(prefix.length).includes("/")) return true;
      return false;
    },
    /**
     * Write `text` to `target` (the fence first: an error with code "FENCE" for a path it refuses), atomically
     * (./document-writes.mjs writeWhole); with `expect`, only while the file still holds that text (resolves false when it
     * does not). A document's own file is no file of this door's (an error with code "FENCE"): it is written by the
     * DocumentService alone (./document-service.mjs), in its queue, its place and its grant checked, its evidence taken in
     * before the queue goes on (1c). What this writes is the folder's own
     * (its data folder, settings, made.json, order) and a document's attachments.
     */
    async write(target, text, { expect } = {}) {
      if (!store.allowed(target)) throw Object.assign(new Error(`Gallery writes no file of a local folder but its documents and their attachments: ${target}`), { code: "FENCE" });
      const absolute = path.resolve(target);
      if (own(absolute)) {
        await fs.mkdir(path.dirname(absolute), { recursive: true });
        return writeAtomic(absolute, text, { expect });
      }
      if (store.isSource(absolute)) throw Object.assign(new Error(`a document's file is written by the DocumentService alone: ${target}`), { code: "FENCE" });
      return writeWhole(absolute, text, { expect, tmp });
    },
    /** Where a write of this folder's files puts its temp file when it can (<state>/tmp: none seen in the user's folder). */
    tmp,
    /** The platform the store judges names by (the tests'). */
    platform,
  };
  // The folder's data folder made at once, never anything in the user's folder.
  if (!(await exists(state))) await fs.mkdir(state, { recursive: true });
  return store;
}
