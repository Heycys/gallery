import fs from "node:fs/promises";
import path from "node:path";
import { MENTION } from "../shared/components/mention.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { keyedTable } from "../shared/file-table.mjs";
import { reportLines } from "../shared/search.mjs";
import { fileVersion, todosOf } from "../shared/todos.mjs";
import { countWords } from "../shared/words.mjs";
import { breather, firstOf } from "../shared/in-slices.mjs";
import { dataDirectory } from "../shared/gallery-paths.mjs";
import { mergedDays, sharedActivity } from "./activity.mjs";
import { FACT_KINDS, QUERY_KINDS, SNAPSHOT_LIMITS, queryOptions } from "../shared/workspace-query.mjs";
import { CHART_KEY } from "../shared/table-chart.mjs";
import { isSlugName } from "../shared/places.mjs";

export { todosOf };

// The documents' facts (文档事实索引, since 2026-11-07; docs/workbench.md
// "The workspace's facts"): what each document
// holds that a block reads of the documents (workspace.query: its to-dos, the documents edited last, the
// counts, the record of edits), kept by the server side of the workbench (the app host's index, src/server/app-routes.mjs, and
// each folder runtime's), beside the workbench's service (./service.mjs), which answers GET /__gallery/workspace/query from it. Per document: its title and icon (doc.json), when it was
// made (created: createdOf) and when its file was last written (edited, the file's time), its words (shared/words.mjs, as the menu's foot counts
// them), the hash of its file's text, its to-dos (each item of a ul.doc-todo: its own words, whether it is
// done, data-checked, its block id or null, the path of headings it stands under and which of the items of
// the same words under the same path it is), and the lines its search finds words in (shared/search.mjs,
// its page blocks by the titles they show, read when a search asks). All of it read of the document as its
// pages are served it (`read`: the folder's engine's, an Agent's natural HTML the kit's, nothing
// written, and never a file held half written: while one is, what the preview last took of it, which its
// pages show, read again each time until it is taken), again when the file's time or its doc.json's is
// another than the one read: nothing else holds an entry, and any of it can go and be read again (forget,
// or a server's start). It keeps the one version of each it read, and nothing of the edit service's
// snapshots (the merge bases of open pages, the last 50 kept: reading 50 documents through them would push
// out the one an open page commits on). changed(slug) reads a document again as the server took its file
// (the preview's announcement) and says which kinds of the facts changed since the facts the pages were
// last told of (`told`: those of the announcement before, or of its first read), never since those a query
// read meanwhile (a page's query, the menu's count, the search: one between a write and its announcement
// reads the new facts already, and the pages that read before it must still hear of them); the server
// tells each kind every page as "data <kind>" (src/server/app-routes.mjs, src/server/folder-runtime.mjs), the record of edits (./activity.mjs)
// counting it. The 写作偏好 page and the custom pages are no documents of it.
// A to-do's ref carries the version of the file its facts were read from (`version`, the hash of its text:
// shared/todos.mjs fileVersion), by which a check of it from another page (workspace.setTodo,
// src/editor/todos.mjs) trusts its place among the items of its words (`nth`) while the file is still that
// one; so a document with such an item, one without an id that has a twin, tells its to-dos changed
// whenever its text does, for the refs the pages hold to say the version it has. A table of a document
// (`table`) is read of its text as the kit reads it on a page
// (shared/file-table.mjs keyedTable), kept with its entry until the file changes; which tables a document's
// instances asked for is kept too (`asked`: .gallery/cache/workspace/<slug>.json, the last
// SNAPSHOT_LIMITS.tables of each), what an export of it embeds (snapshotOf), as the net's
// cache keeps what they fetched.

// A scratch folder's documents (a command's own: gallery block picture, src/cli/block-picture.mjs; shared/places.mjs
// scratchWorkspace), the only ones an index reads of a `root` of its own (0.5.0: no workspace): each a folder at its root,
// <root>/<slug>/doc.html with doc.json beside it.
const filesOf = (root, slug) => ({ html: path.join(root, slug, "doc.html"), json: path.join(root, slug, "doc.json") });
async function slugsIn(root) {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const named = entries.filter((entry) => entry.isDirectory() && isSlugName(entry.name)).map((entry) => entry.name);
  const there = await Promise.all(named.map((slug) => fs.stat(filesOf(root, slug).html).then((stat) => stat.isFile(), () => false)));
  return named.filter((_, at) => there[at]).sort();
}

