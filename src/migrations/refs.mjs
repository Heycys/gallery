import { earlierId, pageId } from "../shared/page-links.mjs";
import { idsOfSource, listMigrations } from "./store.mjs";

// A Gallery 0.4 workspace's document named as an extension kept it (0.5.2: { ws: "ws-<6 hex>", slug }, an address ~ws-…/<slug> or
// #~ws-…/<link>; docs/folders.md "Migration", skills/gallery/references/extensions.md "Moving an extension from Gallery 0.4"), told by
// what the migrations that are done say they made of it, never by a title, a name alike or what a file holds: each done record's
// `result.map` (./run.mjs stepKeep: { old, slug, workspace, path, folder, fileId, nativeId, title, loose? } a document) names the
// file id each old document became, `workspace` its source's id (its real path's); a source known by other ids too (a junction's,
// the registry's spelling: idsOfSource) is found by any of them. Read only; a record that does not read, a map that is not a list,
// an entry of no file id, are passed over (a state file cut short or written by hand answers none, never an error).

const entriesOf = (record) => (Array.isArray(record?.result?.map) ? record.result.map.filter((entry) => entry && typeof entry === "object" && typeof entry.slug === "string") : []);

/**
 * The file ids a migration made of document `name` (its slug, or a link of the workbench of 0.4: its words and its page id) of old
 * workspace `ws` in data folder `data`: a list, each file id once ([] none, two or more: the records disagree). A slug is looked
 * for first; a link, by its page id, only where no slug is it.
 */
export async function legacyDocument(data, ws, name) {
  if (typeof ws !== "string" || typeof name !== "string") return [];
  const records = (await listMigrations(data).catch(() => [])).filter((record) => record.status === "done");
  const mine = [];
  for (const record of records) {
    // The source's own id each id names (its aliases' ids are the same source's).
    const canonical = new Set([ws]);
    for (const source of Array.isArray(record.sources) ? record.sources : []) if (idsOfSource(source).includes(ws) && typeof source.workspaceId === "string") canonical.add(source.workspaceId);
    for (const entry of entriesOf(record)) if (canonical.has(entry.workspace)) mine.push(entry);
  }
  const idsOf = (entries) => [...new Set(entries.map((entry) => entry.fileId).filter((id) => typeof id === "string" && id))];
  const bySlug = mine.filter((entry) => entry.slug === name);
  if (bySlug.length) return idsOf(bySlug);
  const page = /([a-z][a-z0-9]{7})$/.exec(name)?.[1];
  if (!page || (!name.includes("-") && name.length !== 8)) return [];
  const own = mine.filter((entry) => pageId(entry.slug) === page);
  return idsOf(own.length ? own : mine.filter((entry) => earlierId(entry.slug) === page));
}
