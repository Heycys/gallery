import { identityParts, nativeIdIn } from "../core/documents/identity.mjs";
import { keyedTable } from "../shared/file-table.mjs";
import { SNAPSHOT_LIMITS } from "../shared/workspace-query.mjs";
import { createIndex } from "../workbench/index.mjs";

// What the offline file of a folder's Gallery document embeds of what its blocks read of the documents (the cards' facts:
// context.workspace; docs/folders.md "Cards across folders", "Exported"), so that its cards show in the file what they showed
// on the page: the same kinds, limits and answers as the home workspace's export embeds (src/workbench/index.mjs `snapshot`,
// render/net-snapshot.mjs writes it), of the documents of the document's own registered folder alone (a file opened by
// itself: itself alone), never another folder's, and of the kinds its blocks were seen to query alone where that is known.
// A file id is this computer's alone and a folder's id its registration: no answer holds either, for none is made of them.
// The cards' index the snapshot is read from knows each document by its export's name alone (doc-1, doc-2, … in the order of
// their paths in the folder: a slug's shape, as an old layout's export named its documents by their slugs, which a query's
// options are held to, src/shared/workspace-query.mjs queryOptions; no path reaches the file), the document itself by what its
// offline file's main[data-doc-id] says (ownName: what the kit's ownDocument() reads in the file,
// render/kit/runtime/workspace.js; the export writes it there where the main has none, withOwnName), its facts handed to the
// index under that name and without their folder, so that a block reads in the file what it read on the page by the names
// the answers gave it (a `document` query of its own, a table it asked of its own or of a document a `todos` or `recent`
// answer named). The user's own words are never looked at for what they look like: the last look (`leaked`) is for the
// folder's own ids, each known, found in what would be embedded, which then embeds nothing (said by the caller). A click on a
// document of a card does nothing in the file, as an old layout's export (the kit's workspace.open in an exported file).
//
//   folderSnapshot({ own, docs, factsOf, textOf, asked, folder, activity })
//     own        { id: the document's file id, name: ownName of its text }
//     docs       [{ id, path }]: the folder's documents the cards read (its Gallery and Markdown documents), `path` from its
//                root (the order of their numbers)
//     factsOf(id) a document's facts as the cards read them (src/server/folder-runtime.mjs documentFacts), or null
//     textOf(id) its text as its pages see it ({ source, text }: documentText), or null
//     asked      { tables: ["<file id>#<key>"], the last asked last; kinds: the kinds its instances queried, or null for
//                not known: every kind } (the cards index's asked(doc))
//     folder     the folder's project id (fp-<folder id>; a file opened by itself: fp-<its file id>)
//     activity   the record of the folders' documents' edits (src/workbench/activity.mjs sharedActivity: every registered
//                folder's, by file id), or null for none: its `activity` days of `docs` alone, and its `document`'s editedBy,
//                as the page's cards read them of the record (the cards on the page sum every folder's: the file holds its
//                own folder's alone, as its to-dos and recent documents)
//   -> { todos?, recent?, stats?, activity?, document?, tables? } (each kind's whole answer, to SNAPSHOT_LIMITS); throws
//      `reason` "leak" where one of the folder's ids would be in it

/** The name of a document of no id of its own in its offline file (its main's data-doc-id there: withOwnName). */
export const OWN_NAME = "doc";

/**
 * What the offline file of the Gallery document of text `text` knows the document by (main[data-doc-id] in it: the kit's
 * ownDocument()): its main's data-doc-id as written, else its head's Native ID, else OWN_NAME.
 */
export function ownName(text) {
  const parts = identityParts(String(text ?? ""));
  return parts.main?.id || nativeIdIn(text, parts) || OWN_NAME;
}

/** `text` with its main given data-doc-id="`name`" where it has none (or an empty one): an export's copy, never the file. */
export function withOwnName(text, name) {
  const source = String(text ?? "");
  const { main } = identityParts(source);
  if (!main || main.id) return source;
  const attribute = ` data-doc-id="${name.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`;
  if (main.idRange) return `${source.slice(0, main.idRange.start)}${attribute.trimStart()}${source.slice(main.idRange.end)}`;
  const at = main.end - main.closes.length;
  return `${source.slice(0, at)}${attribute}${source.slice(at)}`;
}

/** How many documents' facts are read at once (each a file read and parsed), as the library reads them for the cards. */
const AT_ONCE = 8;

// `jobs` each run by `run`, `atOnce` at a time, the event loop let go after each: their answers in their order.
async function inTurns(jobs, run, atOnce = AT_ONCE) {
  const answers = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const at = next++;
      answers[at] = await run(jobs[at]).catch(() => null);
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, jobs.length) }, worker));
  return answers;
}

