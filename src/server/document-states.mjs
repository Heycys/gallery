import { existsSync, readFileSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { DOCUMENTS_FOLDER, ORIGIN_FILE, cachePath, statePaths } from "../core/documents/state.mjs";
import { isFileId } from "../core/ids.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { goneSync } from "../shared/there.mjs";
import { mergeAgentRecords } from "./agents/store.mjs";
import { mergeTables } from "./folder-table.mjs";

// The DocumentStateStore (src/core/documents/state.mjs is its contract;
// docs/folders.md "The registry and the state"): where what Gallery keeps of each file is, by its file id, in the data
// folder: documents/<file id>/ for what cannot be made again (the reader's overrides in meta.json, history/, changes/,
// receipts/, snapshots/, annotations.json, dropped-annotations/, qa/, rewrites/, ids/, table.json, agent.json), cache/<name>/ for what is worked out
// again (the folders' search indexes). Every folder's documents keep theirs here (before stage 1b a local folder's were
// under folders/<id>/state/, ids/ and meta.json by a doc id); what an old workspace kept of its documents in its own layout
// is read by the migration alone (src/migrations/), which brings it here.
// Paths alone: nothing is made until something is written there (each writer makes its folder). A file id that is none is
// refused (an error), so that no request's word becomes a path.
// 3p (F2's L4, M4): origin.json, where each file with something kept is (the FileRegistry writes it: ./file-registry.mjs
// syncOrigins), read back to make a shard's records again; and the merge of what is kept of one file into another's (a record
// 待确认 decided, the registry's merge): nothing lost, both kept where they clash.

/** Where the kept state of a forgotten file goes, under the data folder (src/shared/gallery-paths.mjs archiveDirectory's). */
export const ARCHIVE_FOLDER = "archive";
/** The file of a Markdown file's shadow ids, in its `ids` folder (src/editor/formats.mjs markdownFormat). */
export const SHADOW_IDS_FILE = "versions.json";

const readJson = async (file) => JSON.parse(await fs.readFile(file, "utf8"));
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

/**
 * The DocumentStateStore of data folder `data`: { data, for(fileId), folder(fileId), cache(name), has(fileId, among), keptIds(),
 * archive(fileId), origin(fileId, origin), originOf(fileId), originsSync(), merge(fromId, intoId) }.
 */
export function createDocumentStates({ data = dataDirectory() } = {}) {
  const checked = (fileId) => {
    if (!isFileId(fileId)) throw new Error(`no file id ${JSON.stringify(fileId)} (src/core/ids.mjs isFileId)`);
    return fileId;
  };
  const folder = (fileId) => path.join(data, DOCUMENTS_FOLDER, checked(fileId));
  // Whether anything is kept of file `fileId` (its origin.json alone is no state: a record of no history is never kept by it).
  // `among`: what keptIds() read (a pass over a folder's records, the FileRegistry's syncOrigins): a file id not among them is
  // nothing kept, the disk not looked at; one among them looked at as any.
  const has = (fileId, among = null) => {
    if (!isFileId(fileId)) return false;
    if (among instanceof Set && !among.has(fileId)) return false;
    const at = folder(fileId);
    if (goneSync(at)) return false; // (a folder that does not say now holds something: nothing of it is given up)
    try {
      return readdirSync(at).some((name) => name !== ORIGIN_FILE);
    } catch {
      return true;
    }
  };
  return Object.freeze({
    data,
    /** Where each kind of file `fileId`'s state is (src/core/documents/state.mjs statePaths: absolute paths). */
    for: (fileId) => statePaths(data, checked(fileId)),
    /** documents/<file id>/: the folder of all it keeps. */
    folder,
    /** The folder of cache `name` (src/core/documents/state.mjs CACHE_NAMES). */
    cache: (name) => cachePath(data, name),
    /** Whether anything is kept of file `fileId` (origin.json alone is nothing); `among`: keptIds()'s, looked up first. */
    has,
    /**
     * The names under documents/ now (read at once, asynchronously; lower case): every file id with a folder there, for has()
     * to look up before the disk when it is asked of many records in turn (the FileRegistry's syncOrigins: 160,000 existsSync
     * in a row were 3.3 s of a large folder's first read, 052-ft5-report). Until the first state is written, documents/ may
     * not exist yet. Only take an empty snapshot if the data folder itself confirms the absence.
     */
    async keptIds() {
      try {
        return new Set((await fs.readdir(path.join(data, DOCUMENTS_FOLDER))).map((name) => name.toLowerCase()));
      } catch (error) {
        if (error.code !== "ENOENT") return null;
        // A missing data folder, a dangling link or a directory created in the meantime still needs individual checks.
        const names = await fs.readdir(data).catch(() => null);
        return names && !names.some((name) => name.toLowerCase() === DOCUMENTS_FOLDER) ? new Set() : null;
      }
    },
    /**
     * What is kept of file `fileId` set aside (a file the registry forgot): documents/<file id>/ moved to
     * archive/<file id>-<time>/, never deleted. Resolves to where it went, or null for nothing kept.
     */
    async archive(fileId) {
      const from = folder(fileId);
      if (!existsSync(from)) return null;
      const to = path.join(data, ARCHIVE_FOLDER, `${fileId}-${stamp()}`);
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.rename(from, to);
      return to;
    },
    /**
     * Where file `fileId` is, kept in its documents/<file id>/origin.json ({ version: 1, folderId, relativePath, nativeId,
     * root, missing, trashed, recycled, merged, at }: src/core/documents/state.mjs ORIGIN_FILE), written only when it says another thing than the one there, and
     * only where something is kept of the file (has). Resolves to whether it was written.
     */
    async origin(fileId, { folderId = null, relativePath, nativeId = null, root = null, missing = null, trashed = null, recycled = null, merged = null }) {
      if (!has(fileId)) return false;
      const file = path.join(folder(fileId), ORIGIN_FILE);
      const next = { folderId, relativePath, nativeId, root, missing, ...(trashed ? { trashed } : {}), ...(recycled ? { recycled } : {}), ...(merged?.length ? { merged } : {}) };
      try {
        const kept = await readJson(file);
        if (kept && ["folderId", "relativePath", "nativeId", "root", "missing", "trashed", "recycled", "merged"].every((key) => JSON.stringify(kept[key] ?? null) === JSON.stringify(next[key] ?? null))) return false;
      } catch {}
      await writeAtomic(file, `${JSON.stringify({ version: 1, ...next, at: new Date().toISOString() }, null, 1)}\n`);
      return true;
    },
    /** File `fileId`'s origin.json as it says it, or null. */
    async originOf(fileId) {
      try {
        const kept = await readJson(path.join(folder(fileId), ORIGIN_FILE));
        return kept && typeof kept === "object" ? kept : null;
      } catch {
        return null;
      }
    },
    /** Every origin.json of the data folder: [{ fileId, origin }] (read now, at once: a shard made again of them). */
    originsSync() {
      const out = [];
      let names = [];
      try {
        names = readdirSync(path.join(data, DOCUMENTS_FOLDER));
      } catch {
        return out;
      }
      for (const name of names) {
        if (!isFileId(name)) continue;
        try {
          const origin = JSON.parse(readFileSync(path.join(data, DOCUMENTS_FOLDER, name, ORIGIN_FILE), "utf8"));
          if (origin && typeof origin === "object") out.push({ fileId: name, origin });
        } catch {}
      }
      return out;
    },
    /**
     * What is kept of file `fromId` merged into what is kept of file `intoId` (a record 待确认 decided, the registry's merge:
     * the user's 9.7, "同名冲突时保留两份、不丢"). Each file of documents/<from>/ goes to the same place under documents/<into>/:
     * moved there where nothing is; dropped where the same bytes are; where another file is, merged by its kind (MERGES:
     * annotations.json's notes both kept by their ids, history's summaries.json both kept, meta.json the into's choices kept
     * and from's others added, agent.json into's binding kept and the deliveries of both) or else kept beside as <name>.from-<8 of from's id><extension> (a review's baseline, a
     * receipt, a picture: both kept, from's under its own name). origin.json is into's. A Markdown file's shadow ids
     * (ids/versions.json) are both kept, version by version (by its hash: into's where both have one), so that the ids of the
     * file as it is now are there whichever record had them (the review's M3). The review (changes/: its state, the text seen,
     * its baseline) is one whole, never two mixed: the one that saw the file as it is now (`current`: the hash of its text,
     * against its state.json's `seen`) stays as changes/, else that of the record whose file it is (`own`: from's by default,
     * the candidate a record 待确认 took, which watched this file); the other set aside whole beside it (changes.kept-<8 of its
     * record's id>/). Whatever is left of documents/<from>/ then (the copies dropped, its origin) is set aside in
     * archive/<from>-merged-<time>/, never deleted. Resolves to { moved, merged, kept: [the names kept beside], archived, review:
     * "into" | "from" | null }.
     */
    async merge(fromId, intoId, { current = null, own = "from" } = {}) {
      const from = folder(fromId);
      const into = folder(intoId);
      const answer = { moved: 0, merged: 0, kept: [], archived: null, review: null };
      if (!existsSync(from) || fromId === intoId) return answer;
      // The review: one record's whole. The other's set aside before the files are walked (none of its files mixed in).
      const fromChanges = path.join(from, "changes");
      const intoChanges = path.join(into, "changes");
      if (existsSync(fromChanges) && existsSync(intoChanges)) {
        const seenOf = async (dir) => (await readJson(path.join(dir, "state.json")).catch(() => null))?.seen ?? null;
        const [fromSeen, intoSeen] = await Promise.all([seenOf(fromChanges), seenOf(intoChanges)]);
        const fromWins = current && intoSeen === current ? false : current && fromSeen === current ? true : own === "from";
        const [loser, loserId] = fromWins ? [intoChanges, intoId] : [fromChanges, fromId];
        let aside = path.join(into, `changes.kept-${loserId.slice(0, 8)}`);
        for (let count = 2; existsSync(aside); count++) aside = path.join(into, `changes.kept-${loserId.slice(0, 8)} ${count}`);
        await fs.rename(loser, aside);
        answer.kept.push(path.basename(aside));
        answer.review = fromWins ? "from" : "into";
      } else if (existsSync(fromChanges) || existsSync(intoChanges)) answer.review = existsSync(fromChanges) ? "from" : "into";
      const beside = (relative) => {
        const extension = path.extname(relative);
        return `${relative.slice(0, relative.length - extension.length)}.from-${fromId.slice(0, 8)}${extension}`;
      };
      const walk = async (relative) => {
        const source = path.join(from, relative);
        const stat = await fs.lstat(source);
        if (stat.isDirectory()) {
          for (const name of await fs.readdir(source)) await walk(relative ? path.join(relative, name) : name);
          return;
        }
        if (relative === ORIGIN_FILE) return;
        const target = path.join(into, relative);
        if (!existsSync(target)) {
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.rename(source, target);
          answer.moved++;
          return;
        }
        const [mine, theirs] = await Promise.all([fs.readFile(target), fs.readFile(source)]);
        if (mine.equals(theirs)) return;
        const kind = MERGES[path.basename(relative)];
        if (kind) {
          try {
            const merged = kind(JSON.parse(mine.toString("utf8")), JSON.parse(theirs.toString("utf8")));
            if (merged !== null) {
              await writeAtomic(target, `${JSON.stringify(merged, null, 1)}\n`);
              answer.merged++;
              return;
            }
          } catch {}
        }
        let aside = beside(relative);
        for (let count = 2; existsSync(path.join(into, aside)); count++) aside = beside(relative).replace(/(\.[^.]*)?$/, ` ${count}$1`);
        await fs.mkdir(path.dirname(path.join(into, aside)), { recursive: true });
        await fs.rename(source, path.join(into, aside));
        answer.kept.push(aside.split(path.sep).join("/"));
      };
      await fs.mkdir(into, { recursive: true });
      await walk("");
      const archived = path.join(data, ARCHIVE_FOLDER, `${fromId}-merged-${stamp()}`);
      await fs.mkdir(path.dirname(archived), { recursive: true });
      await fs.rename(from, archived);
      answer.archived = archived;
      return answer;
    },
  });
}

// How two JSON files of one name are merged (into's `mine`, from's `theirs`), or null for not this way (kept beside).
const byId = (list) => new Map(list.filter((item) => item && typeof item === "object" && typeof item.id === "string").map((item) => [item.id, item]));
const MERGES = {
  // A Markdown file's shadow ids by version (editor/formats.mjs markdownFormat: { version, versions: [{ hash, ids, source }] }):
  // every version of both, by its hash, into's where both have it.
  "versions.json": (mine, theirs) => {
    if (!Array.isArray(mine?.versions) || !Array.isArray(theirs?.versions)) return null;
    const known = new Set(mine.versions.map((each) => each?.hash).filter(Boolean));
    return { ...theirs, ...mine, versions: [...mine.versions, ...theirs.versions.filter((each) => each?.hash && !known.has(each.hash))] };
  },
  // 批注: each note kept, by its id (into's where both have one id: the same note).
  "annotations.json": (mine, theirs) => {
    const listOf = (value) => (Array.isArray(value) ? value : Array.isArray(value?.annotations) ? value.annotations : null);
    const [a, b] = [listOf(mine), listOf(theirs)];
    if (!a || !b) return null;
    const known = byId(a);
    const merged = [...a, ...b.filter((item) => !(item && typeof item.id === "string" && known.has(item.id)))];
    return Array.isArray(mine) ? merged : { ...mine, annotations: merged };
  },
  // 历史版本's summaries (editor/history.mjs: { v, pairs }): both kept, pair by pair.
  "summaries.json": (mine, theirs) => (mine?.pairs && theirs?.pairs && mine.v === theirs.v ? { ...mine, pairs: { ...theirs.pairs, ...mine.pairs } } : null),
  // The reader's overrides: into's choices, from's others added.
  "meta.json": (mine, theirs) => (mine && theirs && typeof mine === "object" && typeof theirs === "object" && !Array.isArray(mine) && !Array.isArray(theirs) ? { ...theirs, ...mine } : null),
  // A data file's columns (./folder-table.mjs): into's kept, from's columns added where into has none of that column.
  "table.json": (mine, theirs) => mergeTables(mine, theirs),
  // 发送给 Agent (./agents/store.mjs): into's binding (from's where into has none), the deliveries of both by their ids.
  "agent.json": (mine, theirs) => mergeAgentRecords(mine, theirs),
};