// Whether a document has an item without an id that has a twin (the same words under the same headings): a
// check of it from another page finds it by its place among them, which its ref's `version` vouches for
// only while the file is that version, so that the refs the pages hold of it are told again whenever the
// file changes (see `changed`).
const twinned = ({ todos }) => {
  const seen = new Map();
  const keyOf = (todo) => JSON.stringify([todo.text, todo.path]);
  for (const todo of todos) seen.set(keyOf(todo), (seen.get(keyOf(todo)) ?? 0) + 1);
  return todos.some((todo) => !todo.block && seen.get(keyOf(todo)) > 1);
};

/**
 * The kinds of the facts (FACT_KINDS but activity) that changed between a document's facts `before` and `after` (null: it
 * was not there, or is not now): what index.changed tells, and what a local folder's runtime tells of its own documents
 * (src/server/folder-runtime.mjs: the cards across folders, 3e).
 */
export function factKinds(before, after) {
  const kinds = new Set();
  if (Boolean(before) !== Boolean(after)) for (const kind of ["todos", "recent", "stats", "table", "document"]) kinds.add(kind);
  if (before && after && before.hash !== after.hash) kinds.add("table"); // any keyed table of it may have changed
  if (before && after && before.hash !== after.hash && (twinned(before) || twinned(after))) kinds.add("todos"); // the refs' version
  if (before && after) {
    if (before.title !== after.title || JSON.stringify(before.todos) !== JSON.stringify(after.todos)) kinds.add("todos");
    if (before.title !== after.title || before.icon !== after.icon || before.edited !== after.edited) kinds.add("recent");
    if (before.words !== after.words || before.todos.length !== after.todos.length || before.todos.filter((todo) => todo.done).length !== after.todos.filter((todo) => todo.done).length || before.edited !== after.edited) kinds.add("stats");
    if (["title", "icon", "created", "edited", "words"].some((name) => before[name] !== after[name])) kinds.add("document");
  }
  if (!before && after) kinds.add("recent");
  return [...kinds];
}

/** What `factsOf` gives of a document's text: its words, its to-dos and the hash of its file's `source` (counted otherwise: FACTS_VERSION, ../server/folder-facts.mjs). */
export const textFacts = (source, text) => ({ hash: fileVersion(source), words: countWords(text), todos: todosOf(text) });

/** The order the to-dos and the recent answers give documents in: the one edited last first, its slug (told apart by it) after. */
export const latestFirst = (a, b) => b.edited - a.edited || a.slug.localeCompare(b.slug);

// The start of the week `now` falls in: its Monday, 0:00 of the server's clock.
function weekStart(now) {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return date.getTime();
}

/**
 * When a document was made (ms): its doc.json's `created` (an ISO time, which Gallery writes as it makes one:
 * gallery new and import, the workbench's 新建, a copy's own), else the earliest its folder and files tell
 * (`files`, { html, json }; `times`, its files' last writes): the folder's birth time, or a file older than
 * it (a folder copied from elsewhere is as new as the copy, its files' times often kept).
 */
async function createdOf(files, metadata, times) {
  const written = typeof metadata?.created === "string" ? Date.parse(metadata.created) : NaN;
  if (Number.isFinite(written)) return Math.round(written);
  const born = await fs.stat(path.dirname(files.html)).then(({ birthtimeMs }) => birthtimeMs, () => 0);
  return Math.round(Math.min(...[born, ...times].filter((time) => Number.isFinite(time) && time > 0)));
}