/** The snapshot (above). */
export async function folderSnapshot({ own, docs, factsOf, textOf, asked = { tables: [], kinds: null }, folder = null, activity = null }) {
  const ids = new Set(docs.map((doc) => doc.id));
  if (!ids.has(own.id)) throw new Error("the document is none of its folder's");
  // Each document's name: its own its offline file's; the others a number each, in the order of their paths (one its own
  // name holds already passed over).
  const names = new Map([[own.id, own.name || OWN_NAME]]);
  let number = 0;
  for (const doc of [...docs].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    if (doc.id === own.id) continue;
    do number++;
    while (`doc-${number}` === names.get(own.id));
    names.set(doc.id, `doc-${number}`);
  }
  const idOf = new Map([...names].map(([id, name]) => [name, id]));
  // A document's facts as the index is handed them: under its name, no folder's (the title a document of none has, its file
  // id, its name too).
  const named = (id, facts) => {
    if (!facts) return null;
    const { folder: _folder, ...rest } = facts;
    return { ...rest, slug: names.get(id), title: facts.title === id ? names.get(id) : facts.title };
  };
  // The folder's documents as one library of their own (document-library.mjs's shape), by their names: the cards' index
  // (src/workbench/index.mjs createIndex, its answers and limits) reads them alone.
  let all = null;
  const library = {
    all: () => (all ??= inTurns(docs, async (doc) => named(doc.id, await factsOf(doc.id))).then((facts) => facts.filter(Boolean))),
    facts: async (name) => (idOf.has(name) ? named(idOf.get(name), await factsOf(idOf.get(name))) : null),
    text: async (name) => (idOf.has(name) ? textOf(idOf.get(name)) : null),
  };
  // The record of edits as the index reads it of the documents by their names: the days of the folder's documents alone (never
  // another folder's: the global record's `folders` default left out), a document's writer by its file id.
  const record = activity && {
    load: () => activity.load(),
    days: (count) => activity.days(count, { only: ids }),
    writer: (name) => (idOf.has(name) ? activity.writer(idOf.get(name)) : null),
  };
  const index = createIndex({ root: null, read: async () => null, library, across: true, activity: record, folders: null });
  const wanted = (kind) => !Array.isArray(asked.kinds) || asked.kinds.includes(kind);
  const whole = async (kind, options) => {
    if (!wanted(kind)) return null;
    const [status, answer] = await index.query(kind, options);
    return status === 200 ? answer.data : null;
  };
  const snapshot = {
    todos: await whole("todos", { limit: SNAPSHOT_LIMITS.todos }),
    recent: await whole("recent", { limit: SNAPSHOT_LIMITS.recent }),
    stats: await whole("stats", {}),
    activity: await whole("activity", { days: SNAPSHOT_LIMITS.activity }),
    document: await whole("document", { slug: names.get(own.id) }),
  };
  // Each table its instances asked for (the last of them; one is kept only as a query of it is answered, so its kind was
  // queried), of a document of the folder, as a query with no `where` reads it, each row with its cells' words too (a query of
  // the file filters by them), its own links (#block) under its name.
  const tables = {};
  for (const asking of (asked.tables ?? []).slice(-SNAPSHOT_LIMITS.tables)) {
    const at = asking.lastIndexOf("#");
    const [id, key] = at > 0 ? [asking.slice(0, at), asking.slice(at + 1)] : [null, null];
    if (!id || !key || !ids.has(id)) continue;
    const report = await Promise.resolve(textOf(id)).catch(() => null);
    if (!report || typeof report.text !== "string") continue;
    const table = keyedTable(report.text, key, names.get(id));
    if (table.error) continue;
    tables[`${names.get(id)}#${key}`] = {
      columns: [...table.columns],
      rows: table.rows.slice(0, SNAPSHOT_LIMITS.rows).map(({ values, links, words }) => ({ values: { ...values }, links: links.map((link) => ({ ...link })), words: { ...words } })),
      total: table.rows.length,
    };
  }
  if (Object.keys(tables).length > 0) snapshot.tables = tables;
  const made = Object.fromEntries(Object.entries(snapshot).filter(([, value]) => value !== null));
  // The last look: none of the folder's own ids (each known, never guessed at by its shape) in what would be embedded.
  const text = JSON.stringify(made);
  const bare = typeof folder === "string" ? folder.replace(/^fp-/, "") : null;
  if ([...ids, bare].some((id) => id && text.includes(id))) throw Object.assign(new Error("an id of this computer's in what the cards read"), { reason: "leak" });
  return made;
}
