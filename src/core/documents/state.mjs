import path from "node:path";

// The DocumentStateStore: what Gallery keeps of each file, by its file id, in the data folder
// (docs/internals.md "Core contracts"). Never in the
// user's folder, never in a place (a place says where the file is, ./place.mjs). Built in 1b (a local folder's state moves
// from folders/<id>/state/ to documents/<file id>/), filled in by 2a (Gallery HTML's history, review, notes, receipts).
//
// Two kinds, kept apart so that one may be cleared and the other never is:
//   kept      documents/<file id>/...   what cannot be made again: the reader's overrides, history, the review's
//                                       baselines, notes, receipts, the open pages' snapshots, gallery qa's baselines,
//                                       what an edit rewrote of an Agent's natural HTML, the notes a write dropped, a
//                                       Markdown file's shadow block ids, a data file's columns (table.json), the Agent
//                                       session its notes are sent to and those deliveries (agent.json, 0.5.2)
//   cache     cache/...                 what is worked out again from the files: the folders' tree index, the search
//                                       index, what a lazy look at an .html said its format is, the backlinks' index
//                                       (0.5.2 双链: which document links to which), the words and the to-dos of each document
//                                       as the cards read them (0.5.4: src/server/folder-facts.mjs), what tells which of them may name
//                                       a file (0.5.5: src/server/mention-worker.mjs). 清除缓存 removes it all
//
// The interface (1b):
//   for(fileId)        -> DocumentState: each kind's absolute path (below), nothing made on disk until written
//   cache(name)        -> the absolute path of a cache's folder (cache/<name>/)
//   archive(fileId)    -> moves documents/<file id>/ aside (a file forgotten: its state kept, never deleted by itself)
// Paths are the store's to say; a caller never spells documents/ or a kind's name.

/** The folder of each file's kept state, and of the caches, relative to the data folder. */
export const DOCUMENTS_FOLDER = "documents";
export const CACHE_FOLDER = "cache";

/**
 * Each kind of a document's state: its path relative to documents/<file id>/, and whether it is kept (never cleared) or
 * a cache. Every kind here is kept; the caches are by name under cache/, not by document.
 */
export const STATE_KINDS = Object.freeze({
  meta: Object.freeze({ path: "meta.json", kept: true, what: "the reader's overrides: the look of 字体与布局, a Markdown file's icon" }),
  history: Object.freeze({ path: "history", kept: true, what: "the recent versions, each with who made it (历史版本)" }),
  changes: Object.freeze({ path: "changes", kept: true, what: "the review of outside changes: its baseline, what it records" }),
  receipts: Object.freeze({ path: "receipts", kept: true, what: "each commit's answer of the last while, for one sent again" }),
  snapshots: Object.freeze({ path: "snapshots", kept: true, what: "the versions open pages are on, their commits' merge base" }),
  annotations: Object.freeze({ path: "annotations.json", kept: true, what: "批注 (machine-local: never follows the file)" }),
  droppedAnnotations: Object.freeze({ path: "dropped-annotations", kept: true, what: "the notes a write left without their words, for the Agent's next check" }),
  qa: Object.freeze({ path: "qa", kept: true, what: "gallery check's and gallery qa's baselines and pictures" }),
  rewrites: Object.freeze({ path: "rewrites", kept: true, what: "what an edit wrote of an Agent's natural HTML as the kit's" }),
  ids: Object.freeze({ path: "ids", kept: true, what: "a Markdown file's shadow block ids by version" }),
  table: Object.freeze({ path: "table.json", kept: true, what: "a CSV's or a JSONL's columns as Gallery reads them: kinds, options, widths, the table's settings (never the file)" }),
  agent: Object.freeze({ path: "agent.json", kept: true, what: "发送给 Agent: the session the document is bound to and the last deliveries of its notes, where each stands (src/server/agents/store.mjs)" }),
});

/**
 * Where a file Gallery keeps something of is (3p, F2's L4), in documents/<file id>/: { version: 1, folderId, relativePath,
 * nativeId, root, missing (since when its file is not there; null: it is; not said by a Gallery before 0.5.4), trashed (its entry in Gallery's
 * trash, while it is there), merged (the file ids of the records merged into its own, where there are any), recycled (when it went to the
 * system's bin, while it is there), at (when it was written) }, written after its FileRegistry record is (src/server/file-registry.mjs syncOrigins),
 * only where something else is kept of it; what records the registry's store lost are made again of (restore), or a data folder taken to
 * another machine finds its files by (recover). Not a kind of state: a folder holding it alone holds nothing.
 */
export const ORIGIN_FILE = "origin.json";

/** The caches under cache/, each a folder that may be removed whole. */
export const CACHE_NAMES = Object.freeze(["tree", "search", "formats", "links", "facts", "mentions"]);

/** @typedef {{ [kind in keyof typeof STATE_KINDS]: string }} DocumentState */

/** Where each kind of file `fileId`'s state is under data folder `dataDirectory` (absolute paths; nothing made). */
export function statePaths(dataDirectory, fileId) {
  const root = path.join(dataDirectory, DOCUMENTS_FOLDER, fileId);
  return Object.freeze(Object.fromEntries(Object.entries(STATE_KINDS).map(([kind, kept]) => [kind, path.join(root, kept.path)])));
}

/** Where cache `name` (CACHE_NAMES) is under data folder `dataDirectory`. */
export function cachePath(dataDirectory, name) {
  if (!CACHE_NAMES.includes(name)) throw new Error(`no cache ${name} (src/core/documents/state.mjs CACHE_NAMES)`);
  return path.join(dataDirectory, CACHE_FOLDER, name);
}