/**
 * The facts a block reads of the documents. `root`: a scratch folder whose documents (filesOf) are the index's own (a
 * command's: gallery block picture), else null. `read(slug)`: one of its documents as its pages are served it ({ source,
 * text, held? } or null; `held` a file held half written, its facts then read again each time they are asked until it is not); `draw(text, slug)`: its page blocks by the
 * titles they show (for its search's lines); `activity`: the record of edits (./activity.mjs
 * createActivity: a scratch folder's own); `folders`: the record of the registered folders' documents' edits (./activity.mjs
 * sharedActivity, 5a-D; by default the data folder's where `across` is on), which "activity" sums with `activity`'s and a
 * folder's document's editedBy reads; `now`: the clock. `library` (src/server/document-library.mjs, 3e): the registered folders' documents,
 * by their file ids: a document's facts and table not the index's own are the library's (a block of a folder's document
 * names its own so), and with `across` `all()` holds every one of them too, each with its
 * folder's project id (`folder`), which the todos, recent and document answers carry. `root` null: no documents of its own
 * (a local folder's runtime answers its pages' queries so: the library's alone, nothing kept on disk but what its documents'
 * instances asked for, the kinds and the tables, in `keep`, where it gives one: <keep>/<doc>.json, the folder's data and never
 * the folder).
 *   facts(slug)           a document's facts, read again when its file's or its doc.json's time changed:
 *                          { slug, title, icon, created (ms: createdOf), edited (ms), words, hash, todos }, or null
 *   all({ local })         every document's, in no order (`local`: the index's own alone, whatever `across` says)
 *   lines(slug, titles)    the lines its search reads (titles: what the documents' titles are now)
 *   query(kind, options, { local })  [status, { ok, kind, data, at }], or a refusal; nothing kept (a read: Astra's security
 *                          review of 2026-12-12, its finding on the cards' query: a GET of any page wrote what a later export embeds)
 *   remember(doc, kind, table)  what an instance of document `doc` asked and was answered (its page's POST, checked as a write:
 *                          src/server/folder-runtime.mjs workspace/asked): `kind` among its kinds, `table` ("<slug>#<key>", or
 *                          null) among the tables it asked for; [status, answer]
 *   snapshot(slug)         what an export of document `slug` embeds of the documents (the index's own alone: no
 *                          registered folder's, no file id, no folder's id), or null
 *   asked(doc)             what document `doc`'s instances asked for: { tables: ["<slug>#<key>"], the last asked last,
 *                          kinds: the kinds they queried, or null where none is known (none kept: a scratch folder's index, or
 *                          a document no page of this version showed) } (a local folder's export: src/server/folder-snapshot.mjs)
 *   changed(slug, { source, text, by })  the server took its file (source null: gone): its facts read again
 *                          from that, the record told (by "reader" or "agent"); resolves to the kinds that
 *                          changed (FACT_KINDS) since the facts last told (the announcement before, or the
 *                          first read), whatever a query read of it meanwhile
 *   start()                at a server's start: the record caught up with what was written while none ran;
 *                          resolves to how many edits that counted
 *   forget(slug)           its entry gone (read again when asked)
 */
export function createIndex({ root, read, draw = (text) => text, activity = null, now = () => new Date(), library = null, across = false, folders = across ? sharedActivity({ data: dataDirectory() }) : null, keep = null }) {
  const entries = new Map(); // slug -> { html, json: the times they were read at, facts, held, lines?: { titles, value }, tables?: Map(key -> keyedTable's) }
  // slug -> the facts the pages were last told of: what the announcement before read, or the first read of
  // it (no page read any other before), which a read since (a query, the menu, the search) leaves as it was.
  const told = new Map();
  const timeOf = (file) => fs.stat(file).then(({ mtimeMs }) => mtimeMs, () => null);

  // A document's facts of its files read now (its text `given`, as the server took it, when it is that).
  async function readFacts(slug, given = null) {
    if (!root || !isSlugName(slug)) return null;
    const files = filesOf(root, slug);
    const [html, json] = await Promise.all([timeOf(files.html), timeOf(files.json)]);
    if (html === null) return null;
    const report = given ?? (await read(slug));
    if (!report) return null;
    let metadata = {};
    try {
      metadata = JSON.parse(await fs.readFile(files.json, "utf8")) ?? {};
    } catch {}
    const { title, icon } = metadata;
    const facts = {
      slug, title: typeof title === "string" && title.trim() ? title : slug, icon: typeof icon === "string" && icon ? icon : null,
      created: await createdOf(files, metadata, [html, json]), edited: Math.round(html), ...textFacts(report.source, report.text),
    };
    entries.set(slug, { html, json, facts, held: report.held === true });
    if (!told.has(slug)) told.set(slug, facts);
    return facts;
  }

  async function facts(slug) {
    if (!root) return null;
    const known = entries.get(slug);
    // One read while its file was held is read again: once it is taken, its time may be the same.
    if (known && !known.held) {
      const files = filesOf(root, slug);
      const [html, json] = await Promise.all([timeOf(files.html), timeOf(files.json)]);
      if (html === known.html && json === known.json) return known.facts;
    }
    return readFacts(slug);
  }

  async function collect() {
    if (!root) return [];
    const slugs = await slugsIn(root);
    for (const slug of entries.keys()) if (!slugs.includes(slug)) entries.delete(slug);
    for (const slug of told.keys()) if (!slugs.includes(slug)) told.delete(slug);
    return (await Promise.all(slugs.map((slug) => facts(slug).catch(() => null)))).filter(Boolean);
  }

  // Home cards often ask for recent documents, to-dos and statistics together. Share
  // only their in-flight scan; the next request still checks the files on disk.
  let readingAll = null;
  // `local`: the index's own documents alone, whatever `across` says (what an export embeds: `snapshot`). `only` (a Set of slugs): no
  // other document of the library's need be there (none of the others read, where the library can tell them).
  async function all({ local = false, only = null } = {}) {
    const pending = readingAll ??= collect();
    try {
      // With `across`, every registered folder's documents too (the library's: their
      // facts each with its folder's project id, `folder`), read again at each ask, each folder's runtime keeping them by
      // its files' size and time (src/server/folder-runtime.mjs documentFacts).
      const more = across && library && !local ? await (only && library.some ? library.some([...only]) : library.all()).catch(() => []) : [];
      return [...await pending, ...more]; // callers may sort their own result
    } finally {
      if (readingAll === pending) readingAll = null;
    }
  }
  // A document's facts, of the index's own or (a file id) of a registered folder's (the library's: a block
  // of a folder's document names its own by its file id, src/render/kit/runtime/workspace.js), or null.
  const factsOf = async (slug, { local = false } = {}) => (await facts(slug).catch(() => null)) ?? (library && !local ? await library.facts(slug).catch(() => null) : null);
  const libraryTables = new Map(); // "<file id>#<key>" -> { hash, table }: a folder's document's tables, kept until its text changes
  const folderOf = (entry) => (entry.folder ? { folder: entry.folder } : {});

  // Each answer's second argument: { local } (the index's own documents alone: an export's, `snapshot`), and a table's
  // `words` too. No answer orders or copies more documents than it gives, and what goes over all of them does in slices (0.5.4: of 24,000
  // documents each card held the server for a tenth of a second).
  const ANSWER = {
    // The to-dos, of the documents edited last first, each in its document's order.
    async todos({ done, slugs, limit }, { local = false } = {}) {
      const named = slugs && new Set(slugs);
      const having = [];
      const breath = breather();
      for (const entry of await all({ local, only: named })) {
        if ((!named || named.has(entry.slug)) && entry.todos.some((todo) => done === undefined || todo.done === done)) having.push(entry);
        if (breath.due()) await breath.taken();
      }
      const list = [];
      for (const entry of await firstOf(having, limit, latestFirst)) { // (each gives one at least)
        const { slug, title, icon, todos, hash } = entry;
        for (const todo of todos) {
          if (done !== undefined && todo.done !== done) continue;
          if (list.length >= limit) return list;
          list.push({ ref: { slug, block: todo.block, text: todo.text, path: todo.path, nth: todo.nth, version: hash }, text: todo.text, done: todo.done, slug, title, icon, path: todo.path, ...folderOf(entry) });
        }
      }
      return list;
    },
    async recent({ limit }, { local = false } = {}) {
      // The library's own first few (none of the others' texts read for them) beside the index's documents.
      const some = across && library?.recent && !local ? [...await all({ local: true }), ...await library.recent(limit).catch(() => [])] : await all({ local });
      return (await firstOf(some, limit, latestFirst))
        .map((entry) => ({ slug: entry.slug, title: entry.title, icon: entry.icon, edited: new Date(entry.edited).toISOString(), ...folderOf(entry) }));
    },
    async stats(_, { local = false } = {}) {
      const documents = await all({ local });
      const week = weekStart(now());
      const sums = { documents: documents.length, todos: { done: 0, total: 0 }, words: 0, editedThisWeek: 0 };
      const breath = breather();
      for (const { todos, words, edited } of documents) {
        for (const todo of todos) if (todo.done) sums.todos.done += 1;
        sums.todos.total += todos.length;
        sums.words += words;
        if (edited >= week) sums.editedThisWeek += 1;
        if (breath.due()) await breath.taken();
      }
      return sums;
    },
    async activity({ days }) {
      // The app host and the folders' runtimes give the data folder's record as `folders` alone (one record of <data>/activity.json
      // a process: ./activity.mjs sharedActivity); a scratch folder's index its own as `activity`.
      const records = [folders, activity].filter(Boolean);
      if (!records.length) return [];
      await Promise.all(records.map((record) => record.load()));
      await starting;
      return records.length === 1 ? records[0].days(days) : mergedDays(records.map((record) => record.days(days)));
    },
    // A keyed table of a document, its rows whose cells hold the words `where` names
    // (a column it does not have refused, as context.rows() throws for one), the first `limit` of them,
    // and how many there are (`total`); its reading kept with the entry until the file changes.
    async table({ slug, key, where, limit }, { words: keep = false, local = false } = {}) {
      const known = await facts(slug).catch(() => null);
      const entry = entries.get(slug);
      let table;
      if (known && entry) {
        entry.tables ??= new Map();
        if (!entry.tables.has(key)) {
          const report = await read(slug);
          if (!report) return refusal(404, "missing", `no document "${slug}"`);
          entry.tables.set(key, keyedTable(report.text, key, slug));
        }
        table = entry.tables.get(key);
      } else {
        // A registered folder's document (the library's, by its file id); none of the index's own alone (`local`).
        const report = library && !local ? await library.text(slug).catch(() => null) : null;
        if (!report) return refusal(404, "missing", `no document "${slug}"`);
        const hash = fileVersion(report.source);
        const kept = libraryTables.get(`${slug}#${key}`);
        table = kept?.hash === hash ? kept.table : keyedTable(report.text, key, slug);
        libraryTables.set(`${slug}#${key}`, { hash, table });
      }
      if (table.error === "missing") return refusal(404, "missing", `"${slug}" holds no table whose frame carries data-doc-chart-source="${key}"`);
      if (table.error) return refusal(422, "missing", `the table "${key}" of "${slug}" has merged cells, which no view reads: write each value in its own cell`);
      const unknown = Object.keys(where).filter((name) => !table.columns.includes(name));
      if (unknown.length > 0) return refusal(400, "options", `table: the table "${key}" of "${slug}" has no column ${unknown.map((name) => JSON.stringify(name)).join(", ")} (its columns: ${table.columns.map((name) => JSON.stringify(name)).join(", ")})`);
      const rows = table.rows.filter((row) => Object.entries(where).every(([name, words]) => row.words[name] === words.replace(/\s+/g, " ").trim()));
      return { columns: [...table.columns], rows: rows.slice(0, limit).map(({ values, links, words }) => ({ values: { ...values }, links: links.map((link) => ({ ...link })), ...(keep ? { words: { ...words } } : {}) })), total: rows.length };
    },
    // One document's own facts (the kit names the instance's own document where the block names none);
    // editedBy, who made its last change of text as the record of edits counted it (null: none it knows).
    async document({ slug }, { local = false } = {}) {
      const known = await factsOf(slug, { local });
      if (!known) return refusal(404, "missing", `no document "${slug}"`);
      const record = known.folder ? folders : activity;
      await record?.load();
      const { title, icon, created, edited, words } = known;
      return { slug, title, icon, created: new Date(created).toISOString(), edited: new Date(edited).toISOString(), editedBy: record?.writer(slug) ?? null, words, ...folderOf(known) };
    },
  };
  // A query refused for what it asked (thrown out of ANSWER, answered as it says).
  const refusal = (status, reason, message) => {
    throw Object.assign(new Error(message), { refusal: [status, { ok: false, reason, message }] });
  };

  // What each document's instances asked for (`doc` -> { tables: ["<slug>#<key>"], the last asked last; kinds: the kinds
  // they queried, kept with `keep` alone: a local folder's export embeds those kinds alone }), on disk as the net cache keeps
  // what they fetched (`keep`/<doc>.json where it is given; a scratch folder's .gallery/cache/workspace/<doc>.json), read once
  // each; none kept with neither.
  const asked = new Map();
  const askedFile = (doc) => (keep ? path.join(keep, `${doc}.json`) : path.join(root, ".gallery", "cache", "workspace", `${doc}.json`));
  const askedOf = async (doc) => {
    if (!root && !keep) return { tables: [], kinds: [] };
    if (!asked.has(doc)) {
      const kept = { tables: [], kinds: [] };
      try {
        const value = JSON.parse(await fs.readFile(askedFile(doc), "utf8"));
        if (Array.isArray(value?.tables)) kept.tables = value.tables.filter((name) => typeof name === "string").slice(-SNAPSHOT_LIMITS.tables);
        if (keep && Array.isArray(value?.kinds)) kept.kinds = QUERY_KINDS.filter((kind) => value.kinds.includes(kind));
      } catch {}
      if (!asked.has(doc)) asked.set(doc, kept);
    }
    return asked.get(doc);
  };
  let writing = Promise.resolve();
  // A query of `kind` an instance of `doc` asked, answered (`name`: the table's, "<slug>#<key>", or null).
  const noteAsked = async (doc, kind, name = null) => {
    if (!root && !keep) return;
    const now = await askedOf(doc);
    const kinds = !keep || now.kinds.includes(kind) ? now.kinds : QUERY_KINDS.filter((each) => each === kind || now.kinds.includes(each));
    const tables = name === null || now.tables.at(-1) === name ? now.tables : [...now.tables.filter((one) => one !== name), name].slice(-SNAPSHOT_LIMITS.tables);
    if (kinds === now.kinds && tables === now.tables) return;
    asked.set(doc, { tables, kinds });
    writing = writing.then(async () => {
      const kept = asked.get(doc);
      await fs.mkdir(path.dirname(askedFile(doc)), { recursive: true });
      await writeAtomic(askedFile(doc), `${JSON.stringify(keep ? kept : { tables: kept.tables })}\n`);
    }).catch(() => {}); // not kept on disk: an export after a restart embeds none of them until asked again
  };
  const DOC = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

  let starting = Promise.resolve();
  const index = {
    facts,
    all,
    async lines(slug, titles) {
      const known = entries.get(slug);
      const current = await facts(slug);
      if (!current) return null;
      const entry = entries.get(slug);
      if (entry !== known || !entry.lines || (entry.lines.titles !== null && entry.lines.titles !== titles)) {
        const report = await read(slug);
        if (!report) return null;
        entry.lines = { titles: report.text.includes(MENTION) ? titles : null, value: reportLines(draw(report.text, slug)) };
      }
      return entry.lines.value;
    },
    // `local`: of the index's own documents alone, whatever `across` says (an export's: `snapshot`).
    async query(kind, options, { local = false } = {}) {
      if (!QUERY_KINDS.includes(kind)) return [400, { ok: false, reason: "kind", message: `no kind "${kind}": todos, recent, stats, activity, table or document` }];
      const { problem, options: used } = queryOptions(kind, options);
      if (problem) return [400, { ok: false, reason: "options", message: `${kind}: ${problem}` }];
      let data;
      try {
        data = await ANSWER[kind](used, { local });
      } catch (error) {
        if (error.refusal) return error.refusal;
        throw error;
      }
      return [200, { ok: true, kind, data, at: new Date(now()).toISOString() }];
    },
    async remember(doc, kind, table = null) {
      if (typeof doc !== "string" || !DOC.test(doc)) return [400, { ok: false, reason: "doc" }];
      if (!QUERY_KINDS.includes(kind)) return [400, { ok: false, reason: "kind" }];
      const [slug, key, more] = typeof table === "string" ? table.split("#") : [];
      if (kind === "table" ? !(DOC.test(slug ?? "") && CHART_KEY.test(key ?? "") && more === undefined) : table !== null) return [400, { ok: false, reason: "table" }];
      await noteAsked(doc, kind, kind === "table" ? table : null);
      await writing; // on disk once answered (not kept: an export after a restart embeds none of them until asked again)
      return [200, { ok: true }];
    },
    // What an export of document `slug` embeds of the documents (SNAPSHOT_LIMITS): each kind of
    // the facts whole, to its most, and each table its instances asked for (the last of them) as a query
    // without `where` reads it, by "<slug>#<key>"; one that cannot be read now left out. Of the index's own documents
    // alone, whatever `across` says (3e's review: an offline file is handed to others, and another registered folder's
    // documents, their file ids, which are this computer's alone, and their folders' ids are none of its business), so a
    // table it asked of another folder's document is left out too.
    async snapshot(slug) {
      const whole = async (kind, options) => {
        const [status, answer] = await index.query(kind, options, { local: true });
        return status === 200 ? answer.data : null;
      };
      const snapshot = {
        todos: await whole("todos", { limit: SNAPSHOT_LIMITS.todos }),
        recent: await whole("recent", { limit: SNAPSHOT_LIMITS.recent }),
        stats: await whole("stats"),
        activity: await whole("activity", { days: SNAPSHOT_LIMITS.activity }),
        document: DOC.test(slug) ? await whole("document", { slug }) : null,
      };
      const tables = {};
      for (const name of DOC.test(slug) ? (await askedOf(slug)).tables : []) {
        const [table, key] = name.split("#");
        // Each row with its cells' words too, which a query of the export filters by as the server does.
        const data = await ANSWER.table({ slug: table, key, where: {}, limit: SNAPSHOT_LIMITS.rows }, { words: true, local: true }).catch(() => null);
        if (data) tables[name] = data;
      }
      if (Object.keys(tables).length > 0) snapshot.tables = tables;
      return Object.fromEntries(Object.entries(snapshot).filter(([, value]) => value !== null));
    },
    /** What document `doc`'s instances asked for (above), a copy. */
    async asked(doc) {
      const { tables, kinds } = DOC.test(String(doc ?? "")) ? await askedOf(doc) : { tables: [], kinds: [] };
      return { tables: [...tables], kinds: kinds.length > 0 ? [...kinds] : null };
    },
    /** Resolves once what was kept of the tables asked for is on disk (or failed to be). */
    stored: () => writing,
    async changed(slug, { source = null, text = null, by = "agent" } = {}) {
      readingAll = null;
      // Against what the pages were told last, not the entry: a query between the write and now read it already.
      const before = told.get(slug) ?? entries.get(slug)?.facts ?? null;
      entries.delete(slug);
      const after = source === null ? null : await readFacts(slug, { source, text: text ?? source }).catch(() => null);
      if (after) told.set(slug, after);
      else told.delete(slug);
      const kinds = new Set(factKinds(before, after));
      if (activity && after) {
        await activity.load();
        await starting;
        if (activity.record(slug, { hash: after.hash, words: after.words, mtime: after.edited, by })) kinds.add("activity");
      }
      return FACT_KINDS.filter((kind) => kinds.has(kind));
    },
    start() {
      if (!activity) return Promise.resolve(0);
      starting = (async () => {
        if (!root) return 0;
        await activity.load();
        const slugs = await slugsIn(root);
        const documents = (await Promise.all(slugs.map(async (slug) => ({ slug, mtime: await timeOf(filesOf(root, slug).html) })))).filter(({ mtime }) => mtime !== null);
        return activity.catchUp(documents.map(({ slug, mtime }) => ({ slug, mtime: Math.round(mtime) })), facts, { kept: [] });
      })().catch(() => 0);
      return starting;
    },
    forget(slug) {
      readingAll = null;
      entries.delete(slug);
      told.delete(slug);
    },
  };
  return index;
}
